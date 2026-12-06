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
- [x] M4 Cloud execution and coordination. Includes the former M5 acceptance and live run.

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

## Milestone 3 implementation steps

- [x] Inspect the Milestone 2 merge, existing auth and tenant services, database constraints and regression fixtures. Hosted migration history contains both prior migrations.
- [x] Verify the published MCP SDK, stateless HTTP transport and bearer-token configuration for supported clients.
- [x] Add agent configurations with organization-scoped projects, immutable owner attribution, RLS, validated capabilities and a shared REST service.
- [x] Mount a per-request MCP server in NestJS and reuse validated context, task and agent commands.
- [x] Test every tool and agent REST route, three-user collaboration, independent requests and security boundaries.
- [x] Run regression and coverage checks. Document credential refresh, clients and hosted preview validation.
- [ ] After approval, apply the reviewed migration to the hosted development target and verify the preview with the SDK and a real coding client.

Agents are visible to members of their organization. Owners and organization managers can update or disable configurations. Capability labels describe future tools and grant no authorization. MCP uses the same caller-scoped Supabase client and business services as REST. Human workflow decisions remain available through the existing REST endpoints.

The pinned `@modelcontextprotocol/sdk` 1.32.2 supports Node HTTP `handleRequest(req, res, parsedBody)`, JSON Streamable HTTP responses, Zod 4 tool registration and sessionless operation. The same NestJS entry point is supported by Vercel Functions. Codex CLI 0.174.0 includes `--bearer-token-env-var`, and Claude Code documents custom headers for Streamable HTTP. [MCP HTTP specification](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) · [NestJS on Vercel](https://vercel.com/kb/guide/ship-a-nestjs-app-on-vercel) · [Codex MCP](https://developers.openai.com/codex/mcp) · [Claude Code MCP](https://code.claude.com/docs/en/mcp)

### Milestone 3 acceptance report

| Check | Result |
|---|---|
| Build, lint, and type checks | Passed across the workspace. |
| Automated tests | 26 passed, including all 21 Milestone 1 and 2 regression tests. All 15 MCP tools and all four agent REST endpoints were exercised. |
| New service coverage | Agent service 93.62% lines and 81.82% branches. MCP service 100% lines and 79.17% branches. |
| Three-user workflow | Passed with independent SDK clients and embedded PostgreSQL. Client B retrieved A's context and task, approved through REST, and started and submitted work through MCP. A completed review through REST and retrieved the result after reconnecting. |
| Negative and isolation tests | Zero successful unauthenticated protected operations, cross-tenant calls, cross-project links, invalid transitions, ownership impersonation or escalation attempts in the tested cases. Invalid and expired bearer rejection was exercised with the local Auth adapter. |
| Stateless HTTP | Independent calls succeeded without session IDs. Concurrent requests sharing a JSON-RPC ID returned results scoped to their own identities. |
| Local real-client verification | Codex CLI 0.174.0 authenticated, published and found a disposable record. The noninteractive run pre-authorized only the publish tool. MCP Inspector 2.18.0 authenticated and discovered all 15 tools. Claude Code configuration follows its official docs and was not run. |
| Hosted Milestone 1 regression | Passed again for two authenticated tenants. |
| Hosted Milestone 3 | Pending. Read-only inspection confirmed that hosted Supabase still has the first two migrations only. The reviewed agent migration, approved preview and hosted SDK and real client runs are required. |
| Credential review | Local scan found no credential patterns in tracked or new source files. The API environment file is ignored. |

See the [preview validation procedure](README.md#preview-and-verification-procedure) for the migration dry run, preview deployment, three-account SDK smoke test and real-client publish-and-search check. The schema and deployment were left for explicit approval.

## Milestone 4 implementation

- [x] Persist runs, enforce tenant scope and reserve at most one active run per organization.
- [x] Issue short-lived, single-request launch grants from REST. Submit through REST or MCP.
- [x] Launch via mock or Cloud Run. Claim and finish with run-scoped credentials. Reconcile through status requests.
- [x] Run Vercel AI SDK with scoped MCP tools, a time limit, and usage limits.
- [x] Verify the mocked full workflow, provider contract, and regression suite.
- [x] Validate the live workflow on an approved cloud target.

### Milestone 4 acceptance

| Check | Evidence |
|---|---|
| Mocked workflow | Independent MCP requests queried context, obtained a grant-bound launch, disconnected, and retrieved the completed result. The simulated runner read its task and context, published a finding, and a second employee retrieved it. |
| Security and reliability | Unauthorized launches, cross-project runner reads, recursive tool access and callback replay with modified results were rejected. Concurrent requests produced one launch. Provider and workload failures, uncertain acknowledgement and cancellation were exercised. |
| Verification | All 26 existing regression tests passed in one run. All 3 focused execution tests passed after correcting a malformed OIDC test fixture. Build, lint, type checks, Terraform validation and runner production packaging passed. |
| Hosted checks | Pending an approved GCP and Vercel development target, an OpenAI secret, and approval to apply pending Supabase migrations. Docker image build and live OpenAI/Cloud Run execution are unverified. |

Use the [deployment and live smoke procedure](infrastructure/google-cloud/README.md) after approval. Milestone 4 includes the former Milestone 5 scope.

### Live acceptance preflight

- Google Cloud authenticated successfully against active project `senseguard-476521` (SenseGuard). Billing is enabled. Artifact Registry is enabled. Cloud Run, IAM, IAM Credentials, Secret Manager, STS, and Cloud Build were absent from the filtered enabled-API results.
- The approved smoke project `cdtuieylmwabynkbfoeg` reports migrations 00100 and 00200 applied. The linked dry run would apply both 00300 (agents, required by the run foreign key) and 00400 (agent runs), with zero seeds and role changes. Approval in this pass specifically names 00400, so the push awaits confirmation of 00300.
- Set the Cloud Run job and launch override to five minutes. The tighter inference time and budget and one-active-run limit still apply.
- No cloud resources were provisioned. Deployment needs the intended region and Vercel preview identity/origin, an OpenAI secret version, and approval for missing APIs and the prerequisite migration. Live acceptance remains open.

After confirmation, review the separate-state Terraform plan for additions only, deploy the runner by image digest, apply the reviewed migrations, configure the Vercel preview, and run the [live smoke](infrastructure/google-cloud/README.md#live-smoke). Record its run and finding IDs and review the preview before proposing release.

### Live acceptance after approval

Both pending migrations, `20261205000300_agents` and `20261205000400_agent_runs`, applied successfully to the linked smoke-only Supabase project after approval. Cloud provisioning still needs the deployment inputs for SenseGuard and access to configure and deploy a Vercel preview. This environment has Google Application Default Credentials, but no Vercel CLI login or token was found. No Cloud Run execution or live finding has been verified.

### OpenAI runner update

Vercel AI SDK now runs the scoped MCP tool loop on Cloud Run with the direct OpenAI adapter. The dedicated OpenAI secret and runner access were created in `senseguard-476521` using a create-only Terraform plan. The previous Anthropic resources were retained. Runner build, API type check, lint, and a mocked model test covering MCP authorization, tool filtering, and usage aggregation passed. Live inference and the Cloud Run Job remain pending an enabled OpenAI secret version and the approved preview origin.

### Live Milestone 4 verification

The protected [branch preview](https://klados-git-feat-milestone-4-klados1.vercel.app) ran the live workflow against Supabase and the Klados Cloud Run job. Supabase reported zero pending migrations. The runner was deployed by digest `sha256:d9698c9e0b6ce604a5ca25ec1029b32a2d7c482bac18051e80aefae55b6f18ff`.

The first run completed inference without publishing a finding. The follow-up preserved optional tool arguments in the OpenAI adapter and gave the smoke agent the exact requirement ID. The second run `99c6395e-14f2-4d90-99cd-08147e381eca` passed. The initiating client submitted the same request twice, disconnected, and retrieved a completed result after reconnecting. A colleague found the single published finding. Supabase recorded 2,722 input tokens and 332 output tokens. Preview credentials were scoped to the branch, and deployment protection remained enabled.

## Milestone 5 structural context

Graphify 0.9.127 (`graphifyy`, Apache-2.0 package metadata, Python 3.11.5–3.14) generates NetworkX node-link JSON with `graphify extract . --code-only`. Klados imports an explicit revision from an authorized checkout. No repository clone, LLM extraction, scheduler, or cloud job is needed for this path. The adapter keeps structural labels, relative paths and edges, discarding upstream free-form metadata. A project manager can import or refresh; project members and context-enabled cloud runs can query only their authorized scope. Staleness compares a supplied source revision with the latest imported revision. [Graphify upstream](https://github.com/Graphify-Labs/graphify)

### Generate and import a revision

From an authorized checkout, archive the selected commit into a fresh directory using `git archive`. Inspect the tracked files for secrets before extraction. In the extracted directory, run `uv tool run --from graphifyy==0.9.127 graphify extract . --code-only`. Use `graphify-out/graph.json` and the extraction time in UTC. The base install covers Klados TypeScript. Graphify flagged SQL and Terraform files as skipped without the relevant optional parsers.

Authenticate an organization owner or admin to MCP. Call `import_structural_graph` with `organizationId`, `projectId`, a lowercase repository key such as `vvasa33/klados`, the full Git SHA in `revision`, UTC ISO time in `generatedAt`, and `graphGzipBase64` (the output of `gzip -c graphify-out/graph.json | base64 -w0` on Linux). Reimport a newer revision to refresh. Send the current commit as `sourceRevision` on `search_structural_context` to detect stale snapshots. A missing comparison returns unknown staleness.

Use `get_structural_entity` with the returned snapshot ID as `graphId` to retrieve bounded incoming and outgoing relationships. When publishing a finding using `publish_context`, include `source.structural = { graphId, entityId }`. Entity lookup returns the matching organizational context IDs, which can then be opened via `get_context`. This reference pins the finding to its original graph across refreshes. Runner structural reads require `context:read` and inherit the run's fixed project.

PostgreSQL stores revision metadata and the normalized structural projection. Private Supabase Storage retains a content-addressed JSON artifact. Import is bounded to 90,000 base64 characters and 2 MiB inflated JSON. The same bytes can be retried without creating a duplicate snapshot or blob. A failed database insert may leave an unreadable artifact that a retry can reuse. Search results never include the full graph.

### Acceptance evidence

- Generated a real Graphify artifact from accepted Klados commit `0781742`. It contains 657 nodes and 1,500 links. SQL and Terraform coverage was omitted by the base Graphify parser install.
- Local MCP integration imported the artifact, queried `McpService`, retrieved relationships, published a finding with a pinned entity reference, and let a second employee retrieve the finding and related structure. Refresh changed the latest revision, stale comparison flagged the prior snapshot, and the original reference still resolved.
- Unauthorized import and cross-project and cross-tenant access were denied. PostgreSQL RLS tests also denied direct graph and artifact metadata reads by an outsider.
- All 31 tests passed in the full run with the real artifact. API and runner builds, type checks, lint, and diff checks passed.
- Hosted verification remains open. Migration `20261205000500`, preview deployment and runner image refresh were left unapplied. The local suite used embedded PostgreSQL and the test Storage adapter.

### Hosted acceptance and release

Migration `20261205000500` was applied to the approved Klados development database. The existing Cloud Run Job was updated in place to image digest `sha256:ee6ffa3cf38a9c23f928408bb37289fbb2ffc62f27a1fb4ff2f6fdc59d4e1afd`. Its existing callback origin was retained.

The [protected Milestone 5 preview](https://klados-ck0wxtrmo-klados1.vercel.app) at `33a1766` passed the hosted employee MCP workflow. Graph `64539b5a-b523-44a3-8d1a-021ffc0a9ba2` imported at revision `0781742`, and a colleague retrieved finding `0a9600d3-ed9b-4d17-8520-e4b8e6f7be1e` and its pinned relationships. The outsider could not access the graph, finding, or artifact via MCP, PostgREST, or Storage. The approved temporary importer promotion was reverted immediately after import.

## Milestone 6 GitHub integration

- Bind approved GitHub App installations to organizations and connect selected repositories to projects.
- Validate signed deliveries and normalize activity into shared context.
- Coalesce default-branch refreshes in PostgreSQL and generate pinned Graphify snapshots in the existing Cloud Run Job.
- Verify local security and coordination, then validate a real delivery on an approved development repository.

### Architecture

- API operators bind a GitHub App installation to exactly one Klados organization through `GITHUB_INSTALLATIONS`. An organization owner or admin selects an installed repository and connects it to one project. The API mints metadata-only discovery tokens and single-repository read tokens for revision lookup and checkout.
- Webhook signature verification uses the raw request body. PostgreSQL commits the delivery receipt, context record, and desired revision together. The context author field records the connecting employee. Immutable GitHub source metadata records the external author, event actor, URL, timestamp, and commit references where available.
- Vercel acknowledges the committed delivery before dispatching Cloud Run with `waitUntil`. One database lease per repository coalesces queued revisions. The runner fetches the pinned commit, extracts regular code files without executing repository code, runs pinned Graphify in code-only mode, and returns a bounded graph. It receives only a scoped refresh credential and a short-lived repository token.
- The existing private graph bucket stores normalized artifacts. The current snapshot pointer handles branch resets while preserving old snapshots and pinned findings. Disconnect and GitHub revocation invalidate active refreshes. Previously published context and snapshots remain available under their existing tenant policies. Reconnect after explicitly restoring access. A manager can retry a failed refresh or an expired lease through MCP.

### Preview setup and acceptance

1. Register a private GitHub App with repository read access to Contents, Issues, and Pull requests, plus GitHub's mandatory Metadata read access. Subscribe to Push, Issues, Issue comment, Pull request, Pull request review, and Pull request review comment. GitHub sends installation and installation repository events automatically. Install on one approved development repository using selected-repository access.
2. Configure the branch preview with sensitive `GITHUB_WEBHOOK_SECRET` and `GITHUB_APP_PRIVATE_KEY_BASE64` values, plus `GITHUB_APP_ID` and `GITHUB_INSTALLATIONS` as a JSON object mapping installation IDs to Klados organization UUIDs. Enter secrets directly into Vercel. Set the app webhook to the approved preview's `/github/webhook`. For a protected Vercel preview, use the approved automation bypass URL configuration and keep the URL private.
3. Apply reviewed migration `20261205000600_github` to development Supabase. Build the runner by the existing Cloud Run procedure, update the development job to the image digest and approved preview callback origin, then deploy the protected branch preview. Confirm the preview uses `EXECUTION_PROVIDER=google-cloud`.
4. As an organization manager, POST `/github/available` with `organizationId`, `projectId`, and numeric `installationId`. POST the same fields and numeric `githubRepositoryId` to `/github/connect`. Discover the Klados `repositoryId` through `list_github_repositories`. Use `get_github_repository` to verify the initial `snapshot_revision`.
5. Create an issue and have a repository maintainer push a small code change to the default branch. Check delivery IDs and successful responses in GitHub. Use `list_github_events`, `get_context`, and `search_structural_context` from two authorized employee sessions. Compare the snapshot revision with the push SHA. Redeliver an event and confirm one context record. Remove app access and confirm the repository disappears and subsequent deliveries cannot add records. Confirm an employee from a second tenant cannot read repository metadata, event context, or graph data.

### Acceptance results

- Workspace build, lint, and type checks passed. The full regression run passed 32 tests. The focused GitHub workflow passed again after adding a branch-reset check and simulating the hosted Storage duplicate response.
- Local HTTP, MCP, and PostgreSQL checks used mocked GitHub and Cloud Run calls. They verified repository connection, initial snapshot callbacks, signature rejection, delivery deduplication, default-branch refresh coalescing and rollback, colleague reads, revocation, and tenant isolation.
- Hosted acceptance remains open. No GitHub App credentials are configured in the local API environment. The new runner image has not been built or published, the migration has not been applied to hosted Supabase, and no real GitHub delivery or Cloud Run graph refresh has been verified. The preview setup above lists the required app installation, secrets, and deployment approvals.

## Milestone 7 Slack and intelligence

- Add organization-bound Slack OAuth, explicit public-channel connections, and identity mapping.
- Normalize Slack and GitHub to the same PostgreSQL ingestion queue.
- Process bounded windows in the existing Cloud Run Job and publish validated evidence as context and unassigned proposed tasks.
- Verify locally, then validate against one approved Slack workspace and development preview.

### Design and preview setup

- The branch starts from the Milestone 5 release plus the preserved local Milestone 6 implementation. Milestone 6 hosted acceptance still has no recorded pass.
- Slack OAuth uses one-time, organization-bound state and a workspace bot token encrypted at rest. Managers explicitly connect internal public channels and map Slack IDs to organization members. The bot must already be a member. Signed Slack deliveries outside active mappings are ignored. Revocation clears the token or channel mapping and discards queued text.
- Slack and signed GitHub deliveries use the same normalized queue, with source IDs, authors, timestamps, links, scope, and processing state. Slack groups messages by thread or channel using a 20-second dispatch debounce. A Cloud Run extraction job can claim up to 12 records from one stream and never receives Slack credentials. It runs a single GPT-4.1 mini request with no tools, up to 1,600 output tokens, and a 35-second model deadline. Each project permits one concurrent extraction and up to 12 launches per rolling hour.
- The API validates model output and exact evidence quotes against the claimed batch. It reuses the context and task validators and commits records, proposals, and deduplication keys atomically. Proposals are unassigned and require normal human approval. Related context IDs and exact structural label matches are recorded when available. The existing MCP context and task tools surface the records.
- PostgreSQL retains receipts and processing state. Extracted or disconnected raw text is scrubbed from queue rows. Failed inference retries at most three times using delayed dispatch; a manager can resume pending work after a timeout or capacity limit with `POST /slack/retry`. Slack API rate-limit responses include the provider's retry delay. Missed Slack deliveries are not backfilled.

### Hosted acceptance procedure

1. Register a Slack development app with bot scopes `channels:read` and `channels:history`. Subscribe to `message.channels`, `member_left_channel`, `channel_archive`, `channel_deleted`, `channel_shared`, `app_uninstalled`, and `tokens_revoked`. Set the approved preview's `/slack/events` URL and allow `/slack/oauth/callback` as an OAuth redirect. Use the approved Vercel automation bypass for the webhook if preview protection requires it.
2. Set `SLACK_APP_ID`, `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET`, `SLACK_SIGNING_SECRET`, `SLACK_REDIRECT_URI`, and a base64 32-byte `SLACK_TOKEN_KEY` in the dev preview. Enter secrets directly into Vercel. Apply the reviewed migrations through Milestone 7 to the authorized development database and deploy the updated API and existing Cloud Run runner using the OpenAI secret.
3. As an organization manager, POST `/slack/authorize` with `organizationId` and open the returned Slack authorization URL. Invite the bot to one internal public channel. POST `/slack/connect` with `organizationId`, `projectId`, and `channel`. Optionally POST `/slack/map-user` with `organizationId`, `slackUserId`, and `userId`.
4. Send a short conversation with an agreed technical decision, blocker, and named action. Verify context, evidence, and one unassigned proposed task using two employee MCP sessions. Redeliver an event and verify counts are stable. Verify rejection from an unconnected channel and a separate tenant.

### Acceptance results

- Workspace build, type checks, lint, and diff checks passed. The regression run passed all 33 tests. The focused Slack test passed again after the database claim-response validation fix.
- Local acceptance used embedded PostgreSQL, mocked Slack OAuth and Cloud Run, and fixture extraction output. Two independent MCP clients retrieved three evidence-linked context records and one unassigned proposed task. The test rejected a stale request, invalid signature, unconnected channel, direct message, cross-tenant read, invented evidence, invalid confidence, and start-before-approval. Duplicate deliveries and completion callbacks left counts unchanged. Disconnect stopped further ingestion.
- Hosted acceptance is open. No Slack app credentials or approved development workspace have been supplied. Production and hosted development were not changed. The runner image, live Slack delivery, and live model extraction still require the preview procedure above.

## Milestone 9 proactive intelligence and coordination

Milestone 8 (Google Meet) is deferred. This branch preserves the local Milestone 7 implementation. Hosted Milestone 7 acceptance remains open.

- Evaluate project evidence inside PostgreSQL with bounded rules. Existing Slack extraction remains the only inference step on the ingestion path.
- Reuse human task approval and require scoped leases for coordinated local or Cloud Run executions.
- Expose a bounded task brief, dependencies, and explicit follow-up handoffs through existing MCP.

### Implementation and acceptance

- New GitHub context, Slack blockers, project findings and decisions, and results from existing tasks and cloud runs can trigger evidence-linked proposals. The evaluator uses issue markers, exact normalized title deduplication, and project full-text correlation. It skips explicit resolved markers and existing tasks with matching titles. Conflict and resolution detection is heuristic. Coordinated results and their cloud findings cannot automatically start another proposal chain. Employees can explicitly recommend follow-ups.
- MCP exposes the employee inbox, task brief, dependency linking, atomic claim, result submission with the claim ID, and follow-up handoff suggestions. A creator or manager assigns the proposed task and the existing REST flow records human approval. Local claims expire after 30 minutes. An explicitly authorized cloud run uses the same lease slot and its existing run deadline. Completion submits for independent review.
- The task brief includes bounded excerpts, source and structural references, unresolved dependencies, and recent run results. The cloud brief requires both task and context read capabilities and can only read the attached task.
- Full regression run passed 34 tests. Build, type checks, lint, and diff checks passed. The focused test passed again after adding a scoped runner brief check. Two independent MCP clients exercised proposal deduplication, approval, dependency order and cycle checks, tenant isolation, simultaneous claims, invalid claim rejection, local submission, handoff discovery, and an authorized mock cloud completion. Live Cloud Run and hosted tenant checks for Milestone 9 remain open.
- For hosted acceptance, approve the reviewed pending migrations (`00600`, `00700`, and `00900` where absent), protected development preview, and existing runner update. Use two authorized development employee accounts and the existing Cloud Run/OpenAI configuration. Repeat the local scenario on the preview, then verify the cloud run's scoped brief and attributed result. Use the Milestone 7 Slack setup if the preview also exercises live Slack delivery.

## Milestone 10 product interface

Google Meet remains deferred. Milestone 10 preserves the local Milestone 9 working tree, whose hosted acceptance remains open.

- Replace the Next.js scaffold with a Vite SPA for the task queue, context, agents, runs, people, projects, and integrations.
- Use authenticated organization and project APIs, email-bound invitation links, and explicit human approval and execution grants.
- Deploy the browser application separately in Vercel project `klados-web` with `apps/web` as its root. Keep Nest in the existing `klados` project.

### Acceptance and deployment

- Local verification passed 35 API tests, three focused frontend tests, production builds, type checks, and lint. The onboarding test exercised organization and project creation, an email-bound single-use invitation, and role restrictions. Chromium rendered the direct task URL at desktop and mobile widths and gated it behind sign-in.
- The protected [Klados frontend preview](https://klados-web-git-feat-milestone-10-klados1.vercel.app) and [Nest API preview](https://klados-git-feat-milestone-10-klados1.vercel.app) both reached READY at commit `b6189bc`. A protected direct task URL returned the SPA with HTTP 200. API health returned HTTP 200. With Vercel authorization, the API preflight allowed the frontend branch origin and omitted CORS permission for an unrelated origin.
- Vercel automatically labeled the first deployment of the new frontend project Production despite the feature branch. It lacked preview auth settings. The frontend project now requires Vercel Authentication on every deployment, including its production alias. An anonymous check returned HTTP 302. The temporary frontend automation token generated by the smoke check was revoked. The deliberate release and merge remain gated on acceptance.
- Hosted employee acceptance is open. Browser preflight to the protected API redirects before Nest unless Vercel access is supplied. The API's Supabase URL setting is shared by Preview and Production. Applying the pending migrations there would enable triggers for production traffic. No hosted migration or Supabase auth setting was changed.

### Remaining hosted setup

1. Identify an approved development Supabase target. Set its public URL and publishable key in both previews, keep the backend secret key on the API preview only, and review/apply pending migrations `00600`, `00700`, `00900`, and `01000` where absent.
2. Append `https://klados-web-git-feat-milestone-10-klados1.vercel.app/**` to that project's Supabase Auth redirect allowlist. Provide an approved browser-accessible API test route or configure private browser automation to supply Vercel authorization independently of the application bundle. Keep the exact branch CORS allowlist.
3. Configure approved GitHub and Slack development installations and the existing runner for the API preview. Run the two-employee acceptance scenario with the development accounts. Merge and release only after it passes.

Set `GITHUB_APP_SLUG` on the API and register `<frontend origin>/integrations` as the GitHub App Setup URL to enable the dashboard installation flow. GitHub displays the configured repository permissions. On return, Klados checks the original project and uses the existing operator-approved installation binding before listing repositories. [GitHub App setup URL](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/about-the-setup-url)

### Production release

- Released both Vercel projects from `main` at `c19e885`. The landing page and dashboard are at [klados-web.vercel.app](https://klados-web.vercel.app). Nest REST and MCP are at [klados.vercel.app](https://klados.vercel.app). Both production deployments reached READY and previews remain protected.
- Applied migrations `00600`, `00700`, `00900`, and `01000` to the linked production Supabase project. Updated the auth site URL and redirect allowlist and verified API CORS for the production frontend origin.
- All 38 local tests, builds, type checks, and lint passed. Hosted checks passed for the public landing page, direct SPA routes, real browser sign-in and workspace rendering, membership and integration status reads, and tenant isolation. Two existing test employees completed a labeled production MCP smoke from finding and recommendation through approval, lease, result submission, and independent review.
- Live GitHub installation, Slack ingestion, and Cloud Run execution are still pending production configuration and verification. The earlier Cloud Run setup trusts the preview subject and has a preview callback origin.

### Production acceptance follow-up

- Previously verified in production: Cloud Run execution and persisted results, duplicate launch replay, invalid grants, tenant isolation, failed-run error persistence, GitHub issue ingestion, and a Graphify snapshot at merge SHA `fb853235b8ea299725eca351e0d45796fdd7d19f`. These execution and ingestion tests were not rerun.
- Two independent smoke employees completed the hosted dashboard and MCP workflow. MCP finding `5ea3f7aa-4acd-4fbf-b165-8c022f475b43` produced task `074a07d7-12c6-4bdc-9a8a-7fae3f0297f3`. Browser approval and independent review persisted. MCP claim and result submission persisted, and a separate employee session retrieved the completed result and linked finding. Direct route sign-in, session persistence on reload, and sign-out were verified. The browser displayed stored cloud results, token usage, and a failed-run error without launching another job.
- Hosted onboarding accepted an email-bound link in the browser for an existing smoke account and persisted the member role. Wrong-account acceptance, replay, and member invitation attempts were rejected. Supabase now records e.marine's email as confirmed and the isolated workspace invitation as pending. The previous invitation email request returned HTTP 429. Klados created a shareable link.
- A temporary project was created and renamed, and the browser rendered the updated name. The production GitHub authorization button reached github.com. The temporary project and smoke membership were removed. Active repository connections were untouched.
- Full production acceptance remains open for the GitHub authorization callback and test repository association/removal, authorized SenseGuard Graphify MCP lookup and linked findings, and e.marine's own invitation acceptance. Slack and Google Meet were outside this round. No app code changed and the local regression suite was not rerun.

- Production Graphify MCP search and entity lookup passed with temporary SenseGuard Member access, removed afterward. ExecutionService returned five relationships at the expected revision. The project had no structurally linked finding to retrieve.

- Production GitHub API acceptance passed: the authorized installation listed vvasa33/Klados, the repo reconnected to SenseGuard API, and disconnect restored its inactive state. Temporary smoke Admin access was removed. The browser handoff had been verified earlier and the GitHub permission prompt was completed by the user.

- Smoke A published linked finding `59b21a8d-10af-41c4-a992-965b2ece9d8c` in production and verified its pinned ExecutionService entity, five relationships, and backlink through a fresh MCP connection. Owner-session retrieval remains pending. Temporary smoke membership was removed.

### Slack queue recovery

- Production migration `20261206000100_ingestion_retry` removes the hourly batch cap for testing. The one-active-batch reservation, bounded batch size, and retry limits still apply.
- Local integration verification passed for a queued event resuming after 12 already-recorded batches, scheduler authentication, and duplicate batch prevention. API type checking passed.
- To activate automatic recovery, deploy the API change with a random 32-byte-or-longer `INGESTION_CRON_SECRET`. Store the same value in Supabase Vault as `klados_ingestion_cron_secret`. In Supabase Cron, schedule the SQL below every two minutes. Verify a signed scheduler call returns HTTP 200, then check that the stored Slack event advances without a repost.

```sql
select net.http_post(
  url := 'https://klados.vercel.app/internal/intelligence/drain',
  headers := jsonb_build_object('Authorization', 'Bearer ' || decrypted_secret),
  timeout_milliseconds := 30000
)
from vault.decrypted_secrets where name = 'klados_ingestion_cron_secret';
```

- Production release `d5e52e0` enabled the retry endpoint. Supabase Cron job `klados-ingestion-drain` calls it every two minutes using a Vault-backed credential. A scheduled request returned HTTP 200.
- The saved `SLACK-SMOKE-02` event reached a terminal failure after three extraction attempts and produced no matching task. Scheduler connectivity passed. Live task extraction remains open.

- Production replay passed on API revision `af7824b`. The original `SLACK-SMOKE-02` event processed on its first attempt after replay and produced one Slack-linked, unassigned proposed task (`9dd946ce-7e95-4a57-b1c5-4c0b4402f9e6`). The focused Slack integration test and API type check passed before release.

## Milestone 12 — Google Meet transcription pilot

- [x] Add one-project opt-in, delegated Google OAuth, and registration of the active conference occurrence.
- [x] Add authenticated Pub/Sub and scheduled reconciliation, project-scoped transcript access, partial transcript review, and 30-day retention.
- [x] Add scoped Cloud Run task extraction with verified quotes, explicit assignment, inferred routing suggestions, and clarification through the Calls page.
- [x] Run the workspace build, lint, type checks, and local tests.
- [ ] Deploy to an approved development Workspace and verify a real Meet-to-agent run.

Local verification passed all 40 workspace tests. The Meet tests use simulated Google, Cloud Run, and extraction responses with the real Nest routes and embedded PostgreSQL migrations. They cover employee-bound OAuth state, recurring links, duplicate deliveries and callbacks, paging across transcript sessions, partial transcript approval, explicit and inferred ownership, invented evidence, tenant isolation, task lifecycle, early deletion, and expiry during extraction.

Hosted verification requires an approved internal Google Workspace OAuth client, the pilot project, Google Cloud ingress configuration, and a protected Vercel preview connected to development Supabase. The migration and infrastructure have not been applied to a hosted environment. See the [Google Meet setup and acceptance steps](infrastructure/google-cloud/README.md#google-meet-pilot).

After merging the latest `main`, the Meet migration moved to `20261206000200` to follow the Slack retry migration. All 41 workspace tests passed alongside build, lint, and type checks. The hosted Meet test is still pending.

## Glisse web UI

- [x] Move landing, authentication, and workspace controls and surfaces to Glisse while preserving native form submission and navigation.
- [x] Keep the Light/Dark toggle and both background selections in Settings. Apply the background saved for the active mode. Default to Black and offer White, Ventura, Sonoma, iPadOS 26, Sky, and Plain. Keep the public landing black.
- [x] Verify on the local tailnet preview that appearance settings preserve the previous shared background, apply independent choices on mode changes, and persist after reload at 320, 390, and 1440 pixels.
- [x] Verify the inline organization and project dropdowns in Chromium at 320, 390, and 1440 pixels, including long names and project switching from a task.
- [x] Verify build, lint, type checks, all 41 tests, and the local Vite preview. Chromium rendered the landing and sample task over the tailnet at 320, 390, and 1440 pixels. Local sample data also verified task submission and the agent capability checkbox payload.
- [ ] Verify a hosted preview after deployment.

## Landing workflow animation

- [x] Show the Slack thread, knowledge and auth queries, live plan draft, Edward’s approval, passing tests, branch push, and Slack handoff.
- [x] Verify loading dots, word-by-word replies, loop stability, pause, and reduced motion in Chromium at 320, 390, and 1440 pixels. Check the landing and sample task in the local Vite preview over the tailnet.
- [x] Run workspace build, lint, type checks, and all 41 tests. The animation uses sample content throughout.

## Web polish

- [x] Keep phone and tablet workspace navigation compact with a keyboard-accessible menu. Put task actions after the brief on narrow screens and fix overflow in task and project lists.
- [x] Improve status contrast over workspace backgrounds and add a pause control to the landing page’s client logos.
- [x] Check the landing and workspace routes in Chromium at 320, 390, 820, 1024, and 1440 pixels. Verify menu focus, sample task proposal and approval, reduced motion, and sampled task status contrast in both themes. Run workspace build, lint, type checks, and all 41 tests.
