import { Inject, Injectable, ServiceUnavailableException } from "@nestjs/common"
import type { Project } from "@klados/shared"
import type { Principal } from "../auth/auth.guard"
import { OrganizationsService } from "../organizations/organizations.service"

@Injectable()
export class ProjectsService {
  constructor(@Inject(OrganizationsService) private readonly organizations: OrganizationsService) {}

  async list(principal: Principal, organizationId: string): Promise<Project[]> {
    await this.organizations.requireMembership(principal, organizationId)
    const { data, error } = await principal.db.from("projects")
      .select("id,organization_id,name,slug").eq("organization_id", organizationId)
      .order("name").order("id").limit(100).returns<Project[]>()
    if (error) throw new ServiceUnavailableException("Projects are unavailable")
    return data
  }
}
