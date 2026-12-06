import { Input, Select } from "../components/ui/fields"
import { useQuery } from "@tanstack/react-query"
import { Select as GlassSelect, Switch } from "glisse"
import { ArrowRight, Check, Copy, GitBranch, Users } from "lucide-react"
import { useEffect, useState } from "react"
import { Link, useSearchParams } from "react-router-dom"
import { apiUrl, supabase } from "./api"
import { backgroundOptions, useAppearance } from "./backdrop"
import type { Page, Project, Repository, Slack } from "./types"
import { Badge, Button, Empty, ErrorNote, Field, Form, Heading, QueryState, Section, useAction, value } from "./ui"
import { ClaudeMark, CodexMark, CursorMark, GithubMark, Named, SlackMark } from "./logo"
import { Person } from "./person"
import { memberName, useWorkspace } from "./workspace"

const colorModes = [
  { value: "light" as const, label: "Light" },
  { value: "dark" as const, label: "Dark" },
]

export function SettingsPage() {
  const { theme, selectedBackgrounds, chooseTheme, chooseBackground } = useAppearance()
  return <>
    <Heading title="Settings" />
    <div className="stack">
      <Section title="Appearance">
        <p className="muted">Klados applies the background saved for the current color mode. Changes are saved in this browser.</p>
        <div className="appearance-fields">
          <div className="field">
            <span className="appearance-label">Color mode</span>
            <div className="color-mode-toggle">
              <span aria-hidden="true" data-active={theme === "light"}>Light</span>
              <Switch aria-label="Dark mode" checked={theme === "dark"} onCheckedChange={(dark) => chooseTheme(dark ? "dark" : "light")} />
              <span aria-hidden="true" data-active={theme === "dark"}>Dark</span>
            </div>
          </div>
          {colorModes.map(({ label, value }) => <Field key={value} label={`${label} mode background`}>
            <GlassSelect items={backgroundOptions} value={selectedBackgrounds[value].value} onValueChange={(next) => chooseBackground(value, next)} />
          </Field>)}
        </div>
      </Section>
      <Section title="Workspace">
        <Button asChild variant="outline"><Link to="/projects">Projects &amp; people <ArrowRight size={15} aria-hidden="true" /></Link></Button>
      </Section>
    </div>
  </>
}

function workspaceFields(project?: Project) {
  return <><Field label="Name"><Input name="name" defaultValue={project?.name} maxLength={120} required /></Field>
    <Field label="URL slug"><Input name="slug" defaultValue={project?.slug} maxLength={80} pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder="team-platform" required /></Field></>
}
const workspaceInput = (data: FormData) => ({ name: value(data, "name"), slug: value(data, "slug") })

export function ProjectsPage() {
  const { api, org, projects, members, selectOrganization, selectProject } = useWorkspace()
  const [share, setShare] = useState("")
  const [copied, setCopied] = useState(false)
  const action = useAction()
  const orgPath = `/organizations/${org?.organization.id}`
  return <><Heading title="Projects & people" description="Set up project boundaries and invite employees to your organization." />
    <div className="detail-grid"><div className="stack">
      {org && <Section title="Projects">
        {projects.length ? projects.map((project) => <div key={project.id}><div className="simple-row project-row">
          <div><strong>{project.name}</strong><small>{project.slug}</small></div><div className="project-links"><Button variant="outline" asChild><Link to="/tasks" onClick={() => selectProject(project.id)}>Open queue</Link></Button>
            {org.role !== "member" && <Button variant="ghost" asChild><Link to="/integrations#github" onClick={() => selectProject(project.id)}><Named logo={<GithubMark size={15} />}>GitHub setup</Named></Link></Button>}</div>
        </div>{org.role !== "member" && <ProjectManagement project={project} />}</div>) : <Empty>Create the first project to connect integrations and track work.</Empty>}
        {org.role !== "member" && <Form submit={(form) => api.post(`${orgPath}/projects`, workspaceInput(form))} onDone={(data) => selectProject((data as { id: string }).id)}>
          {workspaceFields()}<Button type="submit">Create project</Button>
        </Form>}
      </Section>}
      {org && <Section title="Employees">
        {members.map(({ user_id, role }) => <div className="simple-row" key={user_id}><div><strong><Person name={memberName(members, user_id)} /></strong><small>{user_id}</small></div>
          {org.role === "owner" && role !== "owner" ? <Select aria-label={`Role for ${memberName(members, user_id)}`} value={role} disabled={action.isPending}
            onValueChange={(role) => { action.mutate(() => api.patch(`${orgPath}/members/${user_id}`, { role })) }}>
            <option value="member">Member</option><option value="admin">Admin</option><option value="remove">Remove member</option>
          </Select> : <Badge value={role} />}
        </div>)}
        <ErrorNote error={action.error} />
      </Section>}
    </div><div className="stack">
      {org && org.role !== "member" && <Section title="Invite employee">
        <p>Create a link for the recipient’s email address and share it with them. The link expires after seven days.</p>
        <Form submit={(form) => api.post(`${orgPath}/invitations`, { email: value(form, "email") })} onDone={(data) => {
          setShare(location.origin + "/join?invite=" + encodeURIComponent((data as { invitationId: string }).invitationId))
          setCopied(false)
        }}>
          <Field label="Employee email"><Input name="email" type="email" required /></Field><Button type="submit"><Users size={15} /> Create link</Button>
        </Form>
        {share && <><Field label="Invitation link"><Input value={share} readOnly /></Field><Button variant="outline" onClick={() => {
          void navigator.clipboard.writeText(share).then(() => setCopied(true)).catch(() => setCopied(false))
        }}><Copy size={15} /> {copied ? "Copied" : "Copy link"}</Button></>}
      </Section>}
      <Section title="Create organization"><Form submit={(form) => api.post<{ id: string }>("/organizations", workspaceInput(form))} onDone={(data) => { selectOrganization((data as { id: string }).id) }}>
        {workspaceFields()}<Button variant={org ? "outline" : "default"} type="submit">Create organization</Button>
      </Form><Link className="text-link" to="/join">Join with an invitation</Link></Section>
      {org && projects.length > 0 && <Section title="Connect your tools"><p>Map GitHub repositories and Slack channels to your project.</p>
        <Button asChild variant="outline"><Link to="/integrations">Integration setup</Link></Button></Section>}
    </div></div>
  </>
}

function ProjectManagement({ project }: { project: Project }) {
  const { api } = useWorkspace()
  const remove = useAction()
  const [confirm, setConfirm] = useState(false)
  const path = `/organizations/${project.organization_id}/projects/${project.id}`
  return <details className="project-management">
    <summary>Manage {project.name}</summary>
    <Form key={project.slug + ":" + project.name} submit={(form) => api.patch(path, workspaceInput(form))}>
      {workspaceFields(project)}<Button type="submit">Save project</Button>
    </Form>
    {confirm ? <div className="notice danger">
      <div><p>Delete <strong>{project.name}</strong>? Only projects without linked data can be deleted.</p>
        <div className="actions">
          <Button variant="outline" disabled={remove.isPending} onClick={() => remove.mutate(() => api.remove(path))}>Confirm deletion</Button>
          <Button variant="ghost" disabled={remove.isPending} onClick={() => { setConfirm(false); remove.reset() }}>Cancel</Button>
        </div><ErrorNote error={remove.error} />
      </div>
    </div> : <Button variant="ghost" onClick={() => setConfirm(true)}>Delete project…</Button>}
  </details>
}

export function IntegrationsPage() {
  const { org, project } = useWorkspace()
  return <ProjectIntegrations key={`${org?.organization.id}:${project?.id}`} />
}

function ProjectIntegrations() {
  const { api, org, project } = useWorkspace()
  const organizationId = org?.organization.id
  const scope = { organizationId, projectId: project?.id }
  const manager = Boolean(org && org.role !== "member")
  const repos = useQuery({ queryKey: ["repositories", scope], queryFn: () => api.mcp<Page<Repository>>("list_github_repositories", scope), enabled: Boolean(project) })
  const action = useAction()
  const setup = useQuery({
    queryKey: ["github-setup", scope],
    queryFn: () => api.post<{ installationIds: number[]; installEnabled: boolean; graphEnabled: boolean }>("/github/setup", scope),
    enabled: manager && Boolean(project),
  })
  const [parameters, setParameters] = useSearchParams()
  const [installation, setInstallation] = useState<number>()
  const [installNotice, setInstallNotice] = useState("")
  const [installError, setInstallError] = useState<Error | null>(null)
  const [available, setAvailable] = useState<{ id: number; full_name: string }[]>([])
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState("")
  const [linked, setLinked] = useState("")
  const [removed, setRemoved] = useState("")
  const [confirmRemoval, setConfirmRemoval] = useState<string | null>(null)
  const connected = new Set(repos.data?.items.map(({ repository_id }) => repository_id))
  const visible = available.filter(({ full_name }) => full_name.toLowerCase().includes(search.trim().toLowerCase()))
  async function discover(installationId: number, pageNumber: number) {
    const result = await api.post<{ repositories: { id: number; full_name: string }[] }>("/github/available", { ...scope, installationId, page: pageNumber })
    setInstallation(installationId); setAvailable(result.repositories); setPage(pageNumber); setSearch(""); setInstallError(null)
  }
  useEffect(() => {
    if (!organizationId || !scope.projectId || !parameters.has("setup_action")) return
    const saved = sessionStorage.getItem("klados-github-install")
    sessionStorage.removeItem("klados-github-install")
    const next = new URLSearchParams(parameters)
    for (const key of ["setup_action", "state", "installation_id"]) next.delete(key)
    setParameters(next, { replace: true })
    if (!saved || saved !== JSON.stringify([organizationId, scope.projectId, parameters.get("state")])) {
      setInstallError(new Error("GitHub did not return to the original project. Start installation again."))
      return
    }
    if (parameters.get("setup_action") === "request") {
      setInstallNotice("GitHub sent the installation request. Continue after a GitHub owner approves it.")
      return
    }
    const id = Number(parameters.get("installation_id"))
    if (!Number.isSafeInteger(id) || id < 1) {
      setInstallError(new Error("GitHub did not return an installation ID."))
      return
    }
    setInstallNotice(`GitHub installation ${id} returned. If it is not linked yet, ask your Klados operator to link it to this organization.`)
    void api.post<{ repositories: { id: number; full_name: string }[] }>("/github/available", { organizationId, projectId: scope.projectId, installationId: id })
      .then(({ repositories }) => { setInstallation(id); setAvailable(repositories); setPage(1); setInstallNotice("Select a repository to connect.") })
      .catch((error: Error) => setInstallError(error))
  }, [api, organizationId, scope.projectId, parameters, setParameters])

  return <><Heading title="Integrations" description="Connect a source, then map the repository or channel to a project." />
    <ErrorNote error={action.error} />
    <div className="integration-grid">
      <div id="github"><Section title={<Named logo={<GithubMark />}>GitHub</Named>}>
        {!project ? <Empty>Create or select a project to connect GitHub. <Link className="text-link" to="/projects">Open projects</Link></Empty> : <>
          <div className="github-target"><GitBranch size={17} /><div><small>Connecting to project</small><strong>{project.name}</strong></div></div>
          <QueryState query={repos}>{repos.data?.items.map((repo) =>
            <article className="evidence" key={repo.id}><strong>{repo.repository}</strong><p className="muted">
              {repo.snapshot_revision ? `Snapshot ${repo.snapshot_revision.slice(0, 12)}` : "No snapshot"} · {repo.desired_revision && repo.desired_revision === repo.snapshot_revision ? "Current" : setup.data?.graphEnabled === false ? "Graph refresh unavailable" : "Refresh pending"}</p>
              {repo.graph_error && <ErrorNote error={new Error(repo.graph_error)} />}
              {manager && (confirmRemoval === repo.id ? <div className="notice danger"><div>
                <p>Remove {repo.repository} from {project.name}? Klados will stop importing new activity. Existing context and snapshots stay in the project.</p>
                <div className="actions"><Button variant="outline" disabled={action.isPending} onClick={() => action.mutate(
                  () => api.post("/github/disconnect", { ...scope, repositoryId: repo.id }),
                  { onSuccess: () => { setConfirmRemoval(null); setLinked(""); setRemoved(repo.repository) } },
                )}>Remove repository</Button>
                  <Button variant="ghost" disabled={action.isPending} onClick={() => setConfirmRemoval(null)}>Cancel</Button></div>
              </div></div> : <div className="actions">
                {setup.data?.graphEnabled !== false && <Button variant="outline" disabled={action.isPending} onClick={() => action.mutate(() => api.mcp("refresh_github_graph", { ...scope, repositoryId: repo.id }))}>Refresh graph</Button>}
                <Button variant="ghost" disabled={action.isPending} onClick={() => setConfirmRemoval(repo.id)}>Remove from project…</Button>
              </div>)}
            </article>)}</QueryState>
          {removed && <p className="notice" role="status">{removed} was removed from {project.name}.</p>}
          {manager && <QueryState query={setup}><div className="github-setup">
            <h3>{installation ? "Choose a repository" : "Connect a repository"}</h3>
            {setup.data?.installationIds.length === 1 && !installation && <Button disabled={action.isPending} onClick={() => action.mutate(() => discover(setup.data!.installationIds[0]!, 1))}>
              Browse repositories <ArrowRight size={15} />
            </Button>}
            {(setup.data?.installationIds.length ?? 0) > 1 && <Form submit={(data) => discover(Number(value(data, "installation")), 1)}>
              <Field label="Authorized GitHub installation"><Select name="installation" defaultValue={String(installation ?? "")} required>
                <option value="" disabled>Choose installation</option>{setup.data?.installationIds.map((id) => <option key={id} value={id}>Installation {id}</option>)}
              </Select></Field><Button type="submit" variant="outline">Browse repositories</Button>
            </Form>}
            {!setup.data?.installationIds.length && setup.data?.installEnabled && <p>Authorize selected repositories on GitHub, then ask your Klados operator to link the installation to this organization.</p>}
            {setup.data?.installEnabled ? <Button variant="outline" disabled={action.isPending} onClick={() => action.mutate(async () => {
              const state = crypto.randomUUID()
              const { url } = await api.post<{ url: string }>("/github/install", { ...scope, state })
              const target = new URL(url)
              if (target.origin !== "https://github.com") throw new Error("Unexpected GitHub installation URL.")
              sessionStorage.setItem("klados-github-install", JSON.stringify([organizationId, project.id, state]))
              location.assign(target)
            })}><Named logo={<GithubMark size={15} />}>Authorize on GitHub</Named> <ArrowRight size={15} /></Button>
              : !setup.data?.installationIds.length && <div className="notice"><div><p>GitHub setup is unavailable. Ask a Klados operator to finish configuring the GitHub App, then check again.</p>
                <Button variant="outline" disabled={setup.isFetching} onClick={() => { void setup.refetch() }}>Check setup again</Button></div></div>}
            {installNotice && <p className="notice" role="status">{installNotice}</p>}
            <ErrorNote error={installError} />
            {linked && <p className="notice" role="status"><Check size={16} /> {linked} is linked to {project.name}.</p>}
            {installation && <>
              <Field label="Filter repositories on this page"><Input type="search" value={search} onValueChange={(next) => setSearch(next)} placeholder="owner/repository" /></Field>
              {visible.length ? <ul className="github-repositories">{visible.map(({ id, full_name }) => <li className="simple-row" key={id}>
                <strong>{full_name}</strong>
                {connected.has(id) ? <Badge value="connected" /> : <Button variant="outline" disabled={action.isPending} onClick={() => action.mutate(
                  () => api.post("/github/connect", { ...scope, installationId: installation, githubRepositoryId: id }),
                  { onSuccess: () => { setLinked(full_name); setRemoved("") } },
                )}>Connect<span className="sr-only"> {full_name}</span></Button>}
              </li>)}</ul> : <Empty>{available.length ? "No repositories match this filter." : "GitHub returned no repositories. Review the app’s repository access."}</Empty>}
              <div className="actions">
                {page > 1 && <Button variant="ghost" disabled={action.isPending} onClick={() => action.mutate(() => discover(installation, page - 1))}>Previous page</Button>}
                {available.length === 25 && <Button variant="ghost" disabled={action.isPending} onClick={() => action.mutate(() => discover(installation, page + 1))}>Next page</Button>}
              </div>
            </>}
          </div></QueryState>}
          {!manager && !repos.data?.items.length && <Empty>No repositories connected to this project.</Empty>}
        </>}
      </Section></div>
      <SlackSetup />
    </div>
  </>
}

function SlackSetup() {
  const { api, org, project, members } = useWorkspace()
  const organizationId = org?.organization.id
  const scope = { organizationId, projectId: project?.id }
  const manager = Boolean(org && org.role !== "member")
  const [parameters] = useSearchParams()
  const outcome = parameters.get("slack")
  const action = useAction()
  const slack = useQuery({
    queryKey: ["slack", organizationId],
    queryFn: () => api.get<Slack>(`/slack/status/${organizationId}`),
    enabled: Boolean(org),
  })
  return (
      <div id="slack"><Section title={<Named logo={<SlackMark />}>Slack</Named>}>
        {outcome === "connected" && slack.data?.connected && <p className="notice" role="status">Slack workspace authorized. Choose a project and connect its first channel.</p>}
        {outcome === "cancelled" && <p className="notice" role="status">Slack authorization canceled. You can try again below.</p>}
        {outcome === "failed" && <ErrorNote error={new Error("Slack authorization failed or expired. Start again from this workspace.")} />}
        <ErrorNote error={action.error} />
        <QueryState query={slack}>{slack.data?.connected ? <>
          <p><Badge value="connected" /> <Named logo={<SlackMark size={14} />}>{slack.data.workspace}</Named></p>
          {slack.data.channels.filter(({ project_id }) => project_id === project?.id).map(({ channel }) => <div className="simple-row" key={channel}><code>{channel}</code>
            {manager && <Button variant="ghost" disabled={action.isPending} onClick={() => action.mutate(() => api.post("/slack/disconnect", { ...scope, channel }))}>Disconnect</Button>}</div>)}
          {manager && !project && <Empty>Choose a project to connect a channel. <Link className="text-link" to="/projects">Open projects</Link></Empty>}
          {manager && project && <h3>Connect a channel to {project.name}</h3>}
          {manager && project && <Form submit={(form) => api.post("/slack/connect", { ...scope, channel: value(form, "channel") })}>
            <p>In Slack, add the Klados app to an internal public channel. Open the channel details and copy its channel ID.</p>
            <Field label="Public channel ID"><Input name="channel" pattern="C[A-Z0-9]{2,31}" placeholder="C…" required /></Field>
            <Button type="submit">Connect channel</Button>
          </Form>}
          {manager && <details><summary>Slack identity mapping</summary><Form submit={(form) => api.post("/slack/map-user", { organizationId, slackUserId: value(form, "slackId"), userId: value(form, "employee") })}>
            <Field label="Slack user ID"><Input name="slackId" required /></Field>
            <Field label="Employee"><Select name="employee" required defaultValue=""><option value="" disabled>Select employee</option>
              {members.map(({ user_id }) => <option key={user_id} value={user_id}>{memberName(members, user_id)}</option>)}</Select></Field>
            <Button type="submit" variant="outline">Map identity</Button>
          </Form></details>}
          {manager && <Button variant="outline" disabled={action.isPending} onClick={() => action.mutate(() => api.post("/slack/revoke", { organizationId }))}>Revoke workspace access</Button>}
        </> : <><Empty>Authorize Slack to connect selected public channels to Klados projects.</Empty>{manager && <Button disabled={action.isPending} onClick={() => action.mutate(async () => {
          const { url } = await api.post<{ url: string }>("/slack/authorize", { organizationId })
          const target = new URL(url)
          if (target.origin !== "https://slack.com") throw new Error("Unexpected Slack sign-in URL.")
          location.assign(target)
        })}><Named logo={<SlackMark size={15} />}>Authorize in Slack</Named></Button>}</>}</QueryState>
      </Section></div>
  )
}

export function McpSetup() {
  const endpoint = apiUrl + "/mcp"
  const [client, setClient] = useState("Codex")
  const [notice, setNotice] = useState("")
  const clients = [
    { name: "Codex", logo: <CodexMark />, command: `codex mcp add klados --url "${endpoint}" --bearer-token-env-var KLADOS_ACCESS_TOKEN\ncodex mcp list` },
    { name: "Claude Code", logo: <ClaudeMark />, command: `claude mcp add --transport http klados "${endpoint}" --header "Authorization: Bearer \${KLADOS_ACCESS_TOKEN}"\nclaude mcp list` },
    { name: "Cursor", logo: <CursorMark />, command: JSON.stringify({ mcpServers: { klados: { url: endpoint, headers: { Authorization: "Bearer ${env:KLADOS_ACCESS_TOKEN}" } } } }, null, 2) },
  ]
  return <><Heading title="MCP setup" description="Connect your existing coding agent using your employee identity." />
    <Section title="Connect a client">
      <p>Use a short-lived access token. Keep it in your shell environment and copy a fresh token when it expires.</p>
      <Button variant="outline" onClick={() => { void (async () => {
        try {
          const result = await supabase?.auth.refreshSession()
          if (result?.error || !result?.data.session) throw new Error("Sign in again before copying a token.")
          await navigator.clipboard.writeText(result.data.session.access_token)
          setNotice("Access token copied. Set KLADOS_ACCESS_TOKEN in your local environment.")
        } catch (error) { setNotice(error instanceof Error ? error.message : "Clipboard access failed.") }
      })() }}><Copy size={15} /> Copy fresh access token</Button>
      {notice && <p className="notice" role="status">{notice}</p>}
      <div className="actions" aria-label="MCP client">{clients.map(({ name, logo }) =>
        <Button variant={client === name ? "default" : "outline"} aria-pressed={client === name} key={name} onClick={() => setClient(name)}><Named logo={logo}>{name}</Named></Button>)}</div>
      {client === "Cursor" && <p>Save this configuration in <code>.cursor/mcp.json</code> and restart Cursor with the token environment variable set.</p>}
      <pre><code>{clients.find(({ name }) => name === client)?.command}</code></pre>
    </Section>
    <Section title="Work on an approved task">
      <ol className="steps"><li>Call <code>list_actionable_tasks</code> with your organization and project IDs.</li>
        <li>Read <code>get_task_brief</code>. Then call <code>claim_task</code> for recommendations or <code>start_task</code> for other approved tasks.</li>
        <li>Call <code>submit_task_result</code> with your result and the returned <code>claimId</code>, if present.</li>
        <li>Open the task in Klados for independent review.</li></ol>
      <Button asChild variant="outline"><Link to="/tasks?assignee=me&status=approved">Open my approved tasks</Link></Button>
    </Section>
  </>
}
