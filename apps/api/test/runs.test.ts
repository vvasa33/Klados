import "reflect-metadata"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { after, before, test } from "node:test"
import { issueRunToken } from "../src/auth/run-token"
import { mockExecutionEvents } from "../src/execution/mock-provider"
import { apiClient } from "./support/coordination"
import { fixtures, workspace } from "./support/workspace"

const { alice, bob, carol, lab, other, project, otherProject } = fixtures
const a = { id: alice, token: "alice-token" }
const b = { id: bob, token: "bob-token" }
const scope = { organizationId: lab, projectId: project }
const taskInput = {
  ...scope, title: "Run task", description: "Execute work", acceptanceCriteria: "Work is executed.",
  assignedUserId: bob,
}
const budget = { maxSubagents: 2, maxWallSeconds: 1800, maxModelCents: 500, webCallLimit: 20 }

let fixture: Awaited<ReturnType<typeof workspace>>
let call: ReturnType<typeof apiClient>

before(async () => {
  fixture = await workspace()
  call = apiClient(fixture.url)
  mockExecutionEvents.length = 0
  await fixture.asOwner(async (tx) => {
    await tx.query("update memberships set role='admin' where organization_id=$1 and user_id=$2", [lab, alice])
  })
})

after(async () => fixture?.close())

test("managers own repositories, members read, and package allowlist is manager-only", async () => {
  await call(b, "POST", `/organizations/${lab}/projects/${project}/repositories`, 403, { owner: "acme", name: "app" })
  const repo = await call<{ id: string }>(a, "POST", `/organizations/${lab}/projects/${project}/repositories`, 201, {
    owner: "acme", name: "app",
  })
  const listed = await call<{ id: string }[]>(b, "GET", `/organizations/${lab}/projects/${project}/repositories`, 200)
  assert(listed.some(({ id }) => id === repo.id))
  await call(b, "POST", `/organizations/${lab}/packages`, 403, { ecosystem: "npm", name: "zod", versionRange: "^4" })
  await call(a, "POST", `/organizations/${lab}/packages`, 201, { ecosystem: "npm", name: "zod", versionRange: "^4" })

  const managerRepo = await call<{ id: string }>(a, "POST", `/organizations/${lab}/projects/${project}/repositories`, 201, {
    owner: "acme", name: "tools",
  })
  await call(a, "POST", `/organizations/${lab}/packages`, 201, { ecosystem: "pypi", name: "requests", versionRange: "<3" })
  const task = await call<{ id: string }>(a, "POST", "/tasks", 201, taskInput)
  await call(a, "POST", `/tasks/${task.id}/repositories`, 201, { repositoryId: managerRepo.id })
  await call(a, "DELETE", `/organizations/${lab}/projects/${project}/repositories/${repo.id}`, 204)
  await call(a, "DELETE", `/organizations/${lab}/projects/${project}/repositories/${managerRepo.id}`, 409)
})

test("approve launches executable tasks and keeps repository-free tasks approved", async () => {
  mockExecutionEvents.length = 0
  const plain = await call<{ id: string }>(a, "POST", "/tasks", 201, taskInput)
  const plainApproved = await call<{ status: string }>(b, "POST", `/tasks/${plain.id}/approve`, 200)
  assert.equal(plainApproved.status, "approved")
  assert.equal(mockExecutionEvents.length, 0)

  const task = await call<{ id: string }>(a, "POST", "/tasks", 201, taskInput)
  const repo = await call<{ id: string }>(a, "POST", `/organizations/${lab}/projects/${project}/repositories`, 201, {
    owner: "acme", name: `repo-${task.id.slice(0, 8)}`,
  })
  await call(a, "POST", `/tasks/${task.id}/repositories`, 201, { repositoryId: repo.id })
  await call(b, "POST", `/tasks/${task.id}/approve`, 400)
  const launched = await call<{ status: string; runId: string; run: { id: string } }>(
    b, "POST", `/tasks/${task.id}/approve`, 200, { budget },
  )
  assert.equal(launched.status, "in_progress")
  assert.equal(launched.runId, launched.run.id)
  assert.equal(mockExecutionEvents.filter(({ type }) => type === "start").length, 1)
  assert.equal(JSON.stringify(launched).includes("eyJ"), false)

  const row = await fixture.asOwner(async (tx) =>
    (await tx.query("select token_hash from runs where id=$1", [launched.runId])).rows[0] as { token_hash: string },
  )
  assert.match(row.token_hash, /^[a-f0-9]{64}$/)
})

test("concurrent launch returns conflict and cross-tenant repository links fail", async () => {
  const c = { id: carol, token: "carol-token" }
  const foreignRepo = await call<{ id: string }>(c, "POST", `/organizations/${other}/projects/${otherProject}/repositories`, 201, {
    owner: "evil", name: "repo",
  })
  const task = await call<{ id: string }>(a, "POST", "/tasks", 201, taskInput)
  await call(a, "POST", `/tasks/${task.id}/repositories`, 400, { repositoryId: foreignRepo.id })

  const repo = await call<{ id: string }>(a, "POST", `/organizations/${lab}/projects/${project}/repositories`, 201, {
    owner: "concurrent", name: "repo",
  })
  await call(a, "POST", `/tasks/${task.id}/repositories`, 201, { repositoryId: repo.id })
  await call(b, "POST", `/tasks/${task.id}/approve`, 200, { budget })
  await call(b, "POST", `/tasks/${task.id}/approve`, 409, { budget })
})

test("spawn, cancel, heartbeat, relaunch, and reconcile", async () => {
  mockExecutionEvents.length = 0
  const task = await call<{ id: string }>(a, "POST", "/tasks", 201, taskInput)
  const repo = await call<{ id: string }>(a, "POST", `/organizations/${lab}/projects/${project}/repositories`, 201, {
    owner: "acme", name: `flow-${task.id.slice(0, 8)}`,
  })
  await call(a, "POST", `/tasks/${task.id}/repositories`, 201, { repositoryId: repo.id })
  const launched = await call<{ runId: string }>(b, "POST", `/tasks/${task.id}/approve`, 200, { budget })
  const rootId = launched.runId
  await fetch(`${fixture.url}/internal/runs/${rootId}/heartbeat`, {
    method: "POST",
    headers: { Authorization: "Bearer host-token", "Content-Type": "application/json" },
    body: JSON.stringify({ status: "running" }),
  }).then((response) => assert.equal(response.status, 204))

  const child = await call<{ runId: string }>(b, "POST", `/runs/${rootId}/children`, 201)
  await call(b, "POST", `/runs/${rootId}/children`, 201)
  await call(b, "POST", `/runs/${rootId}/children`, 409)

  const childToken = issueRunToken({
    sub: bob, org: lab, project, run_id: child.runId,
    capabilities: ["context:read", "web"],
    exp: Math.floor(Date.now() / 1000) + 600,
  })
  const childSpawn = await fetch(`${fixture.url}/runs/${rootId}/children`, {
    method: "POST",
    headers: { Authorization: `Bearer ${childToken}` },
  })
  const childSpawnBody = await childSpawn.text()
  assert.equal(childSpawn.status, 403, childSpawnBody)

  await fetch(`${fixture.url}/internal/runs/${rootId}/heartbeat`, {
    method: "POST",
    headers: { Authorization: "Bearer host-token", "Content-Type": "application/json" },
    body: JSON.stringify({ status: "running" }),
  }).then((response) => assert.equal(response.status, 204))

  await fetch(`${fixture.url}/internal/runs/${rootId}/outcome`, {
    method: "POST",
    headers: { Authorization: "Bearer host-token", "Content-Type": "application/json" },
    body: JSON.stringify({ status: "failed", summary: "test failure" }),
  }).then((response) => assert.equal(response.status, 204))
  assert.equal((await call<{ status: string }>(b, "GET", `/tasks/${task.id}`, 200)).status, "approved")

  const relaunched = await call<{ runId: string; status: string }>(b, "POST", `/tasks/${task.id}/relaunch`, 200)
  assert.equal(relaunched.status, "in_progress")
  assert.notEqual(relaunched.runId, rootId)

  await call(b, "POST", `/tasks/${task.id}/cancel`, 200)
  assert.equal((await call<{ status: string }>(b, "GET", `/tasks/${task.id}`, 200)).status, "approved")
  assert(mockExecutionEvents.some(({ type, runId }) => type === "cancel" && runId === relaunched.runId))

  const staleTask = await call<{ id: string }>(a, "POST", "/tasks", 201, taskInput)
  await call(a, "POST", `/tasks/${staleTask.id}/repositories`, 201, { repositoryId: repo.id })
  const staleRun = await call<{ runId: string }>(b, "POST", `/tasks/${staleTask.id}/approve`, 200, { budget })
  await fixture.asOwner(async (tx) => {
    await tx.query("update runs set heartbeat_at=now()-interval '5 minutes', created_at=now()-interval '5 minutes', status='running' where id=$1", [staleRun.runId])
  })
  await fetch(`${fixture.url}/internal/runs/reconcile`, {
    headers: { Authorization: "Bearer test-cron" },
  }).then((response) => assert.equal(response.status, 204))
  const stale = await fixture.asOwner(async (tx) =>
    (await tx.query("select status from runs where id=$1", [staleRun.runId])).rows[0] as { status: string },
  )
  assert.equal(stale.status, "failed")
})

test("host token appends run logs and human token cannot", async () => {
  mockExecutionEvents.length = 0
  const task = await call<{ id: string }>(a, "POST", "/tasks", 201, taskInput)
  const repo = await call<{ id: string }>(a, "POST", `/organizations/${lab}/projects/${project}/repositories`, 201, {
    owner: "logs", name: `repo-${task.id.slice(0, 8)}`,
  })
  await call(a, "POST", `/tasks/${task.id}/repositories`, 201, { repositoryId: repo.id })
  const launched = await call<{ runId: string }>(b, "POST", `/tasks/${task.id}/approve`, 200, { budget })
  await fetch(`${fixture.url}/internal/runs/${launched.runId}/logs`, {
    method: "POST",
    headers: { Authorization: "Bearer host-token", "Content-Type": "application/json" },
    body: JSON.stringify({ text: "sandbox line" }),
  }).then((response) => assert.equal(response.status, 204))
  const denied = await fetch(`${fixture.url}/internal/runs/${launched.runId}/logs`, {
    method: "POST",
    headers: { Authorization: "Bearer alice-token", "Content-Type": "application/json" },
    body: JSON.stringify({ text: "nope" }),
  })
  assert.equal(denied.status, 401)
  const rows = await fixture.asOwner(async (tx) =>
    (await tx.query("select body from run_logs where run_id=$1", [launched.runId])).rows as { body: string }[],
  )
  assert.equal(rows.length, 1)
  assert.equal(rows[0]!.body, "sandbox line")
})

test("token hash matches issued run token", async () => {
  const start = mockExecutionEvents.find(({ type }) => type === "start")
  if (!start?.input) return
  const hash = createHash("sha256").update(start.input.token).digest("hex")
  const row = await fixture.asOwner(async (tx) =>
    (await tx.query("select token_hash from runs where id=$1", [start.input!.runId])).rows[0] as { token_hash: string },
  )
  assert.equal(row.token_hash, hash)
})