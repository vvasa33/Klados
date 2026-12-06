import {
  BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException,
} from "@nestjs/common"
import { z } from "zod"
import type { Principal } from "../auth/auth.guard"
import { checkData, isManager } from "../data-errors"
import { OrganizationsService } from "../organizations/organizations.service"
import { ProjectsService } from "../projects/projects.service"
import { id, parse, scope, text } from "../validation"

const createRepository = z.strictObject({
  ...scope,
  owner: text(100).regex(/^[A-Za-z0-9_.-]+$/),
  name: text(100).regex(/^[A-Za-z0-9_.-]+$/),
  defaultBranch: text(250).optional().default("main"),
})

const columns = "id,organization_id,project_id,provider,owner,name,default_branch,created_at"

@Injectable()
export class RepositoriesService {
  constructor(
    @Inject(OrganizationsService) private readonly organizations: OrganizationsService,
    @Inject(ProjectsService) private readonly projects: ProjectsService,
  ) {}

  async create(principal: Principal, input: unknown) {
    const { organizationId, projectId, owner, name, defaultBranch } = parse(createRepository, input)
    await this.requireManager(principal, organizationId)
    await this.projects.requireProject(principal, organizationId, projectId)
    const { data, error } = await principal.db.from("repositories").insert({
      organization_id: organizationId,
      project_id: projectId,
      provider: "github",
      owner,
      name,
      default_branch: defaultBranch,
    }).select(columns).single()
    checkData(error)
    return data!
  }

  async list(principal: Principal, organizationId: string, projectId: string) {
    await this.projects.requireProject(principal, organizationId, projectId)
    const { data, error } = await principal.db.from("repositories").select(columns)
      .eq("organization_id", organizationId).eq("project_id", projectId).order("created_at", { ascending: false })
    checkData(error)
    return data ?? []
  }

  async remove(principal: Principal, organizationId: string, projectId: string, repositoryId: string) {
    await this.requireManager(principal, organizationId)
    await this.projects.requireProject(principal, organizationId, projectId)
    const { error } = await principal.db.from("repositories").delete()
      .eq("organization_id", organizationId).eq("project_id", projectId).eq("id", parse(id, repositoryId))
    if (error?.code === "23503") throw new ConflictException("Repository is linked to an active task")
    checkData(error)
  }

  async linkTask(principal: Principal, taskId: string, input: unknown) {
    const { repositoryId } = parse(z.strictObject({ repositoryId: id }), input)
    const task = await this.findTask(principal, taskId)
    if (task.status !== "proposed") throw new ConflictException("Task changed or is no longer editable")
    await this.requireTaskEditor(principal, task)
    const { error } = await principal.db.from("task_repositories").insert({
      organization_id: task.organization_id,
      project_id: task.project_id,
      task_id: task.id,
      repository_id: repositoryId,
    })
    if (error?.code === "23503") {
      throw new BadRequestException("Referenced resource is outside the permitted scope or no longer exists")
    }
    checkData(error)
    return { taskId: task.id, repositoryId }
  }

  async unlinkTask(principal: Principal, taskId: string, repositoryId: string) {
    const task = await this.findTask(principal, taskId)
    if (task.status !== "proposed") throw new ConflictException("Task changed or is no longer editable")
    await this.requireTaskEditor(principal, task)
    const { error } = await principal.db.from("task_repositories").delete()
      .eq("organization_id", task.organization_id).eq("project_id", task.project_id)
      .eq("task_id", task.id).eq("repository_id", parse(id, repositoryId))
    checkData(error)
  }

  async listTaskRepositories(principal: Principal, taskId: string) {
    const task = await this.findTask(principal, taskId)
    const { data, error } = await principal.db.from("task_repositories").select("repository_id")
      .eq("organization_id", task.organization_id).eq("project_id", task.project_id).eq("task_id", task.id)
      .order("repository_id").returns<{ repository_id: string }[]>()
    checkData(error)
    return { items: (data ?? []).map(({ repository_id }) => repository_id) }
  }

  private async findTask(principal: Principal, taskId: string) {
    const { data, error } = await principal.db.from("tasks").select(
      "id,organization_id,project_id,creator_user_id,status",
    ).eq("id", parse(id, taskId)).maybeSingle<{
      id: string; organization_id: string; project_id: string; creator_user_id: string; status: string
    }>()
    checkData(error)
    if (!data) throw new NotFoundException("Task not found")
    await this.projects.requireProject(principal, data.organization_id, data.project_id)
    return data
  }

  private async requireManager(principal: Principal, organizationId: string) {
    if (!isManager(await this.organizations.requireMembership(principal, organizationId))) {
      throw new ForbiddenException("Only an organization manager can perform this action")
    }
  }

  private async requireTaskEditor(
    principal: Principal,
    task: { organization_id: string; creator_user_id: string },
  ) {
    if (task.creator_user_id !== principal.userId &&
      !isManager(await this.organizations.requireMembership(principal, task.organization_id))) {
      throw new ForbiddenException("Only the task creator or a manager can perform this action")
    }
  }
}