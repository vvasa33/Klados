import "reflect-metadata"
import assert from "node:assert/strict"
import { createHmac, randomBytes, randomUUID } from "node:crypto"
import { test } from "node:test"
import { apiClient } from "./support/coordination"
import { connectMcp, deny, invoke } from "./support/mcp"
import { fixtures, workspace } from "./support/workspace"

const { alice, bob, carol, lab, project, secondProject, otherProject } = fixtures
const a = { id: alice, token: "alice-token" }
const b = { id: bob, token: "bob-token" }
const c = { id: carol, token: "carol-token" }
const scope = { organizationId: lab }

test("private profiles are workspace-bound and routing exposes only ranked names and workloads", async (t) => {
  const fixture = await workspace()
  t.after(() => fixture.close())
  const api = apiClient(fixture.url)
  const [owner, dev, outsider] = await Promise.all([connectMcp(fixture.url, a), connectMcp(fixture.url, b), connectMcp(fixture.url, c)])
  t.after(async () => { await Promise.all([owner, dev, outsider].map((client) => client.close())) })
  const remember = (fact: object) => invoke<{ factId: string }>(dev, "remember_developer_profile_fact", { ...scope, fact })
  const detail = await remember({ kind: "detail", value: "concise" })
  assert.deepEqual(await remember({ kind: "detail", value: "detailed" }), detail)
  const area = await remember({ kind: "work_area", value: "Access tokens", projectId: project })
  await deny(dev, "remember_developer_profile_fact", { ...scope, fact: { kind: "work_area", value: "Access tokens", projectId: otherProject } }, 400)
  await deny(outsider, "get_my_developer_profile", scope, 404)
  assert.deepEqual(await invoke(owner, "get_my_developer_profile", scope), { routingEnabled: false, facts: [] })
  assert.deepEqual(await fixture.asUser(alice, async (tx) => (await tx.query("select id from developer_profile_facts where user_id = $1", [bob])).rows), [])
  assert.deepEqual(await invoke(owner, "forget_developer_profile_fact", { ...scope, factId: area.factId }), { factId: null })
  const taskInput = { ...scope, projectId: project, title: "Rotate access-tokens", description: "Rotate credentials", acceptanceCriteria: "Tokens revoked" }
  const task = await api<{ id: string }>(a, "POST", "/tasks", 201, taskInput)
  const path = `/tasks/${task.id}/assignee-recommendations`
  assert.deepEqual(await api(a, "GET", path, 200), { items: [] })
  await invoke(dev, "set_developer_profile_routing", { ...scope, enabled: true })
  const expected = { items: [{ userId: bob, displayName: null, activeTaskCount: 0 }] }
  assert.deepEqual(await api(a, "GET", path, 200), expected)
  assert.deepEqual(await invoke(owner, "recommend_task_assignees", { taskId: task.id }), expected)
  await api(b, "GET", path, 403)
  await api(c, "GET", path, 404)
  const elsewhere = await api<{ id: string }>(a, "POST", "/tasks", 201, { ...taskInput, projectId: secondProject })
  assert.deepEqual(await invoke(owner, "recommend_task_assignees", { taskId: elsewhere.id }), { items: [] })
  await invoke(owner, "remember_developer_profile_fact", { ...scope, fact: { kind: "work_area", value: "Access tokens" } })
  await invoke(owner, "set_developer_profile_routing", { ...scope, enabled: true })
  const ranked = () => api<{ items: { userId: string; activeTaskCount: number }[] }>(a, "GET", path, 200)
  assert.deepEqual((await ranked()).items.map(({ userId }) => userId), [alice, bob])
  const active = await api<{ id: string }>(a, "POST", "/tasks", 201, { ...taskInput, projectId: secondProject, assignedUserId: alice })
  await api(a, "POST", `/tasks/${active.id}/approve`, 200)
  assert.deepEqual((await ranked()).items.map(({ userId, activeTaskCount }) => [userId, activeTaskCount]), [[bob, 0], [alice, 1]])
  await invoke(owner, "set_developer_profile_routing", { ...scope, enabled: false })
  assert.equal((await api<{ assigned_user_id: string | null }>(a, "GET", `/tasks/${task.id}`, 200)).assigned_user_id, null)
  await invoke(dev, "reset_developer_profile", scope)
  assert.deepEqual(await api(a, "GET", path, 200), { items: [] })
  assert.deepEqual(await invoke(dev, "get_my_developer_profile", scope), { routingEnabled: false, facts: [] })
})

test("only opted-in attributable activity creates owner-reviewable profile suggestions", async (t) => {
  const launches: { runId: string; credential: string }[] = []
  const app = await workspace({
    async start(input) { if (input.credential.startsWith("kp1.")) launches.push(input); return { executionId: input.runId } },
    async status() { return null },
    async cancel() {},
  }, "owner")
  t.after(app.close)
  const [owner, dev] = await Promise.all([connectMcp(app.url, a), connectMcp(app.url, b)])
  t.after(() => Promise.all([owner.close(), dev.close()]))
  const api = apiClient(app.url)
  const projectScope = { ...scope, projectId: project }
  const githubSecret = "profile-learning-github-test"
  const slackSecret = "profile-learning-slack-test"
  Object.assign(process.env, {
    GITHUB_WEBHOOK_SECRET: githubSecret, GITHUB_INSTALLATIONS: JSON.stringify({ 42: lab }),
    SLACK_SIGNING_SECRET: slackSecret, SLACK_APP_ID: "A123", SLACK_CLIENT_ID: "test-app",
    SLACK_REDIRECT_URI: app.url + "/slack/oauth/callback", SLACK_TOKEN_KEY: randomBytes(32).toString("base64"),
    PROFILE_GITHUB_CLIENT_ID: "test-github-app", PROFILE_GITHUB_CLIENT_SECRET: "test-github-secret",
    PROFILE_GITHUB_REDIRECT_URI: app.url + "/developer-profile/link/github/callback",
    PROFILE_SLACK_CLIENT_ID: "test-slack-app", PROFILE_SLACK_CLIENT_SECRET: "test-slack-secret",
    PROFILE_SLACK_REDIRECT_URI: app.url + "/developer-profile/link/slack/callback",
    PROFILE_SCHEDULER_AUDIENCE: app.url + "/internal/developer-profiles/dispatch",
    PROFILE_SCHEDULER_SUBJECT: "test-scheduler",
  })
  const remote = { id: 88, full_name: "example/klados", default_branch: "main", html_url: "https://github.com/example/klados" }
  app.github.token = async () => "test-token"
  app.github.repository = async () => remote
  app.github.head = async () => "a".repeat(40)
  app.slack.exchange = async () => ({ team: { id: "T123" }, token_type: "bot", access_token: "test-slack-token", bot_user_id: "U987" })
  app.slack.channel = async () => ({ channel: { is_channel: true, is_member: true } })
  app.profileIdentities.verify = async (source, code) =>
    source === "github" ? { externalUser: "11", team: "" } : { externalUser: "U123", team: code === "wrong-team" ? "T456" : "T123" }

  await api(a, "POST", "/github/connect", 201, { ...projectScope, installationId: 42, githubRepositoryId: remote.id })
  const slack = await api<{ url: string }>(a, "POST", "/slack/authorize", 201, scope)
  const slackState = new URL(slack.url).searchParams.get("state")
  assert.equal((await fetch(app.url + `/slack/oauth/callback?state=${slackState}&code=test`, { redirect: "manual" })).status, 303)
  for (const channel of ["C123", "C456"]) await api(a, "POST", "/slack/connect", 201, { ...projectScope, channel })

  // The organization's attribution map disagrees with the independently verified profile account.
  await api(a, "POST", "/slack/map-user", 201, { ...scope, slackUserId: "U123", userId: alice })

  const link = async (source: "github" | "slack", code: string) => {
    const { url } = await invoke<{ url: string }>(dev, "link_developer_profile_identity", { ...scope, source })
    const state = new URL(url).searchParams.get("state")
    const callback = app.url + `/developer-profile/link/${source}/callback?state=${state}&code=${code}`
    return async () => (await fetch(callback)).text()
  }
  const setSource = (source: string, enabled: boolean, channels?: string[]) =>
    invoke(dev, "set_developer_profile_source", { ...scope, source, enabled, ...(channels && { channels }) })
  await deny(dev, "set_developer_profile_source", { ...scope, source: "github", enabled: true }, 403)
  assert.match(await (await link("slack", "wrong-team"))(), /failed/)
  const githubCallback = await link("github", "test")
  assert.match(await githubCallback(), /Account verified/)
  assert.match(await githubCallback(), /failed/)
  assert.match(await (await link("slack", "test"))(), /Account verified/)
  await deny(dev, "set_developer_profile_source", { ...scope, source: "slack", enabled: true, channels: ["C999"] }, 400)
  await setSource("github", true)
  await setSource("slack", true, ["C123"])
  await setSource("klados", true)

  const pullRequest = async (number: number, author: number, merged: boolean, date = new Date()) => {
    const data = JSON.stringify({
      installation: { id: 42 }, repository: remote, sender: { id: 99, login: "merger" },
      action: "closed", pull_request: { html_url: remote.html_url + `/pull/${number}`,
        user: { id: author, login: "author" }, title: "Add access token rotation", body: "Implemented token rotation.",
        merged, merged_at: merged ? date.toISOString() : null },
    })
    const signature = createHmac("sha256", githubSecret).update(data).digest("hex")
    const response = await fetch(app.url + "/github/webhook", { method: "POST", body: data, headers: {
      "Content-Type": "application/json", "X-GitHub-Event": "pull_request", "X-GitHub-Delivery": randomUUID(),
      "X-Hub-Signature-256": `sha256=${signature}`,
    } })
    assert.equal(response.status, 200, await response.text())
  }
  const slackMessage = async (eventId: string, channel: string, user: string, text: string) => {
    const time = Date.now() / 1000
    const data = JSON.stringify({
      type: "event_callback", api_app_id: "A123", team_id: "T123", event_id: eventId,
      event: { type: "message", channel, user, channel_type: "channel", ts: time.toFixed(6), text },
    })
    const timestamp = String(Math.floor(time))
    const signature = createHmac("sha256", slackSecret).update(`v0:${timestamp}:${data}`).digest("hex")
    const response = await fetch(app.url + "/slack/events", { method: "POST", body: data, headers: {
      "Content-Type": "application/json", "X-Slack-Request-Timestamp": timestamp, "X-Slack-Signature": `v0=${signature}`,
    } })
    assert.equal(response.status, 200, await response.text())
  }
  const taskResult = async (title: string) => {
    const task = await api<{ id: string }>(a, "POST", "/tasks", 201, {
      ...projectScope, title, description: "Implement key rotation", acceptanceCriteria: "Keys rotate", assignedUserId: bob,
    })
    await api(b, "POST", `/tasks/${task.id}/approve`, 200)
    await api(b, "POST", `/tasks/${task.id}/start`, 200)
    await api(b, "POST", `/tasks/${task.id}/result`, 200, { result: "Shipped key rotation." })
    await api(a, "POST", `/tasks/${task.id}/complete`, 200)
  }

  await api(null, "POST", "/internal/developer-profiles/dispatch", 401)
  await pullRequest(1, 11, true)
  await pullRequest(1, 11, true) // Distinct deliveries of the same PR still contribute only once.
  await pullRequest(2, 11, false)
  await pullRequest(3, 99, true)
  await pullRequest(4, 11, true, new Date(0))
  await slackMessage("EvProfile1", "C123", "U123", "I prefer concise agent replies.")
  await slackMessage("EvProfile1", "C123", "U123", "I prefer concise agent replies.")
  await slackMessage("EvProfile2", "C456", "U123", "I prefer prose.")
  await slackMessage("EvProfile3", "C123", "U999", "I prefer detailed replies.")
  await taskResult("Rotate keys")
  assert.deepEqual(await app.profiles.dispatch(), { accepted: 3 })
  assert.deepEqual(await app.profiles.dispatch(), { accepted: 0 })
  type Event = { eventId: string; source: string; body: string }
  const claim = async (index: number) => {
    const job = launches[index]!
    const actor = { id: "", token: job.credential }
    return {
      events: (await api<{ events: Event[] }>(actor, "POST", `/internal/developer-profiles/${job.runId}/claim`, 200)).events,
      finish: (proposals: unknown[]) => api(actor, "POST", `/internal/developer-profiles/${job.runId}/finish`, 200, { proposals }),
    }
  }
  const jobs = await Promise.all([claim(0), claim(1), claim(2)])
  assert.deepEqual(jobs.flatMap(({ events }) => events.map(({ source }) => source)).sort(), ["github", "klados", "slack"])
  for (const job of jobs) {
    const event = job.events[0]!
    const fact = event.source === "slack" ? { kind: "detail", value: "concise" }
      : { kind: "work_area", value: event.source === "github" ? "Token rotation" : "Key rotation" }
    const proposal = { eventId: event.eventId, quote: event.body, fact }
    await job.finish([proposal, { ...proposal, quote: "invented evidence", fact: { kind: "format", value: "steps" } }])
    await job.finish([proposal])
  }
  assert.deepEqual(await invoke(owner, "list_developer_profile_suggestions", scope), { items: [] })
  type Suggestion = { id: string; source: string; quote: string }
  const review = (suggestionId: string, decision = "approve") =>
    invoke(dev, "review_developer_profile_suggestion", { ...scope, suggestionId, decision })
  const pending = () => invoke<{ items: Suggestion[] }>(dev, "list_developer_profile_suggestions", scope)
  const { items } = await pending()
  assert.equal(items.length, 3)
  await deny(owner, "review_developer_profile_suggestion", { ...scope, suggestionId: items[0]!.id, decision: "approve" }, 409)
  await review(items.find(({ source }) => source === "github")!.id, "dismiss")
  await review(items.find(({ source }) => source === "klados")!.id)
  await invoke(dev, "remember_developer_profile_fact", { ...scope, fact: { kind: "detail", value: "balanced" } })
  const older = items.find(({ source }) => source === "slack")!
  await deny(dev, "review_developer_profile_suggestion", { ...scope, suggestionId: older.id, decision: "approve" }, 409)
  assert.deepEqual(await pending(), { items: [] })

  await slackMessage("EvProfile4", "C123", "U123", "I prefer bullet points.")
  assert.deepEqual(await app.profiles.dispatch(), { accepted: 1 })
  const inflight = await claim(3)
  const event = inflight.events[0]!
  await setSource("slack", false)
  await inflight.finish([{ eventId: event.eventId, quote: event.body, fact: { kind: "format", value: "bullets" } }])
  await setSource("klados", false)
  assert.deepEqual(await pending(), { items: [] })
  const profile = await invoke<{ facts: { value: string }[] }>(dev, "get_my_developer_profile", scope)
  assert.deepEqual(profile.facts.map(({ value }) => value).sort(), ["Key rotation", "balanced"])
  await invoke(dev, "reset_developer_profile", scope)
  const reset = await invoke<{ enabled: object; linked: string[] }>(dev, "get_developer_profile_learning", scope)
  assert.deepEqual({ enabled: reset.enabled, linked: reset.linked }, { enabled: {}, linked: [] })
})
