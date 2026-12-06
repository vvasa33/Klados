import { useMutation, useQueryClient } from "@tanstack/react-query"
import { AlertCircle, ArrowUpRight, Inbox, LoaderCircle } from "lucide-react"
import type { FormEvent, ReactNode } from "react"
import { Button } from "../components/ui/button"
import { Link } from "react-router-dom"
import { date, label, safeLink } from "./routes"
import type { Source } from "./types"

export { Button }

export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null
  return <p className="notice danger" role="alert"><AlertCircle size={16} />{error instanceof Error ? error.message : "Something went wrong."}</p>
}
export function Loading() {
  return <p className="empty" role="status"><LoaderCircle className="spin" size={17} /> Loading…</p>
}
export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty"><Inbox size={18} />{children}</div>
}
export function QueryState({ query, children }: { query: { isPending: boolean; error: unknown }; children: ReactNode }) {
  return query.isPending ? <Loading /> : query.error ? <ErrorNote error={query.error} /> : children
}
export function Heading({ title, description, children }: { title: string; description?: string; children?: ReactNode }) {
  return <header className="page-heading"><div><h1>{title}</h1>{description && <p>{description}</p>}</div>{children}</header>
}
export function Badge({ value }: { value: string }) { return <span className="badge" data-state={value}>{label(value)}</span> }
export function Section({ title, action, children }: { title: ReactNode; action?: ReactNode; children: ReactNode }) {
  return <section className="panel"><div className="panel-title"><h2>{title}</h2>{action}</div>{children}</section>
}
export function Field({ label: name, children }: { label: string; children: ReactNode }) {
  return <label className="field"><span>{name}</span>{children}</label>
}
export function useAction() {
  const cache = useQueryClient()
  return useMutation({ mutationFn: (action: () => Promise<unknown>) => action(), onSuccess: () => cache.invalidateQueries() })
}
export function Form({ children, submit, onDone, successMessage = "Saved." }: { children: ReactNode; submit: (data: FormData) => Promise<unknown>; onDone?: (data: unknown) => void; successMessage?: string }) {
  const action = useAction()
  function handle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    action.mutate(() => submit(data), { onSuccess: onDone })
  }
  return <form className="form" onSubmit={handle}><fieldset disabled={action.isPending}>{children}</fieldset>
    <ErrorNote error={action.error} />{action.isSuccess && successMessage && <p className="notice" role="status">{successMessage}</p>}
  </form>
}
export const value = (data: FormData, name: string) => String(data.get(name) ?? "").trim()

export function SourceLinks({ source }: { source?: Source | null }) {
  const url = safeLink(source?.github?.url)
  return <div className="source-links">
    {url && <a className="text-link" href={url} target="_blank" rel="noreferrer">Open GitHub source <ArrowUpRight size={13} /></a>}
    {source?.github?.commit && <p>Commit <code>{source.github.commit.slice(0, 12)}</code></p>}
    {source?.intelligence?.evidence?.slice(0, 3).map((evidence, index) => {
      const href = safeLink(evidence.url)
      return <div className="quote" key={index}><p>{evidence.quote}</p>
        {source?.meetCallId ? <Link className="text-link" to={`/calls/${encodeURIComponent(source.meetCallId)}`}>
          {evidence.author || "Call transcript"} · {date(evidence.occurredAt)}
        </Link> : href && <a className="text-link" href={href} target="_blank" rel="noreferrer">{evidence.author || "Original message"} <ArrowUpRight size={13} /></a>}
      </div>
    })}
    {source?.run_id && <p>Agent run <code>{source.run_id}</code></p>}
    {source?.structural && <p>Structural entity <code>{source.structural.entityId}</code></p>}
  </div>
}
