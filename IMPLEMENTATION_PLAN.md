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

- [ ] M1 Infrastructure. Scaffold both apps, configure Supabase and Vercel, and verify both builds, authenticated requests and cross-tenant denial.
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

| Check | Result |
|---|---|
| Repository scaffold, Supabase migration, Vercel configuration and local setup | Implemented |
| Production builds | Next.js, NestJS and shared package passed |
| Lint and TypeScript checks | Passed |
| Automated authenticated HTTP and database isolation tests | 3 passed. Zero cross-tenant successes in the tested cases. |
| Infrastructure service coverage | Node coverage reported 100% line coverage per loaded infrastructure service using the local adapter. This does not measure future services or live Supabase. |
| Supabase Auth and PostgREST smoke test | Blocked by missing Supabase configuration and test accounts. This workspace has no Docker-compatible runtime for the local Supabase stack. |
| Vercel and cloud execution | Unverified. No deployment or run results are available. |
| API latency and execution submission | Unmeasured. No documented development load run was performed. |

The dashboard build uses Next.js's webpack path and the TypeScript compiler API. Turbopack's CSS child process could not bind to a local port in this environment, and Next.js's TypeScript CLI subprocess failed to return parseable configuration under webpack.
