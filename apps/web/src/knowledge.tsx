import { Input, Select } from "../components/ui/fields"
import { useQuery } from "@tanstack/react-query"
import { GitBranch, Search } from "lucide-react"
import { useState } from "react"
import { Link, useParams, useSearchParams } from "react-router-dom"
import { date, query } from "./routes"
import type { Brief, ContextRecord, Entity, GraphNode, GraphSnapshot, Page, Repository, Task } from "./types"
import { Person } from "./person"
import { Badge, Button, Empty, Field, Form, Heading, QueryState, Section, SourceLinks, sourceKind, value } from "./ui"
import { GithubMark, Named, SlackMark } from "./logo"
import { memberName, useWorkspace } from "./workspace"

function SourceName({ type }: { type: string }) {
  if (type === "GitHub") return <Named logo={<GithubMark size={12} />}>GitHub</Named>
  if (type === "Slack") return <Named logo={<SlackMark size={12} />}>Slack</Named>
  return type
}

function sourceType(item: ContextRecord) {
  const kind = sourceKind(item.source)
  if (kind === "github") return "GitHub"
  if (kind === "slack") return "Slack"
  if (kind === "agent") return "Agent"
  if (item.source.intelligence) return "Extracted"
  return "Project"
}

export function ContextExplorer() {
  const { api, org, project, projects, members } = useWorkspace()
  const [filters, update] = useSearchParams()
  const [offset, setOffset] = useState(0)
  const orgId = org?.organization.id
  const projectId = filters.get("project") ?? project?.id
  const path = query("/context", { organizationId: orgId, projectId, q: filters.get("q") ?? undefined, type: filters.get("type") ?? undefined,
    authorUserId: filters.get("author") ?? undefined, source: filters.get("source") ?? undefined, limit: 20, offset })
  const records = useQuery({ queryKey: ["context", path], queryFn: () => api.get<Page<ContextRecord>>(path), enabled: Boolean(orgId) })
  return <><Heading title="Context explorer" description="Search decisions, findings, requirements, and their original evidence." />
    <div className="panel"><Form key={filters.toString()} submit={async (data) => {
      const params = new URLSearchParams()
      for (const name of ["q", "project", "type", "author", "source"]) params.set(name, value(data, name))
      setOffset(0)
      update(params)
    }}>
      <div className="toolbar"><Field label="Search context"><Input name="q" defaultValue={filters.get("q") ?? ""} placeholder="Search by keyword" /></Field>
        <Field label="Project"><Select name="project" defaultValue={projectId ?? ""}><option value="">All projects</option>{projects.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</Select></Field>
        <Field label="Type"><Select name="type" defaultValue={filters.get("type") ?? ""}><option value="">All types</option>{["decision", "finding", "requirement", "documentation", "feedback"].map((type) => <option key={type}>{type}</option>)}</Select></Field>
        <Field label="Source"><Select name="source" defaultValue={filters.get("source") ?? ""}><option value="">All sources</option><option value="github">GitHub</option><option value="slack">Slack</option><option value="agent">Agent</option></Select></Field>
        <Field label="Author"><Select name="author" defaultValue={filters.get("author") ?? ""}><option value="">Any author</option>{members.map(({ user_id }) => <option key={user_id} value={user_id}>{memberName(members, user_id)}</option>)}</Select></Field>
        <Button type="submit"><Search size={15} /> Search</Button>
      </div>
    </Form>
    <QueryState query={records}>{records.data?.items.length ? <div className="rows">{records.data.items.map((item) =>
      <Link to={`/context/${item.id}`} className="simple-row row-link" key={item.id}><div><strong>{item.title}</strong><small className="task-note"><SourceName type={sourceType(item)} /> · {date(item.created_at)}</small></div><Badge value={item.type} /></Link>
    )}</div> : <Empty>No context matches these filters.</Empty>}</QueryState></div>
    <div className="pagination">{offset > 0 && <Button variant="outline" onClick={() => setOffset(Math.max(0, offset - 20))}>Previous</Button>}
      {records.data?.nextOffset != null && <Button variant="outline" onClick={() => setOffset(records.data!.nextOffset!)}>Next</Button>}</div>
    {project && <StructureExplorer key={project.id} />}
  </>
}

export function ContextDetail() {
  const { contextId } = useParams()
  const { api, org, members } = useWorkspace()
  const record = useQuery({ queryKey: ["context-detail", contextId], queryFn: () => api.get<ContextRecord>(`/context/${contextId}`) })
  const related = useQuery({ queryKey: ["context-related", contextId], queryFn: () => api.get<{ tasks: Pick<Task, "id" | "title" | "status">[]; context: Pick<ContextRecord, "id" | "title">[] }>(`/context/${contextId}/related`), enabled: Boolean(record.data) })
  const item = record.data
  return <><Link to="/context" className="text-link">Context explorer</Link><QueryState query={record}>{item && <>
    <Heading title={item.title} description={<><SourceName type={sourceType(item)} /> · <Person name={memberName(members, item.author_user_id)} /> · {date(item.created_at)}</>}><Badge value={item.type} /></Heading>
    <div className="detail-grid"><div className="stack"><Section title="Content"><p className="body-copy">{item.content}</p></Section>
      <Section title="Source provenance"><SourceLinks source={item.source} />{!Object.keys(item.source).length && <p className="muted">No external source recorded.</p>}</Section>
      {item.source.structural && org && <StructureExplorer projectId={item.project_id} initial={item.source.structural} />}
    </div><Section title="Related work"><QueryState query={related}>
      {related.data?.tasks.length || related.data?.context.length ? <>
        {related.data.tasks.map((task) => <Link key={task.id} to={`/tasks/${task.id}`} className="simple-row row-link">{task.title}<Badge value={task.status} /></Link>)}
        {related.data.context.map((context) => <Link key={context.id} to={`/context/${context.id}`} className="simple-row row-link">{context.title}</Link>)}
      </> : <Empty>No related context or tasks.</Empty>}
    </QueryState></Section></div>
  </>}</QueryState></>
}

function StructureExplorer({ projectId, initial }: { projectId?: string; initial?: { graphId: string; entityId: string } }) {
  const { api, org, project } = useWorkspace()
  const scope = { organizationId: org?.organization.id, projectId: projectId ?? project?.id }
  const repos = useQuery({ queryKey: ["repositories", scope], queryFn: () => api.mcp<Page<Repository>>("list_github_repositories", scope) })
  const [search, setSearch] = useState<{ repository: string; q: string } | null>(null)
  const [key, setKey] = useState<{ repository: string; graphId?: string; entityId: string } | null>(null)
  const repositoryList = repos.data?.items ?? []
  const graph = useQuery({ queryKey: ["graph-search", scope, search], enabled: Boolean(search), queryFn: () =>
    api.mcp<{ snapshot: GraphSnapshot; stale: boolean | null; items: GraphNode[] }>("search_structural_context",
      { ...scope, ...search, sourceRevision: repositoryList.find(({ repository }) => repository === search?.repository)?.desired_revision ?? undefined, limit: 8 }) })
  const entity = useQuery({ queryKey: ["graph-entity", scope, key], enabled: Boolean(key), queryFn: () => api.mcp<Entity>("get_structural_entity", { ...scope, ...key, limit: 6 }) })
  return <Section title="Structural context"><Form submit={async (data) => {
    const repository = value(data, "repository")
    if (initial && !value(data, "q")) setKey({ ...initial, repository })
    else setSearch({ repository, q: value(data, "q") })
  }}>
    <div className="two"><Field label="Repository (owner/name)"><Input name="repository" list={`repos-${scope.projectId}`} required />
      <datalist id={`repos-${scope.projectId}`}>{repositoryList.map(({ id, repository }) => <option key={id} value={repository} />)}</datalist></Field>
      <Field label="Entity or source path"><Input name="q" required={!initial} /></Field></div>
    <Button type="submit" variant="outline"><GitBranch size={15} /> {initial ? "Find entity" : "Search structure"}</Button>
  </Form>
  {search && <QueryState query={graph}>{graph.data && <>
    <p className="muted">Revision <code>{graph.data.snapshot.revision.slice(0, 12)}</code> · {graph.data.stale === null ? "Freshness unknown" : graph.data.stale ? "Stale" : "Current"}</p>
    {graph.data.items.length ? graph.data.items.map((node) => <Button variant="outline" className="simple-row selectable" key={node.id} onClick={() => setKey({ repository: search.repository, graphId: graph.data!.snapshot.id, entityId: node.id })}>
      <div><strong>{node.label}</strong><small>{node.source_file}</small></div>
    </Button>) : <Empty>No matching entities.</Empty>}
  </>}</QueryState>}
  {key && <QueryState query={entity}>{entity.data && <RelationshipView entity={entity.data} onSelect={(node) => setKey({ ...key, entityId: node.id })} />}</QueryState>}
  </Section>
}

export function RelationshipView({ entity, onSelect }: { entity: NonNullable<Brief["structural"]>; onSelect?: (node: GraphNode) => void }) {
  return <div className="evidence"><h3>{entity.entity.label}</h3><small>{entity.entity.source_file} · {entity.snapshot.revision.slice(0, 12)}</small>
    <ul className="relationships">{entity.relationships.map((relation, index) => <li key={index}>
      <Badge value={relation.relation} />{relation.entity && onSelect ? <Button variant="ghost" className="text-link" onClick={() => onSelect(relation.entity!)}>{relation.entity.label}</Button> : relation.entity?.label}
    </li>)}</ul>
    {entity.relatedContext.map((entry) => <Link key={entry.id} className="text-link" to={`/context/${entry.id}`}>{entry.title}</Link>)}
  </div>
}
