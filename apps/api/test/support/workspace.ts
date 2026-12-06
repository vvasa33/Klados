import assert from "node:assert/strict"
import { readdir, readFile } from "node:fs/promises"
import { createServer, type IncomingMessage } from "node:http"
import { once } from "node:events"
import { PGlite, type Transaction } from "@electric-sql/pglite"
import { NestFactory } from "@nestjs/core"
import { AppModule } from "../../src/app.module"

export const fixtures = {
  alice: "00000000-0000-4000-8000-000000000011",
  bob: "00000000-0000-4000-8000-000000000022",
  carol: "00000000-0000-4000-8000-000000000033",
  lab: "00000000-0000-4000-8000-000000000001",
  other: "00000000-0000-4000-8000-000000000002",
  project: "00000000-0000-4000-8000-000000000101",
  secondProject: "00000000-0000-4000-8000-000000000102",
  otherProject: "00000000-0000-4000-8000-000000000103",
}

const accounts = new Map([
  ["alice-token", fixtures.alice], ["bob-token", fixtures.bob], ["carol-token", fixtures.carol],
])
const tables = new Set([
  "memberships", "projects", "context", "tasks", "task_context", "run_web_events",
  "repositories", "task_repositories", "runs", "run_logs", "package_allowlist",
])
const rpcFunctions = new Map([
  ["launch_task", "public.launch_task"],
  ["spawn_child", "public.spawn_child"],
  ["set_run_token_hash", "public.set_run_token_hash"],
  ["claim_run", "public.claim_run"],
  ["touch_run", "public.touch_run"],
  ["apply_run_outcome", "public.apply_run_outcome"],
  ["report_run_usage", "public.report_run_usage"],
  ["append_run_log", "public.append_run_log"],
])

function identifier(name: string) {
  assert.match(name, /^[a-z_]+$/)
  return `"${name}"`
}

async function body(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(chunk)
  if (!chunks.length) return {}
  return JSON.parse(Buffer.concat(chunks).toString())
}

function mapCode(error: unknown) {
  const code = (error as { code?: string }).code ?? "TEST"
  return code === "42501" ? 403 : code === "P0002" ? 404 : code === "PT409" ? 409 : 400
}

async function rpc(tx: Transaction, name: string, args: Record<string, unknown>) {
  const target = rpcFunctions.get(name)
  assert(target, `Unexpected rpc ${name}`)
  const params: unknown[] = []
  const bind = (value: unknown) => `$${params.push(value)}`
  const entries = Object.entries(args)
  const sql = `select ${target}(${entries.map(([key, value]) => `${identifier(key)} => ${bind(value)}`).join(", ")}) as result`
  const rows = (await tx.query(sql, params)).rows as { result: unknown }[]
  return rows[0]?.result
}

// The SDK sends real HTTP requests. This adapter implements only the PostgREST grammar
// exercised by the services and executes the resulting SQL under caller RLS in PGlite.
async function query(tx: Transaction, request: IncomingMessage, path: URL) {
  const parts = path.pathname.split("/").filter(Boolean)
  const rpcIndex = parts.indexOf("rpc")
  if (rpcIndex >= 0) {
    const name = parts[rpcIndex + 1] ?? ""
    return [await rpc(tx, name, await body(request))]
  }

  const table = parts.at(-1) ?? ""
  assert(tables.has(table), `Unexpected table ${table}`)
  const params: unknown[] = []
  const bind = (value: unknown) => `$${params.push(value)}`
  const select = path.searchParams.get("select")?.split(",").map(identifier).join(", ")
  const filters: string[] = []
  for (const [key, value] of path.searchParams) {
    if (["select", "order", "offset", "limit"].includes(key)) continue
    const column = identifier(key)
    if (value.startsWith("eq.")) filters.push(`${column} = ${bind(value.slice(3))}`)
    else if (value.startsWith("gte.")) filters.push(`${column} >= ${bind(value.slice(4))}`)
    else if (value.startsWith("in.(") && value.endsWith(")")) {
      const entries = value.slice("in.(".length, -1).split(",").map((entry) => bind(entry))
      filters.push(`${column} in (${entries.join(", ")})`)
    } else if (value === "is.null") filters.push(`${column} is null`)
    else if (value.startsWith("wfts(english).")) {
      filters.push(`${column} @@ websearch_to_tsquery('english', ${bind(value.slice("wfts(english).".length))})`)
    } else throw new Error(`Unexpected filter ${key}`)
  }
  const where = filters.length ? ` where ${filters.join(" and ")}` : ""
  const from = `public.${identifier(table)}`
  const returning = select ? ` returning ${select}` : ""
  let sql: string

  switch (request.method) {
    case "GET": {
      const order = path.searchParams.get("order")?.split(",").map((entry) => {
        const [name = "", direction] = entry.split(".")
        assert(direction === "asc" || direction === "desc")
        return `${identifier(name)} ${direction}`
      }).join(", ")
      const limit = path.searchParams.get("limit")
      const offset = path.searchParams.get("offset")
      sql = `select ${select ?? "*"} from ${from}${where}`
      if (order) sql += ` order by ${order}`
      if (limit) sql += ` limit ${bind(limit)}`
      if (offset) sql += ` offset ${bind(offset)}`
      break
    }
    case "POST": {
      const fields = Object.entries(await body(request))
      sql = `insert into ${from} (${fields.map(([name]) => identifier(name)).join(", ")}) values
        (${fields.map(([, value]) => bind(value)).join(", ")})${returning}`
      break
    }
    case "PATCH": {
      const fields = Object.entries(await body(request))
      sql = `update ${from} set ${fields.map(([name, value]) => `${identifier(name)} = ${bind(value)}`).join(", ")}${where}${returning}`
      break
    }
    case "DELETE":
      sql = `delete from ${from}${where}${returning}`
      break
    default:
      throw new Error("Unexpected HTTP method")
  }

  return (await tx.query(sql, params)).rows
}

async function assume(tx: Transaction, id: string) {
  await tx.exec("set local role authenticated")
  await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [id])
}

export async function workspace() {
  const db = new PGlite()
  const dataApi = createServer(async (request, response) => {
    const token = request.headers.authorization?.slice(7) ?? ""
    const isSystem = token === "system-token"
    const impersonated = /^as\.(.+)$/.exec(token)?.[1]
    const userId = isSystem ? undefined : accounts.get(token) ??
      (impersonated && [fixtures.alice, fixtures.bob, fixtures.carol].includes(impersonated) ? impersonated : undefined)
    response.setHeader("Content-Type", "application/json")
    if (!isSystem && !userId) {
      response.writeHead(401).end(JSON.stringify({ message: "Invalid token" }))
      return
    }
  if (token === "system-token" && (request.url ?? "").includes("/auth/v1/user")) {
      response.writeHead(401).end(JSON.stringify({ message: "Invalid token" }))
      return
    }
    const path = new URL(request.url ?? "/", "http://localhost")
    if (path.pathname === "/auth/v1/user") {
      response.end(JSON.stringify({ id: userId, aud: "authenticated" }))
      return
    }
    try {
      const rows = await db.transaction(async (tx) => {
        if (!isSystem) await assume(tx, userId!)
        return query(tx, request, path)
      })
      if (request.headers.accept?.includes("application/vnd.pgrst.object+json")) {
        if (rows.length !== 1) {
          response.writeHead(406).end(JSON.stringify({ code: "PGRST116", details: `The result contains ${rows.length} rows` }))
          return
        }
        response.end(JSON.stringify(rows[0]))
      } else {
        response.end(JSON.stringify(rows))
      }
    } catch (error) {
      response.writeHead(mapCode(error)).end(JSON.stringify({ code: (error as { code?: string }).code ?? "TEST", message: String(error) }))
    }
  })

  let api: Awaited<ReturnType<typeof NestFactory.create>> | undefined
  const close = async () => {
    await api?.close()
    if (dataApi.listening) {
      await new Promise<void>((resolve, reject) => dataApi.close((error) => error ? reject(error) : resolve()))
    }
    await db.close()
  }
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql stable as
        $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      grant usage on schema auth to authenticated;
    `)
    const migrations = "../../supabase/migrations"
    for (const name of (await readdir(migrations)).filter((name) => name.endsWith(".sql")).sort()) {
      await db.exec(await readFile(`${migrations}/${name}`, "utf8"))
    }
    const { alice, bob, carol, lab, other, project, secondProject, otherProject } = fixtures
    await db.query("insert into auth.users values ($1), ($2), ($3)", [alice, bob, carol])
    await db.query("insert into organizations (id, name, slug) values ($1, 'Lab', 'lab'), ($2, 'Other', 'other')", [lab, other])
    await db.query("insert into memberships values ($1, $2, 'member'), ($1, $3, 'member'), ($4, $5, 'owner')", [lab, alice, bob, other, carol])
    await db.query(`
      insert into projects (id, organization_id, name, slug) values
      ($1, $2, 'Primary', 'primary'), ($3, $2, 'Secondary', 'secondary'), ($4, $5, 'Other', 'other')
    `, [project, lab, secondProject, otherProject, other])

    dataApi.listen(0, "127.0.0.1")
    await once(dataApi, "listening")
    const address = dataApi.address()
    assert(address && typeof address !== "string")
    process.env.SUPABASE_URL = `http://127.0.0.1:${address.port}`
    process.env.SUPABASE_PUBLISHABLE_KEY = "test-publishable-key"
    process.env.SUPABASE_SECRET_KEY = "system-token"
    process.env.RUN_TOKEN_SIGNING_KEY = "test-run-token-signing-key"
    process.env.CRON_SECRET = "test-cron"
    process.env.KLADOS_FAKE_WEB = "1"
    process.env.KLADOS_FAKE_GITHUB = "1"
    process.env.KLADOS_FAKE_HOST_AUTH = "1"
    delete process.env.KLADOS_EXECUTION_PROVIDER
    api = await NestFactory.create(AppModule, { logger: false, abortOnError: false })
    await api.listen(0, "127.0.0.1")
    return {
      url: await api.getUrl(),
      close,
      asUser: <T>(id: string, callback: (tx: Transaction) => Promise<T>) =>
        db.transaction(async (tx) => {
          await assume(tx, id)
          return callback(tx)
        }),
      asOwner: <T>(callback: (tx: Transaction) => Promise<T>) => db.transaction(async (tx) => callback(tx)),
    }
  } catch (error) {
    await close()
    throw error
  }
}