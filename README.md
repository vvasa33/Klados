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
