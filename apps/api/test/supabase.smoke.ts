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
const origin = new URL(required("WEB_ORIGIN")).origin
const tenants = ["FIRST", "SECOND"].map((prefix) => ({
  email: required(`${prefix}_EMAIL`),
  password: required(`${prefix}_PASSWORD`),
  organization: required(`${prefix}_ORGANIZATION_ID`),
}))

async function verify() {
  assert.equal((await fetch(`${api}/health`)).status, 200)
  assert.equal((await fetch(`${api}/me`)).status, 401)
  assert.equal((await fetch(`${api}/me`, {
    headers: { Authorization: "Bearer klados-smoke-invalid-token" },
  })).status, 401)
  assert.equal(new Set(tenants.map(({ organization }) => organization)).size, tenants.length)

  for (const candidate of [origin, "https://untrusted.invalid"]) {
    const preflight = await fetch(`${api}/organizations`, {
      method: "OPTIONS",
      headers: {
        Origin: candidate,
        "Access-Control-Request-Method": "GET",
        "Access-Control-Request-Headers": "authorization",
      },
    })
    assert.equal(preflight.headers.get("access-control-allow-origin") === candidate, candidate === origin)
    if (candidate === origin) {
      assert(preflight.ok)
      assert.match(preflight.headers.get("access-control-allow-headers") ?? "", /\bauthorization\b/i)
    }
  }

  for (const tenant of tenants) {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: tenant.email,
      password: tenant.password,
    })
    assert(!error && data.session, "Failed to authenticate a smoke-test account")
    const token = data.session.access_token
    const headers = { Authorization: `Bearer ${token}`, Origin: origin }
    const profile = await fetch(`${api}/me`, { headers })
    assert.equal(profile.status, 200)
    assert.equal((await profile.json()).id, data.user.id)

    const organizations = await fetch(`${api}/organizations`, { headers })
    assert.equal(organizations.status, 200)
    assert.equal(organizations.headers.get("access-control-allow-origin"), origin)
    const organizationRows: { id: string }[] = await organizations.json()
    assert(organizationRows.some(({ id }) => id === tenant.organization))

    for (const { organization } of tenants) {
      const projects = await fetch(`${api}/organizations/${organization}/projects`, { headers })
      if (organization === tenant.organization) {
        assert.equal(projects.status, 200)
        const projectRows: { organization_id: string }[] = await projects.json()
        assert(projectRows.length > 0)
        assert(projectRows.every(({ organization_id }) => organization_id === organization))
      } else {
        assert.equal(projects.status, 404)
        assert(!organizationRows.some(({ id }) => id === organization))
        const db = createClient(required("SUPABASE_URL"), required("SUPABASE_PUBLISHABLE_KEY"), {
          accessToken: async () => token,
        })
        const hidden = await db.from("organizations").select("id").eq("id", organization)
        assert.ifError(hidden.error)
        assert.deepEqual(hidden.data, [])
        const hiddenProjects = await db.from("projects").select("id").eq("organization_id", organization)
        assert.ifError(hiddenProjects.error)
        assert.deepEqual(hiddenProjects.data, [])
      }
    }
  }
  console.log("Supabase smoke test passed for two authenticated tenants")
}

void verify()
