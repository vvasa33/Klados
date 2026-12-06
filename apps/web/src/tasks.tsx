import { Input, Select, Textarea } from "../components/ui/fields"
import { useQuery } from "@tanstack/react-query"
import { ArrowLeft, CircleCheck, ListFilter, Play } from "lucide-react"
import { useState } from "react"
import { Link, useParams, useSearchParams } from "react-router-dom"
import { date, label, query, taskStatuses } from "./routes"
import type { Brief, Page, Task } from "./types"
import { Person } from "./person"
import { Badge, Button, Empty, ErrorNote, Field, Form, Heading, QueryState, Section, SourceLinks, SourceMark, useAction, value } from "./ui"
import { memberName, TaskNote, useWorkspace } from "./workspace"
import { LaunchForm, RunList } from "./agents"
import { RelationshipView } from "./knowledge"

export function TaskRows({ items }: { items: Task[] }) {
  const { members, projects } = useWorkspace()
  return items.length ? <div className="rows task-list">{items.map((task) => <Link className="simple-row row-link" to={`/tasks/${task.id}`} key={task.id}>
    <div><strong>{task.title}</strong><TaskNote task={task} members={members} project={projects.find(({ id }) => id === task.project_id)?.name ?? "Project"} /></div>
    <span className="row-meta"><Badge value={task.priority} /><Badge value={task.status} /><small className="numeric">{date(task.updated_at)}</small></span>
  </Link>)}</div> : <Empty>No tasks match these filters.</Empty>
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
      {project && <Button asChild variant="ghost"><Link to="/tasks/new">New task</Link></Button>}
    </Heading>
    <div className="toolbar" aria-label="Task filters">
      <ListFilter size={17} aria-hidden />
      <Field label="Project"><Select value={currentProject ?? ""} onValueChange={(next) => set("project", next)}>
        <option value="">All projects</option>{projects.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </Select></Field>
      <Field label="Status"><Select value={filters.get("status") ?? ""} onValueChange={(next) => set("status", next)}>
        <option value="">All statuses</option>{taskStatuses.map((status) => <option key={status} value={status}>{label(status)}</option>)}
      </Select></Field>
      <Field label="Priority"><Select value={filters.get("priority") ?? ""} onValueChange={(next) => set("priority", next)}>
        <option value="">All priorities</option>{["low", "medium", "high", "urgent"].map((priority) => <option key={priority} value={priority}>{label(priority)}</option>)}
      </Select></Field>
      <Field label="Assignee"><Select value={filters.get("assignee") ?? ""} onValueChange={(next) => set("assignee", next)}>
        <option value="">Everyone</option><option value="me">Assigned to me</option><option value="unassigned">Unassigned</option>
        {members.map(({ user_id }) => <option key={user_id} value={user_id}>{memberName(members, user_id)}</option>)}
      </Select></Field>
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
      <Field label="Title"><Input name="title" maxLength={200} required /></Field>
      <Field label="Objective"><Textarea name="description" required /></Field>
      <Field label="Acceptance criteria"><Textarea name="criteria" required /></Field>
      <div className="two"><Field label="Priority"><Select name="priority" defaultValue="medium">{["low", "medium", "high", "urgent"].map((item) => <option key={item}>{item}</option>)}</Select></Field>
        <Field label="Assignee"><Select name="assignee"><option value="">Unassigned</option>{members.map(({ user_id }) => <option key={user_id} value={user_id}>{memberName(members, user_id)}</option>)}</Select></Field></div>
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
  const change = (name: string) => action.mutate(() => api.post(`/tasks/${taskId}/${name}`, {}))
  return <QueryState query={task}>{data && <>
      <header className="page-heading task-heading">
        <div className="title-line"><h1>{data.title}</h1><Link className="icon-button" to="/tasks" aria-label="Back"><ArrowLeft size={16} /></Link></div>
        <div className="title-meta"><Badge value={data.status} /><p>Updated {date(data.updated_at)}</p></div>
      </header>
      <div className="detail-grid task-detail-grid"><div className="stack task-brief">
        <Section title="Objective"><div className="body-copy">{data.description}</div><h3>Acceptance criteria</h3><p className="body-copy">{data.acceptance_criteria}</p></Section>
        {data.status === "proposed" && (owner || manager) && <details className="panel project-management">
          <summary>Edit proposal</summary>
          <Form submit={(form) => api.patch(`/tasks/${taskId}`, {
            title: value(form, "title"), description: value(form, "description"),
            acceptanceCriteria: value(form, "criteria"), priority: value(form, "priority"),
          })}>
            <Field label="Title"><Input name="title" defaultValue={data.title} maxLength={200} required /></Field>
            <Field label="Objective"><Textarea name="description" defaultValue={data.description} required /></Field>
            <Field label="Acceptance criteria"><Textarea name="criteria" defaultValue={data.acceptance_criteria} required /></Field>
            <Field label="Priority"><Select name="priority" defaultValue={data.priority}>{["low", "medium", "high", "urgent"].map((item) => <option key={item}>{item}</option>)}</Select></Field>
            <Button type="submit">Save proposal</Button>
          </Form>
        </details>}
        {data.result && <Section title="Submitted result"><p className="body-copy">{data.result}</p>
          {details?.recommendation?.result_by && <small className="submitted">Submitted by <Person name={memberName(members, details.recommendation.result_by)} /></small>}</Section>}
      </div><div className="stack task-action">
        <Section title="Next action">
          <dl className="facts"><dt>Priority</dt><dd><Badge value={data.priority} /></dd><dt>Assignee</dt><dd><Person name={memberName(members, data.assigned_user_id)} /></dd></dl>
          {details?.recommendation && <>
            <p>{details.recommendation.rationale}</p>
            {details.recommendation.suggested_user_id && <p className="suggested"><span>Suggested:</span><Person name={memberName(members, details.recommendation.suggested_user_id)} /></p>}
          </>}
          {["proposed", "approved"].includes(data.status) && (owner || manager) && <Form submit={(form) => api.patch(`/tasks/${taskId}`, { assignedUserId: value(form, "assignee") || null })}>
            <Field label="Change assignee"><Select name="assignee" defaultValue={data.assigned_user_id ?? ""}><option value="">Unassigned</option>{members.map(({ user_id }) => <option key={user_id} value={user_id}>{memberName(members, user_id)}</option>)}</Select></Field>
            <Button variant="outline" type="submit">Save assignment</Button>
          </Form>}
          {data.status === "proposed" && canReview && <div className="actions">
            <Button variant="outline" className="approve" disabled={action.isPending} onClick={() => change("approve")}><CircleCheck size={16} /> Approve task</Button>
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
          <QueryState query={brief}>
            {details?.dependencies.length ? details.dependencies.map((dependency) => <div className="simple-row" key={dependency.id}>
              <Link className="text-link" to={`/tasks/${dependency.id}`}>{dependency.title}</Link><Badge value={dependency.status} />
            </div>) : <p className="muted">No prerequisites recorded.</p>}
          </QueryState>
          {data.status === "proposed" && (owner || manager) && <Form submit={(form) => api.mcp("link_task_dependency", { taskId, dependencyId: value(form, "dependency") })}>
            <Field label="Prerequisite task ID"><Input name="dependency" required /></Field><Button variant="outline" type="submit"><Play size={13} /> Link prerequisite</Button>
          </Form>}
        </Section>
      </div><div className="stack task-evidence">
        <Section title="Supporting context"><QueryState query={brief}>
          {details?.context.length ? details.context.map((entry) => <article className="evidence" key={entry.id}>
            <Link className="row-link source-title" to={`/context/${entry.id}`}><SourceMark source={entry.source} />{entry.title}</Link><p>{entry.excerpt}</p><SourceLinks source={entry.source} />
          </article>) : <Empty>No linked evidence.</Empty>}
          {details?.structural && <RelationshipView entity={details.structural} />}
        </QueryState></Section>
        <Section title="Execution history"><QueryState query={brief}><RunList runs={details?.runs ?? []} /></QueryState></Section>
        {["in_review", "completed"].includes(data.status) && (assigned || owner || manager) && <Section title="Recommend follow-up">
          <Form submit={(form) => api.mcp("recommend_task_followup", { taskId, title: value(form, "title"), evidence: value(form, "evidence"), handoffUserId: value(form, "handoff") || undefined })}>
            <Field label="Title"><Input name="title" required /></Field><Field label="Supporting evidence"><Textarea name="evidence" required /></Field>
            <Field label="Suggested employee"><Select name="handoff"><option value="">None</option>{members.map(({ user_id }) => <option key={user_id} value={user_id}>{memberName(members, user_id)}</option>)}</Select></Field>
            <Button type="submit" variant="outline">Propose follow-up</Button>
          </Form>
        </Section>}
      </div></div>
    </>}</QueryState>
}
