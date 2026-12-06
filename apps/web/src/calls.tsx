import { Checkbox, Input, Select, Textarea } from "../components/ui/fields"
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect, useState } from "react"
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom"
import { date, query, safeLink } from "./routes"
import { Badge, Button, Empty, ErrorNote, Field, Form, Heading, QueryState, Section, useAction, value } from "./ui"
import { memberName, useWorkspace } from "./workspace"

type Call = {
  id: string; organization_id: string; initiated_by: string; status: string; meet_url: string; created_at: string; expires_at: string | null
}
type Item = {
  id: string; title: string; task_id: string | null; question: string | null; suggested_user_id: string | null
  evidence: { eventId: string; quote: string; occurredAt: string; author: string | null }[]
}
type TranscriptEntry = { segment: string; speaker: string | null; start_at: string; end_at: string; body: string }
type Page<T> = { items: T[]; nextOffset: number | null }
const active = ["waiting", "ready", "extracting"]
const statusMessage: Record<string, string> = {
  waiting: "Waiting for Meet to finish the call and make the transcript available.",
  partial: "Meet returned an incomplete transcript. Review the available text before asking Klados to extract tasks.",
  unavailable: "Meet did not provide a transcript for this call.",
  ready: "The transcript is ready for task extraction.",
  extracting: "Klados is reading the transcript for action items.",
  reconnect: "Reconnect the Google account that registered this call, then resume import.",
  failed: "Task extraction could not finish. You can still read the transcript.",
  deleted: "The full transcript has been removed. Published proposals still have their supporting quotes.",
}

export function CallsPage() {
  const { api, org, project } = useWorkspace()
  const navigate = useNavigate()
  const cache = useQueryClient()
  const [search, setSearch] = useSearchParams()
  const [connection, setConnection] = useState("")
  const [oauthError, setOauthError] = useState<unknown>(null)
  const [oauthResponse] = useState(() => {
    const state = search.get("state")
    const code = search.get("code")
    const error = search.get("error")
    return state && (code || error) ? { state, code: code ?? undefined, error: error ?? undefined } : undefined
  })
  const organizationId = org?.organization.id ?? ""
  const projectId = project?.id ?? ""
  const connect = useAction()
  const calls = useInfiniteQuery({
    queryKey: ["calls", organizationId, projectId],
    queryFn: ({ pageParam }) => api.get<Page<Call> & { enabled: boolean }>(query("/calls", { organizationId, projectId, offset: pageParam })),
    initialPageParam: 0, getNextPageParam: (last) => last.nextOffset ?? undefined,
    enabled: Boolean(organizationId && projectId),
    refetchInterval: (query) => query.state.data?.pages.some((page) => page.items.some((call) => active.includes(call.status))) ? 15000 : false,
  })
  useEffect(() => {
    if (!oauthResponse || !search.has("state")) return
    setSearch({}, { replace: true })
    void api.post<{ result: string }>("/calls/meet/connect", oauthResponse)
      .then(({ result }) => { setConnection(result); void cache.invalidateQueries() })
      .catch(setOauthError)
  }, [api, cache, oauthResponse, search, setSearch])
  const records = calls.data?.pages.flatMap((page) => page.items) ?? []
  if (!projectId) return <Empty>Select a project to view calls.</Empty>
  const scope = { organizationId, projectId }
  return <>
    <Heading title="Calls" description="Turn Google Meet transcripts into task proposals for this project." />
    <QueryState query={calls}>
      {calls.data?.pages[0]?.enabled && <Section title="Register a call" action={
        <Button variant="outline" disabled={connect.isPending} onClick={() => connect.mutate(async () => {
          const { url } = await api.post<{ url: string }>("/calls/meet/authorize", scope)
          window.location.assign(url)
        })}>Connect Google Meet</Button>
      }>
        <p>Join the internal call, then register its link here. Start transcription in Meet.</p>
        {connection && <p className="notice" role="status">{connection === "connected" ? "Google Meet connected." : "Google Meet connection cancelled."}</p>}
        <ErrorNote error={oauthError || connect.error} />
        <Form submit={(data) => api.post<{ id: string }>("/calls", { ...scope, meetUrl: value(data, "meetUrl"), consent: data.get("consent") === "on" })}
          onDone={(data) => { void navigate(`/calls/${(data as { id: string }).id}`) }}>
          <Field label="Google Meet link"><Input type="url" name="meetUrl" placeholder="https://meet.google.com/abc-defg-hij" required /></Field>
          <label className="consent"><Checkbox name="consent" required />
            <span>This is an internal call. I’ve obtained participants’ agreement to share this transcript with all project readers and send it to OpenAI for task extraction. Klados keeps the full transcript for 30 days. Published tasks keep short supporting quotes.</span>
          </label>
          <Button type="submit">Register call</Button>
        </Form>
      </Section>}
      <Section title="Call history">
        {records.length ? records.map((call) => <article className="evidence" key={call.id}>
          <Link to={`/calls/${call.id}`} className="row-link">{date(call.created_at)}</Link> <Badge value={call.status} />
        </article>) : <Empty>{calls.data?.pages[0]?.enabled ? "No registered calls yet." : "Google Meet is unavailable for this project."}</Empty>}
        {calls.hasNextPage && <Button variant="outline" disabled={calls.isFetchingNextPage} onClick={() => { void calls.fetchNextPage() }}>More calls</Button>}
      </Section>
    </QueryState>
  </>
}

export function CallDetail() {
  const { callId = "" } = useParams()
  const { api, org, session } = useWorkspace()
  const action = useAction()
  const [deleting, setDeleting] = useState(false)
  const path = `/calls/${callId}`
  const call = useQuery({
    queryKey: ["call", callId], queryFn: () => api.get<Call & { items: Item[] }>(path),
    refetchInterval: (query) => active.includes(query.state.data?.status ?? "") || query.state.data?.expires_at ? 15000 : false,
  })
  const record = call.data
  const transcript = useInfiniteQuery({
    queryKey: ["transcript", callId, record?.expires_at],
    queryFn: ({ pageParam }) => api.get<Page<TranscriptEntry>>(query(`${path}/transcript`, { offset: pageParam })),
    initialPageParam: 0, getNextPageParam: (last) => last.nextOffset ?? undefined,
    enabled: Boolean(record?.expires_at && record.status !== "deleted"), gcTime: 0,
  })
  const canReview = org?.organization.id === record?.organization_id &&
    (record?.initiated_by === session.user.id || org?.role === "owner" || org?.role === "admin")
  const entries = transcript.data?.pages.flatMap((page) => page.items) ?? []
  const href = safeLink(record?.meet_url)
  return <>
    <Heading title="Call details" description={record ? date(record.created_at) : undefined}>
      <Link className="text-link" to="/calls">All calls</Link>
    </Heading>
    <QueryState query={call}>{record && <>
      <Section title="Import status" action={<Badge value={record.status} />}>
        {statusMessage[record.status] && <p>{statusMessage[record.status]}</p>}
        {href && <a className="text-link" href={href} rel="noreferrer" target="_blank">Open Google Meet</a>}
        {canReview && record.status === "partial" && <p><Button disabled={action.isPending} onClick={() => action.mutate(() => api.post(`${path}/process`, {}))}>Extract tasks from partial transcript</Button></p>}
        {canReview && record.status === "reconnect" && <p><Link className="text-link" to="/calls">Connect Google Meet</Link> <Button variant="outline" disabled={action.isPending} onClick={() => action.mutate(() => api.post(`${path}/reconnect`, {}))}>Resume import</Button></p>}
        {canReview && record.status === "failed" && <p><Button variant="outline" disabled={action.isPending} onClick={() => action.mutate(() => api.post(`${path}/retry`, {}))}>Retry extraction</Button></p>}
        <ErrorNote error={action.error} />
      </Section>
      {(record.status === "review" || record.items.length > 0) && <Section title="Task proposals and clarifications">
        {record.items.length ? record.items.map((item) => <CallItem key={item.id} item={item} path={path} canReview={canReview} />)
          : <Empty>No qualifying action items were found.</Empty>}
      </Section>}
      {record.expires_at && record.status !== "deleted" && <Section title="Transcript" action={canReview &&
        <Button variant="outline" onClick={() => setDeleting(!deleting)}>Delete transcript</Button>}>
        <p className="muted">Available until {date(record.expires_at)}.</p>
        {deleting && <div className="notice">Delete the full transcript and unpublished drafts? Published task citations will stay.
          <Button disabled={action.isPending} onClick={() => action.mutate(() => api.remove(`${path}/transcript`), { onSuccess: () => setDeleting(false) })}>Confirm deletion</Button>
          <Button variant="ghost" onClick={() => setDeleting(false)}>Cancel</Button>
        </div>}
        <QueryState query={transcript}>
          {entries.map((entry) => <article className="evidence" key={entry.segment}>
            <strong>{entry.speaker ?? "Unknown speaker"}</strong> <time className="muted" dateTime={entry.start_at}>{date(entry.start_at)}</time><p>{entry.body}</p>
          </article>)}
          {transcript.hasNextPage && <Button variant="outline" disabled={transcript.isFetchingNextPage}
            onClick={() => { void transcript.fetchNextPage() }}>More transcript</Button>}
        </QueryState>
      </Section>}
    </>}</QueryState>
  </>
}

function CallItem({ item, path, canReview }: { item: Item; path: string; canReview: boolean }) {
  const { api, members } = useWorkspace()
  return <article className="evidence">
    {item.task_id ? <Link className="row-link" to={`/tasks/${item.task_id}`}>{item.title}</Link> : <strong>{item.title}</strong>}
    {item.evidence.map((quote, index) => <blockquote className="quote" key={`${quote.eventId}-${index}`}>
      <p>{quote.quote}</p><small>{quote.author ?? "Unknown speaker"} · {date(quote.occurredAt)}</small>
    </blockquote>)}
    {item.question && <p>{item.question}</p>}
    {item.question && canReview && <Form submit={(data) => api.post(`${path}/items/${item.id}/clarify`, {
      assignedUserId: value(data, "assignee") || null,
      ...(!item.task_id && { task: { title: value(data, "title"), description: value(data, "description"), acceptanceCriteria: value(data, "criteria") } }),
    })}>
      {!item.task_id && <>
        <Field label="Task title"><Input name="title" defaultValue={item.title} maxLength={200} required /></Field>
        <Field label="Deliverable"><Textarea name="description" required /></Field>
        <Field label="Acceptance criteria"><Textarea name="criteria" required /></Field>
      </>}
      <Field label="Assignee"><Select name="assignee" defaultValue={item.suggested_user_id ?? ""}>
        <option value="">Unassigned</option>{members.map(({ user_id }) => <option key={user_id} value={user_id}>{memberName(members, user_id)}</option>)}
      </Select></Field>
      <Button type="submit">{item.task_id ? "Resolve ownership" : "Propose clarified task"}</Button>
    </Form>}
  </article>
}
