import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { test } from "node:test"
import { connectMcp, deny, invoke } from "./support/mcp"
import { fixtures, workspace } from "./support/workspace"

test("employees share an actionable finding, resolve a dependency, and hand off one leased execution", async (t) => {
  const starts: { runId: string; credential: string }[] = []
  const app = await workspace({
    async start(input) { starts.push(input); return { executionId: `mock:${input.runId}` } },
    async status() { return null },
    async cancel() {},
  }, "owner")
  t.after(app.close)
  const a = { id: fixtures.alice, token: "alice-token" }
  const b = { id: fixtures.bob, token: "bob-token" }
  const c = { id: fixtures.carol, token: "carol-token" }
  const scope = { organizationId: fixtures.lab, projectId: fixtures.project }
  const alice = await connectMcp(app.url, a)
  const bob = await connectMcp(app.url, b)
  const outsider = await connectMcp(app.url, c)
  t.after(() => Promise.all([alice.close(), bob.close(), outsider.close()]))
  async function post(token: string, path: string, body: object, expected: number) {
    const res = await fetch(app.url + path, { method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) })
    assert.equal(res.status, expected, await res.clone().text())
    return res.json()
  }
  const evidence = await invoke<{ id: string }>(alice, "publish_context", {
    ...scope, type: "finding", title: "Staging authentication regression", content: "Login fails after rotating the signing key.",
  })
  await invoke(alice, "publish_context", {
    ...scope, type: "finding", title: "staging authentication regression!", content: "Login fails after rotating the signing key.",
  })
  const proposed = await invoke<{ items: { id: string }[] }>(alice, "list_tasks", { ...scope, status: "proposed" })
  assert.equal(proposed.items.length, 1)
  const taskId = proposed.items[0]!.id
  await deny(outsider, "get_task_brief", { taskId }, 404)
  await invoke(alice, "assign_task", { taskId, assignedUserId: b.id })
  const prerequisite = await invoke<{ id: string }>(alice, "create_task", {
    ...scope, title: "Set up fixture", description: "Build a staging key fixture.", acceptanceCriteria: "Fixture is ready.", assignedUserId: b.id,
  })
  await invoke(alice, "link_task_dependency", { taskId, dependencyId: prerequisite.id })
  await deny(alice, "link_task_dependency", { taskId: prerequisite.id, dependencyId: taskId }, 409)
  await deny(bob, "claim_task", { taskId }, 409)
  await post(b.token, `/tasks/${taskId}/approve`, {}, 200)
  await deny(bob, "claim_task", { taskId }, 409)
  await post(b.token, `/tasks/${prerequisite.id}/approve`, {}, 200)
  await post(b.token, `/tasks/${prerequisite.id}/start`, {}, 200)
  await post(b.token, `/tasks/${prerequisite.id}/result`, { result: "Fixture ready." }, 200)
  await post(a.token, `/tasks/${prerequisite.id}/complete`, {}, 200)
  const inbox = await invoke<{ assigned: { id: string }[] }>(bob, "list_actionable_tasks", scope)
  assert.deepEqual(inbox.assigned.map(({ id }) => id), [taskId])
  const brief = await invoke<{ context: { id: string }[]; dependencies: { id: string; status: string }[] }>(bob, "get_task_brief", { taskId })
  assert.ok(brief.context.some(({ id }) => id === evidence.id))
  assert.equal(brief.dependencies[0]?.status, "completed")
  const claims = await Promise.all([bob, bob].map((client) => client.callTool({ name: "claim_task", arguments: { taskId } })))
  assert.equal(claims.filter(({ isError }) => !isError).length, 1)
  const success = claims.find(({ isError }) => !isError)
  const claimId = (success?.structuredContent as { data: { claimId: string } }).data.claimId
  await deny(bob, "submit_task_result", { taskId, claimId: randomUUID(), result: "Wrong lease." }, 409)
  await invoke(bob, "submit_task_result", { taskId, claimId, result: "Signing key rotation is verified in staging." })
  const result = await invoke<{ task: { result: string } }>(alice, "get_task_brief", { taskId })
  assert.match(result.task.result, /verified in staging/)
  const follow = await invoke<{ taskId: string }>(bob, "recommend_task_followup", {
    taskId, title: "Validate production rotation", evidence: "Production rotation still requires validation with the new fixture.", handoffUserId: a.id,
  })
  const handoffs = await invoke<{ suggestions: { id: string }[] }>(alice, "list_actionable_tasks", scope)
  assert.deepEqual(handoffs.suggestions.map(({ id }) => id), [follow.taskId])
  await invoke(bob, "assign_task", { taskId: follow.taskId, assignedUserId: a.id })
  await post(a.token, `/tasks/${taskId}/complete`, {}, 200)
  await post(a.token, `/tasks/${follow.taskId}/approve`, {}, 200)
  const agent = await invoke<{ id: string }>(alice, "create_agent", {
    ...scope, name: "Rotation verifier", description: "Verifies rotation", modelProvider: "openai", model: "gpt-4.1-mini",
    instructions: "Verify the rotation.", allowedCapabilities: ["context:read", "tasks:read"],
  })
  const request = { agentId: agent.id, taskId: follow.taskId, requestId: randomUUID(), prompt: "Verify production rotation." }
  const { grant } = await post(a.token, "/agent-runs/authorize", { ...request, authorize: true }, 200)
  const { runId } = await invoke<{ runId: string }>(alice, "run_agent", { ...request, grant })
  await deny(alice, "claim_task", { taskId: follow.taskId }, 409)
  assert.equal(starts.length, 1)
  const callback = starts[0]!.credential
  const { mcpToken } = await post(callback, `/internal/agent-runs/${runId}/claim`, { executionId: `mock:${runId}` }, 200)
  const runner = await connectMcp(app.url, { id: a.id, token: mcpToken })
  t.after(() => runner.close())
  await deny(runner, "get_task_brief", { taskId }, 403)
  const workerBrief = await invoke<{ task: { id: string } }>(runner, "get_task_brief", { taskId: follow.taskId })
  assert.equal(workerBrief.task.id, follow.taskId)
  await post(callback, `/internal/agent-runs/${runId}/finish`, { status: "completed", result: "Production rotation verified." }, 200)
  const outcome = await invoke<{ task: { result: string; status: string } }>(bob, "get_task_brief", { taskId: follow.taskId })
  assert.equal(outcome.task.result, "Production rotation verified.")
  assert.equal(outcome.task.status, "in_review")
})
