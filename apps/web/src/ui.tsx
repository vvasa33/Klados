import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Glass, Spinner } from "glisse"
import { AlertCircle, ArrowUpRight, Inbox } from "lucide-react"
import { Children, cloneElement, isValidElement, useId, type FormEvent, type ReactNode } from "react"
import { Link } from "react-router-dom"
import { Button } from "../components/ui/button"
import { GithubMark, SlackMark } from "./logo"
import { Person } from "./person"
import { date, label, safeLink } from "./routes"
import type { Source } from "./types"

export { Button }

export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null
  return <p className="notice danger" role="alert"><AlertCircle size={16} />{error instanceof Error ? error.message : "Something went wrong."}</p>
}
export function Loading() {
  return <p className="empty" role="status"><Spinner size="sm" aria-hidden="true" /> Loading…</p>
}
export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty"><Inbox size={18} />{children}</div>
}
export function QueryState({ query, children }: { query: { isPending: boolean; error: unknown }; children: ReactNode }) {
  return query.isPending ? <Loading /> : query.error ? <ErrorNote error={query.error} /> : children
}
export function Heading({ title, description, children }: { title: string; description?: ReactNode; children?: ReactNode }) {
  return <header className="page-heading"><div><h1>{title}</h1>{description && <p>{description}</p>}</div>{children}</header>
}
export function Badge({ value }: { value: string }) { return <span className="badge" data-state={value}>{label(value)}</span> }
export function Section({ title, action, children }: { title: ReactNode; action?: ReactNode; children: ReactNode }) {
  return <section className="panel"><Glass variant="regular" className="section-glass">
    <div className="panel-title"><h2>{title}</h2>{action}</div>{children}
  </Glass></section>
}
export function Field({ label: name, children }: { label: string; children: ReactNode }) {
  const id = useId()
  const [input, ...support] = Children.toArray(children)
  if (!isValidElement<{ id?: string }>(input)) return null
  const controlId = input.props.id ?? id
  return <div className="field">
    <label htmlFor={controlId}>{name}</label>
    {cloneElement(input, { id: controlId })}
    {support}
  </div>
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

function hostKind(url?: string) {
  try {
    const host = new URL(url ?? "").hostname
    if (host === "github.com" || host.endsWith(".github.com")) return "github" as const
    if (host === "slack.com" || host.endsWith(".slack.com")) return "slack" as const
  } catch { /* leave unrecognized links unlabeled */ }
  return null
}

export function sourceKind(source?: Source | null) {
  if (source?.github) return "github" as const
  const evidence = source?.intelligence?.evidence?.map((entry) => hostKind(entry.url)).find((kind) => kind)
  if (evidence) return evidence
  if (source?.run_id) return "agent" as const
  return null
}

export function SourceMark({ source, size = 14 }: { source?: Source | null; size?: number }) {
  const kind = sourceKind(source)
  if (kind === "github") return <GithubMark size={size} />
  if (kind === "slack") return <SlackMark size={size} />
  return null
}

export function SourceLinks({ source }: { source?: Source | null }) {
  const url = safeLink(source?.github?.url)
  return <div className="source-links">
    {url && <a className="text-link" href={url} target="_blank" rel="noreferrer"><GithubMark size={14} />Open GitHub source <ArrowUpRight size={13} /></a>}
    {source?.github?.commit && <p>Commit <code>{source.github.commit.slice(0, 12)}</code></p>}
    {source?.intelligence?.evidence?.slice(0, 3).map((evidence, index) => {
      const href = safeLink(evidence.url)
      const kind = hostKind(evidence.url)
      const author = evidence.author ? <Person name={evidence.author} /> : null
      return <div className="quote" key={index}><p>{evidence.quote}</p>
        {source?.meetCallId ? <Link className="text-link" to={`/calls/${encodeURIComponent(source.meetCallId)}`}>
          {author ?? "Call transcript"} <span>· {date(evidence.occurredAt)}</span>
        </Link> : href && <a className="text-link" href={href} target="_blank" rel="noreferrer">
          {kind === "slack" ? <SlackMark size={14} /> : kind === "github" ? <GithubMark size={14} /> : null}
          {author ?? "Original message"} <ArrowUpRight size={13} />
        </a>}
      </div>
    })}
    {source?.run_id && <p>Agent run <code>{source.run_id}</code></p>}
    {source?.structural && <p>Structural entity <code>{source.structural.entityId}</code></p>}
  </div>
}
