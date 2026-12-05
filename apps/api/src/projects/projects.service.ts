import { Inject, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common"
import type { Project } from "@klados/shared"
import type { Principal } from "../auth/auth.guard"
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

  async list(principal: Principal, organizationId: string): Promise<Project[]> {
    await this.organizations.requireMembership(principal, organizationId)
    const { data, error } = await principal.db.from("projects")
      .select("id,organization_id,name,slug").eq("organization_id", organizationId)
      .order("name").order("id").limit(100).returns<Project[]>()
    if (error) throw new ServiceUnavailableException("Projects are unavailable")
    return data
  }
}
