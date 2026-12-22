import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, UseGuards } from "@nestjs/common"
import { z } from "zod"
import { checkData } from "./data-errors"
import { id, parse, text } from "./validation"
import { AuthGuard, type Principal } from "./auth/auth.guard"
import { Caller } from "./auth/principal.decorator"
import { OrganizationsService } from "./organizations/organizations.service"
import { ProjectsService } from "./projects/projects.service"
import { UsersService } from "./users/users.service"

const workspace = z.strictObject({ name: text(120), slug: z.string().max(80).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/) })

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

  @Post("organizations")
  async createOrganization(@Caller() principal: Principal, @Body() body: unknown) {
    const { name, slug } = parse(workspace, body)
    const { data, error } = await principal.db.rpc("create_workspace", { workspace_name: name, workspace_slug: slug })
    checkData(error)
    return { id: data }
  }

  @Post("organizations/:id/projects")
  async createProject(@Caller() principal: Principal, @Param("id", new ParseUUIDPipe()) org: string, @Body() body: unknown) {
    const { name, slug } = parse(workspace, body)
    const { data, error } = await principal.db.rpc("create_workspace_project", { org, project_name: name, project_slug: slug })
    checkData(error)
    return { id: data }
  }

  @Patch("organizations/:id/projects/:projectId")
  updateProject(@Caller() principal: Principal, @Param("id", ParseUUIDPipe) organizationId: string,
    @Param("projectId", ParseUUIDPipe) projectId: string, @Body() body: unknown) {
    return this.projects.update(principal, organizationId, projectId, parse(workspace, body))
  }

  @Delete("organizations/:id/projects/:projectId")
  @HttpCode(204)
  removeProject(@Caller() principal: Principal, @Param("id", ParseUUIDPipe) organizationId: string,
    @Param("projectId", ParseUUIDPipe) projectId: string) {
    return this.projects.remove(principal, organizationId, projectId)
  }

  @Get("organizations/:id/members")
  async members(@Caller() principal: Principal, @Param("id", new ParseUUIDPipe()) org: string) {
    await this.organizations.requireMembership(principal, org)
    const { data, error } = await principal.db.rpc("workspace_members", { org })
    checkData(error)
    return data
  }

  @Patch("organizations/:id/members/:user")
  async changeMember(@Caller() principal: Principal, @Param("id", new ParseUUIDPipe()) org: string,
    @Param("user", new ParseUUIDPipe()) user: string, @Body() body: unknown) {
    const { role } = parse(z.strictObject({ role: z.enum(["admin", "member", "remove"]) }), body)
    const { data, error } = await principal.db.rpc("change_workspace_member", { org, member_id: user, next_role: role })
    checkData(error)
    return { updated: data }
  }

  @Post("organizations/:id/invitations")
  async invite(@Caller() principal: Principal, @Param("id", new ParseUUIDPipe()) org: string, @Body() body: unknown) {
    const { email } = parse(z.strictObject({ email: z.email().max(254) }), body)
    const { data, error } = await principal.db.rpc("invite_workspace_member", { org, invite_email: email })
    checkData(error)
    return { invitationId: data }
  }

  @Post("invitations/accept")
  async accept(@Caller() principal: Principal, @Body() body: unknown) {
    const { invitationId } = parse(z.strictObject({ invitationId: id }), body)
    const { data, error } = await principal.db.rpc("join_workspace", { invite: invitationId })
    if (error?.code === "42501") {
      throw new ForbiddenException("This invitation could not be accepted. Use the invited email address, confirm your email, or ask for a new link.")
    }
    checkData(error)
    return { organizationId: data }
  }
}
