import { createHash, randomUUID } from "node:crypto"
import { ForbiddenException, Inject, Injectable } from "@nestjs/common"
import { waitUntil } from "@vercel/functions"
import { z } from "zod"
import { ContextService } from "../context/context.service"
import { checkData } from "../data-errors"
import { EXECUTION_RUNTIME, type ExecutionRuntime } from "../execution/execution.service"
import { LaunchRejected } from "../execution/providers/provider.interface"
import { createTask } from "../tasks/tasks.service"
import { parse, text } from "../validation"

const boundedOutput = (max: number) => text(4000).transform((value) => value.slice(0, max))
const finding = z.strictObject({
  kind: z.enum(["decision", "finding", "blocker", "action", "requirement", "knowledge"]),
  title: boundedOutput(160), summary: boundedOutput(1500), confidence: z.number().min(0).max(1),
  evidence: z.array(z.strictObject({ eventId: text(128), quote: text(1500) })).min(1).max(3),
  task: z.strictObject({ title: boundedOutput(160), description: boundedOutput(1000), acceptanceCriteria: boundedOutput(1000) }).nullish().transform((task) => task ?? undefined),
}).refine(({ kind, task }) => (kind === "action") === Boolean(task), "Action items require a task proposal")
const claimedEvents = z.array(z.object({ external_id: z.string(), body: z.string(), occurred_at: z.string() })).max(12)
const result = z.union([z.strictObject({ findings: z.array(z.unknown()).max(5) }), z.strictObject({ failed: z.literal(true) })])

function sourceQuote(body: string, quote: string) {
  if (body.includes(quote)) return quote.slice(0, 240)
  // Recover the original slice when the model reformats whitespace or casing.
  const words = quote.split(/\s+/).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
  const match = new RegExp(words.join("\\s+"), "iu").exec(body)?.[0]
  return match?.slice(0, 240)
}
const contextType = { decision: "decision", finding: "finding", blocker: "finding", action: "finding", requirement: "requirement", knowledge: "documentation" } as const
type Event = {
  organization_id: string; project_id: string; source: string; external_id: string; stream: string; body: string
  occurred_at: string; source_url: string; author: string | null; author_user_id: string | null; actor: string
}
type RelatedGraph = { id: string; graph: { nodes: { id: string; label: string }[] } }

@Injectable()
export class IntelligenceService {
  constructor(@Inject(EXECUTION_RUNTIME) private readonly runtime: ExecutionRuntime,
    @Inject(ContextService) private readonly context: ContextService) {}

  async schedule(projectId: string, delay = 0) {
    const work = async () => {
      if (delay && process.env.VERCEL === "1") await new Promise((resolve) => setTimeout(resolve, delay))
      await this.dispatch(projectId)
    }
    if (process.env.VERCEL === "1") {
      waitUntil(work().catch(() => console.error("Intelligence dispatch failed; events remain queued")))
    } else await work()
  }

  async drain() {
    const { data, error } = await this.runtime.database().rpc("ready_ingestion_projects")
    checkData(error)
    const projects = z.array(z.object({ project_id: z.uuid() })).max(8).parse(data)
    const outcomes = await Promise.allSettled(projects.map(({ project_id }) => this.dispatch(project_id)))
    const failed = outcomes.filter(({ status }) => status === "rejected").length
    if (failed) console.error("Scheduled intelligence dispatch failed for %d project(s)", failed)
    return { eligible: projects.length, failed }
  }

  async dispatch(projectId: string) {
    const db = this.runtime.database()
    const provider = this.runtime.provider(this.runtime.currentProvider())
    const runId = randomUUID()
    const credential = this.runtime.credentials.issue("ki1", { subject: runId, binding: projectId, expires: Date.now() + 420000 })
    const reserved = await db.rpc("reserve_ingestion", { project_key: projectId, job_key: runId })
    checkData(reserved.error)
    if (!reserved.data) return
    try {
      await provider.start({ runId, credential })
    } catch (error) {
      if (!(error instanceof LaunchRejected)) return
      const released = await db.rpc("finish_ingestion", { job_key: runId, findings: [], failed: true })
      checkData(released.error)
    }
  }

  async claim(runId: string, token: string | undefined) {
    this.verify(runId, token)
    const { data, error } = await this.runtime.database().rpc("claim_ingestion", { job_key: runId })
    checkData(error)
    return { messages: claimedEvents.parse(data ?? []).map(({ external_id, body, occurred_at }) => ({ eventId: external_id, body, occurredAt: occurred_at })) }
  }

  async finish(runId: string, token: string | undefined, input: unknown) {
    const { binding } = this.verify(runId, token)
    const outcome = parse(result, input)
    const db = this.runtime.database()
    const entries = []
    if ("findings" in outcome && outcome.findings.length) {
      const { data: events, error } = await db.from("ingestion_events").select("*").eq("batch_id", runId)
        .eq("project_id", binding).eq("status", "processing").returns<Event[]>()
      checkData(error)
      if (events?.length) {
        const candidates = outcome.findings.flatMap((raw) => {
          const parsed = finding.safeParse(raw)
          return parsed.success ? [parsed.data] : []
        })
        if (!candidates.length) {
          const validation = z.array(finding).max(5).safeParse(outcome.findings)
          if (!validation.success) console.warn("Slack extraction validation rejected fields", validation.error.issues.map(({ path, code }) => [
            path.filter((part) => typeof part === "number" || ["kind", "title", "summary", "confidence", "evidence", "eventId", "quote", "task", "description", "acceptanceCriteria"].includes(String(part))).join("."), code,
          ]))
          parse(z.array(finding).max(5), outcome.findings)
        }
        let grounded = false
        for (const item of candidates) {
          const evidence = item.evidence.flatMap(({ eventId, quote }) => {
            const event = events.find(({ external_id }) => external_id === eventId)
            const exact = event && sourceQuote(event.body, quote)
            return event && exact ? [{ event, quote: exact }] : []
          })
          if (!evidence.length) continue
          grounded = true
          if (item.confidence < 0.65) continue
          const first = evidence[0]!.event
          const scope = { organizationId: first.organization_id, projectId: first.project_id }
          const related = await this.related(first, item.title)
          const source = { intelligence: { kind: item.kind, confidence: item.confidence, contextIds: related.contextIds,
            evidence: evidence.map(({ event, quote }) => ({ source: event.source, eventId: event.external_id,
              url: event.source_url, occurredAt: event.occurred_at, author: event.author,
              authorUserId: event.author_user_id, quote })) }, ...(related.structural && { structural: related.structural }) }
          const { type, title, content } = this.context.prepare({
            ...scope, type: contextType[item.kind], title: item.title, content: item.summary, source,
          })
          const fingerprint = createHash("sha256").update(`${item.kind}:${title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "")}`).digest("hex")
          const task = item.task && parse(createTask, { ...scope, ...item.task })
          entries.push({ type, title, content, source, fingerprint, task, actor: first.actor })
        }
        if (!grounded) throw new ForbiddenException("Evidence must quote a message in this batch")
      }
    }
    const persisted = await db.rpc("finish_ingestion", { job_key: runId, findings: entries, failed: "failed" in outcome })
    checkData(persisted.error)
    if (persisted.data) {
      if (!("failed" in outcome)) await this.schedule(persisted.data)
      else if (process.env.VERCEL === "1") await this.schedule(persisted.data, 31000)
    }
    return { accepted: true }
  }

  private async related(event: Event, title: string): Promise<{ contextIds: string[]; structural?: { graphId: string; entityId: string } }> {
    const db = this.runtime.database()
    const keywords = title.match(/[A-Za-z][A-Za-z0-9_]{4,}/g)?.filter((term) => !["about", "implement", "review", "project"].includes(term.toLowerCase())).slice(0, 5) ?? []
    if (!keywords.length) return { contextIds: [] }
    const scope = { organization_id: event.organization_id, project_id: event.project_id }
    const [context, graph] = await Promise.all([
      db.from("context").select("id").match(scope).textSearch("search_document", keywords.join(" OR "), { config: "english", type: "websearch" })
        .order("created_at", { ascending: false }).limit(3),
      db.from("structural_graphs").select("id,graph").match(scope).order("generated_at", { ascending: false }).limit(1).maybeSingle<RelatedGraph>(),
    ])
    checkData(context.error)
    checkData(graph.error)
    const structural = graph.data && graph.data.graph.nodes.find(({ label }) =>
      keywords.some((keyword) => label.toLowerCase() === keyword.toLowerCase()))
    return { contextIds: context.data?.map(({ id }) => id) ?? [],
      ...(structural && { structural: { graphId: graph.data!.id, entityId: structural.id } }) }
  }

  private verify(runId: string, token: string | undefined) {
    const claims = this.runtime.credentials.verify("ki1", token)
    if (runId !== claims.subject) throw new ForbiddenException("Wrong intelligence job")
    return claims
  }
}
