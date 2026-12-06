import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common"
import type { Project } from "@klados/shared"
import type { Principal } from "../auth/auth.guard"
import { checkData, isManager } from "../data-errors"
import { OrganizationsService } from "../organizations/organizations.service"

@Injectable()
export class ProjectsService {
  constructor(@Inject(OrganizationsService) private readonly organizations: OrganizationsService) {}

  async requireProject(principal: Principal, organizationId: string, projectId: string) {
    const role = await this.organizations.requireMembership(principal, organizationId)
    const { data, error } = await principal.db.from("projects").select("id")
      .eq("organization_id", organizationId).eq("id", projectId).maybeSingle<{ id: string }>()
    if (error) throw new ServiceUnavailableException("Projects are unavailable")
    if (!data) throw new NotFoundException("Project not found")
    return role
  }

  async update(principal: Principal, organizationId: string, projectId: string, changes: Pick<Project, "name" | "slug">) {
    if (!isManager(await this.requireProject(principal, organizationId, projectId))) {
      throw new ForbiddenException("Only an organization manager can edit projects")
    }
    const { data, error } = await principal.db.from("projects").update(changes)
      .eq("organization_id", organizationId).eq("id", projectId).select("id,organization_id,name,slug").maybeSingle<Project>()
    if (error?.code === "23505") throw new ConflictException("That project slug is already in use")
    checkData(error)
    if (!data) throw new NotFoundException("Project not found")
    return data
  }

  async remove(principal: Principal, organizationId: string, projectId: string) {
    if (!isManager(await this.requireProject(principal, organizationId, projectId))) {
      throw new ForbiddenException("Only an organization manager can delete projects")
    }
    const { data, error } = await principal.db.from("projects").delete()
      .eq("organization_id", organizationId).eq("id", projectId).select("id").maybeSingle()
    if (error?.code === "23503") throw new ConflictException("This project still has linked data and cannot be deleted")
    checkData(error)
    if (!data) throw new NotFoundException("Project not found")
  }

  async list(principal: Principal, organizationId: string): Promise<Project[]> {
    await this.organizations.requireMembership(principal, organizationId)
    const { data, error } = await principal.db.from("projects")
      .select("id,organization_id,name,slug").eq("organization_id", organizationId)
      .order("name").order("id").limit(100).returns<Project[]>()
    if (error) throw new ServiceUnavailableException("Projects are unavailable")
    return data
  }
}
