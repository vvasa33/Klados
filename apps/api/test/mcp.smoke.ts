import assert from "node:assert/strict"
import { createClient } from "@supabase/supabase-js"
import type { Actor } from "./support/coordination"
import { mcpCoordination } from "./support/mcp"

function required(name: string) {
  const value = process.env[name]
  if (!value) throw new Error(`Missing environment variable ${name}`)
  return value
}

async function verify() {
  const api = new URL(required("M3_API_URL")).origin
  const supabase = required("SUPABASE_URL")
  const key = required("SUPABASE_PUBLISHABLE_KEY")
  const organizationId = required("M2_ORGANIZATION_ID")
  const projectId = required("M2_PROJECT_ID")
  const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET
  const headers = bypass ? { "x-vercel-protection-bypass": bypass } : undefined

  async function signIn(label: string): Promise<Actor> {
    const client = createClient(supabase, key, { auth: { persistSession: false, autoRefreshToken: false } })
    const { data, error } = await client.auth.signInWithPassword({
      email: required(`M2_${label}_EMAIL`), password: required(`M2_${label}_PASSWORD`),
    })
    assert(!error && data.session, `Could not authenticate smoke user ${label}`)
    return { id: data.user.id, token: data.session.access_token }
  }

  const [a, b, c] = await Promise.all(["A", "B", "C"].map(signIn))
  assert(a && b && c && new Set([a.id, b.id, c.id]).size === 3)
  const id = await mcpCoordination(api, { a, b, c, organizationId, projectId }, headers)
  for (const [actor, expected] of [[b, 1], [c, 0]] as const) {
    const db = createClient(supabase, key, { accessToken: async () => actor.token })
    const agents = await db.from("agents").select("id").eq("id", id)
    assert.ifError(agents.error)
    assert.equal(agents.data?.length, expected)
  }
  console.log("Milestone 3 MCP and direct agent isolation passed for three users")
}

void verify()
