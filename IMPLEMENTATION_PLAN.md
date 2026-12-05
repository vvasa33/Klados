# Architecture Overview

## Problem Understanding

Klados lets employees and their existing agents share organization context and request bounded cloud executions. Assume all human members can read projects in their own organization during the MVP. Runner credentials will narrow access to the configured projects.

## Requirements Analysis

Use the specified pnpm, Next.js, NestJS, Supabase, Vercel, MCP, Cloud Run Jobs and Claude Agent SDK stack. Keep durable state in Supabase and measure the acceptance criteria below against real infrastructure where available.

## Recommended Architecture

Two Vercel projects share one workspace. The Nest application owns business rules and serves both HTTP interfaces. Supabase enforces tenant boundaries independently. Cloud Run workers operate against authenticated API endpoints.

## Architecture Diagram

```mermaid
flowchart LR
  Web["Next.js dashboard"] --> API["NestJS REST and MCP"]
  Client["Existing coding agent"] --> API
  API --> DB["Supabase Auth, PostgreSQL and Storage"]
  API --> Job["Cloud Run Job"]
  Job --> API
  Job --> Claude["Claude Agent SDK"]
```

## Component Responsibilities

Auth verifies human credentials. Organizations and projects expose membership-scoped discovery. Context and tasks own knowledge, associations and approval. Agents own durable configurations. Execution owns run authorization, launch, reconciliation and callbacks.

## Data Architecture

Migrations introduce tables with their features. Tenant-qualified foreign keys protect associations. PostgreSQL full-text search serves context retrieval. Supabase Storage is reserved for artifacts that exceed practical inline result sizes.

## API Architecture

Start with health, identity and organization/project discovery. REST and MCP call the same use cases. Validate at each transport boundary and keep errors free of internal credentials or database details.

## Authentication & Authorization

Verify Supabase access tokens at ingress. Query PostgREST with each human caller's token and enforce membership in both services and RLS. Future runner credentials bind to an individual run, expiration, project scope and explicit capabilities.

## Security Considerations

Membership changes are privileged. Agent configurations grant no additional authority to their creators. Consider context and results untrusted. Enforce human authorization for task approval and explicit launches.

## Scalability Strategy

Keep requests independent of process state. Bound listing sizes, index membership and project queries, and use provider limits and durable admission control for execution.

## Performance Strategy

Measure HTTP p95 and launch submission separately. Use indexes and bulk retrieval for associated data. Bound remote invocation deadlines.

## Deployment Architecture

Vercel recognizes the conventional NestJS entry and Next.js workspace. Supabase hosts Auth and persistent data. Cloud Run Jobs execute bounded workloads with Vercel OIDC and service-account impersonation planned for the launch path.

## Technology Decisions

| Choice | Rationale | Trade-off and exit cost |
|---|---|---|
| Vercel NestJS and Next.js | Native framework support and independent deployment | Platform limits constrain request durations. Core services remain portable. |
| Supabase PostgreSQL and RLS | Tenant checks and relational integrity live near data | Auth integration requires policy-aware migrations. Data remains PostgreSQL. |
| Stateless Streamable HTTP | Existing coding clients can reconnect without server affinity | Ongoing status requires explicit retrieval. |
| Cloud Run Jobs | Bounded container executions | Cloud-specific launch identifiers stay behind the provider interface. |

## Alternatives Considered

A persistent worker service adds operational overhead and state management. Separate MCP and REST applications introduce extra deployment and authorization surfaces.

## Trade-offs

Administrators provision initial organizations and memberships through Supabase. Organization members share human project access. Runner scope remains project-specific.

## Risks

| Risk | Mitigation |
|---|---|
| Cross-tenant relationships | Tenant-qualified references and direct RLS tests |
| Launch ambiguity after a timeout | Durable idempotency keys and reconciliation before any repeat launch |
| Malicious instructions in context | Scoped credentials, finite budgets and a restricted tool allowlist |
| Missing infrastructure credentials | Record mock and live acceptance separately |

## Implementation Roadmap

- [x] M1 Infrastructure. Both builds and all backend acceptance checks passed. Hosted dashboard validation was deferred at the user's request.
- [x] M2 Context and tasks. Depends on M1. Two organization members share context and associate it with tasks. Validate the backend lifecycle and REST flows.
- [ ] M3 MCP. Depends on M2. Verify external Streamable HTTP clients can search, publish, create tasks and configure agents. Exercise every tool.
- [ ] M4 Cloud execution. Depends on M3. Verify idempotent launch, callbacks, cancellation and reconnect-and-retrieve through the mock provider and then Cloud Run.
- [ ] M5 End-to-end. Depends on M4. Verify scoped runner reads and publication, failure handling, authorization, performance and the live acceptance scenario.

## Final Architecture Checklist

- [x] Component responsibilities, authorization and deployment boundaries defined.
- [x] Delivery starts with an authenticated walking skeleton.
- [ ] Verify runtime compatibility and operational behavior against deployed services.

## Compatibility evidence

- [Vercel NestJS entry point](https://vercel.com/kb/guide/ship-a-nestjs-app-on-vercel)
- [Vercel monorepo projects](https://vercel.com/docs/monorepos)
- [Supabase JWT verification](https://supabase.com/docs/reference/javascript/auth-getuser)
- [MCP TypeScript HTTP transport](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/serving/http.md)
- [MCP SDK stateless request isolation advisory](https://github.com/modelcontextprotocol/typescript-sdk/security/advisories/GHSA-345p-7cg4-v4c7)

## Milestone 1 acceptance report

Milestone 1 backend acceptance is complete. The hosted dashboard is deferred at the user's request.

| Check | Result |
|---|---|
| Vercel API | [Production API](https://klados.vercel.app) and [immutable deployment](https://klados-nds4p21tz-klados1.vercel.app). Vercel reported READY, NestJS, Node 24.x and Git SHA `6a881fd`. |
| API health and authentication rejection | `/health` returned 200. `/me` returned 401 for both missing and invalid bearer tokens. |
| CORS | Production preflight returned 204 and allowed the configured local dashboard origin `http://localhost:3000` with the Authorization header. The response did not allow the unrelated origin tested. |
| Hosted Supabase | [Project endpoint](https://cdtuieylmwabynkbfoeg.supabase.co). Auth settings returned 200 with the publishable key. Anonymous access to the organizations Data API returned 401. |
| Migration parity | Hosted migration history contains `20261205000100 tenancy`, the sole repository migration. RLS is enabled on all four application tables and their SELECT policies apply to authenticated callers. |
| Development fixtures | Reused two existing, confirmed accounts, each with a single membership in a separate smoke organization. Each organization contains one project. |
| Hosted SQL RLS checks | Passed for both users with the `authenticated` role and their own JWT subject. Each saw its organization and project, and neither saw the other tenant's organization, project, membership or profile. |
| Live password sign-in and authenticated HTTP isolation | Passed for both existing accounts on `https://klados.vercel.app` using `node --env-file=.env --import tsx test/supabase.smoke.ts` from `apps/api`. Both accounts signed in through Supabase, received their own profile and project data, and received 404 for the other tenant's project endpoint. Direct PostgREST queries returned zero rows for the other tenant's organization and projects. The same run verified missing and invalid token rejection and CORS. |
| Frontend credential review | The frontend source reads only three `NEXT_PUBLIC_*` variables for the Supabase URL, publishable key and API URL. The hosted Supabase key supplied in local configuration has the publishable format. No hosted frontend bundle was available for inspection. |
| Hosted frontend | Deferred. The connected Vercel team exposed one project serving NestJS. Its root returned the API's JSON 404. Attempted project creation before the scope clarification returned Vercel 403 and made no changes. |
| Local build, lint and type checks | Passed for the current workspace. |
| Local automated tests | 3 passed, including cross-tenant denial at HTTP and PostgreSQL layers with the local Supabase adapter. |
| Load testing and cloud execution | Unmeasured, outside this acceptance pass. |

The dashboard build uses Next.js with webpack and the TypeScript compiler API because Turbopack's CSS child process could not bind to a local port in the development environment.

## Milestone 2 implementation steps

- [x] Inspect the Milestone 1 branch, migration, auth gateway, tenant services and test harness.
- [x] Add versioned context, task and task-context tables with tenant-qualified foreign keys, search indexes, RLS and database-enforced task transitions.
- [x] Implement context validation, commands and paginated search behind authenticated REST.
- [x] Implement task commands, filters, lifecycle and context associations behind authenticated REST.
- [x] Exercise the three-user workflow, ten deterministic searches, and direct database authorization and integrity checks.
- [x] Run backend build, lint, type checks, the full test suite and service coverage.
- [x] Review migration and validate against an explicitly authorized hosted development target, then smoke-test the approved deployment.

Organization membership grants project read access. Context authors and organization admins or owners can edit. Task creators and organization admins or owners can edit proposed tasks and manage context links. Task assignees and organization admins or owners can approve or dismiss proposals. The assignee starts work and submits a result. An organization admin or owner, or the task creator, completes review if they are not the assignee. An unassigned proposal can be approved by an admin or owner, and can be assigned before work starts. Task assignment is limited to the proposed and approved states.

REST accepts camelCase input and returns database-shaped records. Use explicit organization IDs for lists and writes and use membership-protected lookup for individual IDs. Database row policies protect direct Supabase access. Column grants and a row trigger protect attribution, task field changes and lifecycle transitions. Scoped foreign keys guard links and assignments even if request-level checks are bypassed.

### Milestone 2 acceptance report

| Check | Result |
|---|---|
| Build, lint and type checks | Passed. API type checking includes tests and smoke scripts. |
| Local tests | 21 passed, including the 3 Milestone 1 tests. All 16 new HTTP routes were exercised. |
| Context search | 11 deterministic cases passed, including stemming, phrases, OR, exclusion and empty matches. |
| Context service coverage | 99.02% lines, 84.09% branches and 100% functions. |
| Task service coverage | 99.48% lines, 90.43% branches and 100% functions. |
| Coordination | Two members published and retrieved shared context and completed an assigned task through independent review. A third user in another organization was denied. |
| Authorization and integrity | Zero successful cross-tenant, impersonation, out-of-scope assignment or association, or invalid lifecycle attempts in the tested API and direct SQL cases. One of two concurrent approval requests succeeded and the other returned 409. |
| Hosted Milestone 1 regression | Passed for two authenticated tenants against the existing Vercel API and hosted Supabase. |
| Hosted Milestone 2 | Passed on the feature-branch preview with three confirmed users. Both migrations are recorded on hosted Supabase. |

The local HTTP suite uses NestJS and the Supabase SDK with a test adapter for Auth and PostgREST. Both migrations and all RLS and constraint assertions run in embedded PostgreSQL. The hosted smoke command is documented in the [README](README.md#development-deployment-and-hosted-smoke-test).

### Hosted validation follow-up

The linked project is Klados (`cdtuieylmwabynkbfoeg`). Before applying the migration, inspection found two smoke organizations, one project and one confirmed test user in each, and zero Storage objects. The CLI labels this the main database for the Supabase project. It is the approved development test target.

The linked dry run listed only `20261205000200_context_and_tasks.sql` with no seeds or role changes. The migration adds three tables and their policies, indexes, constraints, and triggers. It leaves existing rows, grants, and policies in place. The new references can prevent administrative deletion of a project, profile, or assignee membership while dependent rows exist. This behavior was reviewed and approved before applying the migration. The linked push applied the migration successfully.

The two existing test accounts were retained. A third confirmed account was provisioned in the first organization. Smoke credentials are stored only in the ignored local API environment file. The environment file is ignored and has mode `0600`. The branch credential scan found no matches and `apps/api/.env` was absent from Git.

| Hosted verification | Result |
|---|---|
| Database and RLS | Passed in a rolled-back transaction. Verified same-tenant search and completion, immutable attribution, rejection of cross-tenant assignment and association, rejection of invalid and self-review transitions, and isolation of context, tasks, and links. |
| Vercel preview | [Klados Milestone 2 preview](https://klados-g9u13zm6l-klados1.vercel.app) reported READY for `feat/milestone-2` at `25853e8`. Protected preview health and the full three-user REST workflow passed, including direct PostgREST isolation and rejection of an invalid transition. |
| Milestone 1 regression | Both live smoke runs passed against the feature preview and the existing production API after migration. All 21 automated tests passed again, including the three Milestone 1 tests. Build, lint, and type checks passed. |
| Production release | Pending explicit approval to merge. The hosted migration is already applied to the linked Klados test database. |

### Production release after approval

1. Open a pull request from `feat/milestone-2` into `main`. Review the tested code at `25853e8` and the acceptance results above, then merge only after approval.
2. Wait for Vercel to report READY for the resulting production deployment. Confirm the deployment SHA matches the merge and verify `GET https://klados.vercel.app/health` returns HTTP 200. Confirm production uses the approved Supabase target whose migration history contains `20261205000200`.
3. Run the regression and three-user validation using the ignored API environment. The latter writes labelled fixtures and must target the approved smoke-only database.

```bash
KLADOS_API_URL=https://klados.vercel.app pnpm --filter @klados/api test:supabase
M2_API_URL=https://klados.vercel.app pnpm --filter @klados/api test:coordination
```
