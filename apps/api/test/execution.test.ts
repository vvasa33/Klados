import "reflect-metadata"
import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { LaunchRejected, type ExecutionProvider, type ExecutionState } from "../src/execution/providers/provider.interface"
import { MockProvider } from "../src/execution/providers/mock.provider"
import { apiClient } from "./support/coordination"
import { connectMcp, deny, invoke } from "./support/mcp"
import { fixtures, workspace } from "./support/workspace"

const { alice, bob, carol, lab, project, secondProject } = fixtures
const a = { id: alice, token: "alice-token" }
const b = { id: bob, token: "bob-token" }
const c = { id: carol, token: "carol-token" }
const scope = { organizationId: lab, projectId: project }
const starts = new Map<string, string>()
const observed = new Map<string, ExecutionState>()
const mock = new MockProvider()
let launchMode: "normal" | "ambiguous" | "reject" = "normal"
const provider: ExecutionProvider = {
  async start(input) {
    assert(!starts.has(input.runId), "duplicate provider launch")
    starts.set(input.runId, input.credential)
    if (launchMode === "reject") throw new LaunchRejected("Execution provider rejected launch")
    if (launchMode === "ambiguous") throw new Error("lost response")
    return mock.start(input)
  },
  async status(runId) {
    const state = observed.get(runId)
    return state ? { state, executionId: `mock:${runId}` } : null
  },
  async cancel(executionId) {
    observed.set(executionId.slice(5), "cancelled")
  },
}
let fixture: Awaited<ReturnType<typeof workspace>>
let rest: ReturnType<typeof apiClient>

before(async () => {
  fixture = await workspace(provider)
  rest = apiClient(fixture.url)
})
after(async () => fixture?.close())

async function agent() {
  return rest<{ id: string }>(a, "POST", "/agents", 201, {
    ...scope, name: "Review", description: "Review shared knowledge", modelProvider: "openai",
    model: "gpt-4.1-mini", instructions: "Publish a finding",
    allowedCapabilities: ["context:read", "context:write", "tasks:read"],
  })
}

function request(agentId: string, taskId?: string) {
  return { requestId: crypto.randomUUID(), agentId, taskId, prompt: "Review WebAuthn requirements and publish a conclusion." }
}

async function grant(input: ReturnType<typeof request>) {
  return (await rest<{ grant: string }>(a, "POST", "/agent-runs/authorize", 200, { ...input, authorize: true })).grant
}

function runner(runId: string) {
  const token = starts.get(runId)
  assert(token)
  return { id: runId, token }
}

test("authorized MCP run survives disconnect, reads the task and context, publishes and returns one result", async () => {
  const client = await connectMcp(fixture.url, a)
  let worker: Awaited<ReturnType<typeof connectMcp>> | undefined
  let resumed: Awaited<ReturnType<typeof connectMcp>> | undefined
  try {
    const record = await invoke<{ id: string }>(client, "publish_context", {
      ...scope, type: "requirement", title: "WebAuthn control", content: "Use passkeys for privileged sign-in.",
    })
    const foreign = await rest<{ id: string }>(a, "POST", "/context", 201, {
      ...scope, projectId: secondProject, type: "finding", title: "Other project", content: "Out of scope.",
    })
    assert.equal((await invoke<{ items: { id: string }[] }>(client, "search_context", { ...scope, q: "WebAuthn" })).items[0]?.id, record.id)
    const task = await rest<{ id: string }>(a, "POST", "/tasks", 201, {
      ...scope, title: "Review sign-in", description: "Assess requirement", acceptanceCriteria: "Publish findings", assignedUserId: alice,
    })
    await rest(a, "POST", `/tasks/${task.id}/approve`, 200)
    const input = request((await agent()).id, task.id)
    const authorization = await grant(input)
    await deny(client, "run_agent", { ...input, grant: "invalid" }, 401)
    await deny(client, "run_agent", { ...input, prompt: "Altered", grant: authorization }, 403)
    await rest(b, "POST", "/agent-runs/authorize", 403, { ...input, authorize: true })
    await rest(c, "POST", "/agent-runs", 403, { ...input, grant: authorization })
    await rest(a, "POST", "/agent-runs/authorize", 400, { ...input, authorize: false })

    const launch = () => invoke<{ runId: string }>(client, "run_agent", { ...input, grant: authorization })
    const [first, second] = await Promise.all([launch(), launch()])
    assert.equal(first.runId, second.runId)
    const runId = first.runId
    assert.equal(starts.size, 1)
    assert.equal((await invoke<{ status: string }>(client, "get_run_status", { runId })).status, "queued")

    const another = request(input.agentId)
    await deny(client, "run_agent", { ...another, grant: await grant(another) }, 409)
    await client.close()

    const callback = runner(runId)
    const claimPath = `/internal/agent-runs/${runId}/claim`
    await rest(b, "POST", claimPath, 401, { executionId: `mock:${runId}` })
    const claim = await rest<{ mcpToken: string; taskId: string }>(callback, "POST", claimPath, 200, { executionId: `mock:${runId}` })
    await rest(callback, "POST", claimPath, 409, { executionId: `mock:${runId}` })
    assert.equal(claim.taskId, task.id)
    worker = await connectMcp(fixture.url, { id: runId, token: claim.mcpToken })
    const names = (await worker.listTools()).tools.map(({ name }) => name).sort()
    assert.deepEqual(names, ["get_context", "get_structural_entity", "get_task", "get_task_brief", "publish_context", "search_context", "search_structural_context"])
    await deny(worker, "run_agent", { ...input, grant: authorization })
    await deny(worker, "get_context", { contextId: foreign.id }, 404)
    await deny(worker, "get_task", { taskId: crypto.randomUUID() }, 403)
    const source = (await invoke<{ items: { id: string }[] }>(worker, "search_context", { q: "WebAuthn" })).items[0]
    assert.equal(source?.id, record.id)
    assert.equal((await invoke<{ id: string }>(worker, "get_task", { taskId: task.id })).id, task.id)
    const finding = await invoke<{ id: string; type: string; source: { run_id: string } }>(
      worker, "publish_context", { title: "Require passkeys", content: "WebAuthn satisfies privileged sign-in requirements." },
    )
    assert.equal(finding.type, "finding")
    assert.equal(finding.source.run_id, runId)
    const finish = `/internal/agent-runs/${runId}/finish`
    const outcome = { status: "completed", result: "WebAuthn is the recommended control.", usage: { inputTokens: 120, outputTokens: 30 } }
    await rest({ id: runId, token: claim.mcpToken }, "POST", finish, 401, outcome)
    await rest(callback, "POST", finish, 200, outcome)
    await rest(callback, "POST", finish, 200, outcome)
    await rest(callback, "POST", finish, 409, { ...outcome, result: "Conflicting replay" })
    await assert.rejects(worker.listTools())

    resumed = await connectMcp(fixture.url, a)
    const result = await invoke<{ status: string; result: string; taskId: string }>(resumed, "get_run_result", { runId })
    assert.deepEqual([result.status, result.result, result.taskId], ["completed", outcome.result, task.id])
    const listed = await invoke<{ items: { id: string }[] }>(resumed, "list_agent_runs", { organizationId: lab, taskId: task.id })
    assert.deepEqual(listed.items.map(({ id }) => id), [runId])
    assert.equal((await rest<{ id: string }>(b, "GET", `/context/${finding.id}`, 200)).id, finding.id)
    await rest(c, "GET", `/agent-runs/${runId}/result`, 404)
    await rest(b, "POST", `/agent-runs/${runId}/cancel`, 403)
    await assert.rejects(fixture.asUser(bob, (tx) => tx.query("update agent_runs set status='cancelled'")), { code: "42501" })
  } finally {
    await Promise.all([client.close(), worker?.close(), resumed?.close()])
  }
})

test("failed callbacks persist errors, ambiguous launches reconcile and cancellation persists", async () => {
  const config = await agent()
  const input = request(config.id)
  const rejected = request(config.id)
  launchMode = "reject"
  try {
    const { runId } = await rest<{ runId: string }>(a, "POST", "/agent-runs", 202, { ...rejected, grant: await grant(rejected) })
    assert.match((await rest<{ error: string }>(a, "GET", `/agent-runs/${runId}/result`, 200)).error, /provider rejected/)
  } finally {
    launchMode = "normal"
  }
  launchMode = "ambiguous"
  const { runId } = await rest<{ runId: string }>(a, "POST", "/agent-runs", 202, { ...input, grant: await grant(input) })
  launchMode = "normal"
  assert.equal((await rest<{ status: string }>(a, "GET", `/agent-runs/${runId}`, 200)).status, "launching")
  observed.set(runId, "queued")
  assert.equal((await rest<{ status: string }>(a, "GET", `/agent-runs/${runId}`, 200)).status, "queued")
  const callback = runner(runId)
  await rest(callback, "POST", `/internal/agent-runs/${runId}/claim`, 200, { executionId: `mock:${runId}` })
  await rest(callback, "POST", `/internal/agent-runs/${runId}/finish`, 200, { status: "failed", error: "Runner timed out" })
  assert.equal((await rest<{ error: string }>(a, "GET", `/agent-runs/${runId}/result`, 200)).error, "Runner timed out")

  const cancelInput = request(config.id)
  const { runId: pending } = await rest<{ runId: string }>(a, "POST", "/agent-runs", 202, { ...cancelInput, grant: await grant(cancelInput) })
  const client = await connectMcp(fixture.url, a)
  try {
    assert.equal((await invoke<{ status: string }>(client, "cancel_agent_run", { runId: pending })).status, "cancelled")
    assert.equal((await invoke<{ status: string }>(client, "cancel_agent_run", { runId: pending })).status, "cancelled")
    await rest(runner(pending), "POST", `/internal/agent-runs/${pending}/claim`, 409, { executionId: `mock:${pending}` })
  } finally {
    await client.close()
  }
})
