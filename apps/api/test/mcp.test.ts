import "reflect-metadata"
import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { issueRunToken } from "../src/auth/run-token"
import { apiClient } from "./support/coordination"
import { fixtures, workspace } from "./support/workspace"

const { alice, bob, lab, project, secondProject } = fixtures
const a = { id: alice, token: "alice-token" }
const b = { id: bob, token: "bob-token" }
const scope = { organizationId: lab, projectId: project }
const signingKey = "test-run-token-signing-key"

const init = {
  jsonrpc: "2.0" as const,
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "mcp-test", version: "1.0.0" },
  },
}

let fixture: Awaited<ReturnType<typeof workspace>>
const rpcHeaders = {
  "Content-Type": "application/json",
  Accept: "application/json, text/event-stream",
}

before(async () => {
  process.env.RUN_TOKEN_SIGNING_KEY = signingKey
  fixture = await workspace()
})

after(async () => fixture?.close())

async function mcpPost(token: string | undefined, body: unknown, expected = 200) {
  const headers = new Headers(rpcHeaders)
  if (token) headers.set("Authorization", `Bearer ${token}`)
  const response = await fetch(`${fixture.url}/mcp`, {
    method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(15000),
  })
  assert.equal(response.status, expected)
  const text = await response.text()
  return text ? JSON.parse(text) as Record<string, unknown> : {}
}

async function initialize(token: string) {
  return mcpPost(token, init)
}

async function callTool(token: string, name: string, args: Record<string, unknown>, id = 2) {
  const message = await mcpPost(token, {
    jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args },
  })
  return message.result as { isError?: boolean; content: { type: string; text: string }[] }
}

function toolText(result: { isError?: boolean; content: { type: string; text: string }[] }) {
  assert.equal(result.content[0]?.type, "text")
  return result.content[0]?.text ?? ""
}

test("MCP rejects missing and invalid bearer tokens", async () => {
  await mcpPost(undefined, init, 401)
  await mcpPost("not-a-valid-token", init, 401)
  const forged = issueRunToken({
    sub: alice, org: lab, project, run_id: "00000000-0000-4000-8000-000000000201",
    capabilities: ["context:read"],
  }, "wrong-signing-key")
  await mcpPost(forged, init, 401)
})

test("a human token lists tools and publishes then searches context", async () => {
  const ready = await initialize(a.token)
  assert.equal((ready.result as { serverInfo: { name: string } }).serverInfo.name, "klados")
  const tools = await mcpPost(a.token, { jsonrpc: "2.0", id: 3, method: "tools/list" })
  const names = ((tools.result as { tools: { name: string }[] }).tools).map(({ name }) => name).sort()
  assert.deepEqual(names, [
    "context_get", "context_publish", "context_search", "run_spawn", "task_propose", "task_submit_result",
    "web_fetch", "web_search",
  ])

  const title = `MCP context ${crypto.randomUUID()}`
  const published = await callTool(a.token, "context_publish", {
    ...scope, type: "finding", title, content: "Published through MCP.",
  })
  const created = JSON.parse(toolText(published)) as { id: string; title: string }
  assert.equal(created.title, title)

  const listed = await callTool(a.token, "context_search", { ...scope, q: title })
  const page = JSON.parse(toolText(listed)) as { items: { id: string }[] }
  assert.deepEqual(page.items.map(({ id }) => id), [created.id])
})

test("run token capability and scope enforcement", async () => {
  const readToken = issueRunToken({
    sub: bob, org: lab, project, run_id: "00000000-0000-4000-8000-000000000202",
    capabilities: ["context:read"],
  })
  const search = await callTool(readToken, "context_search", { ...scope, limit: 5 })
  assert.ok(JSON.parse(toolText(search)))

  const deniedWrite = await callTool(readToken, "context_publish", {
    ...scope, type: "finding", title: "Denied", content: "Should not publish.",
  })
  assert.equal(deniedWrite.isError, true)
  assert.match(toolText(deniedWrite), /context:write/)

  const deniedPropose = await callTool(readToken, "task_propose", {
    ...scope, title: "Denied", description: "No propose", acceptanceCriteria: "N/A",
  })
  assert.equal(deniedPropose.isError, true)
  assert.match(toolText(deniedPropose), /cannot propose tasks/i)

  const foreignProject = await callTool(readToken, "context_search", {
    organizationId: lab, projectId: secondProject, limit: 5,
  })
  assert.equal(foreignProject.isError, true)
  assert.match(toolText(foreignProject), /outside this run/i)
})

test("task_submit_result requires the assignee run token", async () => {
  const call = apiClient(fixture.url)
  const task = await call<{ id: string }>(a, "POST", "/tasks", 201, {
    ...scope, title: "MCP result task", description: "Submit via run token",
    acceptanceCriteria: "Result recorded.", assignedUserId: bob,
  })
  await call(b, "POST", `/tasks/${task.id}/approve`, 200)
  await call(b, "POST", `/tasks/${task.id}/start`, 200)

  const assigneeToken = issueRunToken({
    sub: bob, org: lab, project, run_id: "00000000-0000-4000-8000-000000000203",
    capabilities: ["task:result"],
  })
  const otherToken = issueRunToken({
    sub: alice, org: lab, project, run_id: "00000000-0000-4000-8000-000000000204",
    capabilities: ["task:result"],
  })

  const denied = await callTool(otherToken, "task_submit_result", {
    taskId: task.id, result: "Wrong assignee.",
  })
  assert.equal(denied.isError, true)
  assert.match(toolText(denied), /assignee/i)

  const success = await callTool(assigneeToken, "task_submit_result", {
    taskId: task.id, result: "Completed in the sandbox.",
  })
  const submitted = JSON.parse(toolText(success)) as { status: string; result: string }
  assert.equal(submitted.status, "in_review")
  assert.equal(submitted.result, "Completed in the sandbox.")
})

test("task_propose rejects repository budgets", async () => {
  const denied = await callTool(a.token, "task_propose", {
    ...scope,
    title: "Budgeted task",
    description: "Should fail",
    acceptanceCriteria: "Rejected",
    budget: { wallClockSeconds: 600 },
  })
  assert.equal(denied.isError, true)
  assert.match(toolText(denied), /not persisted until the runs migration/i)
})