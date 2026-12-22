import assert from "node:assert/strict"

export interface Actor {
  id: string
  token: string
}

export interface CoordinationFixture {
  a: Actor
  b: Actor
  c: Actor
  organizationId: string
  projectId: string
}

export function apiClient(base: string, baseHeaders?: HeadersInit) {
  return async function request<T>(actor: Actor | null, method: string, path: string, expected: number, input?: unknown): Promise<T> {
    const headers = new Headers(baseHeaders)
    if (actor) headers.set("Authorization", `Bearer ${actor.token}`)
    if (input !== undefined) headers.set("Content-Type", "application/json")
    const response = await fetch(`${base}${path}`, {
      method, headers, body: input === undefined ? undefined : JSON.stringify(input),
      signal: AbortSignal.timeout(15000),
    })
    const text = await response.text()
    assert.equal(response.status, expected, `${method} ${path}: ${text.slice(0, 300)}`)
    return (text ? JSON.parse(text) : undefined) as T
  }
}

interface RecordId { id: string }
interface ContextRecord extends RecordId { author_user_id: string }
interface TaskRecord extends RecordId {
  creator_user_id: string
  assigned_user_id: string
  status: string
  result: string
  context: { items: string[]; nextOffset: number | null }
}

export async function coordination(base: string, fixture: CoordinationFixture) {
  const { a, b, c, organizationId, projectId } = fixture
  const call = apiClient(base)
  const unique = `smoke${crypto.randomUUID().replaceAll("-", "")}`
  const contextInput = {
    organizationId, projectId, type: "requirement", title: "Authentication requirement",
    content: `Require phishing-resistant authentication. Reference ${unique}.`, source: { system: "smoke" },
  }
  const context = await call<ContextRecord>(a, "POST", "/context", 201, contextInput)
  assert.equal(context.author_user_id, a.id)
  const search = `/context?organizationId=${organizationId}&projectId=${projectId}&type=requirement&q=${unique}`
  assert.deepEqual((await call<{ items: RecordId[] }>(b, "GET", search, 200)).items.map(({ id }) => id), [context.id])
  assert.equal((await call<ContextRecord>(b, "GET", `/context/${context.id}`, 200)).id, context.id)

  const taskInput = {
    organizationId, projectId, title: `Review authentication ${unique}`, description: "Review the context requirement.",
    acceptanceCriteria: "Record the recommended authentication control.", priority: "high", assignedUserId: b.id,
  }
  const task = await call<TaskRecord>(a, "POST", "/tasks", 201, taskInput)
  assert.equal(task.status, "proposed")
  assert.equal(task.assigned_user_id, b.id)
  assert.equal(task.creator_user_id, a.id)
  const taskPath = `/tasks/${task.id}`
  await call(a, "POST", `${taskPath}/context`, 201, { contextId: context.id })
  const listed = await call<{ items: RecordId[] }>(
    b, "GET", `/tasks?organizationId=${organizationId}&projectId=${projectId}&status=proposed&priority=high&assignee=me`, 200,
  )
  assert(listed.items.some(({ id }) => id === task.id))
  assert.deepEqual((await call<TaskRecord>(b, "GET", taskPath, 200)).context.items, [context.id])

  await call(a, "POST", `${taskPath}/approve`, 403)
  await call(b, "POST", `${taskPath}/start`, 409)
  assert.equal((await call<TaskRecord>(b, "POST", `${taskPath}/approve`, 200)).status, "approved")
  assert.equal((await call<TaskRecord>(b, "POST", `${taskPath}/start`, 200)).status, "in_progress")
  const result = { result: "Use passkeys for phishing-resistant sign-in." }
  assert.equal((await call<TaskRecord>(b, "POST", `${taskPath}/result`, 200, result)).status, "in_review")
  await call(b, "POST", `${taskPath}/complete`, 403)
  assert.equal((await call<TaskRecord>(a, "POST", `${taskPath}/complete`, 200)).status, "completed")
  for (const actor of [a, b]) {
    const completed = await call<TaskRecord>(actor, "GET", taskPath, 200)
    assert.equal(completed.status, "completed")
    assert.equal(completed.result, result.result)
  }

  await call(c, "GET", `/context/${context.id}`, 404)
  await call(c, "GET", search, 404)
  await call(c, "PATCH", `/context/${context.id}`, 404, { title: "Forbidden" })
  await call(c, "POST", "/context", 404, contextInput)
  await call(c, "GET", taskPath, 404)
  await call(c, "GET", `/tasks?organizationId=${organizationId}`, 404)
  await call(c, "PATCH", taskPath, 404, { title: "Forbidden" })
  await call(c, "POST", "/tasks", 404, taskInput)
  await call(c, "POST", `${taskPath}/context`, 404, { contextId: context.id })
  await call(c, "DELETE", `${taskPath}/context/${context.id}`, 404)
  await call(c, "POST", `${taskPath}/complete`, 404)
  return { contextId: context.id, taskId: task.id }
}
