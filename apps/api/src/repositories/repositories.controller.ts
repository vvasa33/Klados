import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, UseGuards } from "@nestjs/common"
import { AuthGuard, type Principal } from "../auth/auth.guard"
import { Caller } from "../auth/principal.decorator"
import { RepositoriesService } from "./repositories.service"

@Controller()
@UseGuards(AuthGuard)
export class RepositoriesController {
  constructor(@Inject(RepositoriesService) private readonly repositories: RepositoriesService) {}

  @Post("organizations/:orgId/projects/:projectId/repositories")
  create(
    @Caller() principal: Principal,
    @Param("orgId", new ParseUUIDPipe()) orgId: string,
    @Param("projectId", new ParseUUIDPipe()) projectId: string,
    @Body() body: unknown,
  ) {
    return this.repositories.create(principal, { ...body as object, organizationId: orgId, projectId })
  }

  @Get("organizations/:orgId/projects/:projectId/repositories")
  list(
    @Caller() principal: Principal,
    @Param("orgId", new ParseUUIDPipe()) orgId: string,
    @Param("projectId", new ParseUUIDPipe()) projectId: string,
  ) {
    return this.repositories.list(principal, orgId, projectId)
  }

  @Delete("organizations/:orgId/projects/:projectId/repositories/:id")
  @HttpCode(204)
  remove(
    @Caller() principal: Principal,
    @Param("orgId", new ParseUUIDPipe()) orgId: string,
    @Param("projectId", new ParseUUIDPipe()) projectId: string,
    @Param("id", new ParseUUIDPipe()) id: string,
  ) {
    return this.repositories.remove(principal, orgId, projectId, id)
  }

  @Post("tasks/:id/repositories")
  linkTask(@Caller() principal: Principal, @Param("id", new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.repositories.linkTask(principal, id, body)
  }

  @Delete("tasks/:id/repositories/:repositoryId")
  @HttpCode(204)
  unlinkTask(
    @Caller() principal: Principal,
    @Param("id", new ParseUUIDPipe()) id: string,
    @Param("repositoryId", new ParseUUIDPipe()) repositoryId: string,
  ) {
    return this.repositories.unlinkTask(principal, id, repositoryId)
  }

  @Get("tasks/:id/repositories")
  listTaskRepositories(@Caller() principal: Principal, @Param("id", new ParseUUIDPipe()) id: string) {
    return this.repositories.listTaskRepositories(principal, id)
  }
}