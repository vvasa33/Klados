import { useQuery } from "@tanstack/react-query"
import { ArrowLeft, ArrowRight, CircleCheck, ListFilter, Play } from "lucide-react"
import { useState } from "react"
import { Link, useParams, useSearchParams } from "react-router-dom"
import { date, label, query, taskStatuses } from "./routes"
import type { Brief, Page, Task } from "./types"
import { Badge, Button, Empty, ErrorNote, Field, Form, Heading, QueryState, Section, SourceLinks, useAction, value } from "./ui"
import { memberName, useWorkspace } from "./workspace"
import { LaunchForm, RunList } from "./agents"
import { RelationshipView } from "./knowledge"

export function TaskRows({ items }: { items: Task[] }) {
  const { members, projects } = useWorkspace()
  return items.length ? <div className="table-wrap"><table><thead><tr><th>Task</th><th>Status</th><th>Priority</th><th>Assignee</th><th>Updated</th></tr></thead>
    <tbody>{items.map((task) => <tr key={task.id}>
      <td><Link className="row-link" to={`/tasks/${task.id}`}>{task.title}</Link><small>{projects.find(({ id }) => id === task.project_id)?.name}</small></td>
      <td><Badge value={task.status} /></td><td><Badge value={task.priority} /></td>
      <td>{memberName(members, task.assigned_user_id)}</td><td className="numeric">{date(task.updated_at)}</td>
    </tr>)}</tbody></table></div> : <Empty>No tasks match these filters.</Empty>
}

export function TaskQueue() {
  const { api, org, project, projects, members } = useWorkspace()
  const [filters, setFilters] = useSearchParams()
  const orgId = org?.organization.id
  const currentProject = filters.get("project") ?? project?.id
  const offset = Number(filters.get("offset") ?? 0)
  const path = query("/tasks", { organizationId: orgId, projectId: currentProject, status: filters.get("status") ?? undefined,
    priority: filters.get("priority") ?? undefined, assignee: filters.get("assignee") ?? undefined, offset, limit: 20 })
  const tasks = useQuery({ queryKey: ["tasks", path], queryFn: () => api.get<Page<Task>>(path), enabled: Boolean(orgId) })
  function set(name: string, val: string) {
    const next = new URLSearchParams(filters)
    next.set(name, val)
    if (name !== "offset") next.delete("offset")
    setFilters(next)
  }
  return <>
    <Heading title="Task queue" description="Review proposals, assign approved work, and close out results.">
      {project && <Button asChild><Link to="/tasks/new">New task <ArrowRight size={15} /></Link></Button>}
    </Heading>
    <div className="toolbar" aria-label="Task filters">
      <ListFilter size={17} aria-hidden />
      <Field label="Project"><select value={currentProject ?? ""} onChange={(event) => set("project", event.target.value)}>
        <option value="">All projects</option>{projects.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select></Field>
      <Field label="Status"><select value={filters.get("status") ?? ""} onChange={(event) => set("status", event.target.value)}>
        <option value="">All statuses</option>{taskStatuses.map((status) => <option key={status} value={status}>{label(status)}</option>)}
      </select></Field>
      <Field label="Priority"><select value={filters.get("priority") ?? ""} onChange={(event) => set("priority", event.target.value)}>
        <option value="">All priorities</option>{["low", "medium", "high", "urgent"].map((priority) => <option key={priority} value={priority}>{label(priority)}</option>)}
      </select></Field>
      <Field label="Assignee"><select value={filters.get("assignee") ?? ""} onChange={(event) => set("assignee", event.target.value)}>
        <option value="">Everyone</option><option value="me">Assigned to me</option><option value="unassigned">Unassigned</option>
        {members.map(({ user_id }) => <option key={user_id} value={user_id}>{memberName(members, user_id)}</option>)}
      </select></Field>
    </div>
    <div className="panel"><QueryState query={tasks}><TaskRows items={tasks.data?.items ?? []} /></QueryState></div>
    <div className="pagination">
      {offset > 0 && <Button variant="outline" onClick={() => set("offset", String(Math.max(0, offset - 20)))}>Previous</Button>}
      {tasks.data?.nextOffset != null && <Button variant="outline" onClick={() => set("offset", String(tasks.data!.nextOffset))}>Next</Button>}
    </div>
  </>
}

export function NewTask() {
  const { api, org, project, members } = useWorkspace()
  const [taskId, setTaskId] = useState("")
  if (!org || !project) return <Empty>Create or select a project first.</Empty>
  if (taskId) return <p className="notice" role="status">Proposal saved. <Link className="text-link" to={`/tasks/${taskId}`}>Open task</Link></p>
  return <><Heading title="Propose a task" />
    <Section title={project.name}><Form submit={(data) => api.post("/tasks", {
      organizationId: org.organization.id, projectId: project.id, title: value(data, "title"), description: value(data, "description"),
      acceptanceCriteria: value(data, "criteria"), priority: value(data, "priority"), assignedUserId: value(data, "assignee") || null,
    })} onDone={(data) => setTaskId((data as Task).id)}>
      <Field label="Title"><input name="title" maxLength={200} required /></Field>
      <Field label="Objective"><textarea name="description" required /></Field>
      <Field label="Acceptance criteria"><textarea name="criteria" required /></Field>
      <div className="two"><Field label="Priority"><select name="priority" defaultValue="medium">{["low", "medium", "high", "urgent"].map((item) => <option key={item}>{item}</option>)}</select></Field>
        <Field label="Assignee"><select name="assignee"><option value="">Unassigned</option>{members.map(({ user_id }) => <option key={user_id} value={user_id}>{memberName(members, user_id)}</option>)}</select></Field></div>
      <Button type="submit">Create proposal</Button>
    </Form></Section></>
}

export function TaskDetail() {
  const { taskId } = useParams()
  const { api, org, session, members } = useWorkspace()
  const action = useAction()
  const task = useQuery({ queryKey: ["task", taskId], queryFn: () => api.get<Task>(`/tasks/${taskId}`) })
  const brief = useQuery({ queryKey: ["brief", taskId], queryFn: () => api.mcp<Brief>("get_task_brief", { taskId }), enabled: Boolean(task.data) })
  const data = task.data
  const details = brief.data
  const manager = Boolean(org && org.organization.id === data?.organization_id && org.role !== "member")
  const owner = data?.creator_user_id === session.user.id
  const assigned = data?.assigned_user_id === session.user.id
  const canReview = manager || assigned
  const blocked = details?.dependencies.some(({ status }) => status !== "completed")
  const recommendations = useQuery({
    queryKey: ["assignee-recommendations", session.user.id, taskId],
    queryFn: () => api.get<{ items: { userId: string; displayName: string | null; activeTaskCount: number }[] }>(`/tasks/${taskId}/assignee-recommendations`),
    enabled: false,
    gcTime: 0,
  })
  const change = (name: string) => action.mutate(() => api.post(`/tasks/${taskId}/${name}`, {}))
  return <><Link className="back text-link" to="/tasks"><ArrowLeft size={15} /> Task queue</Link>
    <QueryState query={task}>{data && <>
      <Heading title={data.title} description={`Updated ${date(data.updated_at)}`}><Badge value={data.status} /></Heading>
      <div className="detail-grid"><div className="stack">
        <Section title="Objective"><div className="body-copy">{data.description}</div><h3>Acceptance criteria</h3><p className="body-copy">{data.acceptance_criteria}</p></Section>
        {data.status === "proposed" && (owner || manager) && <details className="panel project-management">
          <summary>Edit proposal</summary>
          <Form submit={(form) => api.patch(`/tasks/${taskId}`, {
            title: value(form, "title"), description: value(form, "description"),
            acceptanceCriteria: value(form, "criteria"), priority: value(form, "priority"),
          })}>
            <Field label="Title"><input name="title" defaultValue={data.title} maxLength={200} required /></Field>
            <Field label="Objective"><textarea name="description" defaultValue={data.description} required /></Field>
            <Field label="Acceptance criteria"><textarea name="criteria" defaultValue={data.acceptance_criteria} required /></Field>
            <Field label="Priority"><select name="priority" defaultValue={data.priority}>{["low", "medium", "high", "urgent"].map((item) => <option key={item}>{item}</option>)}</select></Field>
            <Button type="submit">Save proposal</Button>
          </Form>
        </details>}
        {data.result && <Section title="Submitted result"><p className="body-copy">{data.result}</p>
          {details?.recommendation?.result_by && <small>Submitted by {memberName(members, details.recommendation.result_by)}</small>}</Section>}
        <Section title="Supporting context"><QueryState query={brief}>
          {details?.context.length ? details.context.map((entry) => <article className="evidence" key={entry.id}>
            <Link className="row-link" to={`/context/${entry.id}`}>{entry.title}</Link><p>{entry.excerpt}</p><SourceLinks source={entry.source} />
          </article>) : <Empty>No linked evidence.</Empty>}
          {details?.structural && <RelationshipView entity={details.structural} />}
        </QueryState></Section>
        <Section title="Execution history"><RunList runs={details?.runs ?? []} /></Section>
        {["in_review", "completed"].includes(data.status) && (assigned || owner || manager) && <Section title="Recommend follow-up">
          <Form submit={(form) => api.mcp("recommend_task_followup", { taskId, title: value(form, "title"), evidence: value(form, "evidence"), handoffUserId: value(form, "handoff") || undefined })}>
            <Field label="Title"><input name="title" required /></Field><Field label="Supporting evidence"><textarea name="evidence" required /></Field>
            <Field label="Suggested employee"><select name="handoff"><option value="">None</option>{members.map(({ user_id }) => <option key={user_id} value={user_id}>{memberName(members, user_id)}</option>)}</select></Field>
            <Button type="submit" variant="outline">Propose follow-up</Button>
          </Form>
        </Section>}
      </div><div className="stack">
        <Section title="Next action">
          <dl className="facts"><dt>Priority</dt><dd><Badge value={data.priority} /></dd><dt>Assignee</dt><dd>{memberName(members, data.assigned_user_id)}</dd></dl>
          {details?.recommendation && <p>{details.recommendation.rationale}{details.recommendation.suggested_user_id && <> Suggested: {memberName(members, details.recommendation.suggested_user_id)}.</>}</p>}
          {["proposed", "approved"].includes(data.status) && (owner || manager) && <>
            <Button variant="outline" disabled={recommendations.isFetching} onClick={() => void recommendations.refetch()}>Find suggested assignees</Button>
            {recommendations.isFetching ? <p role="status">Finding suggested assignees…</p>
              : recommendations.isError ? <ErrorNote error={recommendations.error} />
              : recommendations.data && (recommendations.data.items.length ? <ol>
                {recommendations.data.items.map(({ userId, displayName, activeTaskCount }) => <li key={userId}>
                  {displayName ?? memberName(members, userId)} · {activeTaskCount} active {activeTaskCount === 1 ? "task" : "tasks"}
                </li>)}
              </ol> : <p>No matching assignees found.</p>)}
            <Form submit={(form) => api.patch(`/tasks/${taskId}`, { assignedUserId: value(form, "assignee") || null })}>
              <Field label="Change assignee"><select name="assignee" defaultValue={data.assigned_user_id ?? ""}><option value="">Unassigned</option>{members.map(({ user_id }) => <option key={user_id} value={user_id}>{memberName(members, user_id)}</option>)}</select></Field>
              <Button variant="outline" type="submit">Save assignment</Button>
            </Form>
          </>}
          {data.status === "proposed" && canReview && <div className="actions">
            <Button disabled={action.isPending} onClick={() => change("approve")}><CircleCheck size={16} /> Approve task</Button>
            <Button variant="outline" disabled={action.isPending} onClick={() => change("dismiss")}>Dismiss</Button></div>}
          {data.status === "in_review" && !assigned && (owner || manager) && <Button disabled={action.isPending} onClick={() => change("complete")}>Complete review</Button>}
          {data.status === "approved" && assigned && <> <p>{blocked ? "Complete the prerequisites before starting work." : "Use your local MCP client or authorize a cloud agent."}</p>
            <Button variant="outline" asChild><Link to="/mcp-setup">Local agent setup</Link></Button>
            {!blocked && <LaunchForm task={data} />}
          </>}
          {data.status === "in_progress" && <p>An execution is in progress. Use the originating MCP client to submit its result.</p>}
          <ErrorNote error={action.error} />{action.isSuccess && <p className="notice" role="status">Task updated.</p>}
        </Section>
        <Section title="Dependencies">
          {details?.dependencies.length ? details.dependencies.map((dependency) => <div className="simple-row" key={dependency.id}>
            <Link className="text-link" to={`/tasks/${dependency.id}`}>{dependency.title}</Link><Badge value={dependency.status} />
          </div>) : <p className="muted">No prerequisites recorded.</p>}
          {data.status === "proposed" && (owner || manager) && <Form submit={(form) => api.mcp("link_task_dependency", { taskId, dependencyId: value(form, "dependency") })}>
            <Field label="Prerequisite task ID"><input name="dependency" required /></Field><Button variant="outline" type="submit"><Play size={13} /> Link prerequisite</Button>
          </Form>}
        </Section>
      </div></div>
    </>}</QueryState>
  </>
}
