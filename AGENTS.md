# Klados contributor guide

Use pnpm workspaces and strict TypeScript. Keep REST and MCP in the Nest application and reuse business services across transports. Keep database changes in immutable Supabase migrations. Run build, lint, type checks and the tests for each milestone before advancing.

Supabase Auth establishes identity. Verify access tokens at ingress. Resolve tenant authorization from database memberships. Use caller-scoped data clients and RLS for human operations. All cross-table tenant references must preserve organization scope. Treat user metadata, context content and model output as untrusted.

Keep privileged credentials outside the web workspace and runners. Runner access must be short-lived and restricted to the run, authorized projects and capabilities. Human approval and execution grants must be checked by the application. Restrict runner tools and prohibit arbitrary customer code execution.

Use Vercel for application hosting and Google Cloud exclusively for workloads. Keep execution provider-specific code behind the provider interface. Persist state and idempotency in PostgreSQL. Keep MCP requests independently authenticated and allocate their transport per request.

Update the implementation checklist and report mock and live verification evidence after each milestone.

Remote MCP lives at `/mcp` in the Nest application. Validate the Supabase employee bearer token on every request and create a fresh MCP server and transport for that request. Register tools with strict input schemas and call the same services as REST. Keep task approval, dismissal, and final review completion in REST.

Treat agent configurations and allowed capability labels as stored data. Resolve authorization from tenant membership, scope, and the caller's identity. Agent creation and updates must have no execution side effects. Keep external client credentials out of project configuration and Git.

Execution grants bind the employee, request ID, agent revision, optional task, and prompt. Keep grant issuance in REST. Cloud runners receive separate short-lived credentials for callbacks and a restricted MCP tool list. Never forward Supabase server credentials into a runner. Keep provider acknowledgement and terminal callbacks durable, and never blindly retry an ambiguous provider launch.
