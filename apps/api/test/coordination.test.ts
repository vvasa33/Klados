import "reflect-metadata"
import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { apiClient, coordination } from "./support/coordination"
import { fixtures, workspace } from "./support/workspace"

const { alice, bob, carol, lab, other, project, secondProject, otherProject } = fixtures
const a = { id: alice, token: "alice-token" }
const b = { id: bob, token: "bob-token" }
const c = { id: carol, token: "carol-token" }
const scope = { organizationId: lab, projectId: project }
const contextInput = { ...scope, type: "finding", title: "Key finding", content: "Rotate credentials." }
const taskInput = { ...scope, title: "Key task", description: "Rotate credentials", acceptanceCriteria: "Rotation verified." }
type RecordId = { id: string }
type Page<T> = { items: T[]; nextOffset: number | null }

let fixture: Awaited<ReturnType<typeof workspace>>
let call: ReturnType<typeof apiClient>

before(async () => {
  fixture = await workspace()
  call = apiClient(fixture.url)
  for (const [title, content] of searchDocuments) {
    await call(a, "POST", "/context", 201, { ...scope, projectId: secondProject, type: "documentation", title, content })
  }
  await call(c, "POST", "/context", 201, {
    organizationId: other, projectId: otherProject, type: "documentation", title: "Foreign",
    content: searchDocuments.map(([, content]) => content).join(" "),
  })
})

after(async () => fixture?.close())

test("two colleagues coordinate end to end while a third tenant is isolated", async () => {
  await coordination(fixture.url, { a, b, c, ...scope })
})

test("context validation, editing, filtering and pagination", async () => {
  await call(null, "GET", "/context", 401)
  await call(a, "POST", "/context", 400, { ...contextInput, authorUserId: bob })
  await call(a, "POST", "/context", 400, { ...contextInput, source: [] })
  await call(a, "POST", "/context", 400, { ...contextInput, source: { large: "x".repeat(17000) } })
  await call(a, "POST", "/context", 404, { ...contextInput, projectId: otherProject })
  const first = await call<RecordId>(a, "POST", "/context", 201, contextInput)
  const second = await call<RecordId>(a, "POST", "/context", 201, { ...contextInput, title: "Other finding" })
  await call(b, "PATCH", `/context/${first.id}`, 403, { title: "Forbidden" })
  await call(a, "PATCH", `/context/${first.id}`, 400, {})
  await call(a, "PATCH", `/context/${first.id}`, 400, { author_user_id: bob })
  const updated = await call<{ title: string; author_user_id: string }>(a, "PATCH", `/context/${first.id}`, 200, { title: "Updated finding" })
  assert.deepEqual([updated.title, updated.author_user_id], ["Updated finding", alice])

  const query = `/context?organizationId=${lab}&projectId=${project}&type=finding&authorUserId=${alice}&limit=1`
  const firstPage = await call<Page<RecordId>>(b, "GET", query, 200)
  assert.deepEqual(firstPage.items.map(({ id }) => id), [second.id])
  assert.equal(firstPage.nextOffset, 1)
  const secondPage = await call<Page<RecordId>>(b, "GET", `${query}&offset=1`, 200)
  assert.deepEqual(secondPage.items.map(({ id }) => id), [first.id])
  assert.equal(secondPage.nextOffset, null)
  await call(b, "GET", `${query}&offset=-1`, 400)
  await call(b, "GET", `/context?organizationId=${lab}&limit=101`, 400)
})

const searchDocuments = [
  ["Passkey", "Build phishing resistant passkeys with WebAuthn."],
  ["Tokens", "Rotate refresh tokens and revoke sessions."],
  ["Audit", "Audit logs capture administrator approvals."],
  ["Backup", "Encrypted backups support recovery drills."],
  ["Caching", "Redis cache invalidation supports distributed readers."],
  ["Metrics", "Collect latency percentiles and error budgets."],
] as const

const searchCases = [
  ["passkey", ["Passkey"]],
  ['"phishing resistant"', ["Passkey"]],
  ["webauthn OR backups", ["Passkey", "Backup"]],
  ["refresh token", ["Tokens"]],
  ['"revoke sessions"', ["Tokens"]],
  ["approvals -tokens", ["Audit"]],
  ["drills", ["Backup"]],
  ['"cache invalidation"', ["Caching"]],
  ["latency budgets", ["Metrics"]],
  ["nonexistentphrase", []],
  ["the", []],
] as const

for (const [query, expected] of searchCases) {
  test(`full-text search returns expected matches for ${JSON.stringify(query)}`, async () => {
    const titles = (await call<Page<{ title: string }>>(b, "GET",
      `/context?organizationId=${lab}&projectId=${secondProject}&type=documentation&q=${encodeURIComponent(query)}`, 200
    )).items.map(({ title }) => title).sort()
    assert.deepEqual(titles, [...expected].sort())
  })
}


test("task updates, filters, multiple links and dismissal", async () => {
  await call(null, "GET", "/tasks", 401)
  await call(a, "POST", "/tasks", 400, { ...taskInput, creator_user_id: bob })
  await call(a, "POST", "/tasks", 400, { ...taskInput, status: "approved" })
  await call(a, "POST", "/tasks", 400, { ...taskInput, assignedUserId: carol })
  const task = await call<RecordId>(a, "POST", "/tasks", 201, taskInput)
  const path = `/tasks/${task.id}`
  const unassigned = await call<Page<RecordId>>(a, "GET", `/tasks?organizationId=${lab}&assignee=unassigned`, 200)
  assert(unassigned.items.some(({ id }) => id === task.id))
  await call(a, "PATCH", path, 400, { status: "approved" })
  await call(a, "PATCH", path, 400, { assignedUserId: carol })
  await call(b, "PATCH", path, 403, { assignedUserId: bob })
  const edited = await call<{ priority: string; assigned_user_id: string }>(
    a, "PATCH", path, 200, { assignedUserId: bob, priority: "urgent", acceptanceCriteria: "Update the evidence." },
  )
  assert.equal(edited.priority, "urgent")
  assert.equal(edited.assigned_user_id, bob)

  const first = await call<RecordId>(a, "POST", "/context", 201, contextInput)
  const second = await call<RecordId>(a, "POST", "/context", 201, contextInput)
  const elsewhere = await call<RecordId>(a, "POST", "/context", 201, { ...contextInput, projectId: secondProject })
  const foreign = await call<RecordId>(c, "POST", "/context", 201, { ...contextInput, organizationId: other, projectId: otherProject })
  await call(b, "POST", `${path}/context`, 403, { contextId: first.id })
  await call(a, "POST", `${path}/context`, 400, { contextId: elsewhere.id })
  await call(a, "POST", `${path}/context`, 404, { contextId: foreign.id })
  await call(a, "POST", `${path}/context`, 201, { contextId: first.id })
  await call(a, "POST", `${path}/context`, 409, { contextId: first.id })
  await call(a, "POST", `${path}/context`, 201, { contextId: second.id })
  const ids = (await call<Page<string>>(b, "GET", `${path}/context?limit=1`, 200))
  assert.equal(ids.nextOffset, 1)
  await call(b, "DELETE", `${path}/context/${first.id}`, 403)
  await call(a, "DELETE", `${path}/context/${first.id}`, 204)
  assert.deepEqual((await call<Page<string>>(b, "GET", `${path}/context`, 200)).items, [second.id])
  assert.equal((await call<{ status: string }>(b, "POST", `${path}/dismiss`, 200)).status, "dismissed")
  await call(b, "POST", `${path}/approve`, 409)
  await call(a, "PATCH", path, 409, { title: "Cannot reopen" })
})

test("manager approval, post-approval assignment and concurrent approval", async () => {
  const task = await call<RecordId>(c, "POST", "/tasks", 201, {
    ...taskInput, organizationId: other, projectId: otherProject,
  })
  const path = `/tasks/${task.id}`
  await call(c, "POST", `${path}/approve`, 200)
  await call(c, "POST", `${path}/start`, 403)
  await call(c, "PATCH", path, 409, { title: "Immutable after approval" })
  await call(c, "PATCH", path, 200, { assignedUserId: carol })

  const pending = await call<RecordId>(a, "POST", "/tasks", 201, { ...taskInput, assignedUserId: bob })
  const headers = { Authorization: `Bearer ${b.token}` }
  const approvals = await Promise.all([1, 2].map(() =>
    fetch(`${fixture.url}/tasks/${pending.id}/approve`, { method: "POST", headers }),
  ))
  assert.deepEqual(approvals.map(({ status }) => status).sort(), [200, 409])
  await Promise.all(approvals.map((response) => response.text()))
})

test("direct database callers cannot alter attribution, scope, execution state or foreign links", async () => {
  const context = await call<RecordId>(a, "POST", "/context", 201, contextInput)
  const offProject = await call<RecordId>(a, "POST", "/context", 201, { ...contextInput, projectId: secondProject })
  const offTenant = await call<RecordId>(c, "POST", "/context", 201, { ...contextInput, organizationId: other, projectId: otherProject })
  const task = await call<RecordId>(a, "POST", "/tasks", 201, { ...taskInput, assignedUserId: bob })
  const denied = [
    [alice, "insert into context (organization_id,project_id,author_user_id,type,title,content) values ($1,$2,$3,'finding','a','b')", [lab, project, bob], "42501"],
    [alice, "update context set author_user_id=$1 where id=$2", [bob, context.id], "42501"],
    [alice, "insert into context (organization_id,project_id,type,title,content) values ($1,$2,'finding','a','b')", [other, otherProject], "42501"],
    [alice, "insert into context (organization_id,project_id,type,title,content) values ($1,$2,'finding','a','b')", [lab, otherProject], "23503"],
    [alice, "insert into tasks (organization_id,project_id,creator_user_id,title,description,acceptance_criteria) values ($1,$2,$3,'a','b','c')", [lab, project, bob], "42501"],
    [alice, "insert into tasks (organization_id,project_id,status,title,description,acceptance_criteria) values ($1,$2,'approved','a','b','c')", [lab, project], "42501"],
    [alice, "update tasks set creator_user_id=$1 where id=$2", [bob, task.id], "42501"],
    [alice, "update tasks set assigned_user_id=$1 where id=$2", [carol, task.id], "23503"],
    [bob, "update tasks set status='in_progress' where id=$1", [task.id], "PT409"],
    [alice, "update tasks set status='approved' where id=$1", [task.id], "42501"],
    [bob, "update tasks set status='approved',assigned_user_id=null where id=$1", [task.id], "PT409"],
    [bob, "update tasks set result='forged' where id=$1", [task.id], "42501"],
    [bob, "insert into task_context values ($1,$2,$3,$4)", [lab, project, task.id, context.id], "42501"],
    [alice, "insert into task_context values ($1,$2,$3,$4)", [lab, project, task.id, offProject.id], "23503"],
    [alice, "insert into task_context values ($1,$2,$3,$4)", [lab, project, task.id, offTenant.id], "23503"],
  ] as const
  for (const [actor, sql, params, code] of denied) {
    await assert.rejects(fixture.asUser(actor, (tx) => tx.query(sql, [...params])), { code }, sql)
  }

  await fixture.asUser(bob, async (tx) => {
    await tx.query("update tasks set status='approved' where id=$1", [task.id])
    await tx.query("update tasks set status='in_progress' where id=$1", [task.id])
    await tx.query("update tasks set status='in_review',result='Verified' where id=$1", [task.id])
  })
  await assert.rejects(fixture.asUser(bob, (tx) =>
    tx.query("update tasks set status='completed' where id=$1", [task.id])), { code: "42501" })
  await fixture.asUser(alice, async (tx) => {
    const completed = await tx.query(
      "update tasks set status='completed' where id=$1 returning status,result", [task.id],
    )
    assert.deepEqual(completed.rows, [{ status: "completed", result: "Verified" }])
  })

  await call(a, "POST", `/tasks/${task.id}/context`, 201, { contextId: context.id })
  await fixture.asUser(carol, async (tx) => {
    for (const [table, column, value] of [
      ["context", "id", context.id], ["tasks", "id", task.id], ["task_context", "task_id", task.id],
    ] as const) {
      assert.deepEqual((await tx.query(`select * from ${table} where ${column}=$1`, [value])).rows, [])
    }
    assert.deepEqual((await tx.query("update context set title='forbidden' where id=$1 returning id", [context.id])).rows, [])
    assert.deepEqual((await tx.query("update tasks set title='forbidden' where id=$1 returning id", [task.id])).rows, [])
    assert.deepEqual((await tx.query("delete from task_context where task_id=$1 returning task_id", [task.id])).rows, [])
  })
})
