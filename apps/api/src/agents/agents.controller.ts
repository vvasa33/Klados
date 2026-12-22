import { Body, Controller, Get, Inject, Param, Patch, Post, Query, UseGuards } from "@nestjs/common"
import { AuthGuard, type Principal } from "../auth/auth.guard"
import { Caller } from "../auth/principal.decorator"
import { AgentsService } from "./agents.service"

@Controller("agents")
@UseGuards(AuthGuard)
export class AgentsController {
  constructor(@Inject(AgentsService) private readonly agents: AgentsService) {}

  @Post()
  create(@Caller() principal: Principal, @Body() body: unknown) {
    return this.agents.create(principal, body)
  }

  @Get()
  list(@Caller() principal: Principal, @Query() query: unknown) {
    return this.agents.list(principal, query)
  }

  @Get(":id")
  get(@Caller() principal: Principal, @Param("id") id: string) {
    return this.agents.get(principal, id)
  }

  @Patch(":id")
  update(@Caller() principal: Principal, @Param("id") id: string, @Body() body: unknown) {
    return this.agents.update(principal, id, body)
  }
}
