import { useQuery } from "@tanstack/react-query"
import { Bot, CircleCheck, ClipboardCheck } from "lucide-react"
import { GithubMark, Named, SlackMark } from "./logo"
import { Link } from "react-router-dom"
import { RunList } from "./agents"
import { activeRuns, date, query } from "./routes"
import { TaskRows } from "./tasks"
import type { ContextRecord, Page, Repository, Run, Slack, Task } from "./types"
import { Badge, Button, Empty, Heading, QueryState, Section, SourceMark } from "./ui"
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
      <Button asChild variant="outline"><Link to="/tasks">Open task queue</Link></Button>
    </Heading>
    {!project && org?.role !== "member" && <p className="lede">Create a project to connect work to its evidence. <Link className="quiet" to="/projects">Set up a project</Link></p>}
    <ul className="status-lines" aria-label="Workspace status">
      <li className="boxed"><Link to="/tasks?status=proposed"><ClipboardCheck size={16} /> Pending approvals <span>{count(proposals.data)}</span></Link></li>
      <li className="boxed"><Link to="/agents"><Bot size={16} /> Active executions <span>{runs.data ? active.length : "—"}</span></Link></li>
      <li className="boxed"><Link to="/tasks?status=completed"><CircleCheck size={16} /> Recently completed <span>{count(completed.data)}</span></Link></li>
    </ul>
    <div className="stack">
      <Section title="Pending approvals" action={<Link className="text-link" to="/tasks?status=proposed">View queue</Link>}>
        <QueryState query={proposals}><TaskRows items={proposals.data?.items ?? []} /></QueryState>
      </Section>
      <Section title="Active executions"><QueryState query={runs}><RunList runs={active} /></QueryState></Section>
      <Section title="Completed work"><QueryState query={completed}><TaskRows items={completed.data?.items ?? []} /></QueryState></Section>
      <Section title="Recent organizational activity" action={<Link className="text-link" to="/context">Explore context</Link>}>
        <QueryState query={activity}>{activity.data?.items.length ? activity.data.items.map((record) => (
          <Link key={record.id} to={`/context/${record.id}`} className="simple-row row-link">
            <div><strong className="source-title"><SourceMark source={record.source} />{record.title}</strong><small>{date(record.created_at)}</small></div><Badge value={record.type} />
          </Link>
        )) : <Empty>No findings or decisions to review yet.</Empty>}</QueryState>
      </Section>
      <Section title={<Named logo={<GithubMark />}>GitHub and Graphify</Named>} action={<Link to="/integrations" className="text-link">Manage</Link>}>
        <div className="simple-row"><strong><Named logo={<SlackMark />}>Slack</Named></strong><QueryState query={slack}><Badge value={slack.data?.connected ? "connected" : "disconnected"} /></QueryState></div>
        {project && <QueryState query={repositories}>
          {repositories.data?.items.length ? repositories.data.items.map((repo) => <div className="simple-row" key={repo.id}>
            <Named logo={<GithubMark size={14} />}>{repo.repository}</Named><Badge value={repo.graph_error ? "failed" : repo.snapshot_revision && repo.desired_revision === repo.snapshot_revision ? "current" : "pending"} />
          </div>) : <div className="simple-row"><strong><Named logo={<GithubMark />}>GitHub</Named></strong><Badge value="disconnected" /></div>}
        </QueryState>}
      </Section>
    </div>
  </>
}
