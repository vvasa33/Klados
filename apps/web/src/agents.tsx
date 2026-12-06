import { Checkbox, Input, Select, Textarea } from "../components/ui/fields"
import { useQuery } from "@tanstack/react-query"
import { Bot, Play } from "lucide-react"
import { useState } from "react"
import { Link, useParams } from "react-router-dom"
import { activeRuns, date, query } from "./routes"
import type { Agent, Page, Run, Task } from "./types"
import { Badge, Button, Empty, ErrorNote, Field, Form, Heading, QueryState, Section, useAction, value } from "./ui"
import { CodexMark, Named } from "./logo"
import { useWorkspace } from "./workspace"

const capabilities = ["context:read", "context:write", "tasks:read", "tasks:write"]

export function LaunchForm({ task, agent }: { task?: Task; agent?: Agent }) {
  const { api, org, project, session } = useWorkspace()
  const projectId = task?.project_id ?? project?.id
  const listPath = query("/agents", { organizationId: task?.organization_id ?? org?.organization.id, projectId, status: "active", limit: 100 })
  const candidates = useQuery({ queryKey: ["agents", listPath], queryFn: () => api.get<Page<Agent>>(listPath), enabled: !agent && Boolean(projectId) })
  const [runId, setRunId] = useState("")
  const [requestId, setRequestId] = useState(() => crypto.randomUUID())
  const eligible = candidates.data?.items.filter((item) => item.model_provider === "openai" && (item.owner_user_id === session.user.id || org?.role !== "member")) ?? []
  const disabled = agent && (agent.status !== "active" || agent.model_provider !== "openai" || agent.owner_user_id !== session.user.id && org?.role === "member")
  if (disabled) return <p className="muted">An authorized owner or manager can launch an active OpenAI agent.</p>
  return <Form submit={async (data) => {
    const request = { requestId, agentId: agent?.id ?? value(data, "agent"), ...(task && { taskId: task.id }), prompt: value(data, "prompt") }
    const { grant } = await api.post<{ grant: string }>("/agent-runs/authorize", { ...request, authorize: true })
    return api.post<{ runId: string }>("/agent-runs", { ...request, grant })
  }} onDone={(response) => { setRunId((response as { runId: string }).runId); setRequestId(crypto.randomUUID()) }}>
    {!agent && <Field label="Cloud agent"><Select name="agent" required defaultValue=""><option value="" disabled>Select an active agent</option>
      {eligible.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</Select></Field>}
    <ErrorNote error={candidates.error} />
    <Field label="Execution instructions"><Textarea name="prompt" maxLength={16000} required defaultValue={task ? `Read the task brief and complete: ${task.title}` : ""} /></Field>
    <Button type="submit"><Play size={14} /> Authorize and launch</Button>
    {runId && <p role="status"><Link className="text-link" to={`/agents/runs/${runId}`}>Open execution</Link></p>}
  </Form>
}

export function AgentPage() {
  const { api, org, project, session } = useWorkspace()
  const scope = { organizationId: org?.organization.id, projectId: project?.id }
  const path = query("/agents", { ...scope, limit: 30 })
  const agents = useQuery({ queryKey: ["agents", path], queryFn: () => api.get<Page<Agent>>(path), enabled: Boolean(org) })
  const runPath = query("/agent-runs", { organizationId: scope.organizationId, limit: 15 })
  const runs = useQuery({ queryKey: ["runs", runPath], queryFn: () => api.get<Page<Run>>(runPath), enabled: Boolean(org),
    refetchInterval: (state) => state.state.data?.items.some(({ status }) => activeRuns.includes(status)) ? 8000 : false })
  const [selection, select] = useState<string | null>(null)
  const selected = agents.data?.items.find(({ id }) => id === selection)
  const canEdit = !selected || selected.owner_user_id === session.user.id || org?.role !== "member"
  return <><Heading title="Agents & runs" description="Configure agents and monitor explicitly authorized executions.">
    {project && <Button onClick={() => select("new")}><Bot size={16} /> New agent</Button>}</Heading>
    <div className="detail-grid"><div className="stack">
      <Section title={project?.name ?? "Organization agents"}><QueryState query={agents}>
        {agents.data?.items.length ? agents.data.items.map((agent) => <Button variant="outline" className="simple-row selectable" key={agent.id} onClick={() => select(agent.id)}>
          <div><strong>{agent.name}</strong><small className="task-note">{agent.model_provider === "openai" ? <Named logo={<CodexMark size={12} />}>OpenAI</Named> : agent.model_provider} / {agent.model}</small></div><Badge value={agent.status} />
        </Button>) : <Empty>No agents in this project.</Empty>}
      </QueryState></Section>
      <Section title="Organization execution history"><QueryState query={runs}><RunList runs={runs.data?.items ?? []} /></QueryState></Section>
    </div><div className="stack">
      {selection && project && <Section title={selected?.name ?? "New agent"}>{canEdit ? <Form key={selection} submit={(form) => {
        const config = {
          name: value(form, "name"), description: value(form, "description"), modelProvider: value(form, "provider"),
          model: value(form, "model"), instructions: value(form, "instructions"), status: value(form, "status"),
          allowedCapabilities: form.getAll("capability"),
        }
        return selected ? api.patch(`/agents/${selected.id}`, config) : api.post("/agents", { ...scope, ...config })
      }} onDone={(saved) => { if (!selected) select((saved as Agent).id) }}>
        <Field label="Name"><Input name="name" defaultValue={selected?.name} required /></Field>
        <Field label="Description"><Input name="description" defaultValue={selected?.description} required /></Field>
        <div className="two"><Field label="Model provider"><Input name="provider" defaultValue={selected?.model_provider ?? "openai"} required /></Field>
          <Field label="Model"><Input name="model" defaultValue={selected?.model ?? "gpt-4.1-mini"} required /></Field></div>
        <Field label="Instructions"><Textarea name="instructions" defaultValue={selected?.instructions} required /></Field>
        <Field label="Status"><Select name="status" defaultValue={selected?.status ?? "active"}><option>active</option><option>disabled</option></Select></Field>
        <div className="checkboxes" aria-label="Permitted capabilities">{capabilities.map((capability) => <label key={capability}>
          <Checkbox name="capability" value={capability} defaultChecked={selected?.allowed_capabilities.includes(capability)} />{capability}
        </label>)}</div>
        <Button type="submit">Save agent</Button>
      </Form> : <><p>{selected?.description}</p><p className="body-copy">{selected?.instructions}</p><p>{selected?.allowed_capabilities.join(", ")}</p></>}</Section>}
      {selected && <Section title="Run agent"><LaunchForm key={selected.id} agent={selected} /></Section>}
    </div></div>
  </>
}

export function RunList({ runs }: { runs: Run[] }) {
  return runs.length ? <div className="rows">{runs.map((run) => <Link className="simple-row row-link" to={`/agents/runs/${run.id}`} key={run.id}>
    <div><strong>Run {run.id.slice(0, 8)}</strong><small>{date(run.created_at) === "—" ? "Task execution" : date(run.created_at)}</small></div>
    <Badge value={run.status} />
  </Link>)}</div> : <Empty>No executions yet.</Empty>
}

export function RunDetail() {
  const { runId } = useParams()
  const { api } = useWorkspace()
  const action = useAction()
  const status = useQuery({ queryKey: ["run", runId], queryFn: () => api.get<Run & { completedAt?: string }>(`/agent-runs/${runId}`),
    refetchInterval: (state) => state.state.data && activeRuns.includes(state.state.data.status) ? 6000 : false })
  const result = useQuery({ queryKey: ["run-result", runId, status.data?.status], queryFn: () => api.get<Run & { taskId?: string }>(`/agent-runs/${runId}/result`), enabled: Boolean(status.data && !activeRuns.includes(status.data.status)) })
  return <><Link to="/agents" className="text-link">Agents & runs</Link>
    <Heading title={`Run ${runId?.slice(0, 8) ?? ""}`}>{status.data && <Badge value={status.data.status} />}</Heading>
    <QueryState query={status}>
      {status.data && activeRuns.includes(status.data.status) ? <Section title="Execution in progress">
        <p>Status refreshes every six seconds while this execution is active.</p>
        <Button variant="outline" disabled={action.isPending} onClick={() => action.mutate(() => api.post(`/agent-runs/${runId}/cancel`, {}))}>Request cancellation</Button>
        <ErrorNote error={action.error} />
      </Section> : <Section title="Execution outcome"><QueryState query={result}>
        <p className="body-copy">{result.data?.result ?? result.data?.error ?? "No result recorded."}</p>
        {result.data?.taskId && <Link className="text-link" to={`/tasks/${result.data.taskId}`}>Open task</Link>}
        <dl className="facts"><dt>Completed</dt><dd>{date(status.data?.completedAt)}</dd>
          {result.data?.usage && <><dt>Input tokens</dt><dd>{result.data.usage.inputTokens.toLocaleString()}</dd><dt>Output tokens</dt><dd>{result.data.usage.outputTokens.toLocaleString()}</dd></>}
        </dl>
      </QueryState></Section>}
    </QueryState></>
}
