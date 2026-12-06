import { Glass, Sidebar, SidebarInset, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "glisse"
import { Input, Select } from "../components/ui/fields"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import type { Session } from "@supabase/supabase-js"
import { Bot, Database, GitBranch, LayoutDashboard, Menu, PanelLeftClose, PanelLeftOpen, Settings, Video, X } from "lucide-react"
import { createContext, useContext, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react"
import { Link, NavLink, Outlet, useLocation, useNavigate, useSearchParams } from "react-router-dom"
import { apiClient, supabase, type Api } from "./api"
import { previewClient, previewSession } from "./preview"
import { invitationCode, query } from "./routes"
import type { Member, Org, Page, Project, Task } from "./types"
import { GithubMark, Logo } from "./logo"
import { Person } from "./person"
import { Button, ErrorNote, Field, Form, Loading, value } from "./ui"

type Workspace = { api: Api; session: Session; org?: Org; project?: Project; projects: Project[]; members: Member[]; selectOrganization(id: string): void; selectProject(id: string): void }
const context = createContext<Workspace | null>(null)
export function useWorkspace() {
  const workspace = useContext(context)
  if (!workspace) throw new Error("Missing workspace")
  return workspace
}
export const memberName = (members: Member[], id?: string | null) =>
  id ? members.find((item) => item.user_id === id)?.display_name || `Employee ${id.slice(0, 7)}` : "Unassigned"

export function TaskNote({ task, members, project }: { task: Task; members: Member[]; project?: string }) {
  const ids = [task.assigned_user_id, task.creator_user_id].filter((id, index, all): id is string => Boolean(id) && all.indexOf(id) === index)
  return <small className="task-note">
    <span className="note-line">
      {project && <span>{project}</span>}
      {ids.map((id) => <Person key={id} name={memberName(members, id)} />)}
    </span>
    {task.branch && <span className="branch"><span className="mark" style={{ width: 12, height: 12 }}><GitBranch size={12} /></span>{task.branch}</span>}
  </small>
}

const localPreview = import.meta.env.DEV && !supabase
function accountLabel(session: Session) {
  const meta = session.user.user_metadata ?? {}
  const candidates = [meta.display_name, meta.full_name, session.user.email?.split("@")[0]]
  const name = candidates.find((value): value is string => typeof value === "string" && value.trim().length > 0)
  return name?.trim() || "Account"
}
const tone = (status: string) => ["approved", "completed", "active", "connected", "current"].includes(status) ? "tone-good"
  : ["proposed", "in_review", "in_progress", "running", "queued", "launching"].includes(status) ? "tone-wait" : "tone-muted"

export function WorkspaceShell() {
  const cache = useQueryClient()
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [authError, setAuthError] = useState<unknown>(null)
  const [collapsed, setCollapsed] = useState(localStorage.getItem("klados-nav") === "collapsed")
  const [menuOpen, setMenuOpen] = useState(false)
  const menuButton = useRef<HTMLButtonElement>(null)
  const [selection, setSelection] = useState(() => ({ org: localStorage.getItem("klados-org"), project: localStorage.getItem("klados-project") }))
  const { pathname, search } = useLocation()
  const navigate = useNavigate()
  useEffect(() => {
    if (localPreview) { setSession(previewSession); return }
    if (!supabase) return
    void supabase.auth.getSession().then(({ data, error }) => { setSession(data.session); setAuthError(error) })
    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      if (event === "SIGNED_OUT") cache.clear()
      setSession(next)
    })
    return () => data.subscription.unsubscribe()
  }, [cache])
  const api = useMemo(() => localPreview ? previewClient() : apiClient(session?.access_token ?? ""), [session?.access_token])
  const organizations = useQuery({
    queryKey: ["organizations", session?.user.id],
    queryFn: () => api.get<(Org["organization"] & Pick<Org, "role">)[]>("/organizations"),
    select: (rows): Org[] => rows.map(({ role, ...organization }) => ({ role, organization })),
    enabled: Boolean(session),
  })
  const org = organizations.data?.find(({ organization }) => organization.id === selection.org) ?? organizations.data?.[0]
  const orgId = org?.organization.id
  const projects = useQuery({ queryKey: ["projects", orgId], queryFn: () => api.get<Project[]>(`/organizations/${orgId}/projects`), enabled: Boolean(orgId) })
  const members = useQuery({ queryKey: ["members", orgId], queryFn: () => api.get<Member[]>(`/organizations/${orgId}/members`), enabled: Boolean(orgId) })
  const project = projects.data?.find(({ id }) => id === selection.project) ?? projects.data?.[0]
  function selectOrganization(id: string) {
    localStorage.setItem("klados-org", id)
    localStorage.removeItem("klados-project")
    setSelection({ org: id, project: null })
    if (pathname.startsWith("/tasks/") || pathname.startsWith("/context/") || pathname.startsWith("/calls/")) void navigate("/overview")
  }
  function selectProject(id: string) {
    localStorage.setItem("klados-project", id)
    setSelection({ org: orgId ?? null, project: id })
    if (pathname.startsWith("/tasks/") || pathname.startsWith("/context/") || pathname.startsWith("/calls/")) void navigate("/overview")
  }
  const taskPath = query("/tasks", { organizationId: orgId, projectId: project?.id, limit: 4 })
  const railTasks = useQuery({ queryKey: ["tasks", taskPath, "rail"], queryFn: () => api.get<Page<Task>>(taskPath), enabled: Boolean(orgId) })
  function toggleNavigation() {
    localStorage.setItem("klados-nav", collapsed ? "open" : "collapsed")
    setCollapsed(!collapsed)
  }
  function followMenuLink(event: MouseEvent<HTMLDivElement>) {
    if (!menuOpen || !(event.target instanceof Element) || !event.target.closest("a[href]")) return
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    setMenuOpen(false)
    requestAnimationFrame(() => document.getElementById("main-content")?.focus())
  }
  if (!supabase && !localPreview) return <main className="auth"><Glass variant="regular" className="auth-box"><div className="brand"><Logo /> <span>Klados</span></div><ErrorNote error={new Error("Public Supabase configuration is missing or invalid.")} /></Glass></main>
  if (session === undefined) return <main className="auth"><Loading /><ErrorNote error={authError} /></main>
  if (!session) return <SignIn joining={pathname === "/join" && Boolean(invitationCode(new URLSearchParams(search).get("invite") ?? ""))} onLocal={localPreview ? () => setSession(previewSession) : undefined} />
  const workspace = { api, session, org, project, projects: projects.data ?? [], members: members.data ?? [], selectOrganization, selectProject }
  const setupPaths = ["/projects", "/join", "/settings"]
  if (pathname === "/reset-password") return <context.Provider value={workspace}><Outlet /></context.Provider>
  if (!setupPaths.includes(pathname) && organizations.isError) return <context.Provider value={workspace}><OrganizationError error={organizations.error} pending={organizations.isFetching} onRetry={() => { void organizations.refetch() }} /></context.Provider>
  if (!setupPaths.includes(pathname) && organizations.isSuccess && !organizations.data?.length) return <context.Provider value={workspace}><EmptyOrganization /></context.Provider>
  const person = accountLabel(session)
  const initial = person.slice(0, 1).toUpperCase()
  return <context.Provider value={workspace}>
    <a className="skip" href="#main-content">Skip to content</a>
    <div className={collapsed ? "shell collapsed" : "shell"}>
      <Sidebar className="rail" aria-label="Workspace">
        <div className="brand-row">
          <Link to="/overview" className="brand" aria-label="Klados overview"><Logo /><span>Klados</span></Link>
          <Button variant="ghost" className="icon-button desktop-rail-toggle" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} aria-expanded={!collapsed} onClick={toggleNavigation}>
            {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
          </Button>
          <Button ref={menuButton} variant="ghost" className="mobile-menu-toggle" aria-label="Workspace menu"
            aria-controls="workspace-menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>
            {menuOpen ? <X size={16} aria-hidden="true" /> : <Menu size={16} aria-hidden="true" />} Menu
          </Button>
        </div>
        <div className="switchers">
          <Select aria-label="Organization" title={org?.organization.name} size="sm" value={orgId ?? ""} onValueChange={selectOrganization}>
            {!orgId && <option value="">Select organization</option>}{organizations.data?.map(({ organization }) => <option key={organization.id} value={organization.id}>{organization.name}</option>)}
          </Select>
          <span aria-hidden="true">/</span>
          <Select aria-label="Project" title={project?.name} size="sm" value={project?.id ?? ""} onValueChange={selectProject}>
            {!project && <option value="">Select project</option>}{projects.data?.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </Select>
        </div>
        <div id="workspace-menu" className="rail-navigation" data-open={menuOpen} onClick={followMenuLink} onKeyDown={(event) => {
          if (event.key === "Escape" && menuOpen) {
            setMenuOpen(false)
            menuButton.current?.focus()
          }
        }}>
          <SidebarMenu aria-label="Workspace pages">
            <WorkspaceLink to="/overview" icon={<LayoutDashboard size={16} />}>Overview</WorkspaceLink>
            <WorkspaceLink to="/calls" icon={<Video size={16} />}>Calls</WorkspaceLink>
            <WorkspaceLink to="/context" icon={<Database size={16} />}>Context explorer</WorkspaceLink>
            <WorkspaceLink to="/agents" icon={<Bot size={16} />}>Agents &amp; runs</WorkspaceLink>
          </SidebarMenu>
          <Link className="rail-label" to="/tasks">Tasks</Link>
          <SidebarMenu className="rail-tasks">{railTasks.data?.items.map((task) => <SidebarMenuItem key={task.id}>
            <SidebarMenuButton className="task-card" isActive={pathname.endsWith(task.id)} render={<Link to={`/tasks/${task.id}`} />}>
              <span><strong>{task.title}</strong><em className={tone(task.status)}>{task.status.replaceAll("_", " ")}</em></span>
              <TaskNote task={task} members={members.data ?? []} />
            </SidebarMenuButton>
          </SidebarMenuItem>)}</SidebarMenu>
          <div className="rail-label">Integrations</div>
          <SidebarMenu aria-label="Integrations">
            <WorkspaceLink to="/mcp-setup" icon={<Logo size={16} />}>Klados</WorkspaceLink>
            <WorkspaceLink to="/integrations" icon={<GithubMark />}>GitHub</WorkspaceLink>
          </SidebarMenu>
          <div className="rail-spacer" />
          <div className="account-row">
            <span className="who"><span className="avatar lg">{initial}</span>{person}</span>
            <span className="account-actions">
              <Button asChild variant="ghost" className="icon-button">
                <NavLink to="/settings" aria-label="Settings" title="Settings"><Settings size={16} aria-hidden="true" /></NavLink>
              </Button>
              <Button variant="ghost" onClick={() => { if (localPreview) { setSession(null); return }; void supabase?.auth.signOut().then(({ error }) => setAuthError(error)) }}>Sign out</Button>
            </span>
          </div>
        </div>
      </Sidebar>
      <Glass variant="regular" className="pane-surface">
        <SidebarInset id="main-content" className="pane" tabIndex={-1}>
          {localPreview && <p className="preview-note">Local preview. Sample workspace, no live account.</p>}
          <ErrorNote error={authError ?? organizations.error ?? projects.error} />
          {organizations.isPending ? <Loading /> : <Outlet />}
        </SidebarInset>
      </Glass>
    </div>
  </context.Provider>
}

function WorkspaceLink({ to, icon, children }: { to: string; icon: ReactNode; children: string }) {
  const { pathname } = useLocation()
  const active = pathname === to || pathname.startsWith(to + "/")
  return <SidebarMenuItem>
    <SidebarMenuButton className="rail-link" isActive={active} render={<Link to={to} aria-label={children} aria-current={active ? "page" : undefined} />}>
      {icon}<span className="rail-link-label">{children}</span>
    </SidebarMenuButton>
  </SidebarMenuItem>
}

function OrganizationError({ error, pending, onRetry }: { error: unknown; pending: boolean; onRetry: () => void }) {
  return <main className="auth"><Glass variant="regular" className="auth-box">
    <div className="brand"><Logo /> <span>Klados</span></div>
    <h1>Could not load your workspace</h1>
    <ErrorNote error={error} />
    <Button disabled={pending} onClick={onRetry}>Try again</Button>
  </Glass></main>
}

function EmptyOrganization() {
  return <main className="auth"><Glass variant="regular" className="auth-box">
    <div className="brand"><Logo /> <span>Klados</span></div>
    <h1>Set up your organization</h1>
    <p>Create an organization or use an invitation to join your team.</p>
    <div className="actions"><Button asChild><Link to="/projects">Create an organization</Link></Button><Link className="text-link" to="/join">Join with an invitation</Link></div>
  </Glass></main>
}

function SignIn({ joining, onLocal }: { joining: boolean; onLocal?: () => void }) {
  const [mode, setMode] = useState<"login" | "signup" | "reset">("login")
  const [notice, setNotice] = useState("")
  return <main className="auth"><Glass variant="regular" className="auth-box">
    <div className="brand"><Logo /> <span>Klados</span></div>
    <h1>{mode === "signup" ? "Create an account" : mode === "reset" ? "Reset your password" : "Sign in to Klados"}</h1>
    <p>{joining ? "Use the email address your Klados invitation was sent to." : "Review work, share context, and coordinate agents with your team."}</p>
    <Form successMessage="" submit={async (data) => {
      if (!supabase) {
        if (onLocal && mode === "login") { onLocal(); return }
        throw new Error("Public Supabase configuration is missing or invalid.")
      }
      const email = value(data, "email")
      const password = String(data.get("password") ?? "")
      const redirect = location.origin + location.pathname + location.search
      const result = mode === "signup" ? await supabase.auth.signUp({ email, password, options: { emailRedirectTo: redirect } })
        : mode === "reset" ? await supabase.auth.resetPasswordForEmail(email, { redirectTo: location.origin + "/reset-password" })
          : await supabase.auth.signInWithPassword({ email, password })
      if (result.error) throw result.error
      if (mode === "signup" && !("session" in result.data && result.data.session)) setNotice(joining
        ? "Confirm your email, then return to this invitation link to join."
        : "Check your email to confirm your account.")
      if (mode === "reset") setNotice("Check your email for a password reset link.")
    }}>
      <Field label="Work email"><Input type="email" name="email" autoComplete="email" required /></Field>
      {mode !== "reset" && <Field label="Password"><Input type="password" name="password" autoComplete={mode === "signup" ? "new-password" : "current-password"} required minLength={6} /></Field>}
      <Button type="submit">{mode === "signup" ? "Create account" : mode === "reset" ? "Send reset link" : "Sign in"}</Button>
    </Form>
    {notice && <p className="notice" role="status">{notice}</p>}
    <div className="actions"><Button variant="ghost" onClick={() => { setMode(mode === "login" ? "signup" : "login"); setNotice("") }}>{mode === "login" ? "Create an account" : "Back to sign in"}</Button>
      {mode === "login" && <Button variant="ghost" onClick={() => setMode("reset")}>Forgot password?</Button>}</div>
  </Glass></main>
}

export function Join() {
  const { api, session, selectOrganization } = useWorkspace()
  const [search] = useSearchParams()
  const navigate = useNavigate()
  const invite = search.get("invite") ?? ""
  return <Form key={invite} successMessage="" submit={async (data) => {
    const invitationId = invitationCode(value(data, "invite"))
    if (!invitationId) throw new Error("Enter a valid Klados invitation link or code.")
    return api.post<{ organizationId: string }>("/invitations/accept", { invitationId })
  }} onDone={(data) => {
    selectOrganization((data as { organizationId: string }).organizationId)
    void navigate("/projects", { replace: true })
  }}>
    <h1>Join an organization</h1>
    <p>Signed in as <strong>{session.user.email ?? "your Klados account"}</strong>. Use the email address listed on the invitation.</p>
    <Field label="Invitation link or code"><Input name="invite" defaultValue={invite} autoCapitalize="none" spellCheck={false} required /></Field>
    <Button type="submit">Accept invitation</Button>
  </Form>
}

export function ResetPassword() {
  const navigate = useNavigate()
  return <main className="auth"><Glass variant="regular" className="auth-box"><div className="brand"><Logo /> <span>Klados</span></div><Form submit={async (data) => {
    const result = await supabase?.auth.updateUser({ password: String(data.get("password") ?? "") })
    if (result?.error) throw result.error
  }} onDone={() => { void navigate("/overview") }}>
    <h1>Set a new password</h1>
    <Field label="New password"><Input name="password" type="password" minLength={6} autoComplete="new-password" required /></Field>
    <Button type="submit">Save password</Button>
  </Form></Glass></main>
}
