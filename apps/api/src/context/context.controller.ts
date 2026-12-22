import { Body, Controller, Get, Inject, Param, Patch, Post, Query, UseGuards } from "@nestjs/common"
import { AuthGuard, type Principal } from "../auth/auth.guard"
import { Caller } from "../auth/principal.decorator"
import { ContextService } from "./context.service"

@Controller("context")
@UseGuards(AuthGuard)
export class ContextController {
  constructor(@Inject(ContextService) private readonly context: ContextService) {}

  @Post()
  create(@Caller() principal: Principal, @Body() body: unknown) {
    return this.context.create(principal, body)
  }

  @Get()
  list(@Caller() principal: Principal, @Query() query: unknown) {
    return this.context.list(principal, query)
  }

  @Get(":id")
  get(@Caller() principal: Principal, @Param("id") id: string) {
    return this.context.get(principal, id)
  }

  @Get(":id/related")
  related(@Caller() principal: Principal, @Param("id") id: string) {
    return this.context.related(principal, id)
  }

  @Patch(":id")
  update(@Caller() principal: Principal, @Param("id") id: string, @Body() body: unknown) {
    return this.context.update(principal, id, body)
  }
}
