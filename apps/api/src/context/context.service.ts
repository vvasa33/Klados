import { ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common"
import { z } from "zod"
import type { Principal } from "../auth/auth.guard"
import { checkData, isManager } from "../data-errors"
import { OrganizationsService } from "../organizations/organizations.service"
import { ProjectsService } from "../projects/projects.service"
import { id, page, parse, scope, text } from "../validation"

const contextType = z.enum(["decision", "finding", "requirement", "documentation", "feedback"])
const fields = {
  type: contextType,
  title: text(200),
  content: text(20000),
  source: z.record(z.string(), z.json())
    .refine((source) => Buffer.byteLength(JSON.stringify(source)) <= 16000, "Source metadata is too large"),
}
export const createContext = z.strictObject({ ...scope, ...fields, source: fields.source.optional() })
export const updateContext = z.strictObject(fields).partial().refine((value) => Object.keys(value).length > 0, "Provide an update")
export const listContext = z.strictObject({
  organizationId: id,
  projectId: id.optional(),
  type: contextType.optional(),
  authorUserId: id.optional(),
  source: z.enum(["github", "slack", "agent"]).optional(),
  q: text(200).optional(),
  ...page,
})

const columns = "id,organization_id,project_id,author_user_id,type,title,content,source,created_at,updated_at"

export interface ContextRecord {
  id: string
  organization_id: string
  project_id: string
  author_user_id: string
  type: z.output<typeof contextType>
  title: string
  content: string
  source: z.output<typeof fields.source>
  created_at: string
  updated_at: string
}

@Injectable()
export class ContextService {
  constructor(
    @Inject(OrganizationsService) private readonly organizations: OrganizationsService,
    @Inject(ProjectsService) private readonly projects: ProjectsService,
  ) {}

  prepare(input: unknown) {
    return parse(createContext, input)
  }

  async create(principal: Principal, input: unknown) {
    const { organizationId, projectId, ...fields } = this.prepare(input)
    await this.projects.requireProject(principal, organizationId, projectId)
    const { data, error } = await principal.db.from("context").insert({
      organization_id: organizationId, project_id: projectId, ...fields,
    }).select(columns).single<ContextRecord>()
    checkData(error)
    return data!
  }

  async list(principal: Principal, input: unknown) {
    const { organizationId, projectId, type, authorUserId, source, q, limit, offset } = parse(listContext, input)
    if (projectId) await this.projects.requireProject(principal, organizationId, projectId)
    else await this.organizations.requireMembership(principal, organizationId)

    let query = principal.db.from("context").select(columns).eq("organization_id", organizationId)
    if (projectId) query = query.eq("project_id", projectId)
    if (type) query = query.eq("type", type)
    if (authorUserId) query = query.eq("author_user_id", authorUserId)
    if (source === "github") query = query.not("source->github", "is", null)
    if (source === "slack") query = query.contains("source", { intelligence: { evidence: [{ source: "slack" }] } })
    if (source === "agent") query = query.contains("source", { system: "klados-runner" })
    if (q) query = query.textSearch("search_document", q, { config: "english", type: "websearch" })
    const { data, error } = await query.order("created_at", { ascending: false })
      .order("id", { ascending: false }).range(offset, offset + limit).returns<ContextRecord[]>()
    checkData(error)
    return {
      items: data!.slice(0, limit),
      nextOffset: data!.length > limit && offset + limit <= 10000 ? offset + limit : null,
    }
  }

  async get(principal: Principal, contextId: string, project?: { organizationId: string; projectId: string }): Promise<ContextRecord> {
    let query = principal.db.from("context").select(columns).eq("id", parse(id, contextId))
    if (project) query = query.eq("organization_id", project.organizationId).eq("project_id", project.projectId)
    const { data, error } = await query.maybeSingle<ContextRecord>()
    checkData(error)
    if (!data) throw new NotFoundException("Context not found")
    await this.projects.requireProject(principal, data.organization_id, data.project_id)
    return data
  }

  async related(principal: Principal, contextId: string) {
    const record = await this.get(principal, contextId)
    const scope = { organizationId: record.organization_id, projectId: record.project_id }
    const { data, error } = await principal.db.from("task_context").select("task_id")
      .eq("organization_id", scope.organizationId).eq("project_id", scope.projectId)
      .eq("context_id", record.id).order("task_id").limit(5)
    checkData(error)
    const tasks = await Promise.all((data ?? []).map(async ({ task_id }) => {
      const found = await principal.db.from("tasks").select("id,title,status").eq("id", task_id)
        .eq("organization_id", scope.organizationId).eq("project_id", scope.projectId).maybeSingle()
      checkData(found.error)
      return found.data
    }))
    const terms = record.title.match(/[\p{L}\p{N}_]{4,}/gu)?.slice(0, 4) ?? []
    const related = terms.length ? await this.list(principal, { ...scope, q: terms.join(" OR "), limit: "6" }) : { items: [] }
    return { tasks: tasks.filter(Boolean), context: related.items.filter(({ id }) => id !== record.id).slice(0, 5).map(({ id, title }) => ({ id, title })) }
  }

  async update(principal: Principal, contextId: string, input: unknown) {
    const fields = parse(updateContext, input)
    const record = await this.get(principal, contextId)
    if (record.author_user_id !== principal.userId &&
      !isManager(await this.organizations.requireMembership(principal, record.organization_id))) {
      throw new ForbiddenException("Only a context author or manager can edit this record")
    }
    const { data, error } = await principal.db.from("context").update(fields)
      .eq("id", record.id).eq("organization_id", record.organization_id)
      .select(columns).maybeSingle<ContextRecord>()
    checkData(error)
    if (!data) throw new ForbiddenException("Context update was denied")
    return data
  }
}
