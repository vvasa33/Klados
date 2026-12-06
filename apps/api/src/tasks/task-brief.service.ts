import { Inject, Injectable, NotFoundException } from "@nestjs/common"
import { z } from "zod"
import type { Principal } from "../auth/auth.guard"
import { ContextService, type ContextRecord } from "../context/context.service"
import { checkData } from "../data-errors"
import { StructuralService } from "../structural/structural.service"
import { id, parse, text } from "../validation"
import { TasksService } from "./tasks.service"

export const taskInbox = z.strictObject({ organizationId: id, projectId: id })
export const followup = z.strictObject({ taskId: id, title: text(200), evidence: text(2000), handoffUserId: id.optional() })

const references = z.object({
  structural: z.object({ graphId: id, entityId: text(300) }).optional(),
  intelligence: z.object({
    evidence: z.array(z.object({ url: z.string().max(1000), quote: z.string().max(240) })).max(3),
  }).optional(),
  run_id: id.optional(),
  agent_id: id.optional(),
  github: z.object({ url: z.string().max(1000), commit: z.string().max(100).optional() }).optional(),
})

@Injectable()
export class TaskBriefService {
  constructor(
    @Inject(TasksService) private readonly tasks: TasksService,
    @Inject(ContextService) private readonly context: ContextService,
    @Inject(StructuralService) private readonly structural: StructuralService,
  ) {}

  async assemble(principal: Principal, taskId: string) {
    const task = await this.tasks.get(principal, taskId)
    const scope = { organizationId: task.organization_id, projectId: task.project_id }
    const db = principal.db
    const terms = task.title.match(/[\p{L}\p{N}_]{4,}/gu)?.slice(0, 4) ?? []
    const [recommendation, dependencies, runs, recent, linked] = await Promise.all([
      db.from("task_coordination").select("task_id,rationale,suggested_user_id,source_run_id,source_task_id,execution_run_id,lease_until,result_by")
        .eq("task_id", task.id).maybeSingle(),
      db.from("task_dependencies").select("depends_on").eq("task_id", task.id).order("depends_on").limit(8).returns<{ depends_on: string }[]>(),
      db.from("agent_runs").select("id,status,result,agent_id,initiated_by,completed_at").eq("task_id", task.id)
        .order("created_at", { ascending: false }).limit(3),
      terms.length ? this.context.list(principal, { ...scope, q: terms.join(" OR "), limit: "4" }) : { items: [] },
      Promise.all(task.context.items.slice(0, 4).map((contextId) => this.context.get(principal, contextId, scope))),
    ])
    checkData(recommendation.error)
    checkData(dependencies.error)
    checkData(runs.error)
    const latestRunId = runs.data?.[0]?.id
    const findings = latestRunId ? await db.from("context").select("id,type,title,content,source,author_user_id")
      .eq("organization_id", scope.organizationId).eq("project_id", scope.projectId)
      .contains("source", { system: "klados-runner", run_id: latestRunId })
      .order("created_at", { ascending: false }).limit(2).returns<ContextRecord[]>() : { data: [], error: null }
    checkData(findings.error)
    const context = [...new Map([...linked, ...(findings.data ?? []), ...recent.items].map((item) => [item.id, item])).values()].slice(0, 8)
    const structural = await this.structure(principal, scope, context, terms)
    const blockers = await Promise.all((dependencies.data ?? []).map(async ({ depends_on }) => {
      const dependency = await this.tasks.get(principal, depends_on)
      return { id: dependency.id, title: dependency.title, status: dependency.status, result: dependency.result?.slice(0, 500) ?? null }
    }))
    return {
      task: { id: task.id, title: task.title, objective: task.description.slice(0, 2600), acceptanceCriteria: task.acceptance_criteria.slice(0, 1800),
        status: task.status, assignedUserId: task.assigned_user_id, result: task.result?.slice(0, 2000) ?? null },
      recommendation: recommendation.data, dependencies: blockers,
      context: context.map(({ id, type, title, content, source, author_user_id }) => ({
        id, type, title, excerpt: content.slice(0, 800), authorUserId: author_user_id,
        source: references.safeParse(source).data ?? null,
      })),
      structural,
      runs: runs.data?.map(({ result, ...run }) => ({ ...run, result: typeof result === "string" ? result.slice(0, 700) : null })) ?? [],
    }
  }

  async inbox(principal: Principal, input: unknown) {
    const scope = parse(taskInbox, input)
    const assigned = await this.tasks.list(principal, { ...scope, assignee: "me", status: "approved", limit: "5" })
    const { data, error } = await principal.db.from("task_coordination").select("task_id,rationale")
      .eq("organization_id", scope.organizationId).eq("project_id", scope.projectId)
      .eq("suggested_user_id", principal.userId).order("task_id").limit(10)
      .returns<{ task_id: string; rationale: string }[]>()
    checkData(error)
    const suggestions = await Promise.all((data ?? []).map(async ({ task_id, rationale }) => {
      const task = await this.tasks.get(principal, task_id)
      return { id: task.id, title: task.title, status: task.status, rationale }
    }))
    return { assigned: assigned.items.map(({ id, title, priority }) => ({ id, title, priority })),
      suggestions: suggestions.filter(({ status }) => status === "proposed").slice(0, 5), nextOffset: assigned.nextOffset }
  }

  async recommend(principal: Principal, input: unknown) {
    const { taskId, title, evidence, handoffUserId } = parse(followup, input)
    await this.tasks.get(principal, taskId)
    const { data, error } = await principal.db.rpc("propose_task_followup", {
      task_key: taskId, headline: title, evidence, handoff: handoffUserId ?? null,
    })
    checkData(error)
    return { taskId: data }
  }

  private async structure(principal: Principal, scope: { organizationId: string; projectId: string }, context: ContextRecord[], terms: string[]) {
    const { data, error } = await principal.db.from("structural_graphs").select("id,repository")
      .eq("organization_id", scope.organizationId).eq("project_id", scope.projectId)
      .order("generated_at", { ascending: false }).limit(1).maybeSingle<{ id: string; repository: string }>()
    checkData(error)
    const pinned = context.map(({ source }) => references.safeParse(source).data?.structural).find(Boolean)
    const graph = pinned ? await principal.db.from("structural_graphs").select("id,repository")
      .eq("id", pinned.graphId).eq("organization_id", scope.organizationId).eq("project_id", scope.projectId)
      .maybeSingle<{ id: string; repository: string }>() : { data, error: null }
    checkData(graph.error)
    if (!graph.data) return null
    const repository = graph.data.repository
    try {
      const match = pinned?.entityId ?? (terms[0] && (await this.structural.search(principal, { ...scope, repository, q: terms[0], limit: 1 })).items[0]?.id)
      return match ? await this.structural.entity(principal, { ...scope, repository, entityId: match, graphId: pinned?.graphId, limit: 4 }) : null
    } catch (error) {
      if (error instanceof NotFoundException) return null
      throw error
    }
  }
}
