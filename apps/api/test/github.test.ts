import assert from "node:assert/strict"
import { createHmac, randomUUID } from "node:crypto"
import { gzipSync } from "node:zlib"
import { test } from "node:test"
import { connectMcp, deny, invoke } from "./support/mcp"
import { fixtures, workspace } from "./support/workspace"

test("GitHub signed delivery, coalesced snapshots, employee lookup and revocation", async (t) => {
  const launches: { runId: string; credential: string }[] = []
  const app = await workspace({
    async start(input) { if (input.credential.startsWith("gg1.")) launches.push(input); return {} },
    async status() { return null },
    async cancel() {},
  }, "owner")
  t.after(app.close)
  const secret = "local-only-webhook-fixture"
  process.env.GITHUB_WEBHOOK_SECRET = secret
  process.env.GITHUB_INSTALLATIONS = JSON.stringify({ 42: fixtures.lab })
  const scope = { organizationId: fixtures.lab, projectId: fixtures.project }
  const remote = { id: 88, full_name: "example/klados", default_branch: "main", html_url: "https://github.com/example/klados" }
  const first = "a".repeat(40)
  const second = "b".repeat(40)
  const third = "c".repeat(40)
  let head = first
  app.github.token = async () => "test-repository-token"
  app.github.repository = async () => remote
  app.github.head = async () => head
  app.github.list = async () => ({ repositories: [remote] })
  const request = (path: string, body: unknown, token?: string) => fetch(app.url + path, {
    method: "POST", headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
    body: JSON.stringify(body),
  })
  const delivery = (event: string, extra: object, key = randomUUID(), valid = true) => {
    const data = JSON.stringify({ installation: { id: 42 }, repository: remote, sender: { id: 22, login: "developer" }, ...extra })
    const digest = createHmac("sha256", valid ? secret : "wrong").update(data).digest("hex")
    return fetch(app.url + "/github/webhook", {
      method: "POST", headers: { "Content-Type": "application/json", "X-GitHub-Event": event, "X-GitHub-Delivery": key,
        "X-Hub-Signature-256": `sha256=${digest}` }, body: data,
    })
  }
  process.env.GITHUB_APP_SLUG = "klados-dev"
  const setup = await request("/github/setup", scope, "alice-token")
  assert.equal(setup.status, 201)
  assert.deepEqual(await setup.json(), { installationIds: [42], installEnabled: true, graphEnabled: true })
  assert.equal((await request("/github/setup", scope, "bob-token")).status, 403)
  const otherSetup = await request("/github/setup", { organizationId: fixtures.other, projectId: fixtures.otherProject }, "carol-token")
  assert.notEqual(otherSetup.status, 500)
  if (otherSetup.ok) assert.deepEqual((await otherSetup.json()).installationIds, [])
  const state = randomUUID()
  assert.equal((await request("/github/install", { ...scope, state }, "bob-token")).status, 403)
  const install = await request("/github/install", { ...scope, state }, "alice-token")
  assert.equal(install.status, 201)
  assert.equal((await install.json()).url, `https://github.com/apps/klados-dev/installations/new?state=${state}`)
  const available = await request("/github/available", { ...scope, installationId: 42 }, "alice-token")
  assert.equal(available.status, 201, await available.clone().text())
  assert.deepEqual((await available.json()).repositories, [remote])
  const connection = { ...scope, installationId: 42, githubRepositoryId: 88 }
  assert.equal((await request("/github/connect", connection, "bob-token")).status, 403)
  assert.equal((await request("/github/connect", { ...connection, organizationId: fixtures.other, projectId: fixtures.otherProject }, "carol-token")).status, 403)
  const connected = await request("/github/connect", connection, "alice-token")
  assert.equal(connected.status, 201, await connected.clone().text())
  const repositoryId: string = (await connected.json()).id
  const lookup = { ...scope, repositoryId }
  const colleague = await connectMcp(app.url, { id: fixtures.bob, token: "bob-token" })
  const owner = await connectMcp(app.url, { id: fixtures.alice, token: "alice-token" })
  const outsider = await connectMcp(app.url, { id: fixtures.carol, token: "carol-token" })
  t.after(() => Promise.all([colleague.close(), owner.close(), outsider.close()]))
  assert.equal((await invoke<{ items: unknown[] }>(colleague, "list_github_repositories", scope)).items.length, 1)
  await deny(outsider, "get_github_repository", lookup, 404)
  await deny(colleague, "refresh_github_graph", lookup, 403)
  assert.deepEqual(await invoke(owner, "refresh_github_graph", lookup), { revision: first })
  assert.equal(launches.length, 1)
  const claim = (index: number) => {
    const { credential, runId } = launches[index]!
    return request(`/internal/github-refresh/${runId}/claim`, {}, credential)
  }
  const finish = (index: number) => {
    const { credential, runId } = launches[index]!
    const graph = { nodes: [{ id: "auth", label: "Auth", source_file: "src/auth.ts" }], links: [] }
    return request(`/internal/github-refresh/${runId}/finish`,
      { graphGzipBase64: gzipSync(JSON.stringify(graph)).toString("base64") }, credential)
  }
  const claimed = await claim(0)
  assert.equal(claimed.status, 201, await claimed.clone().text())
  assert.equal((await claimed.json()).revision, first)
  const issue = { action: "opened", issue: { title: "Auth requirement", body: "Use SSO", html_url: remote.html_url + "/issues/1",
    created_at: "2026-12-05T01:00:00Z" } }
  const key = randomUUID()
  assert.equal((await delivery("issues", issue, key, false)).status, 401)
  const posted = await delivery("issues", issue, key)
  assert.equal(posted.status, 200, await posted.clone().text())
  assert.equal((await delivery("issues", issue, key)).status, 200)
  const events = await invoke<{ items: { id: string }[] }>(colleague, "list_github_events", { ...lookup, event: "issues" })
  assert.equal(events.items.length, 1)
  const context = await invoke<{ content: string; source: { github: { author: { login: string } } } }>(
    colleague, "get_context", { contextId: events.items[0]!.id })
  assert.equal(context.content, "Use SSO")
  assert.equal(context.source.github.author.login, "developer")
  await deny(outsider, "get_context", { contextId: events.items[0]!.id }, 404)

  for (const revision of [second, third]) {
    head = revision
    const response = await delivery("push", { ref: "refs/heads/main", after: revision })
    assert.equal(response.status, 200, await response.clone().text())
  }
  assert.equal(launches.length, 1)
  const complete = await finish(0)
  assert.equal(complete.status, 201, await complete.clone().text())
  assert.equal(launches.length, 2)
  assert.equal((await (await claim(1)).json()).revision, third)
  assert.equal((await finish(1)).status, 201)
  assert.equal((await finish(1)).status, 201)
  const query = { ...scope, repository: remote.full_name, q: "Auth" }
  assert.equal((await invoke<{ stale: boolean }>(colleague, "search_structural_context", { ...query, sourceRevision: third })).stale, false)
  assert.equal((await invoke<{ snapshot_revision: string }>(colleague, "get_github_repository", lookup)).snapshot_revision, third)
  head = first // A force push can make a previously imported revision current again.
  assert.equal((await delivery("push", { ref: "refs/heads/main", after: first })).status, 200)
  assert.equal((await finish(2)).status, 201)
  const pinned = await invoke<{ stale: boolean; snapshot: { id: string } }>(colleague, "search_structural_context", { ...query, sourceRevision: first })
  assert.equal(pinned.stale, false)
  assert.equal((await request("/github/disconnect", lookup, "bob-token")).status, 403)
  assert.equal((await request("/github/disconnect", { ...lookup, repositoryId: randomUUID() }, "alice-token")).status, 404)
  assert.equal((await request("/github/disconnect", lookup, "alice-token")).status, 201)
  await deny(colleague, "get_github_repository", lookup, 404)
  const historical = await invoke<{ snapshot: { revision: string } }>(colleague, "get_structural_entity", {
    ...scope, repository: remote.full_name, graphId: pinned.snapshot.id, entityId: "auth",
  })
  assert.equal(historical.snapshot.revision, first)
  assert.equal((await request("/github/connect", connection, "alice-token")).status, 201)
  assert.equal((await delivery("installation_repositories", { action: "removed", repositories_removed: [{ id: remote.id }] })).status, 200)
  await deny(colleague, "get_github_repository", lookup, 404)
  assert.equal((await claim(1)).status, 404)
  assert.equal((await delivery("issues", issue)).status, 200)
  await app.asUser(fixtures.bob, async (db) => {
    assert.equal((await db.query("select id from github_repositories")).rows.length, 0)
    assert.equal((await db.query("select id from context where source->'github'->>'event' = 'issues'")).rows.length, 1)
  })
  await app.asUser(fixtures.carol, async (db) => {
    assert.equal((await db.query("select id from github_repositories")).rows.length, 0)
  })
})
