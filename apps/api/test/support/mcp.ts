import assert from "node:assert/strict"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { apiClient, type Actor, type CoordinationFixture } from "./coordination"

export const toolNames = [
  "search_context", "get_context", "publish_context", "update_context", "create_task", "list_tasks",
  "get_my_developer_profile", "remember_developer_profile_fact", "forget_developer_profile_fact",
  "set_developer_profile_routing", "reset_developer_profile", "recommend_task_assignees",
  "get_developer_profile_learning", "link_developer_profile_identity", "set_developer_profile_source",
  "list_developer_profile_suggestions", "review_developer_profile_suggestion",
  "get_task", "assign_task", "link_task_context", "start_task", "submit_task_result",
  "create_agent", "list_agents", "get_agent", "update_agent",
  "import_structural_graph", "search_structural_context", "get_structural_entity",
  "get_task_brief", "list_actionable_tasks", "claim_task", "link_task_dependency", "recommend_task_followup",
  "list_github_repositories", "get_github_repository", "list_github_events", "refresh_github_graph",
  "run_agent", "list_agent_runs", "get_run_status", "get_run_result", "cancel_agent_run",
].sort()

export async function connectMcp(base: string, actor: Actor, baseHeaders?: HeadersInit) {
  const headers = new Headers(baseHeaders)
  headers.set("Authorization", `Bearer ${actor.token}`)
  const client = new Client({ name: "klados-smoke", version: "1.0.0" })
  const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers } })
  try {
    await client.connect(transport)
    assert.equal(transport.sessionId, undefined)
    assert.equal(client.getServerVersion()?.name, "klados")
  } catch (error) {
    await client.close()
    throw error
  }
  return client
}

export async function invoke<T>(client: Client, name: string, args: Record<string, unknown>): Promise<T> {
  const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 15000 })
  assert(!result.isError, `${name}: ${JSON.stringify(result.content)}`)
  assert(result.structuredContent && typeof result.structuredContent === "object" && "data" in result.structuredContent)
  return result.structuredContent.data as T
}

export async function deny(client: Client, name: string, args: Record<string, unknown>, status?: number) {
  const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 15000 })
  assert.equal(result.isError, true, name)
  if (status !== undefined) {
    assert.equal((result.structuredContent as { error?: { status?: number } })?.error?.status, status, name)
  }
}

type RecordId = { id: string }
type Page<T> = { items: T[]; nextOffset: number | null }
type Context = RecordId & { author_user_id: string; title: string }
type Task = RecordId & { assigned_user_id: string; status: string; result: string; context: Page<string> }
type Agent = RecordId & { owner_user_id: string; status: string; allowed_capabilities: string[] }

export async function mcpCoordination(base: string, fixture: CoordinationFixture, baseHeaders?: HeadersInit) {
  const { a, b, c, organizationId, projectId } = fixture
  const api = apiClient(base, baseHeaders)
  const clients: Client[] = []
  const connect = async (actor: Actor) => {
    const client = await connectMcp(base, actor, baseHeaders)
    clients.push(client)
    return client
  }

  try {
    const first = await connect(a)
    const second = await connect(b)
    const outsider = await connect(c)
    const tools = (await first.listTools()).tools
    assert.deepEqual(tools.map(({ name }) => name).sort(), toolNames)
    assert(tools.every(({ description, outputSchema }) => description && outputSchema))
    const marker = `mcp${crypto.randomUUID().replaceAll("-", "")}`
    const scope = { organizationId, projectId }
    const contextInput = {
      ...scope, type: "requirement", title: "Authentication requirement",
      content: `Use passkeys for administrators. Reference ${marker}.`, source: { system: "mcp-smoke" },
    }
    const ctx = await invoke<Context>(first, "publish_context", contextInput)
    assert.equal(ctx.author_user_id, a.id)
    assert.equal((await invoke<Context>(first, "update_context", {
      contextId: ctx.id, changes: { title: "Passkey requirement" },
    })).title, "Passkey requirement")
    const search = { ...scope, authorUserId: a.id, type: "requirement", q: marker, limit: 1 }
    assert.deepEqual((await invoke<Page<Context>>(second, "search_context", search)).items.map(({ id }) => id), [ctx.id])
    assert.equal((await invoke<Context>(second, "get_context", { contextId: ctx.id })).id, ctx.id)
    await deny(second, "update_context", { contextId: ctx.id, changes: { title: "Unauthorized" } }, 403)

    const taskInput = {
      ...scope, title: `Authentication review ${marker}`, description: "Review the passkey requirement.",
      acceptanceCriteria: "Document the recommended controls.", priority: "high", assignedUserId: b.id,
    }
    const task = await invoke<Task>(first, "create_task", taskInput)
    assert.equal(task.status, "proposed")
    assert.equal(task.assigned_user_id, b.id)
    await deny(first, "assign_task", { taskId: task.id, assignedUserId: c.id }, 400)
    assert.equal((await invoke<Task>(first, "assign_task", { taskId: task.id, assignedUserId: b.id })).assigned_user_id, b.id)
    await invoke(first, "link_task_context", { taskId: task.id, contextId: ctx.id })
    const mine = await invoke<Page<Task>>(second, "list_tasks", { ...scope, assignee: "me", status: "proposed" })
    assert(mine.items.some(({ id }) => id === task.id))
    assert.deepEqual((await invoke<Task>(second, "get_task", { taskId: task.id })).context.items, [ctx.id])
    await deny(second, "start_task", { taskId: task.id }, 409)
    await api(b, "POST", `/tasks/${task.id}/approve`, 200)
    await deny(first, "start_task", { taskId: task.id }, 403)
    assert.equal((await invoke<Task>(second, "start_task", { taskId: task.id })).status, "in_progress")
    const result = "Recommend requiring passkeys for administrator sign-in."
    assert.equal((await invoke<Task>(second, "submit_task_result", { taskId: task.id, result })).status, "in_review")
    await api(a, "POST", `/tasks/${task.id}/complete`, 200)
    await first.close()
    const reconnected = await connect(a)
    const complete = await invoke<Task>(reconnected, "get_task", { taskId: task.id })
    assert.deepEqual([complete.status, complete.result], ["completed", result])

    const agentInput = {
      ...scope, name: `Authentication reviewer ${marker}`, description: "Reviews project authentication requirements.",
      modelProvider: "anthropic", model: "example-model",
      instructions: "Summarize project authentication requirements.", allowedCapabilities: ["context:read"],
    }
    await deny(reconnected, "create_agent", { ...agentInput, ownerUserId: b.id })
    await deny(reconnected, "create_agent", { ...agentInput, allowedCapabilities: ["tasks:approve"] })
    const agent = await invoke<Agent>(reconnected, "create_agent", agentInput)
    assert.deepEqual([agent.owner_user_id, agent.status, agent.allowed_capabilities], [a.id, "active", ["context:read"]])
    assert.equal((await invoke<Agent>(reconnected, "get_agent", { agentId: agent.id })).id, agent.id)
    assert.equal((await invoke<Agent>(reconnected, "update_agent", {
      agentId: agent.id, changes: { status: "disabled" },
    })).status, "disabled")
    const agents = await invoke<Page<Agent>>(second, "list_agents", { ...scope, ownerUserId: a.id, status: "disabled" })
    assert(agents.items.some(({ id }) => id === agent.id))
    await deny(second, "update_agent", { agentId: agent.id, changes: { status: "active" } }, 403)

    await deny(outsider, "publish_context", contextInput, 404)
    await deny(outsider, "search_context", search, 404)
    await deny(outsider, "get_context", { contextId: ctx.id }, 404)
    await deny(outsider, "update_context", { contextId: ctx.id, changes: { title: "Forbidden" } }, 404)
    await deny(outsider, "create_task", taskInput, 404)
    await deny(outsider, "list_tasks", scope, 404)
    await deny(outsider, "get_task", { taskId: task.id }, 404)
    await deny(outsider, "link_task_context", { taskId: task.id, contextId: ctx.id }, 404)
    await deny(outsider, "create_agent", agentInput, 404)
    await deny(outsider, "list_agents", scope, 404)
    await deny(outsider, "get_agent", { agentId: agent.id }, 404)
    await deny(outsider, "update_agent", { agentId: agent.id, changes: { status: "active" } }, 404)
    return agent.id
  } finally {
    await Promise.all(clients.map((client) => client.close()))
  }
}
