import assert from "node:assert/strict"
import { createClient } from "@supabase/supabase-js"

function required(name: string) {
  const value = process.env[name]
  if (!value) throw new Error(`Missing environment variable ${name}`)
  return value
}

const supabase = createClient(required("SUPABASE_URL"), required("SUPABASE_PUBLISHABLE_KEY"), {
  auth: { persistSession: false, autoRefreshToken: false },
})
const api = required("KLADOS_API_URL").replace(/\/$/, "")
const tenants = ["FIRST", "SECOND"].map((prefix) => ({
  email: required(`${prefix}_EMAIL`),
  password: required(`${prefix}_PASSWORD`),
  organization: required(`${prefix}_ORGANIZATION_ID`),
}))

async function verify() {
  assert.equal((await fetch(`${api}/health`)).status, 200)
  assert.equal((await fetch(`${api}/me`)).status, 401)
  assert.equal(new Set(tenants.map(({ organization }) => organization)).size, tenants.length)

  for (const tenant of tenants) {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: tenant.email,
      password: tenant.password,
    })
    assert(!error && data.session, "Failed to authenticate a smoke-test account")
    const token = data.session.access_token
    const headers = { Authorization: `Bearer ${token}` }
    const profile = await fetch(`${api}/me`, { headers })
    assert.equal(profile.status, 200)
    assert.equal((await profile.json()).id, data.user.id)

    const organizations = await fetch(`${api}/organizations`, { headers })
    assert.equal(organizations.status, 200)
    const organizationRows: { id: string }[] = await organizations.json()
    assert(organizationRows.some(({ id }) => id === tenant.organization))

    for (const { organization } of tenants) {
      const projects = await fetch(`${api}/organizations/${organization}/projects`, { headers })
      if (organization === tenant.organization) {
        assert.equal(projects.status, 200)
      } else {
        assert.equal(projects.status, 404)
        assert(!organizationRows.some(({ id }) => id === organization))
        const db = createClient(required("SUPABASE_URL"), required("SUPABASE_PUBLISHABLE_KEY"), {
          accessToken: async () => token,
        })
        const hidden = await db.from("organizations").select("id").eq("id", organization)
        assert.ifError(hidden.error)
        assert.deepEqual(hidden.data, [])
      }
    }
  }
  console.log("Supabase smoke test passed for two authenticated tenants")
}

void verify()
