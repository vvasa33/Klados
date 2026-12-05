import { Controller, Get, Inject, Param, ParseUUIDPipe, UseGuards } from "@nestjs/common"
import { AuthGuard, type Principal } from "./auth/auth.guard"
import { Caller } from "./auth/principal.decorator"
import { OrganizationsService } from "./organizations/organizations.service"
import { ProjectsService } from "./projects/projects.service"
import { UsersService } from "./users/users.service"

@Controller()
@UseGuards(AuthGuard)
export class TenancyController {
  constructor(
    @Inject(OrganizationsService) private readonly organizations: OrganizationsService,
    @Inject(ProjectsService) private readonly projects: ProjectsService,
    @Inject(UsersService) private readonly users: UsersService,
  ) {}

  @Get("me")
  profile(@Caller() principal: Principal) {
    return this.users.profile(principal)
  }

  @Get("organizations")
  listOrganizations(@Caller() principal: Principal) {
    return this.organizations.list(principal)
  }

  @Get("organizations/:id/projects")
  listProjects(@Caller() principal: Principal, @Param("id", new ParseUUIDPipe()) id: string) {
    return this.projects.list(principal, id)
  }
}
