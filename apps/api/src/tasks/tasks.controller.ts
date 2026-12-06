import { Body, Controller, Delete, Get, Header, HttpCode, Inject, Param, Patch, Post, Query, UseGuards } from "@nestjs/common"
import { AuthGuard, type Principal } from "../auth/auth.guard"
import { Caller } from "../auth/principal.decorator"
import { TasksService } from "./tasks.service"

@Controller("tasks")
@UseGuards(AuthGuard)
export class TasksController {
  constructor(@Inject(TasksService) private readonly tasks: TasksService) {}

  @Post()
  create(@Caller() principal: Principal, @Body() body: unknown) {
    return this.tasks.create(principal, body)
  }

  @Get()
  list(@Caller() principal: Principal, @Query() query: unknown) {
    return this.tasks.list(principal, query)
  }

  @Get(":id")
  get(@Caller() principal: Principal, @Param("id") id: string) {
    return this.tasks.get(principal, id)
  }

  @Patch(":id")
  update(@Caller() principal: Principal, @Param("id") id: string, @Body() body: unknown) {
    return this.tasks.update(principal, id, body)
  }

  @Get(":id/assignee-recommendations")
  @Header("Cache-Control", "no-store")
  recommendAssignees(@Caller() principal: Principal, @Param("id") id: string) {
    return this.tasks.recommendAssignees(principal, id)
  }

  @Post(":id/approve")
  @HttpCode(200)
  approve(@Caller() principal: Principal, @Param("id") id: string) {
    return this.tasks.transition(principal, id, "approve")
  }

  @Post(":id/dismiss")
  @HttpCode(200)
  dismiss(@Caller() principal: Principal, @Param("id") id: string) {
    return this.tasks.transition(principal, id, "dismiss")
  }

  @Post(":id/start")
  @HttpCode(200)
  start(@Caller() principal: Principal, @Param("id") id: string) {
    return this.tasks.transition(principal, id, "start")
  }

  @Post(":id/result")
  @HttpCode(200)
  result(@Caller() principal: Principal, @Param("id") id: string, @Body() body: unknown) {
    return this.tasks.transition(principal, id, "result", body)
  }

  @Post(":id/complete")
  @HttpCode(200)
  complete(@Caller() principal: Principal, @Param("id") id: string) {
    return this.tasks.transition(principal, id, "complete")
  }

  @Get(":id/context")
  listContext(@Caller() principal: Principal, @Param("id") id: string, @Query() query: unknown) {
    return this.tasks.listContext(principal, id, query)
  }

  @Post(":id/context")
  link(@Caller() principal: Principal, @Param("id") id: string, @Body() body: unknown) {
    return this.tasks.link(principal, id, body)
  }

  @Delete(":id/context/:contextId")
  @HttpCode(204)
  unlink(@Caller() principal: Principal, @Param("id") id: string, @Param("contextId") contextId: string) {
    return this.tasks.unlink(principal, id, contextId)
  }
}
