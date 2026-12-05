import "reflect-metadata"
import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { apiClient } from "./support/coordination"
import { connectMcp, deny, invoke, mcpCoordination, toolNames } from "./support/mcp"
import { fixtures, workspace } from "./support/workspace"

const { alice, bob, carol, lab, project, secondProject, other, otherProject } = fixtures
const a = { id: alice, token: "alice-token" }
const b = { id: bob, token: "bob-token" }
const c = { id: carol, token: "carol-token" }
const scope = { organizationId: lab, projectId: project }

let fixture: Awaited<ReturnType<typeof workspace>>
before(async () => { fixture = await workspace() })
after(async () => fixture?.close())

test("three independent SDK clients coordinate through context, task and agent tools and explicit REST decisions", async () => {
  await mcpCoordination(fixture.url, { a, b, c, ...scope })
})

test("MCP protects every request and rejects invalid origins, methods and oversized payloads", async () => {
  const base = `${fixture.url}/mcp`
  const init = { jsonrpc: "2.0", id: 1, method: "initialize", params: {
    protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "transport-test", version: "1.0.0" },
  } }
  const headers = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }
  async function send(expected: number, options: RequestInit) {
    const response = await fetch(base, options)
    assert.equal(response.status, expected)
    assert.equal(response.headers.get("mcp-session-id"), null)
    return response
  }

  const missing = await send(401, { method: "POST", headers, body: JSON.stringify(init) })
  assert.match(missing.headers.get("www-authenticate") ?? "", /^Bearer/)
  await missing.text()
  const unknown = await send(401, {
    method: "POST", headers: { ...headers, Authorization: "Bearer forged" }, body: JSON.stringify(init),
  })
  assert.match(unknown.headers.get("www-authenticate") ?? "", /invalid_token/)
  await unknown.text()
  const expired = await send(401, {
    method: "POST", headers: { ...headers, Authorization: "Bearer expired-token" }, body: JSON.stringify(init),
  })
  await expired.text()

  const auth = { ...headers, Authorization: `Bearer ${a.token}` }
  for (const [expected, options] of [
    [403, { method: "POST", headers: { ...auth, Origin: "https://foreign.invalid" }, body: JSON.stringify(init) }],
    [403, { method: "POST", headers: { ...headers, Origin: "https://foreign.invalid" }, body: JSON.stringify(init) }],
    [415, { method: "POST", headers: { ...auth, "Content-Type": "text/plain" }, body: JSON.stringify(init) }],
    [400, { method: "POST", headers: auth, body: JSON.stringify([init, init]) }],
    [400, { method: "POST", headers: auth, body: "{oops" }],
    [413, { method: "POST", headers: auth, body: JSON.stringify({ oversized: "x".repeat(110000) }) }],
    [405, { method: "GET", headers: auth }],
    [405, { method: "DELETE", headers: auth }],
    [406, { method: "POST", headers: { ...auth, Accept: "application/json" }, body: JSON.stringify(init) }],
  ] as const) {
    await (await send(expected, options)).text()
  }
  const ready = await send(200, { method: "POST", headers: auth, body: JSON.stringify(init) })
  assert.equal(ready.headers.get("cache-control"), "no-store")
  assert.equal((await ready.json()).result.serverInfo.name, "klados")

  // Send the same JSON-RPC ID concurrently with two different identities, without
  // session IDs or an initialize request for either of these calls.
  const foreign = await apiClient(fixture.url)<{ id: string }>(c, "POST", "/context", 201, {
    organizationId: other, projectId: otherProject, type: "decision", title: "Private", content: "Foreign.",
  })
  const rpc = JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/call", params: {
    name: "get_context", arguments: { contextId: foreign.id },
  } })
  const [own, denied] = await Promise.all([c, a].map(async ({ token }) =>
    (await send(200, { method: "POST", headers: { ...headers, Authorization: `Bearer ${token}` }, body: rpc })).json(),
  ))
  assert.equal(own.result.structuredContent.data.id, foreign.id)
  assert.equal(denied.result.structuredContent.error.status, 404)

  const tools = await send(200, {
    method: "POST", headers: auth, body: JSON.stringify({ jsonrpc: "2.0", id: 8, method: "tools/list" }),
  })
  assert.deepEqual((await tools.json()).result.tools.map(({ name }: { name: string }) => name).sort(), toolNames)
})

test("MCP validates tool input and preserves project and lifecycle constraints", async () => {
  const client = await connectMcp(fixture.url, a)
  const call = apiClient(fixture.url)
  try {
    const task = await call<{ id: string }>(a, "POST", "/tasks", 201, {
      ...scope, title: "Validation", description: "Review the project", acceptanceCriteria: "Review recorded", assignedUserId: bob,
    })
    const context = await call<{ id: string }>(a, "POST", "/context", 201, {
      ...scope, projectId: secondProject, type: "decision", title: "Other project", content: "No association",
    })
    await deny(client, "link_task_context", { taskId: task.id, contextId: context.id }, 400)
    await deny(client, "get_task", { taskId: "not-a-uuid" })
    await deny(client, "search_context", { ...scope, limit: 6 })
    await deny(client, "list_tasks", { ...scope, offset: "0" })
    await deny(client, "publish_context", {
      ...scope, type: "finding", title: "Too large", content: "x".repeat(20001),
    })
    await deny(client, "submit_task_result", { taskId: task.id, result: "No approval" }, 409)
    for (const name of ["approve_task", "dismiss_task", "complete_task", "run_agent"]) {
      await deny(client, name, { taskId: task.id })
    }
    assert.equal((await invoke<{ status: string }>(client, "get_task", { taskId: task.id })).status, "proposed")
  } finally {
    await client.close()
  }
})
