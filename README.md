# Klados

Klados gives employees and their agents a shared organizational workspace. The infrastructure milestone provides a Next.js dashboard and a NestJS API backed by Supabase Auth and PostgreSQL.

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

All members of an organization can read its projects during this milestone. The profile table stores internal identities, and organization membership determines tenant access. The API uses the caller's access token for database requests, so RLS also applies when the Data API is called directly.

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
| Dashboard | `apps/web` | Next.js | `pnpm --filter @klados/shared build && pnpm build` |
| API | `apps/api` | NestJS | Vercel framework default |

Set the variables from each app's `.env.example` to the matching Supabase and Vercel endpoints. Use the production dashboard URL for API `WEB_ORIGIN` and the production API URL for dashboard `NEXT_PUBLIC_API_URL`. Use the Supabase **publishable** key in both projects. Configure Auth's Site URL in Supabase and provision accounts through the Auth dashboard.

Apply the migration to the linked Supabase project with `supabase db push` before using the deployed dashboard. Create production organizations, projects and memberships through authorized administrative SQL. The local seed is for development.

See [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) for the milestone checklist and source references.

Run `pnpm --filter @klados/api test:supabase` against a running API and real Supabase project. Set `WEB_ORIGIN` to the dashboard origin allowed by the target API. Supply `KLADOS_API_URL` and `FIRST_EMAIL`, `FIRST_PASSWORD`, `FIRST_ORGANIZATION_ID`, `SECOND_EMAIL`, `SECOND_PASSWORD`, and `SECOND_ORGANIZATION_ID` in the environment. Use two smoke-test accounts in separate organizations. The check signs in through Supabase, verifies both profiles, tenant-scoped endpoints, and CORS, and checks that direct queries cannot read the other tenant’s organization or projects.

## Milestone 2 REST API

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
