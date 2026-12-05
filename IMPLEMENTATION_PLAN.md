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
- [ ] M2 Context and tasks. Depends on M1. Two organization members share context and associate it with tasks. Validate lifecycle and dashboard flows.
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
