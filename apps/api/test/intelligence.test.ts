import assert from "node:assert/strict"
import { createHmac, randomBytes } from "node:crypto"
import { test } from "node:test"
import { connectMcp, deny, invoke } from "./support/mcp"
import { fixtures, workspace } from "./support/workspace"

test("Slack OAuth, signed channel events, bounded batch and evidence-linked proposals", async (t) => {
  const launches: { runId: string; credential: string }[] = []
  const app = await workspace({
    async start(input) { launches.push(input); return {} },
    async status() { return null },
    async cancel() {},
  }, "owner")
  t.after(app.close)
  const secret = "test-slack-signing"
  Object.assign(process.env, {
    INGESTION_CRON_SECRET: randomBytes(32).toString("hex"),
    WEB_ORIGIN: "http://localhost:3000,https://dashboard.example.com",
    SLACK_SIGNING_SECRET: secret, SLACK_APP_ID: "A123", SLACK_CLIENT_ID: "test-app",
    SLACK_REDIRECT_URI: app.url + "/slack/oauth/callback", SLACK_TOKEN_KEY: randomBytes(32).toString("base64"),
  })
  const notifications: Array<{ channel: string; thread: string; text: string; reviewUrl: string }> = []
  app.slack.notifyTask = async (channel, thread, text, reviewUrl) => { notifications.push({ channel, thread, text, reviewUrl }) }
  app.slack.exchange = async () => ({ team: { id: "T123" }, token_type: "bot", access_token: "test-token", bot_user_id: "U987" })
  app.slack.channel = async () => ({ channel: { is_channel: true, is_member: true } })
  const scope = { organizationId: fixtures.lab, projectId: fixtures.project }
  const posts = (path: string, body: object, token = "alice-token") => fetch(app.url + path, {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(body),
  })
  const postOK = async (path: string, body: object) => {
    const response = await posts(path, body)
    assert.equal(response.status, 201, await response.clone().text())
    return response.json()
  }
  const { url } = await postOK("/slack/authorize", { organizationId: scope.organizationId })
  const callback = new URL(app.url + "/slack/oauth/callback")
  callback.searchParams.set("state", new URL(url).searchParams.get("state")!)
  callback.searchParams.set("code", "test-code")
  async function outcome(url: URL) {
    const response = await fetch(url, { redirect: "manual" })
    assert.equal(response.status, 303)
    const target = new URL(response.headers.get("location")!)
    assert.equal(target.origin, "https://dashboard.example.com")
    assert.equal(target.pathname, "/integrations")
    assert.equal(target.hash, "#slack")
    assert.equal(target.searchParams.has("code"), false)
    return target.searchParams.get("slack")
  }
  assert.equal(await outcome(callback), "connected")
  assert.equal(await outcome(callback), "failed")
  const declined = new URL(callback)
  declined.search = "?error=access_denied"
  assert.equal(await outcome(declined), "cancelled")
  assert.equal((await posts("/slack/connect", { ...scope, channel: "C123" }, "bob-token")).status, 403)
  await postOK("/slack/connect", { ...scope, channel: "C123" })
  assert.equal((await posts("/slack/task-notifications", { organizationId: scope.organizationId, enabled: true }, "bob-token")).status, 403)
  await postOK("/slack/task-notifications", { organizationId: scope.organizationId, enabled: true })
  await postOK("/slack/map-user", { organizationId: scope.organizationId, slackUserId: "U123", userId: fixtures.bob })
  const send = (eventId: string, event: object, options?: { stale?: boolean; invalid?: boolean }) => {
    const json = JSON.stringify({ type: "event_callback", api_app_id: "A123", team_id: "T123", event_id: eventId, event })
    const ts = String(Math.floor(Date.now() / 1000) - (options?.stale ? 400 : 0))
    const signature = createHmac("sha256", options?.invalid ? "invalid" : secret).update(`v0:${ts}:${json}`).digest("hex")
    return fetch(app.url + "/slack/events", { method: "POST", body: json, headers: {
      "Content-Type": "application/json", "X-Slack-Request-Timestamp": ts, "X-Slack-Signature": `v0=${signature}`,
    } })
  }
  const message = { type: "message", channel: "C123", user: "U123", channel_type: "channel", ts: "1796410000.000001" }
  const decision = "We decided to require SSO for all dashboard accounts."
  const blocker = "The identity provider has no staging environment."
  const action = "Add a staging authentication adapter before rollout."
  assert.equal((await send("EvBad", { ...message, text: decision }, { invalid: true })).status, 401)
  assert.equal((await send("EvOld", { ...message, text: decision }, { stale: true })).status, 401)
  assert.equal((await send("EvUnauth", { ...message, channel: "C444", text: decision })).status, 200)
  assert.equal((await send("EvDirect", { ...message, channel_type: "im", text: decision })).status, 200)
  assert.equal(launches.length, 0)
  for (const [eventId, text] of [["EvOne", decision], ["EvTwo", blocker], ["EvThree", action], ["EvThree", action]] as const) {
    const response = await send(eventId, { ...message, text })
    assert.equal(response.status, 200, await response.clone().text())
  }
  assert.equal(launches.length, 1)
  const { runId, credential } = launches[0]!
  const job = (action: string, body: object) => posts(`/internal/intelligence/${runId}/${action}`, body, credential)
  const claim = await job("claim", {})
  assert.equal(claim.status, 201, await claim.clone().text())
  assert.equal((await claim.json()).messages.length, 3)
  assert.equal((await (await job("claim", {})).json()).messages.length, 0)
  const findings = [
    { kind: "decision", title: "Require dashboard SSO", summary: decision, confidence: 0.96, evidence: [{ eventId: "EvOne", quote: decision }] },
    { kind: "blocker", title: "Missing staging identity provider", summary: blocker, confidence: 0.94, evidence: [{ eventId: "EvTwo", quote: blocker }] },
    { kind: "action", title: "Add staging adapter", summary: action, confidence: 0.98, evidence: [{ eventId: "EvThree", quote: action }],
      task: { title: "Add staging authentication adapter", description: action, acceptanceCriteria: "Verify staged SSO." } },
  ]
  assert.equal((await job("finish", { findings: [{ ...findings[0], confidence: 2 }] })).status, 400)
  assert.equal((await job("finish", { findings: [{ ...findings[0], evidence: [{ eventId: "EvOne", quote: "invented" }] }] })).status, 403)
  const finished = await job("finish", { findings: [
    { ...findings[0], title: "x".repeat(4001) },
    { ...findings[0], evidence: [{ eventId: "EvOne", quote: "invented" }] },
    { ...findings[0], task: null, evidence: [{ eventId: "EvOne", quote: decision.toUpperCase().replaceAll(" ", "  ") }] },
    ...findings.slice(1),
  ] })
  assert.equal(finished.status, 201, await finished.clone().text())
  assert.equal((await job("finish", { findings })).status, 201)
  const owner = await connectMcp(app.url, { id: fixtures.alice, token: "alice-token" })
  const colleague = await connectMcp(app.url, { id: fixtures.bob, token: "bob-token" })
  const outsider = await connectMcp(app.url, { id: fixtures.carol, token: "carol-token" })
  t.after(() => Promise.all([owner.close(), colleague.close(), outsider.close()]))
  for (const client of [owner, colleague]) {
    const context = await invoke<{ items: { source: { intelligence: { evidence: { authorUserId: string }[] } } }[] }>(
      client, "search_context", scope)
    assert.equal(context.items.length, 3)
    assert.equal(context.items[0]?.source.intelligence.evidence[0]?.authorUserId, fixtures.bob)
    const tasks = await invoke<{ items: { id: string; title: string; status: string; assigned_user_id: null }[] }>(client, "list_tasks", scope)
    assert.equal(tasks.items.length, 2)
    const task = tasks.items.find(({ title }) => title === "Add staging authentication adapter")!
    assert.equal(task.status, "proposed")
    assert.equal(task.assigned_user_id, null)
    const start = await client.callTool({ name: "start_task", arguments: { taskId: task.id } })
    assert.equal(start.isError, true)
  }
  await deny(outsider, "search_context", scope, 404)
  await app.asUser(fixtures.alice, async (tx) => {
    await tx.exec("reset role")
    await tx.query(`insert into public.ingestion_batches(id, organization_id, project_id, finished)
      select gen_random_uuid(), $1, $2, true from generate_series(1,11)`, [scope.organizationId, scope.projectId])
  })
  await app.asUser(fixtures.alice, async (tx) => {
    await tx.exec("reset role")
    await tx.query(`insert into public.ingestion_events
      (source,external_id,organization_id,project_id,stream,actor,occurred_at,source_url,body,available_at)
      values ('slack','EvQueued',$1,$2,'T123:C123:channel',$3,now(),'https://app.slack.com/archives/C123','Synthetic queued action',now()+interval '1 minute')`,
      [scope.organizationId, scope.projectId, fixtures.alice])
  })
  const sweep = (authorized: boolean) => fetch(app.url + "/internal/intelligence/drain", {
    method: "POST", headers: authorized ? { Authorization: "Bearer " + process.env.INGESTION_CRON_SECRET } : {},
  })
  assert.equal(notifications.length, 0)
  assert.equal((await sweep(false)).status, 401)
  const beforeReady = await sweep(true)
  assert.equal(beforeReady.status, 200, await beforeReady.clone().text())
  assert.deepEqual(await beforeReady.json(), { eligible: 0, failed: 0 })
  assert.equal(launches.length, 1)
  assert.equal(notifications.length, 1)
  assert.equal(notifications[0]?.channel, "C123")
  assert.equal(notifications[0]?.thread, message.ts)
  assert.match(notifications[0]?.reviewUrl ?? "", /https:\/\/dashboard\.example\.com\/tasks\/[0-9a-f-]{36}/)
  await app.asUser(fixtures.alice, async (tx) => {
    await tx.exec("reset role")
    await tx.exec("update public.ingestion_events set available_at = now() where external_id = 'EvQueued'")
  })
  assert.deepEqual(await (await sweep(true)).json(), { eligible: 1, failed: 0 })
  assert.equal(launches.length, 2)
  assert.equal(notifications.length, 1)
  const retry = launches[1]!
  const recovered = await fetch(app.url + "/internal/intelligence/" + retry.runId + "/claim", {
    method: "POST", headers: { Authorization: "Bearer " + retry.credential },
  })
  assert.equal(recovered.status, 201)
  assert.deepEqual((await recovered.json()).messages.map(({ eventId }: { eventId: string }) => eventId), ["EvQueued"])
  assert.deepEqual(await (await sweep(true)).json(), { eligible: 0, failed: 0 })
  await postOK("/slack/disconnect", { ...scope, channel: "C123" })
  assert.equal((await send("EvAfter", { ...message, text: action })).status, 200)
  assert.equal(launches.length, 2)
})
