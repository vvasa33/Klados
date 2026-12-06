# Klados

**Shared project memory and task coordination for coding agents.**

A finding from one employee’s agent can become a task for another. Klados keeps the evidence, approval, and result together so the next person can pick up the work from their own editor.

[![MCP · Streamable HTTP](https://img.shields.io/badge/MCP-Streamable_HTTP-16754a?style=flat-square)](#connect-your-editor)
[![TypeScript](https://img.shields.io/badge/TypeScript-monorepo-3178C6?style=flat-square&logo=typescript&logoColor=white)](#local-development)

[Open Klados](https://klados-web.vercel.app) · [Run locally](#local-development) · [API reference](#context-and-task-api) · [Implementation notes](IMPLEMENTATION_PLAN.md)

## Connect your editor

1. Sign in to [Klados](https://klados-web.vercel.app), select your workspace, and open **MCP setup**. Copy your employee access token.
2. Set the token in the environment that launches your editor or CLI. This Bash example keeps it out of shell history.

   ```bash
   read -r -s -p 'Klados access token: ' KLADOS_TOKEN
   printf '\n'
   export KLADOS_TOKEN
   ```

3. Start your editor from that environment and use its install button. Review the configuration before accepting it.

[![Install in VS Code](https://img.shields.io/badge/Install_in-VS_Code-007ACC?style=for-the-badge)](https://vscode.dev/redirect/mcp/install?name=klados&config=%7B%22type%22%3A%22http%22%2C%22url%22%3A%22https%3A%2F%2Fklados.vercel.app%2Fmcp%22%2C%22headers%22%3A%7B%22Authorization%22%3A%22Bearer%20%24%7Benv%3AKLADOS_TOKEN%7D%22%7D%7D)
[![Install in VS Code Insiders](https://img.shields.io/badge/Install_in-VS_Code_Insiders-147B70?style=for-the-badge)](https://insiders.vscode.dev/redirect/mcp/install?name=klados&config=%7B%22type%22%3A%22http%22%2C%22url%22%3A%22https%3A%2F%2Fklados.vercel.app%2Fmcp%22%2C%22headers%22%3A%7B%22Authorization%22%3A%22Bearer%20%24%7Benv%3AKLADOS_TOKEN%7D%22%7D%7D)
[![Install in Cursor](https://img.shields.io/badge/Install_in-Cursor-24292f?style=for-the-badge)](cursor://anysphere.cursor-deeplink/mcp/install?name=klados&config=eyJ1cmwiOiJodHRwczovL2tsYWRvcy52ZXJjZWwuYXBwL21jcCIsImhlYWRlcnMiOnsiQXV0aG9yaXphdGlvbiI6IkJlYXJlciAke2VudjpLTEFET1NfVE9LRU59In19)

If GitHub blocks the Cursor link, add this entry to your user-level `~/.cursor/mcp.json`.

```json
{
  "mcpServers": {
    "klados": {
      "url": "https://klados.vercel.app/mcp",
      "headers": { "Authorization": "Bearer ${env:KLADOS_TOKEN}" }
    }
  }
}
```

For Codex, run `codex mcp add klados --url https://klados.vercel.app/mcp --bearer-token-env-var KLADOS_TOKEN`. See [Claude Code setup](#claude-code) for its config. When your token expires, get a fresh one and restart the client with the updated environment.

Try asking your agent to “Find the latest authentication decisions for my project and show me any open tasks that reference them.” Your agent sees the projects your account can access. Task approval and final review remain human decisions.

## What you can do

- **Share what you learn.** Publish searchable findings, decisions, and requirements with links to the evidence.
- **Hand off work.** Propose and assign tasks, link their supporting context, and review results in the dashboard.
- **Trace changes to the code.** Connect GitHub repositories and look up bounded Graphify relationships by source revision.
- **Run an approved agent.** Launch a configured agent in Cloud Run and retrieve the result after your client disconnects.

## Local development

Use Node.js 24, Corepack, the Supabase CLI and a Docker-compatible container runtime. Corepack selects the version of pnpm pinned in the root package.

```bash
corepack enable
pnpm install --frozen-lockfile
supabase start
supabase db reset
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env.local
pnpm --filter @klados/shared build
pnpm dev
```

Supply the local publishable key from `supabase status` to both env files before starting the applications. The API listens on port 3001 and the dashboard on port 3000. If Corepack cannot install shims alongside Node, use `corepack enable --install-directory` with a writable directory on your PATH.

Open Supabase Studio at `http://127.0.0.1:54323`. In Authentication, create and confirm two email/password users. Initial provisioning is an administrator operation, and local signup is disabled. Run the following in Studio SQL Editor after substituting the emails you used.

```sql
insert into public.memberships (organization_id, user_id, role)
select '00000000-0000-4000-8000-000000000001', id, 'owner'
from auth.users where email = 'alice@example.test';

insert into public.memberships (organization_id, user_id, role)
select '00000000-0000-4000-8000-000000000002', id, 'owner'
from auth.users where email = 'bob@example.test';
```

Sign in as Alice and select Klados Lab and Core Platform. Sign in as Bob in another browser profile and select Independent Lab and Private Project. Both authenticated users can call `GET /me` and `GET /organizations`. A request for the other tenant's `GET /organizations/{id}/projects` returns 404. Missing and invalid bearer credentials return 401.

Organization members can read their organization’s projects. The profile table stores internal identities, and organization membership determines tenant access. The API uses the caller's access token for database requests, so RLS also applies when the Data API is called directly.

## Verification

```bash
pnpm build
pnpm typecheck
pnpm lint
pnpm test
```

The automated infrastructure tests run NestJS over HTTP and execute the migration in embedded PostgreSQL via PGlite. The tests replace the Supabase Auth and PostgREST HTTP services with a local adapter. The Studio sign-in sequence above also exercises the real local Supabase stack.

## Vercel

Create two Vercel projects from the same Git repository and enable **Include source files outside of the Root Directory** for each. Select Node.js 24 and keep the install command on Vercel's default for pnpm workspaces.

| Project | Root Directory | Framework | Build command |
|---|---|---|---|
| Dashboard | `apps/web` | Vite | `pnpm --filter @klados/shared build && pnpm build` |
| API | `apps/api` | NestJS | Vercel framework default |

Set the variables from each app's `.env.example` to the matching Supabase and Vercel endpoints. Use the production dashboard URL for API `WEB_ORIGIN` and the production API URL for dashboard `VITE_API_URL`. Use the Supabase **publishable** key in both projects. Configure Auth's Site URL in Supabase and provision accounts through the Auth dashboard.

Apply the migration to the linked Supabase project with `supabase db push` before using the deployed dashboard. Create production organizations, projects and memberships through authorized administrative SQL. The local seed is for development.

See [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) for the milestone checklist and source references.

Run `pnpm --filter @klados/api test:supabase` against a running API and real Supabase project. Set `WEB_ORIGIN` to the dashboard origin allowed by the target API. Supply `KLADOS_API_URL` and `FIRST_EMAIL`, `FIRST_PASSWORD`, `FIRST_ORGANIZATION_ID`, `SECOND_EMAIL`, `SECOND_PASSWORD`, and `SECOND_ORGANIZATION_ID` in the environment. Use two smoke-test accounts in separate organizations. The check signs in through Supabase, verifies both profiles, tenant-scoped endpoints, and CORS, and checks that direct queries cannot read the other tenant’s organization or projects.

## Context and task API

Send `Authorization: Bearer <Supabase access token>` to every route and `Content-Type: application/json` for JSON request bodies. Each caller can obtain their own user UUID from `GET /me`. Use the IDs from `GET /organizations` and `GET /organizations/{id}/projects` for scope. Request fields use camelCase and record fields use snake_case.

| Method and path | Request and response |
|---|---|
| `POST /context` | Requires `organizationId`, `projectId`, `type`, `title`, and `content`. Optionally include a JSON object in `source`. Returns the created record with HTTP 201. |
| `GET /context` | Requires `organizationId`. Optional filters are `projectId`, `type`, `authorUserId`, and `q`. |
| `GET /context/{id}` | Returns a context record. |
| `PATCH /context/{id}` | Updates `type`, `title`, `content`, or `source`. Supplying source replaces the object. |
| `POST /tasks` | Requires `organizationId`, `projectId`, `title`, `description`, and `acceptanceCriteria`. Optional fields are `priority` and `assignedUserId`. Returns the proposed task with HTTP 201. |
| `GET /tasks` | Requires `organizationId`. Optional filters are `projectId`, `status`, `priority`, and `assignee`. Assignee accepts a user UUID, `me`, or `unassigned`. |
| `GET /tasks/{id}` | Returns the task, its result, and the first page of associated IDs in `context`. Use `GET /context/{id}` to load each record. |
| `PATCH /tasks/{id}` | Edits proposed task details or sets `assignedUserId`. Use null to clear assignment. Before starting approved work, only assignment can change. Returns the updated task. |
| `POST /tasks/{id}/approve`, `/dismiss`, `/start`, `/complete` | Each returns the updated task with HTTP 200. No body required. |
| `POST /tasks/{id}/result` | Requires a nonempty `result` string. Returns the task in review with HTTP 200. |
| `GET /tasks/{id}/context` | Returns a page of associated context IDs. |
| `POST /tasks/{id}/context` | Requires `contextId`. Returns `{ "taskId": "...", "contextId": "..." }` with HTTP 201. |
| `DELETE /tasks/{id}/context/{contextId}` | Removes the link if present and returns HTTP 204. |

List routes return `{ "items": [...], "nextOffset": null }` when there is no next page. Use the returned `nextOffset` as the next request's `offset`. The default limit is 25, maximum limit is 100, and offsets range from 0 to 10,000. Records sort by newest creation time then descending UUID. Context links sort by context UUID. Context search uses PostgreSQL English full-text search over titles and content. It supports quoted phrases, `OR` and exclusion such as `q=passkeys%20-tokens`.

Context types are `decision`, `finding`, `requirement`, `documentation`, and `feedback`. Priorities are `low`, `medium`, `high`, and `urgent`, with `medium` as the default. A task starts `proposed` and can advance through `approved → in_progress → in_review → completed`. A proposed task can also be dismissed.

Organization members can read their organization's context and tasks. The context author or an organization owner or admin can edit context. The task creator or an owner or admin can edit permitted task fields and manage links. The assignee or an owner or admin can approve or dismiss a proposal. The assignee starts work and submits the result. The creator or an owner or admin can complete review if they are someone other than the assignee. Membership removal must account for tasks that still reference that member as assignee. Completed task assignments are retained.

Validation errors return 400, invalid credentials return 401, denied actions on visible records return 403, unavailable or hidden records return 404, and stale or invalid transitions and duplicate links return 409. The API derives authorship and task creation identity from authentication.

### Example requests

Replace the shell variables with the target API URL, caller tokens, and UUIDs. Use a development project.

```bash
curl -fsS -X POST "$API_URL/context" -H "Authorization: Bearer $TOKEN_A" \
  -H 'Content-Type: application/json' \
  -d "{\"organizationId\":\"$ORG_ID\",\"projectId\":\"$PROJECT_ID\",\"type\":\"requirement\",\"title\":\"Authentication\",\"content\":\"Require passkeys for administrator sign-in\",\"source\":{\"channel\":\"security-review\"}}"

curl -fsS -G "$API_URL/context" -H "Authorization: Bearer $TOKEN_B" \
  --data-urlencode "organizationId=$ORG_ID" --data-urlencode 'q=passkeys'

curl -fsS -X POST "$API_URL/tasks" -H "Authorization: Bearer $TOKEN_A" \
  -H 'Content-Type: application/json' \
  -d "{\"organizationId\":\"$ORG_ID\",\"projectId\":\"$PROJECT_ID\",\"title\":\"Review passkey requirements\",\"description\":\"Assess administrator sign-in controls\",\"acceptanceCriteria\":\"Document the proposed controls\",\"priority\":\"high\",\"assignedUserId\":\"$USER_B_ID\"}"

curl -fsS -X POST "$API_URL/tasks/$TASK_ID/context" -H "Authorization: Bearer $TOKEN_A" \
  -H 'Content-Type: application/json' -d "{\"contextId\":\"$CONTEXT_ID\"}"
```

A task detail response includes the following fields, shown here after review is complete.

```json
{
  "id": "ba134606-bc7c-4f64-8ead-d3d69b127d62",
  "status": "completed",
  "result": "Require passkeys for administrators.",
  "context": {
    "items": ["05911fdc-79e6-4bbb-b52f-87a3854c24f1"],
    "nextOffset": null
  }
}
```

### Development deployment and hosted smoke test

1. Review the [Milestone 2 migration](supabase/migrations/20261205000200_context_and_tasks.sql). For an explicitly approved development Supabase project, run `supabase link --project-ref "$DEV_SUPABASE_REF"`, `supabase db push --dry-run`, then `supabase db push`. Confirm `20261205000200` with `supabase migration list --linked`. Use the repo's migration history for schema changes.
2. Use three confirmed development accounts. A must have the `member` role in the test organization, B must also belong to it, and C must belong to a different organization without membership in A's. The organization needs an existing test project. Use the authorized test-data provisioning process for these fixtures.
3. Configure an approved API preview with the development Supabase URL and publishable key and deploy this branch through Vercel. The same smoke test can target the local API running against that development Supabase project.
4. Set `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `M2_API_URL`, `M2_ORGANIZATION_ID`, `M2_PROJECT_ID`, and `M2_A_EMAIL`, `M2_A_PASSWORD`, `M2_B_EMAIL`, `M2_B_PASSWORD`, `M2_C_EMAIL`, `M2_C_PASSWORD` in the environment or ignored `apps/api/.env`. Run `pnpm --filter @klados/api test:coordination`. This writes uniquely labelled context and task fixtures to the development project and checks REST and direct PostgREST tenant isolation.

The local integration suite runs both migrations in embedded PostgreSQL, starts the Nest API, and uses a test adapter for Supabase Auth and PostgREST. Run `pnpm test` for the three-user workflow, all new routes, SQL policy and constraint tests, and the deterministic search cases.

## Agent configuration API

Send an employee's Supabase access token as `Authorization: Bearer <access-token>`. Configurations record the owner from that token. Organization members can read configurations in their organization's projects. The owner or an organization admin or owner can update and disable them. Ownership, organization and project are fixed after creation. Agent operations save configuration without launching a job or calling a model.

| Method and path | Contract |
|---|---|
| `POST /agents` | Requires `organizationId`, `projectId`, `name`, `description`, `modelProvider`, `model` and `instructions`. Optional `allowedCapabilities` defaults to an empty list and `status` defaults to `active`. Returns the created record with HTTP 201. |
| `GET /agents` | Requires `organizationId`. Supports `projectId`, `ownerUserId`, `status`, `limit`, and `offset`. Returns `{ "items": [...], "nextOffset": null }` on the last page. |
| `GET /agents/{id}` | Returns the configuration, including `owner_user_id`, `model_provider` and `allowed_capabilities`. |
| `PATCH /agents/{id}` | Updates one or more mutable fields. Use `{ "status": "disabled" }` to retire a configuration. |

Allowed capability labels are `context:read`, `context:write`, `tasks:read`, and `tasks:write`. They describe future configurations. Actual access comes from the authenticated employee, membership, and project scope.

## Remote MCP

Use Streamable HTTP at `http://localhost:3001/mcp` during local development or `https://<approved-preview-host>/mcp` for hosted testing. The production endpoint is `https://klados.vercel.app/mcp`.

### Sign in without a frontend

Use an employee email and password with the target Supabase URL and publishable key in your ignored `apps/api/.env`. From the repository root, acquire and export a short-lived access token without printing it.

```bash
read -r -p 'Klados email: ' KLADOS_EMAIL
read -r -s -p 'Klados password: ' KLADOS_PASSWORD
printf '\n'
export KLADOS_EMAIL KLADOS_PASSWORD
KLADOS_TOKEN="$(cd apps/api && node --env-file-if-exists=.env --import tsx scripts/mcp-token.ts)" &&
  export KLADOS_TOKEN
unset KLADOS_PASSWORD KLADOS_EMAIL
```

When the token expires, repeat sign-in and restart or reconnect the client so it inherits the replacement token. The endpoint accepts Supabase employee access tokens through a bearer header. Store the access token in your local environment and keep both service-role and secret keys out of client configuration.

### Codex

Export `MCP_URL` with your target endpoint before running the client commands. The stored client configuration references the environment variable name.

```bash
codex mcp add klados --url "$MCP_URL" --bearer-token-env-var KLADOS_TOKEN
codex mcp list
```

Start Codex from the same environment and use `/mcp` to inspect the connection and tools. Approve the publish prompt when testing interactively. For a pre-authorized disposable write in `codex exec --json`, pass `-c 'mcp_servers.klados.tools.publish_context.approval_mode="approve"'` for that run. Look for a completed `mcp_tool_call` for server `klados`. [Codex MCP configuration](https://developers.openai.com/codex/mcp)

### Claude Code

Use a local, untracked MCP configuration file. Claude Code expands the token and endpoint from the launching environment.

```json
{
  "mcpServers": {
    "klados": {
      "type": "http",
      "url": "${MCP_URL}",
      "headers": { "Authorization": "Bearer ${KLADOS_TOKEN}" }
    }
  }
}
```

Run `claude --mcp-config /path/to/local/klados-mcp.json` and use `/mcp` to confirm the server and inspect its tools. [Claude Code HTTP MCP and environment expansion](https://code.claude.com/docs/en/mcp)

### Tools and example requests

| Tools | Use |
|---|---|
| `search_context`, `get_context`, `publish_context`, `update_context` | Search with the REST filters and share or edit project knowledge. |
| `create_task`, `list_tasks`, `get_task`, `assign_task`, `link_task_context`, `start_task`, `submit_task_result` | Propose and assign work, attach context, and submit results for review. |
| `create_agent`, `list_agents`, `get_agent`, `update_agent` | Create, inspect, edit, and disable agent configurations. |

Try “In organization ORG_ID and project PROJECT_ID, publish a requirement that administrators must use passkeys. Search for it and return the record ID.” Another employee can ask “List tasks assigned to me in ORG_ID, and retrieve their linked context.” Obtain scope IDs using the existing REST organization and project endpoints. The generated context and agent configuration text is organizational data and tool clients should treat it accordingly.

MCP lists accept an integer limit from 1 to 5 and use `nextOffset` to continue. Task details include context IDs. Fetch those IDs through `get_context`. Agent and context updates accept `changes` alongside the corresponding ID. A successful tool returns structured `{ "data": ... }` and a text mirror. Business errors set `isError` and include `error.status` and `error.message`. Validation errors describe the schema violations. An authenticated human approves or dismisses a proposal through REST and an independent reviewer completes it through REST.

### Preview and verification procedure

1. Review the [agents migration](supabase/migrations/20261205000300_agents.sql). After approval, link the approved development project using `supabase link --project-ref "$DEV_SUPABASE_REF"`, inspect `supabase db push --dry-run`, apply with `supabase db push`, and confirm `20261205000300` using `supabase migration list --linked`.
2. Deploy `feat/milestone-3` to an approved Vercel API preview using the development Supabase configuration. Confirm the deployment reports READY and `GET /health` returns 200. For a protected preview, supply the preview-specific automation bypass header in the SDK test or use a client that supports a second header. Keep the bypass secret in the local environment.
3. Given the same three-user inputs as the Milestone 2 smoke test, set `PREVIEW_URL` to the approved preview origin and run `M3_API_URL="$PREVIEW_URL" pnpm --filter @klados/api test:mcp`. It executes the full workflow with three independent SDK clients, writes disposable fixtures, and checks the agent table through PostgREST as an authorized user and an outsider. The command also accepts `VERCEL_AUTOMATION_BYPASS_SECRET` for a protected preview.
4. Connect Codex or Claude Code to that same preview and issue the publish-and-search prompt in the designated smoke project. Confirm the client reports successful `publish_context` and `search_context` calls and returns the same context ID. Repeat any scoped read with the second employee's token to verify that the record is shared. Treat this client check as distinct from the automated SDK test.

### Troubleshooting

- A Klados HTTP 401 means the bearer token is missing, expired, or invalid for the target Supabase project. Sign in again and restart the client with the new token.
- A Vercel login or protection response means the request needs preview access before it reaches Klados. For Codex, set `env_http_headers = { "x-vercel-protection-bypass" = "VERCEL_AUTOMATION_BYPASS_SECRET" }` in the server configuration. For Claude Code, add the header alongside Authorization and reference the secret through environment expansion.
- The stateless endpoint uses POST and the SDK sends both `application/json` and `text/event-stream` in Accept. GET and DELETE return 405. An HTTP client must select Streamable HTTP, rather than the legacy SSE transport.
- A tool 403 indicates a role or author restriction. A tool 404 can indicate a resource outside the caller's scope. A 409 indicates a workflow or state conflict, such as attempting to start a task before human approval.

For local verification run `pnpm test`. The suite exercises the official SDK against the NestJS application with independent requests and an embedded PostgreSQL database.

## Cloud execution

The API keeps execution records in Supabase. A Cloud Run Job runs Vercel AI SDK with the direct OpenAI adapter and calls back independently of the initiating client.

1. Create an active `openai` agent with the model and capability labels required for the work. Include `context:read` and `context:write` to search and publish findings. Include `tasks:read` to retrieve an attached task.
2. The employee explicitly calls `POST /agent-runs/authorize` with `{ requestId, agentId, prompt, taskId?, authorize: true }`. The five-minute grant binds that exact request and agent revision. Launch permission is limited to the agent owner or an organization manager. An attached task must be in the same project, assigned to the initiator, and approved or in progress.
3. Call MCP `run_agent` or `POST /agent-runs` with the same request fields and the returned `grant` in place of `authorize`. Reuse the request ID and grant for retries. The API returns the run ID after provider submission and never waits for the result.
4. Use MCP `get_run_status`, `get_run_result`, `list_agent_runs`, or `cancel_agent_run`. The REST equivalents are `GET /agent-runs/:id`, `GET /agent-runs/:id/result`, `GET /agent-runs?organizationId=...`, and `POST /agent-runs/:id/cancel`. Lists accept `agentId` and `taskId` filters. The initiating employee or a manager can cancel.

The runner can read only its configured project and its attached task when authorized. It can publish findings with run provenance. Run outcomes link to the task without changing task status. Run credentials expire after six minutes. Each organization can have one active run. The runner stops after two minutes or six turns, caps per-turn output at 2,048 tokens, and aborts on observed usage above 60,000 input tokens or 12,288 output tokens. Input usage is reported by the model after a turn starts, so in-flight input can cross the threshold. The SDK disables model-request retries and caps each generation step.

Status and result requests reconcile interrupted launches and missing callbacks. Klados does not resubmit a launch with an ambiguous provider response. A deadline expires an unreconciled run, and Cloud Run independently enforces its job timeout. The local mock uses the same durable state and scoped callback workflow. It does not invoke the model.

[Google Cloud deployment and live smoke procedure](infrastructure/google-cloud/README.md)
