import { useQuery } from "@tanstack/react-query"
import { ArrowRight, Bot, Cable, CircleCheck, ClipboardCheck } from "lucide-react"
import { Link } from "react-router-dom"
import { RunList } from "./agents"
import { activeRuns, date, query } from "./routes"
import { TaskRows } from "./tasks"
import type { ContextRecord, Page, Repository, Run, Slack, Task } from "./types"
import { Badge, Button, Empty, Heading, QueryState, Section } from "./ui"
import { useWorkspace } from "./workspace"

export function Overview() {
  const { api, org, project } = useWorkspace()
  const organizationId = org?.organization.id
  const scope = { organizationId, projectId: project?.id }
  const proposedPath = query("/tasks", { ...scope, status: "proposed", limit: 5 })
  const completedPath = query("/tasks", { ...scope, status: "completed", limit: 5 })
  const contextPath = query("/context", { ...scope, limit: 8 })
  const runPath = query("/agent-runs", { organizationId, limit: 20 })
  const proposals = useQuery({ queryKey: ["tasks", proposedPath], queryFn: () => api.get<Page<Task>>(proposedPath), enabled: Boolean(org) })
  const completed = useQuery({ queryKey: ["tasks", completedPath], queryFn: () => api.get<Page<Task>>(completedPath), enabled: Boolean(org) })
  const activity = useQuery({ queryKey: ["context", contextPath], queryFn: () => api.get<Page<ContextRecord>>(contextPath), enabled: Boolean(org) })
  const runs = useQuery({ queryKey: ["runs", runPath], queryFn: () => api.get<Page<Run>>(runPath), enabled: Boolean(org),
    refetchInterval: (state) => state.state.data?.items.some(({ status }) => activeRuns.includes(status)) ? 8000 : false })
  const slack = useQuery({ queryKey: ["slack", organizationId], queryFn: () => api.get<Slack>(`/slack/status/${organizationId}`), enabled: Boolean(org) })
  const repositories = useQuery({ queryKey: ["repositories", scope], queryFn: () => api.mcp<Page<Repository>>("list_github_repositories", scope), enabled: Boolean(project) })
  const active = runs.data?.items.filter(({ status }) => activeRuns.includes(status)) ?? []
  function count<T>(data?: Page<T>) { return data ? `${data.items.length}${data.nextOffset == null ? "" : "+"}` : "—" }
  return <>
    <Heading title="Overview" description={project ? `Review what's moving in ${project.name}.` : "Review work across the organization."}>
      <Button asChild><Link to="/tasks">Open task queue <ArrowRight size={15} /></Link></Button>
    </Heading>
    {!project && org?.role !== "member" && <p className="notice">Create a project to connect work to its evidence. <Link className="text-link" to="/projects">Set up a project</Link></p>}
    <div className="summary-strip" aria-label="Workspace status">
      <Link to="/tasks?status=proposed"><ClipboardCheck size={18} /><span>Pending approvals</span><strong>{count(proposals.data)}</strong></Link>
      <Link to="/agents"><Bot size={18} /><span>Active executions</span><strong>{runs.data ? active.length : "—"}</strong></Link>
      <Link to="/tasks?status=completed"><CircleCheck size={18} /><span>Recently completed</span><strong>{count(completed.data)}</strong></Link>
      <Link to="/integrations"><Cable size={18} /><span>Connected Slack workspace</span><strong>{slack.data ? slack.data.connected ? "1" : "0" : "—"}</strong></Link>
    </div>
    <div className="detail-grid"><div className="stack">
      <Section title="Pending approvals" action={<Link className="text-link" to="/tasks?status=proposed">View queue <ArrowRight size={14} /></Link>}>
        <QueryState query={proposals}><TaskRows items={proposals.data?.items ?? []} /></QueryState>
      </Section>
      <Section title="Completed work"><QueryState query={completed}><TaskRows items={completed.data?.items ?? []} /></QueryState></Section>
      <Section title="Recent organizational activity" action={<Link className="text-link" to="/context">Explore context</Link>}>
        <QueryState query={activity}>{activity.data?.items.length ? activity.data.items.map((record) => (
          <Link key={record.id} to={`/context/${record.id}`} className="simple-row row-link">
            <div><strong>{record.title}</strong><small>{date(record.created_at)}</small></div><Badge value={record.type} />
          </Link>
        )) : <Empty>No findings or decisions to review yet.</Empty>}</QueryState>
      </Section>
    </div><div className="stack">
      <Section title="Active executions"><QueryState query={runs}><RunList runs={active} /></QueryState></Section>
      <Section title="Integration health" action={<Link to="/integrations" className="text-link">Manage</Link>}>
        <div className="simple-row"><strong>Slack</strong><QueryState query={slack}><Badge value={slack.data?.connected ? "connected" : "disconnected"} /></QueryState></div>
        {project && <QueryState query={repositories}>
          {repositories.data?.items.length ? repositories.data.items.map((repo) => <div className="simple-row" key={repo.id}>
            <span>{repo.repository}</span><Badge value={repo.graph_error ? "failed" : repo.snapshot_revision && repo.desired_revision === repo.snapshot_revision ? "current" : "pending"} />
          </div>) : <div className="simple-row"><strong>GitHub</strong><Badge value="disconnected" /></div>}
        </QueryState>}
      </Section>
    </div></div>
  </>
}
