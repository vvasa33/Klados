import assert from "node:assert/strict"
import { createClient } from "@supabase/supabase-js"
import { apiClient, coordination, type Actor } from "./support/coordination"

function required(name: string) {
  const value = process.env[name]
  if (!value) throw new Error(`Missing environment variable ${name}`)
  return value
}

async function verify() {
  const api = new URL(required("M2_API_URL")).origin
  const supabase = required("SUPABASE_URL")
  const key = required("SUPABASE_PUBLISHABLE_KEY")
  const organizationId = required("M2_ORGANIZATION_ID")
  const projectId = required("M2_PROJECT_ID")
  const call = apiClient(api)

  async function signIn(label: string): Promise<Actor> {
    const client = createClient(supabase, key, { auth: { persistSession: false, autoRefreshToken: false } })
    const { data, error } = await client.auth.signInWithPassword({
      email: required(`M2_${label}_EMAIL`),
      password: required(`M2_${label}_PASSWORD`),
    })
    assert(!error && data.session, `Could not authenticate smoke user ${label}`)
    return { id: data.user.id, token: data.session.access_token }
  }

  const [a, b, c] = await Promise.all(["A", "B", "C"].map(signIn))
  assert(a && b && c && new Set([a.id, b.id, c.id]).size === 3)
  for (const [actor, expected] of [[a, true], [b, true], [c, false]] as const) {
    const memberships = await call<{ id: string; role: string }[]>(actor, "GET", "/organizations", 200)
    const membership = memberships.find(({ id }) => id === organizationId)
    assert.equal(Boolean(membership), expected)
    if (actor === a) assert.equal(membership?.role, "member")
    if (actor === c) assert(memberships.some(({ id }) => id !== organizationId))
  }

  const { taskId, contextId } = await coordination(api, { a, b, c, organizationId, projectId })
  const access = (actor: Actor) => createClient(supabase, key, { accessToken: async () => actor.token })
  const allowed = access(b)
  const denied = access(c)
  for (const [table, column, value] of [
    ["context", "id", contextId], ["tasks", "id", taskId], ["task_context", "task_id", taskId],
  ] as const) {
    const foreign = await denied.from(table).select(column).eq(column, value)
    assert.ifError(foreign.error)
    assert.deepEqual(foreign.data, [])
    const own = await allowed.from(table).select(column).eq(column, value)
    assert.ifError(own.error)
    assert.equal(own.data?.length, 1)
  }
  const invalidTransition = await allowed.from("tasks").update({ status: "proposed" }).eq("id", taskId)
  assert.equal(invalidTransition.error?.code, "PT409")
  console.log("Milestone 2 coordination and direct PostgREST isolation passed")
}

void verify()
