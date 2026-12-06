import { useQuery, useQueryClient } from "@tanstack/react-query"
import type { Session } from "@supabase/supabase-js"
import { Bot, Cable, CircleHelp, Command, Database, FolderKanban, LayoutDashboard, ListChecks, LogOut, Moon, PanelLeftClose, PanelLeftOpen, Sun, Video } from "lucide-react"
import { createContext, useContext, useEffect, useMemo, useState } from "react"
import { Link, NavLink, Outlet, useLocation, useNavigate, useSearchParams } from "react-router-dom"
import { apiClient, supabase, type Api } from "./api"
import type { Member, Org, Project } from "./types"
import { Button, Empty, ErrorNote, Field, Form, Loading, value } from "./ui"

type Workspace = { api: Api; session: Session; org?: Org; project?: Project; projects: Project[]; members: Member[]; selectProject(id: string): void }
const context = createContext<Workspace | null>(null)
export function useWorkspace() {
  const workspace = useContext(context)
  if (!workspace) throw new Error("Missing workspace")
  return workspace
}
export const memberName = (members: Member[], id?: string | null) =>
  id ? members.find((item) => item.user_id === id)?.display_name || `Employee ${id.slice(0, 7)}` : "Unassigned"

const navigation = [
  ["/overview", "Overview", LayoutDashboard], ["/tasks", "Task queue", ListChecks],
  ["/calls", "Calls", Video], ["/context", "Context explorer", Database], ["/agents", "Agents & runs", Bot],
  ["/projects", "Projects & people", FolderKanban], ["/integrations", "Integrations", Cable], ["/mcp-setup", "MCP setup", CircleHelp],
] as const

export function WorkspaceShell() {
  const cache = useQueryClient()
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [authError, setAuthError] = useState<unknown>(null)
  const [collapsed, setCollapsed] = useState(localStorage.getItem("klados-nav") === "collapsed")
  const [dark, setDark] = useState(document.documentElement.dataset.theme === "dark")
  const [selection, setSelection] = useState(() => ({ org: localStorage.getItem("klados-org"), project: localStorage.getItem("klados-project") }))
  const { pathname } = useLocation()
  const navigate = useNavigate()
  useEffect(() => {
    if (!supabase) return
    void supabase.auth.getSession().then(({ data, error }) => { setSession(data.session); setAuthError(error) })
    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      if (event === "SIGNED_OUT") cache.clear()
      setSession(next)
    })
    return () => data.subscription.unsubscribe()
  }, [cache])
  const api = useMemo(() => apiClient(session?.access_token ?? ""), [session?.access_token])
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
  function toggleTheme() {
    const theme = dark ? "light" : "dark"
    document.documentElement.dataset.theme = theme
    localStorage.setItem("klados-theme", theme)
    setDark(!dark)
  }
  function toggleNavigation() {
    localStorage.setItem("klados-nav", collapsed ? "open" : "collapsed")
    setCollapsed(!collapsed)
  }
  if (!supabase) return <main className="auth"><h1>Klados</h1><ErrorNote error={new Error("Public Supabase configuration is missing or invalid.")} /></main>
  if (session === undefined) return <main className="auth"><Loading /><ErrorNote error={authError} /></main>
  if (!session) return <SignIn />
  const name = org?.organization.name ?? "Workspace"
  return <context.Provider value={{ api, session, org, project, projects: projects.data ?? [], members: members.data ?? [], selectProject }}>
    <a className="skip" href="#main-content">Skip to content</a>
    <div className={collapsed ? "shell collapsed" : "shell"}>
      <aside className="sidebar">
        <div className="brand-row"><Link to="/overview" className="brand" aria-label="Klados overview"><span className="mark"><Command size={20} /></span><strong>Klados</strong></Link>
          <Button variant="ghost" className="icon-button nav-toggle" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} aria-expanded={!collapsed} onClick={toggleNavigation}>
            {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
          </Button></div>
        <div className="switchers">
          <Field label="Organization"><select value={orgId ?? ""} onChange={(event) => selectOrganization(event.target.value)}>
            {!orgId && <option value="">Select organization</option>}{organizations.data?.map(({ organization }) => <option key={organization.id} value={organization.id}>{organization.name}</option>)}
          </select></Field>
          <Field label="Project"><select value={project?.id ?? ""} onChange={(event) => selectProject(event.target.value)}>
            {!project && <option value="">Select project</option>}{projects.data?.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select></Field>
        </div>
        <nav aria-label="Workspace navigation">{navigation.map(([to, title, Icon]) =>
          <NavLink key={to} to={to} aria-label={title} title={title}><Icon size={18} /><span>{title}</span></NavLink>)}</nav>
        <div className="sidebar-foot">
          <span className="account" title={session.user.email}>{session.user.email}</span>
          <Button variant="ghost" aria-label={dark ? "Use light mode" : "Use dark mode"} onClick={toggleTheme}>{dark ? <Sun size={17} /> : <Moon size={17} />}<span>{dark ? "Light mode" : "Dark mode"}</span></Button>
          <Button variant="ghost" aria-label="Sign out" onClick={() => { void supabase?.auth.signOut().then(({ error }) => setAuthError(error)) }}><LogOut size={17} /><span>Sign out</span></Button>
        </div>
      </aside>
      <div className="workspace">
        <div className="topbar"><span>{name}</span>{project && <><span className="slash">/</span><span>{project.name}</span></>}</div>
        <main id="main-content" className="main" tabIndex={-1}>
          <ErrorNote error={authError ?? organizations.error ?? projects.error} />
          {organizations.isPending ? <Loading /> : !org && !["/projects", "/join"].includes(pathname)
            ? <Empty><div><strong>Set up your organization</strong><p>Create an organization or use an invitation to join your team.</p><Button asChild><Link to="/projects">Set up workspace</Link></Button></div></Empty>
            : <Outlet />}
        </main>
      </div>
    </div>
  </context.Provider>
}

function SignIn() {
  const [mode, setMode] = useState<"login" | "signup" | "reset">("login")
  const [notice, setNotice] = useState("")
  return <main className="auth"><div className="auth-box">
    <div className="brand"><span className="mark"><Command size={22} /></span>Klados</div>
    <h1>{mode === "signup" ? "Create an account" : mode === "reset" ? "Reset your password" : "Sign in to Klados"}</h1>
    <p>Review work, share context, and coordinate agents with your team.</p>
    <Form submit={async (data) => {
      if (!supabase) return
      const email = value(data, "email")
      const password = String(data.get("password") ?? "")
      const redirect = location.origin + location.pathname + location.search
      const result = mode === "signup" ? await supabase.auth.signUp({ email, password, options: { emailRedirectTo: redirect } })
        : mode === "reset" ? await supabase.auth.resetPasswordForEmail(email, { redirectTo: location.origin + "/reset-password" })
          : await supabase.auth.signInWithPassword({ email, password })
      if (result.error) throw result.error
      if (mode !== "login") setNotice("Check your email for the next step.")
    }}>
      <Field label="Work email"><input type="email" name="email" autoComplete="email" required /></Field>
      {mode !== "reset" && <Field label="Password"><input type="password" name="password" autoComplete={mode === "signup" ? "new-password" : "current-password"} required minLength={6} /></Field>}
      <Button type="submit">{mode === "signup" ? "Create account" : mode === "reset" ? "Send reset link" : "Sign in"}</Button>
    </Form>
    {notice && <p className="notice" role="status">{notice}</p>}
    <div className="actions"><Button variant="ghost" onClick={() => { setMode(mode === "login" ? "signup" : "login"); setNotice("") }}>{mode === "login" ? "Create an account" : "Back to sign in"}</Button>
      {mode === "login" && <Button variant="ghost" onClick={() => setMode("reset")}>Forgot password?</Button>}</div>
  </div></main>
}

export function Join() {
  const { api } = useWorkspace()
  const [search] = useSearchParams()
  const navigate = useNavigate()
  return <Form submit={(data) => api.post("/invitations/accept", { invitationId: value(data, "invite") })} onDone={() => { void navigate("/projects") }}>
    <h1>Join an organization</h1><p>Use the account that received the invitation.</p>
    <Field label="Invitation code"><input name="invite" defaultValue={search.get("invite") ?? ""} required /></Field>
    <Button type="submit">Accept invitation</Button>
  </Form>
}

export function ResetPassword() {
  const navigate = useNavigate()
  return <Form submit={async (data) => {
    const result = await supabase?.auth.updateUser({ password: String(data.get("password") ?? "") })
    if (result?.error) throw result.error
  }} onDone={() => { void navigate("/overview") }}>
    <h1>Set a new password</h1>
    <Field label="New password"><input name="password" type="password" minLength={6} autoComplete="new-password" required /></Field>
    <Button type="submit">Save password</Button>
  </Form>
}
