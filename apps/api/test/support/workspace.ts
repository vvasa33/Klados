import assert from "node:assert/strict"
import { readdir, readFile } from "node:fs/promises"
import { createServer, type IncomingMessage } from "node:http"
import { once } from "node:events"
import { PGlite, type Transaction } from "@electric-sql/pglite"
import { NestFactory } from "@nestjs/core"
import { AppModule } from "../../src/app.module"
import { EXECUTION_RUNTIME, type ExecutionRuntime } from "../../src/execution/execution.service"
import { SlackClient } from "../../src/intelligence/slack.client"
import { MeetClient } from "../../src/calls/meet.client"
import { GitHubClient } from "../../src/github/github.client"
import type { ExecutionProvider } from "../../src/execution/providers/provider.interface"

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
const tables = new Set(["memberships", "projects", "context", "tasks", "task_context", "agents", "agent_runs", "structural_graphs", "github_repositories", "github_deliveries",
  "slack_oauth_states", "slack_installations", "slack_channels", "slack_users", "ingestion_events", "task_coordination", "task_dependencies",
  "meet_calls", "meet_connections", "meet_transcript_entries", "meet_call_items", "meet_oauth_states"])

function identifier(name: string) {
  assert.match(name, /^[a-z_]+$/)
  return `"${name}"`
}

async function body(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(chunk)
  return JSON.parse(Buffer.concat(chunks).toString())
}

// The SDK sends real HTTP requests. This adapter implements only the PostgREST grammar
// exercised by the services and executes the resulting SQL under caller RLS in PGlite.
async function query(tx: Transaction, request: IncomingMessage, path: URL) {
  if (path.pathname === "/rest/v1/rpc/reserve_agent_run") {
    const input = await body(request)
    return (await tx.query("select * from reserve_agent_run($1,$2,$3,$4,$5,$6,$7)",
      [input.actor, input.request_key, input.agent_key, input.task_key, input.run_prompt, input.run_provider, input.expected_revision])).rows
  }
  if (path.pathname === "/rest/v1/rpc/publish_run_finding") {
    const input = await body(request)
    return (await tx.query("select * from publish_run_finding($1,$2,$3)",
      [input.run_key, input.finding_title, input.finding_content])).rows
  }
  if (path.pathname === "/rest/v1/rpc/reserve_github_refresh") {
    const input = await body(request)
    return (await tx.query("select * from reserve_github_refresh($1,$2)", [input.repo_id, input.job_id])).rows
  }
  if (path.pathname === "/rest/v1/rpc/ingest_github_delivery") {
    const input = await body(request)
    const result = await tx.query<{ value: string | null }>("select ingest_github_delivery($1,$2,$3,$4,$5,$6,$7,$8,$9) value",
      [input.delivery, input.installation, input.repository_id_arg, input.revoked, input.record_title,
        input.record_content, input.record_source, input.branch, input.revision])
    return result.rows[0]?.value
  }
  if (path.pathname === "/rest/v1/rpc/finish_github_refresh") {
    const input = await body(request)
    const result = await tx.query<{ value: string | null }>("select finish_github_refresh($1,$2,$3,$4) value",
      [input.job_id, input.artifact_digest, input.artifact_graph, input.failure])
    return result.rows[0]?.value
  }
  const intelligenceRpc = {
    ingest_slack_message: ["workspace_id", "channel_id", "event_id", "thread_id", "author_id", "occurred", "url", "message"],
    disconnect_slack: ["workspace_id", "channel_id", "control_id"],
    reserve_ingestion: ["project_key", "job_key"],
    ready_ingestion_projects: [],
    claim_ingestion: ["job_key"],
    finish_ingestion: ["job_key", "findings", "failed"],
    link_task_dependency: ["task_key", "prerequisite"],
    claim_coordinated_task: ["task_key"],
    submit_coordinated_task: ["task_key", "claim", "outcome"],
    propose_task_followup: ["task_key", "headline", "evidence", "handoff"],
    create_workspace: ["workspace_name", "workspace_slug"],
    create_workspace_project: ["org", "project_name", "project_slug"],
    invite_workspace_member: ["org", "invite_email"],
    join_workspace: ["invite"],
    workspace_members: ["org"],
    change_workspace_member: ["org", "member_id", "next_role"],
    register_meet_call: ["org", "project", "actor", "conference_key", "space_key", "link"],
    record_meet_event: ["delivery", "conference_key"],
    reserve_meet_poll: [],
    store_meet_transcript: ["call_key", "entries", "incomplete"],
    finish_meet_extraction: ["call_key", "job_key", "items", "failed"],
    review_meet_call: ["call_key", "action"],
    clarify_meet_item: ["call_key", "item_key", "task_title", "task_description", "criteria", "assignee"],
    meet_eligible_members: ["org"],
    expire_meet_data: [],
  } as const
  const rpc = path.pathname.split("/").at(-1) as keyof typeof intelligenceRpc
  if (path.pathname.startsWith("/rest/v1/rpc/") && Object.hasOwn(intelligenceRpc, rpc)) {
    const input = await body(request)
    const keys = intelligenceRpc[rpc]
    const args = keys.map((key) => ["findings", "items", "entries"].includes(key) ? JSON.stringify(input[key]) : input[key])
    const call = `${identifier(rpc)}(${keys.map((_, index) => `$${index + 1}`).join(",")})`
    if (["claim_ingestion", "workspace_members", "ready_ingestion_projects", "reserve_meet_poll", "meet_eligible_members"].includes(rpc)) return (await tx.query(`select * from ${call}`, args)).rows
    return (await tx.query<{ value: boolean | string | null }>(`select ${call} as value`, args)).rows[0]?.value ?? null
  }
  const storagePrefix = "/storage/v1/object/structural-graphs/"
  if (request.method === "POST" && path.pathname.startsWith(storagePrefix)) {
    for await (const _chunk of request) { void _chunk }
    const name = decodeURIComponent(path.pathname.slice(storagePrefix.length))
    await tx.query("insert into storage.objects (bucket_id,name) values ('structural-graphs',$1)", [name])
    return { Key: `structural-graphs/${name}` }
  }
  const table = path.pathname.split("/").at(-1) ?? ""
  assert(tables.has(table), `Unexpected table ${table}`)
  const params: unknown[] = []
  const bind = (value: unknown) => `$${params.push(value)}`
  const select = path.searchParams.get("select")?.split(",").map((name) => {
    if (name === "*") return name
    const column = identifier(name)
    return ["updated_at", "agent_revision"].includes(name) ? `${column}::text as ${column}` : column
  }).join(", ")
  const filters: string[] = []
  for (const [key, value] of path.searchParams) {
    if (["select", "order", "offset", "limit", "on_conflict"].includes(key)) continue
    const column = identifier(key)
    if (value.startsWith("eq.")) {
      const operand = value.slice(3)
      filters.push(`${column} = ${bind(key === "active" ? operand === "true" : operand)}`)
    }
    else if (value.startsWith("gt.")) filters.push(`${column} > ${bind(value.slice(3))}`)
    else if (value.startsWith("cs.")) filters.push(`${column} @> ${bind(value.slice(3))}::jsonb`)
    else if (value === "is.null") filters.push(`${column} is null`)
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
      const conflicts: Record<string, string> = {
        slack_users: " on conflict (workspace,external_user) do update set user_id = excluded.user_id",
        meet_connections: " on conflict (organization_id,user_id) do update set google_user = excluded.google_user, refresh_token = excluded.refresh_token",
      }
      const upsert = request.headers.prefer?.includes("resolution=merge-duplicates") ? conflicts[table] ?? "" : ""
      sql = `insert into ${from} (${fields.map(([name]) => identifier(name)).join(", ")}) values
        (${fields.map(([, value]) => bind(value)).join(", ")})${upsert}${returning}`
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

export async function workspace(provider?: ExecutionProvider, aliceRole: "member" | "owner" = "member") {
  const db = new PGlite()
  const dataApi = createServer(async (request, response) => {
    const token = request.headers.authorization?.slice(7) ?? ""
    const userId = accounts.get(token)
    response.setHeader("Content-Type", "application/json")
    const service = token === "test-service-role-key"
    if (!userId && !service) {
      const expired = token === "expired-token"
      response.writeHead(401).end(JSON.stringify({
        code: expired ? "session_expired" : "bad_jwt",
        message: expired ? "JWT expired" : "Invalid token",
      }))
      return
    }
    const path = new URL(request.url ?? "/", "http://localhost")
    if (path.pathname === "/auth/v1/user") {
      response.end(JSON.stringify({ id: userId, aud: "authenticated" }))
      return
    }
    try {
      const rows = await db.transaction(async (tx) => {
        if (userId) await assume(tx, userId)
        else await tx.exec("set local role service_role")
        return query(tx, request, path)
      })
      if (!Array.isArray(rows)) {
        response.end(JSON.stringify(rows))
        return
      }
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
      const code = (error as { code?: string }).code ?? "TEST"
      if (code === "23505" && service && path.pathname.startsWith("/storage/v1/object/structural-graphs/")) {
        response.writeHead(400).end(JSON.stringify({ error: "Duplicate", message: "Asset Already Exists" }))
        return
      }
      const status = code === "42501" ? 403 : code === "23505" ? 409 : 400
      response.writeHead(status).end(JSON.stringify({ code, statusCode: String(status), message: String(error) }))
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
      create role service_role bypassrls;
      create schema storage;
      create table storage.buckets (
        id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]
      );
      create table storage.objects (bucket_id text references storage.buckets, name text, primary key (bucket_id,name));
      alter table storage.objects enable row level security;
      grant usage on schema storage to authenticated;
      grant select, insert on storage.objects to authenticated;
      grant usage on schema storage to service_role;
      grant insert on storage.objects to service_role;
      create schema auth;
      create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz);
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
    await db.query("insert into memberships values ($1, $2, $6), ($1, $3, 'member'), ($4, $5, 'owner')", [lab, alice, bob, other, carol, aliceRole])
    await db.query(`
      insert into projects (id, organization_id, name, slug) values
      ($1, $2, 'Primary', 'primary'), ($3, $2, 'Secondary', 'secondary'), ($4, $5, 'Other', 'other')
    `, [project, lab, secondProject, otherProject, other])

    await db.query("update auth.users set email = 'bob@example.com', email_confirmed_at = now() where id = $1", [bob])
    await db.query("update auth.users set email = 'carol@example.com', email_confirmed_at = now() where id = $1", [carol])
    dataApi.listen(0, "127.0.0.1")
    await once(dataApi, "listening")
    const address = dataApi.address()
    assert(address && typeof address !== "string")
    process.env.SUPABASE_URL = `http://127.0.0.1:${address.port}`
    process.env.SUPABASE_PUBLISHABLE_KEY = "test-publishable-key"
    process.env.SUPABASE_SECRET_KEY = "test-service-role-key"
    process.env.EXECUTION_PROVIDER = "mock"
    process.env.EXECUTION_SIGNING_SECRET = "test-only-signing-material-for-local-execution"
    api = await NestFactory.create(AppModule, { logger: false, abortOnError: false, rawBody: true })
    if (provider) api.get<ExecutionRuntime>(EXECUTION_RUNTIME).provider = () => provider
    await api.listen(0, "127.0.0.1")
    return {
      url: await api.getUrl(),
      close,
      github: api.get(GitHubClient),
      slack: api.get(SlackClient),
      meet: api.get(MeetClient),
      db,
      asUser: <T>(id: string, callback: (tx: Transaction) => Promise<T>) =>
        db.transaction(async (tx) => {
          await assume(tx, id)
          return callback(tx)
        }),
    }
  } catch (error) {
    await close()
    throw error
  }
}
