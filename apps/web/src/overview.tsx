import { useQuery } from "@tanstack/react-query"
import { Link } from "react-router-dom"
import { activeRuns, query } from "./routes"
import type { ContextRecord, Page, Run, Slack, Task } from "./types"
import { Badge, Heading, QueryState } from "./ui"
import { useWorkspace } from "./workspace"

export function Overview() {
  const { api, org, project } = useWorkspace()
  const organizationId = org?.organization.id
  const scope = { organizationId, projectId: project?.id }
  const proposedPath = query("/tasks", { ...scope, status: "proposed", limit: 5 })
  const completedPath = query("/tasks", { ...scope, status: "completed", limit: 5 })
  const contextPath = query("/context", { ...scope, limit: 2 })
  const runPath = query("/agent-runs", { organizationId, limit: 20 })
  const proposals = useQuery({ queryKey: ["tasks", proposedPath], queryFn: () => api.get<Page<Task>>(proposedPath), enabled: Boolean(org) })
  const completed = useQuery({ queryKey: ["tasks", completedPath], queryFn: () => api.get<Page<Task>>(completedPath), enabled: Boolean(org) })
  const activity = useQuery({ queryKey: ["context", contextPath], queryFn: () => api.get<Page<ContextRecord>>(contextPath), enabled: Boolean(org) })
  const runs = useQuery({ queryKey: ["runs", runPath], queryFn: () => api.get<Page<Run>>(runPath), enabled: Boolean(org),
    refetchInterval: (state) => state.state.data?.items.some(({ status }) => activeRuns.includes(status)) ? 8000 : false })
  const slack = useQuery({ queryKey: ["slack", organizationId], queryFn: () => api.get<Slack>(`/slack/status/${organizationId}`), enabled: Boolean(org) })
  const active = runs.data?.items.filter(({ status }) => activeRuns.includes(status)) ?? []
  function count<T>(data?: Page<T>) { return data ? `${data.items.length}${data.nextOffset == null ? "" : "+"}` : "—" }
  return <>
    <Heading title="Overview" description={project ? `Review what's moving in ${project.name}.` : "Review work across the organization."} />
    <p><Link className="quiet" to="/tasks">Open task queue</Link></p>
    {!project && org?.role !== "member" && <p className="lede">Create a project to connect work to its evidence. <Link className="quiet" to="/projects">Set up a project</Link></p>}
    <ul className="status-lines" aria-label="Workspace status">
      <li><Link to="/tasks?status=proposed">Pending approvals <span>{count(proposals.data)}</span></Link></li>
      <li><Link to="/agents">Active executions <span>{runs.data ? active.length : "—"}</span></Link></li>
      <li><Link to="/tasks?status=completed">Recently completed <span>{count(completed.data)}</span></Link></li>
      <li><Link to="/integrations">Slack <QueryState query={slack}><span className={slack.data?.connected ? "tone-good" : "tone-muted"}>{slack.data?.connected ? "connected" : "not connected"}</span></QueryState></Link></li>
    </ul>
    <QueryState query={proposals}>{proposals.data?.items[0] && <Link className="simple-row row-link" to={`/tasks/${proposals.data.items[0].id}`}>
      <strong>{proposals.data.items[0].title}</strong><Badge value={proposals.data.items[0].status} />
    </Link>}</QueryState>
    <QueryState query={activity}>{activity.data?.items[0] && <Link className="simple-row row-link" to={`/context/${activity.data.items[0].id}`}>
      <strong>{activity.data.items[0].title}</strong><span className="tone-muted">{activity.data.items[0].type}</span>
    </Link>}</QueryState>
  </>
}
