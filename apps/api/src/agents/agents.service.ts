import { ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common"
import type { z } from "zod"
import type { Principal } from "../auth/auth.guard"
import { checkData, isManager } from "../data-errors"
import { OrganizationsService } from "../organizations/organizations.service"
import { ProjectsService } from "../projects/projects.service"
import { id, parse } from "../validation"
import { createAgent, listAgents, updateAgent } from "./agents.schemas"

const columns = "id,organization_id,project_id,owner_user_id,name,description,model_provider,model,instructions,allowed_capabilities,status,created_at,updated_at"

type AgentFields = z.output<typeof updateAgent>

interface Agent {
  id: string
  organization_id: string
  project_id: string
  owner_user_id: string
  name: string
  description: string
  model_provider: string
  model: string
  instructions: string
  allowed_capabilities: NonNullable<AgentFields["allowedCapabilities"]>
  status: NonNullable<AgentFields["status"]>
  created_at: string
  updated_at: string
}

function toRow({ modelProvider, allowedCapabilities, ...fields }: AgentFields) {
  return {
    ...fields,
    ...(modelProvider !== undefined ? { model_provider: modelProvider } : {}),
    ...(allowedCapabilities !== undefined ? { allowed_capabilities: allowedCapabilities } : {}),
  }
}

@Injectable()
export class AgentsService {
  constructor(
    @Inject(OrganizationsService) private readonly organizations: OrganizationsService,
    @Inject(ProjectsService) private readonly projects: ProjectsService,
  ) {}

  async create(principal: Principal, input: unknown) {
    const { organizationId, projectId, ...fields } = parse(createAgent, input)
    await this.projects.requireProject(principal, organizationId, projectId)
    const { data, error } = await principal.db.from("agents").insert({
      organization_id: organizationId, project_id: projectId, ...toRow(fields),
    }).select(columns).single<Agent>()
    checkData(error)
    return data!
  }

  async list(principal: Principal, input: unknown) {
    const { organizationId, projectId, ownerUserId, status, limit, offset } = parse(listAgents, input)
    if (projectId) await this.projects.requireProject(principal, organizationId, projectId)
    else await this.organizations.requireMembership(principal, organizationId)
    let query = principal.db.from("agents").select(columns).eq("organization_id", organizationId)
    if (projectId) query = query.eq("project_id", projectId)
    if (ownerUserId) query = query.eq("owner_user_id", ownerUserId)
    if (status) query = query.eq("status", status)
    const { data, error } = await query.order("created_at", { ascending: false })
      .order("id", { ascending: false }).range(offset, offset + limit).returns<Agent[]>()
    checkData(error)
    return {
      items: data!.slice(0, limit),
      nextOffset: data!.length > limit && offset + limit <= 10000 ? offset + limit : null,
    }
  }

  async get(principal: Principal, agentId: string) {
    const { data, error } = await principal.db.from("agents").select(columns)
      .eq("id", parse(id, agentId)).maybeSingle<Agent>()
    checkData(error)
    if (!data) throw new NotFoundException("Agent not found")
    await this.projects.requireProject(principal, data.organization_id, data.project_id)
    return data
  }

  async update(principal: Principal, agentId: string, input: unknown) {
    const fields = parse(updateAgent, input)
    const agent = await this.get(principal, agentId)
    if (agent.owner_user_id !== principal.userId &&
      !isManager(await this.organizations.requireMembership(principal, agent.organization_id))) {
      throw new ForbiddenException("Only the agent owner or a manager can edit this configuration")
    }
    const { data, error } = await principal.db.from("agents").update(toRow(fields))
      .eq("id", agent.id).eq("organization_id", agent.organization_id).select(columns).maybeSingle<Agent>()
    checkData(error)
    if (!data) throw new ForbiddenException("Agent update was denied")
    return data
  }
}
