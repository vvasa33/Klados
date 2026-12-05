import "reflect-metadata"
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { createServer } from "node:http"
import { once } from "node:events"
import { after, before, test } from "node:test"
import { PGlite } from "@electric-sql/pglite"
import { NestFactory } from "@nestjs/core"
import { AppModule } from "../src/app.module"

const alice = "00000000-0000-4000-8000-000000000011"
const bob = "00000000-0000-4000-8000-000000000022"
const lab = "00000000-0000-4000-8000-000000000001"
const other = "00000000-0000-4000-8000-000000000002"
const db = new PGlite()
let api: Awaited<ReturnType<typeof NestFactory.create>>
let url: string

// This adapter replaces Auth and PostgREST HTTP, while SQL queries run against PostgreSQL.
const supabase = createServer(async (req, res) => {
  const token = req.headers.authorization?.split(" ")[1]
  const userId = token === "alice-token" ? alice : token === "bob-token" ? bob : null
  res.setHeader("Content-Type", "application/json")
  if (!userId) {
    res.writeHead(401).end(JSON.stringify({ message: "Invalid token" }))
    return
  }
  const path = new URL(req.url ?? "/", "http://localhost")
  if (path.pathname === "/auth/v1/user") {
    res.end(JSON.stringify({ id: userId, aud: "authenticated" }))
    return
  }
  try {
    const rows = await db.transaction(async (tx) => {
      await tx.exec("set local role authenticated")
      await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [userId])
      switch (path.pathname) {
        case "/rest/v1/memberships": {
          const org = path.searchParams.get("organization_id")?.slice(3)
          if (org) {
            return (await tx.query(
              "select role from memberships where organization_id = $1 and user_id = $2", [org, userId],
            )).rows
          }
          return (await tx.query(`
            select memberships.role, json_build_object('id', organizations.id, 'name', organizations.name,
              'slug', organizations.slug) as organization
            from memberships join organizations on organizations.id = memberships.organization_id
            where memberships.user_id = $1 order by organization_id limit 100
          `, [userId])).rows
        }
        case "/rest/v1/projects":
          return (await tx.query("select id, organization_id, name, slug from projects where organization_id = $1",
            [path.searchParams.get("organization_id")?.slice(3)])).rows
        case "/rest/v1/users":
          return (await tx.query("select id, display_name from users where id = $1", [userId])).rows
        default:
          throw new Error("Unexpected Data API request")
      }
    })
    res.end(JSON.stringify(rows))
  } catch (error) {
    res.writeHead(500).end(JSON.stringify({ message: String(error) }))
  }
})

before(async () => {
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated;
  `)
  await db.exec(await readFile("../../supabase/migrations/20261205000100_tenancy.sql", "utf8"))
  await db.exec(await readFile("../../supabase/seed.sql", "utf8"))
  await db.query("insert into auth.users values ($1), ($2)", [alice, bob])
  await db.query("insert into memberships values ($1, $2, 'owner'), ($3, $4, 'member')", [lab, alice, other, bob])
  supabase.listen(0, "127.0.0.1")
  await once(supabase, "listening")
  const address = supabase.address()
  assert(address && typeof address !== "string")
  process.env.SUPABASE_URL = `http://127.0.0.1:${address.port}`
  process.env.SUPABASE_PUBLISHABLE_KEY = "test-public-key"
  api = await NestFactory.create(AppModule, { logger: false, abortOnError: false })
  await api.listen(0, "127.0.0.1")
  url = await api.getUrl()
})

after(async () => {
  await api?.close()
  if (supabase.listening) {
    await new Promise<void>((resolve, reject) => supabase.close((error) => error ? reject(error) : resolve()))
  }
  await db.close()
})

function get(path: string, token?: string) {
  return fetch(`${url}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
}

test("requires a verified token and returns the caller's profile", async () => {
  assert.equal((await get("/health")).status, 200)
  assert.equal((await get("/me")).status, 401)
  assert.equal((await get("/me", "forged")).status, 401)
  const response = await get("/me", "alice-token")
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { id: alice, display_name: null })
})

test("limits organization discovery and project access for both tenants", async () => {
  for (const [token, allowed, denied] of [["alice-token", lab, other], ["bob-token", other, lab]] as const) {
    const response = await get("/organizations", token)
    assert.equal(response.status, 200)
    assert.deepEqual((await response.json()).map((row: { id: string }) => row.id), [allowed])
    assert.equal((await get(`/organizations/${denied}/projects`, token)).status, 404)
    const projects = await get(`/organizations/${allowed}/projects`, token)
    assert.equal(projects.status, 200)
    assert.deepEqual((await projects.json()).map((row: { organization_id: string }) => row.organization_id), [allowed])
    assert.equal((await get("/organizations/not-a-uuid/projects", token)).status, 400)
  }
})

test("enforces isolation even when callers query the database directly", async () => {
  await db.transaction(async (tx) => {
    await tx.exec("set local role authenticated")
    await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [alice])
    for (const query of [
      ["select id from organizations where id = $1", other],
      ["select id from projects where organization_id = $1", other],
      ["select user_id from memberships where user_id = $1", bob],
      ["select id from users where id = $1", bob],
    ] as const) {
      assert.deepEqual((await tx.query(query[0], [query[1]])).rows, [])
    }
  })
  await assert.rejects(db.transaction(async (tx) => {
    await tx.exec("set local role authenticated")
    await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [alice])
    await tx.query("insert into memberships values ($1, $2, 'owner')", [other, alice])
  }), /permission denied/)
})
