"use client"

import { createClient, type Session } from "@supabase/supabase-js"
import type { Organization, Project } from "@klados/shared"
import { useEffect, useState, type FormEvent } from "react"
import { Button } from "@/components/ui/button"

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
const apiUrl = process.env.NEXT_PUBLIC_API_URL
const supabase = supabaseUrl && publishableKey ? createClient(supabaseUrl, publishableKey) : null

async function request<T>(path: string, token: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(`${apiUrl}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal,
  })
  if (!response.ok) throw new Error(`Unable to load workspace data (${response.status}).`)
  return response.json()
}

export default function Home() {
  const [session, setSession] = useState<Session | null>()
  const [organizations, setOrganizations] = useState<Organization[]>()
  const [organizationId, setOrganizationId] = useState("")
  const [projects, setProjects] = useState<Project[]>()
  const [projectId, setProjectId] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const token = session?.access_token

  useEffect(() => {
    if (!supabase) return
    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => setSession(nextSession))
    return () => data.subscription.unsubscribe()
  }, [])

  useEffect(() => {
    if (!token || !apiUrl) return
    const abort = new AbortController()
    void request<Organization[]>("/organizations", token, abort.signal).then((rows) => {
      setOrganizations(rows)
      setOrganizationId((previous) => rows.some((row) => row.id === previous) ? previous : rows[0]?.id ?? "")
    }).catch((cause: Error) => {
      if (!abort.signal.aborted) setError(cause.message)
    })
    return () => abort.abort()
  }, [token])

  useEffect(() => {
    if (!token || !organizationId || !apiUrl) return
    const abort = new AbortController()
    void request<Project[]>(`/organizations/${organizationId}/projects`, token, abort.signal).then((rows) => {
      setProjects(rows)
      setProjectId((previous) => rows.some((row) => row.id === previous) ? previous : rows[0]?.id ?? "")
    }).catch((cause: Error) => {
      if (!abort.signal.aborted) setError(cause.message)
    })
    return () => abort.abort()
  }, [token, organizationId])

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase) return
    const form = new FormData(event.currentTarget)
    setBusy(true)
    setError("")
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: String(form.get("email")),
        password: String(form.get("password")),
      })
      if (error) setError(error.message)
    } catch {
      setError("Sign-in is currently unavailable.")
    } finally {
      setBusy(false)
    }
  }

  async function signOut() {
    const result = await supabase?.auth.signOut({ scope: "local" })
    if (result?.error) {
      setError(result.error.message)
      return
    }
    setOrganizations(undefined)
    setOrganizationId("")
    setProjects(undefined)
    setProjectId("")
    setError("")
  }

  return (
    <main className="mx-auto min-h-screen max-w-3xl px-5 py-10 sm:py-16">
      <header className="mb-10 flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-4xl font-semibold tracking-tight">Klados</h1>
        {session && <Button variant="outline" onClick={() => void signOut()}>Sign out</Button>}
      </header>
      {error && <p role="alert" className="mb-5 rounded-lg bg-red-50 p-3 text-red-900">{error}</p>}
      <section className="rounded-2xl border border-emerald-900/15 bg-white p-6 sm:p-8">
        {!supabase || !apiUrl ? <p>Configure the dashboard environment to connect to Klados.</p>
          : session === undefined ? <p role="status">Loading session…</p>
          : !session ? (
            <form onSubmit={signIn} className="grid max-w-md gap-4">
              <h2 className="text-xl font-semibold">Sign in</h2>
              <label className="grid gap-1">Email<input name="email" autoComplete="email" type="email" required /></label>
              <label className="grid gap-1">Password<input name="password" autoComplete="current-password" type="password" required /></label>
              <Button className="justify-self-start" disabled={busy} type="submit">{busy ? "Signing in…" : "Sign in"}</Button>
            </form>
          ) : (
            <div className="grid gap-5">
              <div>
                <h2 className="text-xl font-semibold">Workspace</h2>
                <p className="mt-1 text-sm text-slate-600">{session.user.email}</p>
              </div>
              {organizations === undefined ? <p role="status">Loading organizations…</p>
                : organizations.length === 0 ? <p>Your account has no organization memberships.</p>
                : <>
                  <label className="grid gap-1">Organization
                    <select value={organizationId} onChange={(event) => {
                      setProjects(undefined)
                      setProjectId("")
                      setError("")
                      setOrganizationId(event.target.value)
                    }}>
                      {organizations.map((org) => <option key={org.id} value={org.id}>{org.name}</option>)}
                    </select>
                  </label>
                  {projects === undefined ? <p role="status">Loading projects…</p>
                    : projects.length === 0 ? <p>This organization has no projects.</p>
                    : <label className="grid gap-1">Project
                      <select value={projectId} onChange={(event) => setProjectId(event.target.value)}>
                        {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
                      </select>
                    </label>}
                </>}
            </div>
          )}
      </section>
    </main>
  )
}
