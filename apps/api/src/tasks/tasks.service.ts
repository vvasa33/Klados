import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common"
import { z } from "zod"
import type { Principal } from "../auth/auth.guard"
import { ContextService } from "../context/context.service"
import { checkData, isManager } from "../data-errors"
import { OrganizationsService } from "../organizations/organizations.service"
import { ProjectsService } from "../projects/projects.service"
import { RunsService } from "../runs/runs.service"
import { id, page, parse, scope, text } from "../validation"

const status = z.enum(["proposed", "approved", "in_progress", "in_review", "completed", "dismissed"])
const priority = z.enum(["low", "medium", "high", "urgent"])
const details = { title: text(200), description: text(20000), acceptanceCriteria: text(10000), priority }
const createTask = z.strictObject({
  ...scope, ...details, priority: priority.default("medium"), assignedUserId: id.nullable().optional(),
})
const editTask = z.strictObject({ ...details, assignedUserId: id.nullable() }).partial()
  .refine((value) => Object.keys(value).length > 0, "Provide an update")
const listTasks = z.strictObject({
  organizationId: id, projectId: id.optional(), status: status.optional(),
  priority: priority.optional(), assignee: z.union([id, z.literal("me"), z.literal("unassigned")]).optional(), ...page,
})
const submitResult = z.strictObject({ result: text(20000) })
const addContext = z.strictObject({ contextId: id })

const columns = "id,organization_id,project_id,creator_user_id,assigned_user_id,title,description,acceptance_criteria,priority,status,result,created_at,updated_at"
const transitions = {
  approve: ["proposed", "approved"],
  dismiss: ["proposed", "dismissed"],
  start: ["approved", "in_progress"],
  result: ["in_progress", "in_review"],
  complete: ["in_review", "completed"],
} as const
export type TaskAction = keyof typeof transitions

interface Task {
  id: string
  organization_id: string
  project_id: string
  creator_user_id: string
  assigned_user_id: string | null
  title: string
  description: string
  acceptance_criteria: string
  priority: z.output<typeof priority>
  status: z.output<typeof status>
  result: string | null
  created_at: string
  updated_at: string
}

@Injectable()
export class TasksService {
  constructor(
    @Inject(OrganizationsService) private readonly organizations: OrganizationsService,
    @Inject(ProjectsService) private readonly projects: ProjectsService,
    @Inject(ContextService) private readonly context: ContextService,
    @Inject(RunsService) private readonly runs: RunsService,
  ) {}

  async approve(principal: Principal, taskId: string, input?: unknown) {
    const task = await this.find(principal, taskId)
    const links = await this.runs.repositoryLinkCount(principal, task)
    if (!links) return this.transition(principal, taskId, "approve")
    const body = z.strictObject({ budget: z.unknown() }).safeParse(input)
    if (!body.success || body.data.budget === undefined) {
      throw new BadRequestException("Executable tasks require a budget")
    }
    const approved = await this.transition(principal, taskId, "approve")
    try {
      const runId = await this.runs.launchApprovedTask(principal, approved, body.data.budget)
      const updated = await this.find(principal, taskId)
      return { ...updated, runId, run: { id: runId } }
    } catch (error) {
      if (error instanceof ConflictException) throw error
      throw error
    }
  }

  async cancel(principal: Principal, taskId: string) {
    const task = await this.find(principal, taskId)
    await this.runs.cancelActiveRun(principal, task)
    return this.find(principal, taskId)
  }

  async relaunch(principal: Principal, taskId: string) {
    const task = await this.find(principal, taskId)
    const runId = await this.runs.relaunch(principal, task)
    const updated = await this.find(principal, taskId)
    return { ...updated, runId, run: { id: runId } }
  }

  async create(principal: Principal, input: unknown) {
    const { organizationId, projectId, assignedUserId, acceptanceCriteria, ...fields } = parse(createTask, input)
    await this.projects.requireProject(principal, organizationId, projectId)
    const { data, error } = await principal.db.from("tasks").insert({
      organization_id: organizationId, project_id: projectId, assigned_user_id: assignedUserId ?? null,
      acceptance_criteria: acceptanceCriteria, ...fields,
    }).select(columns).single<Task>()
    checkData(error)
    return data!
  }

  async list(principal: Principal, input: unknown) {
    const { organizationId, projectId, status, priority, assignee, offset, limit } = parse(listTasks, input)
    if (projectId) await this.projects.requireProject(principal, organizationId, projectId)
    else await this.organizations.requireMembership(principal, organizationId)
    let query = principal.db.from("tasks").select(columns).eq("organization_id", organizationId)
    if (projectId) query = query.eq("project_id", projectId)
    if (status) query = query.eq("status", status)
    if (priority) query = query.eq("priority", priority)
    if (assignee === "unassigned") query = query.is("assigned_user_id", null)
    else if (assignee) query = query.eq("assigned_user_id", assignee === "me" ? principal.userId : assignee)
    const { data, error } = await query.order("created_at", { ascending: false })
      .order("id", { ascending: false }).range(offset, offset + limit).returns<Task[]>()
    checkData(error)
    return {
      items: data!.slice(0, limit),
      nextOffset: data!.length > limit && offset + limit <= 10000 ? offset + limit : null,
    }
  }

  async get(principal: Principal, taskId: string) {
    const task = await this.find(principal, taskId)
    return { ...task, context: await this.contextPage(principal, task, 0, 25) }
  }

  async listContext(principal: Principal, taskId: string, input: unknown) {
    const { offset, limit } = parse(z.strictObject(page), input)
    return this.contextPage(principal, await this.find(principal, taskId), offset, limit)
  }

  async update(principal: Principal, taskId: string, input: unknown) {
    const { assignedUserId, acceptanceCriteria, ...details } = parse(editTask, input)
    const task = await this.find(principal, taskId)
    await this.requireEditor(principal, task)
    if (task.status !== "proposed" &&
      (task.status !== "approved" || assignedUserId === undefined || Object.keys(details).length || acceptanceCriteria !== undefined)) {
      throw new ConflictException("Only assignment can change after approval and before work starts")
    }
    return this.write(principal, task, {
      ...details,
      ...(assignedUserId !== undefined ? { assigned_user_id: assignedUserId } : {}),
      ...(acceptanceCriteria !== undefined ? { acceptance_criteria: acceptanceCriteria } : {}),
    })
  }

  async transition(principal: Principal, taskId: string, action: TaskAction, input?: unknown) {
    const result = action === "result" ? parse(submitResult, input).result : undefined
    const task = await this.find(principal, taskId)
    const [from, to] = transitions[action]
    if (task.status !== from) throw new ConflictException("Invalid task transition")
    const assignee = task.assigned_user_id === principal.userId
    if (action === "start" || action === "result") {
      if (!assignee) throw new ForbiddenException("Only the assignee can perform work")
    } else if (action === "complete") {
      if (assignee) throw new ForbiddenException("Completion requires an independent reviewer")
      await this.requireEditor(principal, task)
    } else if (!assignee && !isManager(await this.organizations.requireMembership(principal, task.organization_id))) {
      throw new ForbiddenException("Only the assignee or a manager can decide a proposal")
    }
    return this.write(principal, task, { status: to, ...(result !== undefined ? { result } : {}) })
  }

  async link(principal: Principal, taskId: string, input: unknown) {
    const { contextId } = parse(addContext, input)
    const task = await this.find(principal, taskId)
    await this.requireEditor(principal, task)
    const record = await this.context.get(principal, contextId)
    if (task.organization_id !== record.organization_id || task.project_id !== record.project_id) {
      throw new BadRequestException("Context must belong to the task's project")
    }
    const { error } = await principal.db.from("task_context").insert({
      organization_id: task.organization_id, project_id: task.project_id, task_id: task.id, context_id: contextId,
    })
    checkData(error)
    return { taskId: task.id, contextId }
  }

  async unlink(principal: Principal, taskId: string, contextId: string) {
    const context = parse(id, contextId)
    const task = await this.find(principal, taskId)
    await this.requireEditor(principal, task)
    const { error } = await principal.db.from("task_context").delete()
      .eq("organization_id", task.organization_id).eq("project_id", task.project_id)
      .eq("task_id", task.id).eq("context_id", context)
    checkData(error)
  }

  private async find(principal: Principal, taskId: string): Promise<Task> {
    const { data, error } = await principal.db.from("tasks").select(columns)
      .eq("id", parse(id, taskId)).maybeSingle<Task>()
    checkData(error)
    if (!data) throw new NotFoundException("Task not found")
    await this.projects.requireProject(principal, data.organization_id, data.project_id)
    return data
  }

  private async requireEditor(principal: Principal, task: Task) {
    if (task.creator_user_id !== principal.userId &&
      !isManager(await this.organizations.requireMembership(principal, task.organization_id))) {
      throw new ForbiddenException("Only the task creator or a manager can perform this action")
    }
  }

  private async write(principal: Principal, task: Task, fields: Partial<Task>) {
    const { data, error } = await principal.db.from("tasks").update(fields)
      .eq("id", task.id).eq("organization_id", task.organization_id).eq("status", task.status)
      .select(columns).maybeSingle<Task>()
    checkData(error)
    if (!data) throw new ConflictException("Task changed or is no longer editable")
    return data
  }

  private async contextPage(principal: Principal, task: Task, offset: number, limit: number) {
    const { data, error } = await principal.db.from("task_context").select("context_id")
      .eq("organization_id", task.organization_id).eq("project_id", task.project_id).eq("task_id", task.id)
      .order("context_id").range(offset, offset + limit).returns<{ context_id: string }[]>()
    checkData(error)
    return {
      items: data!.slice(0, limit).map(({ context_id }) => context_id),
      nextOffset: data!.length > limit && offset + limit <= 10000 ? offset + limit : null,
    }
  }
}
