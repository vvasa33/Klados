import type { Session } from "@supabase/supabase-js"
import type { Api } from "./api"
import type { Agent, Brief, ContextRecord, Entity, Member, Page, Project, Repository, Run, Slack, Task } from "./types"

/** Development-only sample workspace. Production builds never call this. */
export const previewUserId = "user-edward"
export const previewSession = {
  access_token: "local-preview",
  refresh_token: "local-preview",
  expires_in: 3600,
  token_type: "bearer",
  user: {
    id: previewUserId,
    email: "edward@senseguard.dev",
    aud: "authenticated",
    role: "authenticated",
    app_metadata: {},
    user_metadata: { display_name: "Edward Marine" },
    created_at: "2026-01-01T00:00:00.000Z",
  },
} as Session

const orgId = "org-senseguard"
const projectId = "proj-auth-gateway"
const edward = previewUserId
const priya = "user-priya"
const jonah = "user-jonah"

const organization = { id: orgId, name: "SenseGuard", slug: "senseguard", role: "owner" as const }
const projects: Project[] = [{ id: projectId, organization_id: orgId, name: "auth-gateway", slug: "auth-gateway" }]
const members: Member[] = [
  { user_id: edward, display_name: "Edward Marine", role: "owner" },
  { user_id: priya, display_name: "Priya Raman", role: "admin" },
  { user_id: jonah, display_name: "Jonah Ellison", role: "member" },
]

function task(partial: Pick<Task, "id" | "title" | "status" | "priority" | "assigned_user_id" | "updated_at" | "branch"> & Partial<Task>): Task {
  return {
    organization_id: orgId,
    project_id: projectId,
    description: "Confirm the auth service no longer reads session state directly.",
    acceptance_criteria: "Staging sign-in succeeds after the split, and the session store stays untouched.",
    creator_user_id: edward,
    result: null,
    created_at: "2026-12-02T15:00:00.000Z",
    ...partial,
  }
}

const tasks: Task[] = [
  task({ id: "task-session", title: "Session checks", status: "proposed", priority: "high", assigned_user_id: edward, branch: "feat/session-checks", updated_at: "2026-12-06T14:00:00.000Z" }),
  task({ id: "task-gateway", title: "Gateway timeout", status: "in_review", priority: "medium", assigned_user_id: priya, branch: "feat/gateway-timeout", updated_at: "2026-12-05T18:00:00.000Z" }),
  task({ id: "task-alias", title: "Search alias rebuild", status: "in_progress", priority: "medium", assigned_user_id: jonah, branch: "feat/search-alias", updated_at: "2026-12-05T16:00:00.000Z" }),
  task({ id: "task-invoice", title: "Invoice webhook retry", status: "dismissed", priority: "low", assigned_user_id: edward, branch: "feat/invoice-retry", updated_at: "2026-12-04T12:00:00.000Z" }),
  task({ id: "task-keys", title: "Rotate signing keys", status: "proposed", priority: "high", assigned_user_id: priya, branch: "feat/rotate-keys", updated_at: "2026-12-04T11:00:00.000Z" }),
  task({ id: "task-tokens", title: "Refresh token store", status: "approved", priority: "medium", assigned_user_id: jonah, branch: "feat/refresh-tokens", updated_at: "2026-12-03T11:00:00.000Z" }),
  task({ id: "task-doc", title: "Document session split", status: "completed", priority: "low", assigned_user_id: edward, branch: "feat/session-split", updated_at: "2026-12-02T11:00:00.000Z", result: "Session checks passed in staging." }),
]

const records: ContextRecord[] = [
  {
    id: "ctx-split", title: "Auth service split", type: "decision", project_id: projectId, author_user_id: edward, created_at: "2026-12-02T15:00:00.000Z",
    content: "The auth service was split from the session store.",
    source: { github: { repository: "senseguard/auth-gateway", url: "https://github.com/senseguard/auth-gateway", author: { login: "emarine" } } },
  },
  {
    id: "ctx-thread", title: "#auth thread", type: "finding", project_id: projectId, author_user_id: priya, created_at: "2026-12-03T15:00:00.000Z",
    content: "Sign-in fails when the session store is reached during key rotation.",
    source: { intelligence: { evidence: [{ quote: "Rotation still calls the session store.", author: "Priya Raman", url: "https://senseguard.slack.com/archives/C0123AUTH" }] } },
  },
  {
    id: "ctx-requirement", title: "Session check requirement", type: "requirement", project_id: projectId, author_user_id: jonah, created_at: "2026-12-01T15:00:00.000Z",
    content: "Session checks must pass in staging before the split ships.",
    source: {},
  },
]

const agents: Agent[] = [
  { id: "agent-review", project_id: projectId, owner_user_id: edward, name: "Review assistant", description: "Reads the task brief and drafts a review.", instructions: "Read the task brief, then summarize what changed.", model_provider: "openai", model: "gpt-4.1-mini", status: "active", allowed_capabilities: ["context:read", "tasks:read"] },
  { id: "agent-indexer", project_id: projectId, owner_user_id: edward, name: "Indexer", description: "Indexes repository context.", instructions: "Index the connected repository.", model_provider: "openai", model: "gpt-4.1-mini", status: "disabled", allowed_capabilities: ["context:read"] },
]

const runs: Run[] = [
  { id: "4f2a91c0-0000-4000-8000-000000000001", agent_id: "agent-review", task_id: "task-session", status: "completed", created_at: "2026-12-06T13:00:00.000Z", completed_at: "2026-12-06T13:20:00.000Z", result: "Session checks passed in staging.", usage: { inputTokens: 12480, outputTokens: 1902 } },
  { id: "run-active", agent_id: "agent-review", task_id: "task-alias", status: "running", created_at: "2026-12-06T15:00:00.000Z" },
]

const repositories: Repository[] = [{
  id: "repo-auth", repository: "senseguard/auth-gateway", repository_id: 42, default_branch: "main",
  desired_revision: "abc123def456", snapshot_revision: "abc123def456", graph_error: null,
}]

const slack: Slack = { workspace: "SenseGuard", connected: true, channels: [{ channel: "C0123AUTH", project_id: projectId }] }

const snapshot = { id: "graph-1", revision: "abc123def4567890", generated_at: "2026-12-06T12:00:00.000Z", repository: "senseguard/auth-gateway" }
const nodes = [
  { id: "node-verifier", label: "TokenVerifier", source_file: "senseguard/auth-gateway" },
  { id: "node-store", label: "SessionStore", source_file: "senseguard/auth-gateway" },
]

function listed<T>(items: T[], params: URLSearchParams): Page<T> {
  const offset = Number(params.get("offset") ?? 0)
  const limit = Number(params.get("limit") ?? items.length)
  const slice = items.slice(offset, offset + limit)
  return { items: slice, nextOffset: offset + limit < items.length ? offset + limit : null }
}

function filteredTasks(params: URLSearchParams) {
  return tasks.filter((item) => {
    if (params.get("status") && item.status !== params.get("status")) return false
    if (params.get("priority") && item.priority !== params.get("priority")) return false
    if (params.get("projectId") && item.project_id !== params.get("projectId")) return false
    const assignee = params.get("assignee")
    if (assignee === "me" && item.assigned_user_id !== edward) return false
    if (assignee === "unassigned" && item.assigned_user_id) return false
    if (assignee && assignee !== "me" && assignee !== "unassigned" && item.assigned_user_id !== assignee) return false
    return true
  })
}

function brief(taskId: string): Brief {
  const current = tasks.find((item) => item.id === taskId)
  return {
    recommendation: { rationale: "Review the session split before approving.", suggested_user_id: edward, lease_until: null, result_by: current?.status === "completed" ? edward : null },
    dependencies: taskId === "task-session" ? [{ id: "task-tokens", title: "Refresh token store", status: "approved" }] : [],
    context: records.slice(0, 2).map((entry) => ({ id: entry.id, title: entry.title, excerpt: entry.content, source: entry.source })),
    structural: entity(nodes[0]!.id),
    runs: runs.filter((run) => run.task_id === taskId),
  }
}

function entity(id: string): Entity {
  const node = nodes.find((item) => item.id === id) ?? nodes[0]!
  return {
    snapshot, entity: node,
    relatedContext: [{ id: "ctx-split", title: "Auth service split" }],
    relationships: [{ relation: "uses", source: node.id, target: "node-store", entity: nodes[1] }],
  }
}

function read(path: string): unknown {
  const url = new URL(path, "http://preview.local")
  const name = url.pathname
  if (name === "/organizations") return [organization]
  if (/^\/organizations\/[^/]+\/projects$/.test(name)) return projects
  if (/^\/organizations\/[^/]+\/members$/.test(name)) return members
  if (name === "/tasks") return listed(filteredTasks(url.searchParams), url.searchParams)
  if (name.startsWith("/tasks/")) return tasks.find((item) => item.id === name.slice("/tasks/".length)) ?? tasks[0]
  if (name === "/context") {
    const query = (url.searchParams.get("q") ?? "").toLowerCase()
    const type = url.searchParams.get("type")
    const matched = records.filter((item) => (!query || item.title.toLowerCase().includes(query)) && (!type || item.type === type))
    return listed(matched, url.searchParams)
  }
  if (/^\/context\/[^/]+\/related$/.test(name)) return { tasks: [{ id: "task-session", title: "Session checks", status: "proposed" }], context: [{ id: "ctx-thread", title: "#auth thread" }] }
  if (name.startsWith("/context/")) return records.find((item) => item.id === name.slice("/context/".length)) ?? records[0]
  if (name === "/agents") return listed(agents, url.searchParams)
  if (name === "/agent-runs") return listed(runs, url.searchParams)
  if (/^\/agent-runs\/[^/]+\/result$/.test(name)) return runs.find((item) => name.includes(item.id)) ?? runs[0]
  if (name.startsWith("/agent-runs/")) return { ...(runs.find((item) => name.includes(item.id)) ?? runs[0]), completedAt: runs[0]?.completed_at }
  if (name.startsWith("/slack/status/")) return slack
  return { items: [], nextOffset: null }
}

function write(path: string, body: unknown): unknown {
  const record = (body ?? {}) as Record<string, unknown>
  if (path === "/tasks") {
    const created = task({
      id: `task-${tasks.length + 1}`,
      title: String(record.title ?? "New task"),
      status: "proposed",
      priority: String(record.priority ?? "medium"),
      assigned_user_id: record.assignedUserId ? String(record.assignedUserId) : null,
      updated_at: new Date().toISOString(),
      description: String(record.description ?? ""),
      acceptance_criteria: String(record.acceptanceCriteria ?? ""),
    })
    tasks.unshift(created)
    return created
  }
  const taskMatch = /^\/tasks\/([^/]+)(?:\/([^/]+))?$/.exec(path)
  if (taskMatch) {
    const current = tasks.find((item) => item.id === taskMatch[1]) ?? tasks[0]!
    if (taskMatch[2] === "approve") current.status = "approved"
    if (taskMatch[2] === "dismiss") current.status = "dismissed"
    if (taskMatch[2] === "complete") current.status = "completed"
    if (record.title) current.title = String(record.title)
    if (record.assignedUserId !== undefined) current.assigned_user_id = record.assignedUserId ? String(record.assignedUserId) : null
    return current
  }
  if (path === "/agent-runs/authorize") return { grant: "local-preview" }
  if (path === "/agent-runs") return { runId: runs[0]!.id }
  if (path.endsWith("/projects")) {
    const created = { id: `proj-${projects.length + 1}`, organization_id: orgId, name: String(record.name ?? "Project"), slug: String(record.slug ?? "project") }
    projects.push(created)
    return created
  }
  if (path === "/organizations") return organization
  if (path === "/github/setup") return { installationIds: [1], installEnabled: true, graphEnabled: true }
  if (path === "/github/available") return { repositories: [{ id: 42, full_name: "senseguard/auth-gateway" }] }
  if (path === "/github/install") return { url: "https://github.com/apps/klados/installations/new" }
  if (path === "/slack/authorize") return { url: "https://slack.com/oauth/v2/authorize" }
  return { ok: true }
}

function tool(name: string, args: unknown): unknown {
  const record = (args ?? {}) as Record<string, string>
  if (name === "get_task_brief") return brief(record.taskId ?? "task-session")
  if (name === "list_github_repositories") return listed(repositories, new URLSearchParams())
  if (name === "search_structural_context") return { snapshot, stale: false, items: nodes }
  if (name === "get_structural_entity") return entity(record.entityId ?? nodes[0]!.id)
  if (name === "refresh_github_graph") return { refreshed: true }
  return { ok: true }
}

export function previewClient(): Api {
  return {
    get: <T>(path: string) => Promise.resolve(read(path) as T),
    post: <T>(path: string, body: unknown) => Promise.resolve(write(path, body) as T),
    patch: <T>(path: string, body: unknown) => Promise.resolve(write(path, body) as T),
    remove: () => Promise.resolve(null),
    mcp: <T>(name: string, args: unknown) => Promise.resolve(tool(name, args) as T),
  }
}
