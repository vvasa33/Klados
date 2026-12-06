import "reflect-metadata"
import assert from "node:assert/strict"
import { after, before, beforeEach, test } from "node:test"
import { issueRunToken } from "../src/auth/run-token"
import { getFakeWebProviderForTests } from "../src/web/web.module"
import { fixtures, workspace } from "./support/workspace"

const { alice, bob, lab, project } = fixtures
const a = { id: alice, token: "alice-token" }
const scope = { organizationId: lab, projectId: project }
const signingKey = "test-run-token-signing-key"

const rpcHeaders = {
  "Content-Type": "application/json",
  Accept: "application/json, text/event-stream",
}

const init = {
  jsonrpc: "2.0" as const,
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "web-test", version: "1.0.0" },
  },
}

let fixture: Awaited<ReturnType<typeof workspace>>

before(async () => {
  process.env.RUN_TOKEN_SIGNING_KEY = signingKey
  fixture = await workspace()
  await mcpPost(a.token, init)
})

after(async () => fixture?.close())

beforeEach(() => {
  const fake = getFakeWebProviderForTests()
  fake?.searches.splice(0)
  fake?.fetches.splice(0)
})

async function mcpPost(token: string, body: unknown, expected = 200) {
  const response = await fetch(`${fixture.url}/mcp`, {
    method: "POST",
    headers: { ...rpcHeaders, Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  })
  assert.equal(response.status, expected)
  const text = await response.text()
  return text ? JSON.parse(text) as Record<string, unknown> : {}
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

test("human web_search is audited and uses the fake provider", async () => {
  const query = `klados web test ${crypto.randomUUID()}`
  const result = await callTool(a.token, "web_search", { ...scope, query })
  const payload = JSON.parse(toolText(result)) as { hits: { url: string; title: string }[] }
  assert.equal(payload.hits[0]?.url, "https://example.com/article")
  const fake = getFakeWebProviderForTests()
  assert.equal(fake?.searches.length, 1)
  assert.equal(fake?.searches[0]?.query, query)

  const rows = await fixture.asUser(alice, async (tx) =>
    (await tx.query(
      `select kind, query from public.run_web_events where organization_id = $1 and query = $2`,
      [lab, query],
    )).rows as { kind: string; query: string }[],
  )
  assert.equal(rows.length, 1)
  assert.equal(rows[0]?.kind, "search")
})

test("run token without web capability is denied without provider calls", async () => {
  const token = issueRunToken({
    sub: bob, org: lab, project, run_id: "00000000-0000-4000-8000-000000000301",
    capabilities: ["context:read"],
  })
  const denied = await callTool(token, "web_fetch", {
    ...scope, url: "https://example.com/safe",
  })
  assert.equal(denied.isError, true)
  assert.match(toolText(denied), /web/)
  assert.equal(getFakeWebProviderForTests()?.fetches.length, 0)
})

test("run token with web capability fetches a public URL", async () => {
  const runId = "00000000-0000-4000-8000-000000000302"
  const token = issueRunToken({
    sub: bob, org: lab, project, run_id: runId,
    capabilities: ["web"],
  })
  const url = "https://example.com/public-doc"
  const result = await callTool(token, "web_fetch", { ...scope, url })
  const page = JSON.parse(toolText(result)) as { url: string; markdown: string }
  assert.equal(page.url, url)
  assert.ok(page.markdown.endsWith("\n[truncated]"))
  assert.equal(page.markdown.length, 100_000)
  assert.deepEqual(getFakeWebProviderForTests()?.fetches.map(({ url: fetched }) => fetched), [url])
})

test("SSRF-blocked URLs are audited and never reach the provider", async () => {
  const token = issueRunToken({
    sub: bob, org: lab, project, run_id: "00000000-0000-4000-8000-000000000303",
    capabilities: ["web"],
  })
  const blocked = [
    "http://169.254.169.254/",
    "http://localhost/x",
    "http://10.0.0.1/",
  ]
  for (const [index, url] of blocked.entries()) {
    const denied = await callTool(token, "web_fetch", { ...scope, url }, 10 + index)
    assert.equal(denied.isError, true)
    assert.match(toolText(denied), /non-public|not valid|Only http/i)
  }
  assert.equal(getFakeWebProviderForTests()?.fetches.length, 0)
  const count = await fixture.asUser(bob, async (tx) => {
    const rows = (await tx.query(
      `select count(*)::int as count from public.run_web_events
       where organization_id = $1 and run_id = $2 and kind = 'fetch'`,
      [lab, "00000000-0000-4000-8000-000000000303"],
    )).rows as { count: number }[]
    return rows[0]?.count ?? 0
  })
  assert.equal(count, blocked.length)
})

test("run quota rejects the 21st provider call", async () => {
  const runId = "00000000-0000-4000-8000-000000000304"
  const token = issueRunToken({
    sub: bob, org: lab, project, run_id: runId,
    capabilities: ["web"],
  })
  for (let index = 0; index < 20; index += 1) {
    const ok = await callTool(token, "web_search", { ...scope, query: `quota ${index}` }, 100 + index)
    assert.notEqual(ok.isError, true)
  }
  const denied = await callTool(token, "web_search", { ...scope, query: "quota overflow" }, 200)
  assert.equal(denied.isError, true)
  assert.match(toolText(denied), /quota/i)
  assert.equal(getFakeWebProviderForTests()?.searches.length, 20)
})

test("web_search rejects queries longer than 400 characters", async () => {
  const denied = await callTool(a.token, "web_search", {
    ...scope, query: "a".repeat(401),
  })
  assert.equal(denied.isError, true)
  assert.equal(getFakeWebProviderForTests()?.searches.length, 0)
})