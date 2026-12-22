import { randomBytes, randomUUID } from "node:crypto"
import {
  BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, ServiceUnavailableException,
} from "@nestjs/common"
import { z } from "zod"
import type { Principal } from "../auth/auth.guard"
import { checkData } from "../data-errors"
import { ProjectsService } from "../projects/projects.service"
import { createTask } from "../tasks/tasks.service"
import { id, page, parse, scope, text } from "../validation"
import { EXECUTION_RUNTIME, type ExecutionRuntime } from "../execution/execution.service"
import { LaunchRejected } from "../execution/providers/provider.interface"
import { conferenceName, digest, MeetClient, MeetHttpError, meetConfig, meetLink } from "./meet.client"

const callScope = z.strictObject(scope)
const callList = z.strictObject({ ...scope, ...page })
const registration = z.strictObject({ ...scope, meetUrl: text(500), consent: z.literal(true) })
const oauthResponse = z.object({ state: text(200), code: text(2048).optional(), error: text(200).optional() })
const entryPage = z.strictObject({ offset: page.offset, limit: page.limit.default(100) })
const resolution = z.strictObject({
  assignedUserId: id.nullable(), task: z.strictObject({ title: text(200), description: text(20000), acceptanceCriteria: text(10000) }).optional(),
})
const evidence = z.strictObject({ segment: text(500), quote: text(240) })
const item = z.strictObject({
  title: text(200), description: text(2000).nullable(), acceptanceCriteria: text(1000).nullable(),
  question: text(500).nullable(), owner: z.string().trim().min(1).max(120).nullable(),
  routing: z.enum(["named", "speaker", "inferred", "unknown"]), priorTaskId: id.nullable().optional(),
  evidence: z.array(evidence).min(1).max(3),
}).refine(({ description, acceptanceCriteria, question }) =>
  description ? Boolean(acceptanceCriteria) : !acceptanceCriteria && Boolean(question))
const extraction = z.union([z.strictObject({ failed: z.literal(true) }), z.strictObject({ items: z.array(item).max(25) })])
const event = z.object({
  subscription: z.string(),
  message: z.object({ data: z.string().max(8192), attributes: z.record(z.string(), z.string()) }),
})
const eventPayload = z.object({ transcript: z.object({ name: z.string().max(500) }) })
const summaryColumns = "id,organization_id,project_id,initiated_by,status,meet_url,created_at,expires_at"
const transcriptColumns = "segment,speaker,start_at,end_at,body"

type Connection = { refresh_token: string; google_user: string; user_id: string }
type Call = {
  id: string; organization_id: string; project_id: string; initiated_by: string; status: string
  conference: string; space: string; meet_url: string; created_at: string; import_until: string; expires_at: string | null
  subscription_operation: string | null; run_id: string | null; run_until: string | null; execution_id: string | null
}
type Segment = {
  segment: string; speaker: string | null; speaker_user_id: string | null; start_at: string; end_at: string; body: string
}
type Member = { user_id: string; display_name: string | null }
type PriorTask = { id: string; title: string; assigned_user_id: string | null }
const normal = (name: string) => name.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ")
const nameWords = (name: string) => normal(name.replace(/[^\p{L}\p{N}\s]/gu, " "))

@Injectable()
export class CallsService {
  constructor(@Inject(EXECUTION_RUNTIME) private readonly runtime: ExecutionRuntime,
    @Inject(ProjectsService) private readonly projects: ProjectsService,
    @Inject(MeetClient) private readonly meet: MeetClient) {}

  async list(principal: Principal, input: unknown) {
    const { organizationId, projectId, offset, limit } = parse(callList, input)
    await this.projects.requireProject(principal, organizationId, projectId)
    const { data, error } = await principal.db.from("meet_calls").select(summaryColumns)
      .eq("organization_id", organizationId).eq("project_id", projectId).order("created_at", { ascending: false })
      .order("id").range(offset, offset + limit)
    checkData(error)
    const items = data ?? []
    return { items: items.slice(0, limit), nextOffset: items.length > limit ? offset + limit : null,
      enabled: process.env.MEET_PILOT_PROJECT_ID === projectId }
  }

  async read(principal: Principal, key: string) {
    const { data, error } = await principal.db.from("meet_calls").select(summaryColumns)
      .eq("id", parse(id, key)).maybeSingle()
    checkData(error)
    if (!data) throw new NotFoundException("Call not found")
    const items = await principal.db.from("meet_call_items").select("id,task_id,title,question,suggested_user_id,evidence")
      .eq("call_id", key).order("title").order("id")
    checkData(items.error)
    return { ...data, items: items.data ?? [] }
  }

  async transcript(principal: Principal, key: string, input: unknown) {
    const { offset, limit } = parse(entryPage, input)
    await this.read(principal, key)
    const { data, error } = await principal.db.from("meet_transcript_entries").select(transcriptColumns)
      .eq("call_id", key).order("start_at").order("segment").range(offset, offset + limit)
    checkData(error)
    const items = data ?? []
    return { items: items.slice(0, limit), nextOffset: items.length > limit ? offset + limit : null }
  }

  async authorize(principal: Principal, input: unknown) {
    const { organizationId, projectId } = parse(callScope, input)
    await this.projects.requireProject(principal, organizationId, projectId)
    this.requirePilot(projectId)
    const state = randomBytes(32).toString("base64url")
    const verifier = randomBytes(32).toString("base64url")
    const url = this.meet.authorize(state, verifier)
    const { error } = await this.runtime.database().from("meet_oauth_states").insert({
      digest: digest(state), organization_id: organizationId, user_id: principal.userId, verifier,
      expires_at: new Date(Date.now() + 600000).toISOString(),
    })
    checkData(error)
    return { url }
  }

  async connect(principal: Principal, input: unknown) {
    const { state, code, error: oauthError } = parse(oauthResponse, input)
    const db = this.runtime.database()
    const { data, error } = await db.from("meet_oauth_states").delete().eq("digest", digest(state)).eq("user_id", principal.userId)
      .gt("expires_at", new Date().toISOString()).select("organization_id,user_id,verifier")
      .maybeSingle<{ organization_id: string; user_id: string; verifier: string }>()
    checkData(error)
    if (!data) throw new ForbiddenException("Google authorization is invalid or expired")
    if (oauthError || !code) return { result: "cancelled" }
    let account: Awaited<ReturnType<MeetClient["exchange"]>>
    try {
      account = await this.meet.exchange(code, data.verifier)
    } catch {
      throw new ConflictException("Could not connect that Google account. Use an account from the pilot workspace.")
    }
    const result = await db.from("meet_connections").upsert({
      organization_id: data.organization_id, user_id: data.user_id,
      google_user: account.googleUser, refresh_token: account.encrypted,
    }, { onConflict: "organization_id,user_id" })
    checkData(result.error)
    return { result: "connected" }
  }

  async register(principal: Principal, input: unknown) {
    const { organizationId, projectId, meetUrl } = parse(registration, input)
    await this.projects.requireProject(principal, organizationId, projectId)
    this.requirePilot(projectId)
    const { url, code } = meetLink(meetUrl)
    const connection = await this.connection(organizationId, principal.userId)
    if (!connection) throw new ConflictException("Connect Google Meet before registering a call")
    let access: string
    let active: Awaited<ReturnType<MeetClient["activeConference"]>>
    try {
      access = await this.meet.refresh(connection.refresh_token)
      active = await this.meet.activeConference(access, code)
    } catch (error) {
      if (error instanceof BadRequestException) throw error
      if (error instanceof MeetHttpError && [400, 401, 403, 404].includes(error.status)) {
        throw new ConflictException("Google could not access the active call. Check the link, your Meet account, or reconnect.")
      }
      throw new ServiceUnavailableException("Google Meet is unavailable")
    }
    const db = this.runtime.database()
    const { data, error } = await db.rpc("register_meet_call", {
      org: organizationId, project: projectId, actor: principal.userId, conference_key: active.conference,
      space_key: active.space, link: url,
    })
    checkData(error)
    // The periodic reconciler is authoritative if the subscription is rejected or delayed.
    const registered = await db.from("meet_calls").select("initiated_by,subscription_operation")
      .eq("id", data).single<Pick<Call, "initiated_by" | "subscription_operation">>()
    checkData(registered.error)
    let operation: string | undefined
    try {
      if (registered.data?.initiated_by === principal.userId && !registered.data.subscription_operation) {
        operation = await this.meet.subscribe(access, active.space)
      }
    } catch {
      console.warn("Meet event subscription unavailable; scheduled import remains active")
    }
    if (operation) {
      const result = await db.from("meet_calls").update({ subscription_operation: operation })
        .eq("id", data).eq("initiated_by", principal.userId).is("subscription_operation", null)
      checkData(result.error)
    }
    return { id: parse(id, data) }
  }

  async review(principal: Principal, key: string, action: "delete" | "process" | "reconnect" | "retry") {
    await this.read(principal, key)
    const { error } = await principal.db.rpc("review_meet_call", { call_key: key, action })
    checkData(error)
    return { accepted: true }
  }

  async clarify(principal: Principal, key: string, itemId: string, input: unknown) {
    const { task, assignedUserId } = parse(resolution, input)
    const call = await this.read(principal, key)
    const keyToResolve = parse(id, itemId)
    const entry = call.items.find(({ id }) => id === keyToResolve)
    if (!entry) throw new NotFoundException("Clarification not found")
    if (!entry.task_id && !task) throw new BadRequestException("Enter the task details")
    if (task) parse(createTask, { ...task, organizationId: call.organization_id, projectId: call.project_id, assignedUserId })
    const { data, error } = await principal.db.rpc("clarify_meet_item", {
      call_key: key, item_key: itemId, assignee: assignedUserId, task_title: task?.title ?? null,
      task_description: task?.description ?? null, criteria: task?.acceptanceCriteria ?? null,
    })
    checkData(error)
    return { taskId: data }
  }

  async receive(token: string | undefined, input: unknown) {
    await this.meet.assertIngress(token, meetConfig("MEET_EVENT_AUDIENCE"), meetConfig("MEET_INGRESS_SERVICE_ACCOUNT"))
    const envelope = parse(event, input)
    if (envelope.subscription !== meetConfig("MEET_PUSH_SUBSCRIPTION")) throw new ForbiddenException("Unexpected Meet subscription")
    const attributes = envelope.message.attributes
    if (attributes["ce-type"] !== "google.workspace.meet.transcript.v2.fileGenerated") return { accepted: true }
    const delivery = parse(text(1000), attributes["ce-id"])
    let body: unknown
    try { body = JSON.parse(Buffer.from(envelope.message.data, "base64").toString()) } catch {
      throw new BadRequestException("Invalid Meet event")
    }
    const name = parse(eventPayload, body).transcript.name
    const conference = parse(conferenceName, name.split("/").slice(0, 2).join("/"))
    const { error } = await this.runtime.database().rpc("record_meet_event", { delivery, conference_key: conference })
    checkData(error)
    return { accepted: true }
  }

  async reconcile(token: string | undefined) {
    await this.meet.assertIngress(token, meetConfig("MEET_SCHEDULER_AUDIENCE"), meetConfig("MEET_INGRESS_SERVICE_ACCOUNT"))
    const db = this.runtime.database()
    checkData((await db.rpc("expire_meet_data")).error)
    const { data, error } = await db.rpc("reserve_meet_poll")
    checkData(error)
    const results = await Promise.allSettled(((data ?? []) as Call[]).map((call) => this.advance(call)))
    const failures = results.filter(({ status }) => status === "rejected").length
    if (failures) console.warn(`Meet reconciliation encountered ${failures} recoverable failures`)
    return { processed: results.length, failures }
  }

  async claim(job: string, token: string | undefined) {
    const callKey = this.verify(job, token)
    const db = this.runtime.database()
    const { data, error } = await db.from("meet_calls").update({ claimed_at: new Date().toISOString() })
      .eq("id", callKey).eq("run_id", job).eq("status", "extracting").is("claimed_at", null)
      .gt("expires_at", new Date().toISOString()).select("*").maybeSingle<Call>()
    checkData(error)
    if (!data) return { segments: [], members: [], history: [] }
    const [segments, members, history] = await Promise.all([
      this.segments(callKey), this.members(data.organization_id),
      this.history(data),
    ])
    return { segments, members, history }
  }

  async finish(job: string, token: string | undefined, input: unknown) {
    const callKey = this.verify(job, token)
    const outcome = parse(extraction, input)
    const db = this.runtime.database()
    const { data: call, error } = await db.from("meet_calls").select("*").eq("id", callKey)
      .eq("run_id", job).eq("status", "extracting").maybeSingle<Call>()
    checkData(error)
    if (!call) return { accepted: true }
    const items = []
    if ("items" in outcome) {
      const [segments, members, history] = await Promise.all([
        this.segments(callKey), this.members(call.organization_id), this.history(call),
      ])
      const bySegment = new Map(segments.map((line) => [line.segment, line]))
      for (const candidate of outcome.items) {
        const quotes = candidate.evidence.map(({ segment, quote }) => {
          const line = bySegment.get(segment)
          if (!line?.body.includes(quote)) throw new ForbiddenException("Call evidence must quote the source transcript")
          return { line, citation: { eventId: segment, source: "meet", quote, occurredAt: line.start_at,
            url: call.meet_url, author: line.speaker } }
        })
        const match = candidate.owner ? members.filter(({ display_name }) => display_name && normal(display_name) === normal(candidate.owner!)) : []
        const member = match.length === 1 ? match[0] : undefined
        const named = member && candidate.routing === "named" && quotes.some(({ citation }) =>
          ` ${nameWords(citation.quote)} `.includes(` ${nameWords(member.display_name!)} `))
        const speakers = new Set(quotes.map(({ line }) => line.speaker_user_id).filter(Boolean))
        const speaker = candidate.routing === "speaker" && speakers.size === 1 &&
          quotes.some(({ line, citation }) => line.speaker_user_id && /\b(?:I|I'll|I’ll)\b/i.test(citation.quote))
          ? members.find(({ user_id }) => speakers.has(user_id)) : undefined
        const assignedUserId = named ? member.user_id : speaker?.user_id
        const related = member && candidate.routing === "inferred" && history.find(({ id, assigned_user_id }) =>
          id === candidate.priorTaskId && assigned_user_id === member.user_id)
        const suggestedUserId = !assignedUserId && related ? member.user_id : undefined
        const question = candidate.description === null ? candidate.question : assignedUserId ? null : related
          ? `Should ${member.display_name} own this task? They completed “${related.title}”.` : "Who should own this task?"
        if (candidate.description) parse(createTask, { organizationId: call.organization_id, projectId: call.project_id,
          title: candidate.title, description: candidate.description, acceptanceCriteria: candidate.acceptanceCriteria, assignedUserId })
        items.push({
          title: candidate.title, description: candidate.description, acceptanceCriteria: candidate.acceptanceCriteria, question,
          assignedUserId, suggestedUserId,
          evidence: quotes.map(({ citation }) => citation), fingerprint: digest(normal(candidate.title).replace(/[^\p{L}\p{N}]/gu, "")),
        })
      }
    }
    const result = await db.rpc("finish_meet_extraction", {
      call_key: callKey, job_key: job, items, failed: "failed" in outcome,
    })
    checkData(result.error)
    return { accepted: true }
  }

  private verify(job: string, token: string | undefined) {
    const claims = this.runtime.credentials.verify("kc1", token)
    if (parse(id, job) !== claims.subject) throw new ForbiddenException("Credential is scoped to a different extraction")
    return parse(id, claims.binding)
  }

  private async advance(call: Call) {
    if (call.status === "ready") return this.launch(call)
    if (call.status === "extracting") return this.recover(call)
    const db = this.runtime.database()
    const connection = await this.connection(call.organization_id, call.initiated_by)
    const finalAttempt = Date.parse(call.import_until) <= Date.now()
    if (!connection) return this.status(call, finalAttempt ? "unavailable" : "reconnect")
    try {
      const access = await this.meet.refresh(connection.refresh_token)
      const result = await this.meet.transcript(access, call.conference, finalAttempt)
      if (!result) return finalAttempt ? this.status(call, "unavailable") : undefined
      const links = await db.from("meet_connections").select("user_id,google_user").eq("organization_id", call.organization_id)
      checkData(links.error)
      const people = new Map((links.data ?? []).map(({ google_user, user_id }) => [google_user as string, user_id as string]))
      const store = await db.rpc("store_meet_transcript", {
        call_key: call.id, incomplete: result.incomplete,
        entries: result.entries.map(({ googleUser, ...line }) => ({
          ...line, speaker_user_id: googleUser ? people.get(googleUser) ?? null : null,
        })),
      })
      checkData(store.error)
    } catch (error) {
      if (error instanceof MeetHttpError && [400, 401, 403].includes(error.status)) return this.status(call, finalAttempt ? "unavailable" : "reconnect")
      if (finalAttempt && error instanceof MeetHttpError && error.status === 404) return this.status(call, "unavailable")
      throw error
    }
  }

  private async launch(call: Call) {
    const db = this.runtime.database()
    const provider = this.runtime.provider(this.runtime.currentProvider())
    const runId = randomUUID()
    const expires = Date.now() + 420000
    const credential = this.runtime.credentials.issue("kc1", { subject: runId, binding: call.id, expires })
    const { data, error } = await db.from("meet_calls").update({
      status: "extracting", run_id: runId, run_until: new Date(expires).toISOString(), execution_id: null, claimed_at: null,
    }).eq("id", call.id).eq("status", "ready").gt("expires_at", new Date().toISOString()).select("id").maybeSingle()
    checkData(error)
    if (!data) return
    try {
      const { executionId } = await provider.start({ runId, credential })
      if (executionId) {
        const acknowledgement = await db.from("meet_calls").update({ execution_id: executionId }).eq("id", call.id).eq("run_id", runId)
        checkData(acknowledgement.error)
      }
    } catch (error) {
      if (error instanceof LaunchRejected) await this.status({ ...call, status: "extracting", run_id: runId }, "failed")
      else throw error
    }
  }

  private async recover(call: Call) {
    if (!call.run_id || !call.run_until || Date.parse(call.run_until) > Date.now()) return
    const provider = this.runtime.provider(this.runtime.currentProvider())
    const handle = await provider.status(call.run_id, call.execution_id ?? undefined)
    if (handle?.state === "queued" || handle?.state === "running") return
    // Once the lease expires, a late execution cannot authenticate. Never relaunch it automatically.
    await this.status(call, "failed")
  }

  private async status(call: Call, status: string) {
    let update = this.runtime.database().from("meet_calls").update({ status }).eq("id", call.id).eq("status", call.status)
    if (call.run_id) update = update.eq("run_id", call.run_id)
    checkData((await update).error)
  }

  private async connection(organization: string, employee: string) {
    const { data, error } = await this.runtime.database().from("meet_connections")
      .select("refresh_token,google_user,user_id").eq("organization_id", organization).eq("user_id", employee).maybeSingle<Connection>()
    checkData(error)
    return data
  }

  private async members(organization: string): Promise<Member[]> {
    const { data, error } = await this.runtime.database().rpc("meet_eligible_members", { org: organization })
    checkData(error)
    return (data ?? []) as Member[]
  }

  private async history(call: Call) {
    const { data, error } = await this.runtime.database().from("tasks").select("id,title,assigned_user_id")
      .eq("organization_id", call.organization_id).eq("project_id", call.project_id).eq("status", "completed")
      .order("updated_at", { ascending: false }).order("id").limit(40).returns<PriorTask[]>()
    checkData(error)
    return data ?? []
  }

  private async segments(callKey: string) {
    const db = this.runtime.database()
    const output: Segment[] = []
    for (let offset = 0; offset < 12000; offset += 500) {
      const { data, error } = await db.from("meet_transcript_entries").select(`${transcriptColumns},speaker_user_id`)
        .eq("call_id", callKey).order("start_at").order("segment").range(offset, offset + 499).returns<Segment[]>()
      checkData(error)
      output.push(...(data ?? []))
      if (!data || data.length < 500) return output
    }
    throw new ConflictException("Transcript exceeds the pilot extraction limit")
  }

  private requirePilot(projectId: string) {
    if (process.env.MEET_PILOT_PROJECT_ID !== projectId) throw new NotFoundException("Google Meet is unavailable for this project")
  }
}
