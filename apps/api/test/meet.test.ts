import "reflect-metadata"
import assert from "node:assert/strict"
import { test } from "node:test"
import { createClient } from "@supabase/supabase-js"
import { MeetClient } from "../src/calls/meet.client"
import { apiClient } from "./support/coordination"
import { fixtures, workspace } from "./support/workspace"

const { lab, project, alice, bob, carol } = fixtures
const scope = { organizationId: lab, projectId: project }
const a = { id: alice, token: "alice-token" }
const b = { id: bob, token: "bob-token" }
const c = { id: carol, token: "carol-token" }
const ingress = { id: "", token: "google-ingress" }
const meetUrl = "https://meet.google.com/abc-defg-hij"
const record = "conferenceRecords/one"
const segment = `${record}/transcripts/first/entries/one`
const namedQuote = "Bob Example will prepare the rollout checklist."
const inferredQuote = "We agreed to update the incident playbook."
const vagueQuote = "Someone should follow up about the launch."
const firstPersonQuote = "I will draft the test matrix."

test("Meet intake scopes routing, partial review, idempotent proposals, and transcript deletion", async (t) => {
  const launched: { runId: string; credential: string }[] = []
  const app = await workspace({
    async start(request) { launched.push(request); return { executionId: "mock-execution" } },
    async status() { return null },
    async cancel() {},
  }, "owner")
  t.after(app.close)
  const request = apiClient(app.url)
  const history = await app.db.query<{ id: string }>(`
    insert into public.tasks (organization_id,project_id,creator_user_id,assigned_user_id,title,description,acceptance_criteria,status,result)
    values ($1,$2,$3,$4,'Draft incident playbook','Write draft','Publish draft','completed','Published') returning id
  `, [lab, project, alice, bob])
  const priorTaskId = history.rows[0]!.id
  const config = {
    MEET_PILOT_PROJECT_ID: project, MEET_PUSH_SUBSCRIPTION: "projects/test/subscriptions/test",
    MEET_EVENT_AUDIENCE: "event", MEET_SCHEDULER_AUDIENCE: "scheduler", MEET_INGRESS_SERVICE_ACCOUNT: "local",
  }
  for (const [key, value] of Object.entries(config)) process.env[key] = value
  t.after(() => { for (const key of Object.keys(config)) delete process.env[key] })
  await app.db.query("update public.users set display_name = 'Bob Example' where id = $1", [bob])
  t.mock.method(app.meet, "authorize", (state: string) => `https://example.test/?state=${state}`)
  t.mock.method(app.meet, "exchange", async () => ({ googleUser: "users/alice", encrypted: "ciphertext" }))
  t.mock.method(app.meet, "refresh", async () => "access")
  const active = t.mock.method(app.meet, "activeConference", async () => ({ space: "spaces/space", conference: record }))
  t.mock.method(app.meet, "subscribe", async () => "operations/one")
  t.mock.method(app.meet, "assertIngress", async (token: string) => {
    assert.equal(token, ingress.token)
  })
  const transcript = t.mock.method(app.meet, "transcript", async () => ({
    incomplete: true, entries: [namedQuote, inferredQuote, vagueQuote, firstPersonQuote].map((body, index) => ({
      segment: index ? `${segment}-${index}` : segment, body, speaker: "Alice", googleUser: "users/alice",
      start_at: `2026-12-06T12:00:0${index}.000Z`, end_at: `2026-12-06T12:00:0${index + 1}.000Z`,
    })),
  }))

  const { url } = await request<{ url: string }>(a, "POST", "/calls/meet/authorize", 201, scope)
  const login = { state: new URL(url).searchParams.get("state"), code: "google-code" }
  await request(b, "POST", "/calls/meet/connect", 403, login)
  await request(a, "POST", "/calls/meet/connect", 201, login)
  await request(a, "POST", "/calls/meet/connect", 403, login)
  await request(a, "POST", "/calls", 400, { ...scope, meetUrl, consent: false })
  await request(c, "POST", "/calls", 404, { ...scope, meetUrl, consent: true })
  const { id } = await request<{ id: string }>(a, "POST", "/calls", 201, { ...scope, meetUrl, consent: true })
  assert.equal((await request<{ id: string }>(a, "POST", "/calls", 201, { ...scope, meetUrl, consent: true })).id, id)
  const path = `/calls/${id}`
  await request(c, "GET", path, 404)
  active.mock.mockImplementationOnce(async () => ({ space: "spaces/space", conference: "conferenceRecords/next" }))
  const next = await request<{ id: string }>(a, "POST", "/calls", 201, { ...scope, meetUrl, consent: true })
  assert.notEqual(next.id, id)
  await request(a, "DELETE", `/calls/${next.id}/transcript`, 204)
  const envelope = {
    subscription: config.MEET_PUSH_SUBSCRIPTION,
    message: { attributes: { "ce-type": "google.workspace.meet.transcript.v2.fileGenerated", "ce-id": "event-one" },
      data: Buffer.from(JSON.stringify({ transcript: { name: `${record}/transcripts/first` } })).toString("base64") },
  }
  await request(ingress, "POST", "/internal/meet/events", 200, envelope)
  await request(ingress, "POST", "/internal/meet/events", 200, envelope)
  const deliveries = await app.db.query("select event_id from meet_event_receipts")
  assert.equal(deliveries.rows.length, 1)

  await request(ingress, "POST", "/internal/meet/reconcile", 200, {})
  assert.equal(transcript.mock.calls.length, 1)
  await request(ingress, "POST", "/internal/meet/reconcile", 200, {})
  assert.equal(launched.length, 0)
  const entries = await request<{ items: unknown[] }>(b, "GET", `${path}/transcript`, 200)
  assert.equal(entries.items.length, 4)
  await request(c, "GET", `${path}/transcript`, 404)
  await request(b, "POST", `${path}/process`, 403, {})
  await request(a, "POST", `${path}/process`, 201, {})
  await request(ingress, "POST", "/internal/meet/reconcile", 200, {})
  assert.equal(launched.length, 1)

  const { runId, credential } = launched[0]!
  const job = { id: "", token: credential }
  const jobPath = `/internal/meet-extraction/${runId}`
  await request(a, "POST", `${jobPath}/claim`, 401, {})
  assert.equal((await request<{ segments: unknown[] }>(job, "POST", `${jobPath}/claim`, 201, {})).segments.length, 4)
  const task = { title: "Prepare rollout checklist", description: "Draft the rollout checklist.", acceptanceCriteria: "Share a checked list.", question: null }
  const named = { ...task, owner: "Bob Example", routing: "named", evidence: [{ segment, quote: namedQuote }] }
  await request(job, "POST", `${jobPath}/finish`, 403, { items: [{ ...named, evidence: [{ segment, quote: "Invented words" }] }] })
  const outcome = { items: [
    named,
    { ...task, title: "Update playbook", owner: "Bob Example", routing: "inferred", priorTaskId, evidence: [{ segment: `${segment}-1`, quote: inferredQuote }] },
    { ...task, title: "Launch follow-up", description: null, acceptanceCriteria: null, question: "What should the follow-up include?",
      owner: null, routing: "unknown", evidence: [{ segment: `${segment}-2`, quote: vagueQuote }] },
    { ...task, title: "Draft test matrix", owner: null, routing: "speaker", evidence: [{ segment: `${segment}-3`, quote: firstPersonQuote }] },
  ] }
  await request(job, "POST", `${jobPath}/finish`, 201, outcome)
  await request(job, "POST", `${jobPath}/finish`, 201, outcome)
  const result = await request<{ items: { id: string; task_id: string | null; title: string; suggested_user_id: string | null }[] }>(b, "GET", path, 200)
  assert.equal(result.items.length, 4)
  const assigned = result.items.find(({ title }) => title === task.title)!
  const inferred = result.items.find(({ title }) => title === "Update playbook")!
  const vague = result.items.find(({ title }) => title === "Launch follow-up")!
  const speaker = result.items.find(({ title }) => title === "Draft test matrix")!
  assert.equal(inferred.suggested_user_id, bob)
  assert.equal(vague.task_id, null)
  const assignedPath = `/tasks/${assigned.task_id}`
  assert.equal((await request<{ assigned_user_id: string }>(b, "GET", assignedPath, 200)).assigned_user_id, bob)
  assert.equal((await request<{ assigned_user_id: string }>(b, "GET", `/tasks/${speaker.task_id}`, 200)).assigned_user_id, alice)
  assert.equal((await request<{ assigned_user_id: string | null }>(b, "GET", `/tasks/${inferred.task_id}`, 200)).assigned_user_id, null)
  const clarify = `${path}/items/${inferred.id}/clarify`
  await request(b, "POST", clarify, 403, { assignedUserId: bob })
  await request(a, "POST", clarify, 201, { assignedUserId: bob })
  await request(b, "POST", `${assignedPath}/start`, 409)
  await request(b, "POST", `${assignedPath}/approve`, 200)
  await request(b, "POST", `${assignedPath}/start`, 200)
  await request(b, "POST", `${assignedPath}/result`, 200, { result: "Checklist prepared." })
  await request(a, "POST", `${assignedPath}/complete`, 200)

  await request(b, "DELETE", `${path}/transcript`, 403)
  await request(a, "DELETE", `${path}/transcript`, 204)
  assert.equal((await request<{ items: unknown[] }>(b, "GET", `${path}/transcript`, 200)).items.length, 0)
  const after = await request<{ items: { evidence: unknown[] }[] }>(b, "GET", path, 200)
  assert.equal(after.items.length, 3)
  assert(after.items.every(({ evidence }) => evidence.length === 1))
  const dataClient = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_PUBLISHABLE_KEY!, { accessToken: async () => "alice-token" })
  assert.equal((await dataClient.from("meet_connections").select("refresh_token")).error?.code, "42501")

  active.mock.mockImplementationOnce(async () => ({ space: "spaces/space", conference: "conferenceRecords/expired" }))
  const expiring = await request<{ id: string }>(a, "POST", "/calls", 201, { ...scope, meetUrl, consent: true })
  const expiringPath = `/calls/${expiring.id}`
  await request(ingress, "POST", "/internal/meet/reconcile", 200, {})
  await request(a, "POST", `${expiringPath}/process`, 201, {})
  await request(ingress, "POST", "/internal/meet/reconcile", 200, {})
  const late = launched[1]!
  const lateJob = { id: "", token: late.credential }
  await request(lateJob, "POST", `/internal/meet-extraction/${late.runId}/claim`, 201, {})
  await app.db.query("update meet_calls set expires_at = now() - interval '1 second' where id = $1", [expiring.id])
  assert.equal((await request<{ items: unknown[] }>(b, "GET", `${expiringPath}/transcript`, 200)).items.length, 0)
  await request(ingress, "POST", "/internal/meet/reconcile", 200, {})
  await request(lateJob, "POST", `/internal/meet-extraction/${late.runId}/finish`, 201, outcome)
  assert.equal((await request<{ items: unknown[]; status: string }>(b, "GET", expiringPath, 200)).status, "deleted")
  assert.equal((await app.db.query("select 1 from meet_transcript_entries where call_id = $1", [expiring.id])).rows.length, 0)
  assert.equal((await app.db.query("select 1 from meet_call_items where call_id = $1", [expiring.id])).rows.length, 0)
})

test("Meet transcript reads all pages and waits for every session to finish", async (t) => {
  const client = new MeetClient()
  const transcript = `${record}/transcripts/first`
  const another = `${record}/transcripts/second`
  const startTime = "2026-12-06T13:00:00Z"
  const endTime = "2026-12-06T13:01:00Z"
  const participant = `${record}/participants/a`
  let ready = false
  const fetch = t.mock.method(globalThis, "fetch", async (request: string) => {
    const { pathname, searchParams } = new URL(request)
    const route = pathname.slice(4)
    if (route === record) return Response.json({ startTime, endTime })
    if (route === `${record}/transcripts`) return Response.json({ transcripts: [
      { name: transcript, state: "FILE_GENERATED", startTime, endTime },
      { name: another, state: ready ? "FILE_GENERATED" : "ENDED", startTime, endTime },
    ] })
    if (route === `${record}/participants`) return Response.json({ participants: [
      { name: participant, signedinUser: { user: "users/example", displayName: "Example" } },
    ] })
    const count = searchParams.has("pageToken") ? 2 : 1
    return Response.json({ ...(!searchParams.has("pageToken") && { nextPageToken: "second" }), transcriptEntries: [
      { name: `${route}/${count}`, text: "Transcript entry.", startTime, endTime, participant },
    ] })
  })
  assert.equal(await client.transcript("token", record, false), null)
  ready = true
  const result = await client.transcript("token", record, false)
  assert.equal(result?.entries.length, 4)
  assert.equal(result?.entries[0]?.googleUser, "users/example")
  assert.equal(result?.incomplete, true)
  assert(fetch.mock.calls.some(({ arguments: [url] }) => String(url).includes("pageToken=second")))
})
