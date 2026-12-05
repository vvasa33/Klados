import { Body, Controller, Get, Headers, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query, UseGuards } from "@nestjs/common"
import { AuthGuard, type Principal } from "../auth/auth.guard"
import { Caller } from "../auth/principal.decorator"
import { ExecutionService } from "./execution.service"
import { bearer } from "./run-credentials"

@Controller("agent-runs")
@UseGuards(AuthGuard)
export class ExecutionController {
  constructor(@Inject(ExecutionService) private readonly execution: ExecutionService) {}

  @Post("authorize")
  @HttpCode(200)
  authorize(@Caller() principal: Principal, @Body() input: unknown) {
    return this.execution.authorize(principal, input)
  }

  @Post()
  @HttpCode(202)
  launch(@Caller() principal: Principal, @Body() input: unknown) {
    return this.execution.launch(principal, input)
  }

  @Get()
  list(@Caller() principal: Principal, @Query() query: unknown) {
    return this.execution.list(principal, query)
  }

  @Get(":id")
  status(@Caller() principal: Principal, @Param("id") id: string) {
    return this.execution.status(principal, id)
  }

  @Get(":id/result")
  result(@Caller() principal: Principal, @Param("id") id: string) {
    return this.execution.result(principal, id)
  }

  @Post(":id/cancel")
  @HttpCode(200)
  cancel(@Caller() principal: Principal, @Param("id") id: string) {
    return this.execution.cancel(principal, id)
  }
}

@Controller("internal/agent-runs")
export class RunnerController {
  constructor(@Inject(ExecutionService) private readonly execution: ExecutionService) {}

  @Post(":id/claim")
  @HttpCode(200)
  claim(@Param("id", new ParseUUIDPipe()) id: string, @Headers("authorization") authorization: string | undefined, @Body() input: unknown) {
    return this.execution.claim(id, bearer(authorization), input)
  }

  @Post(":id/finish")
  @HttpCode(200)
  finish(@Param("id", new ParseUUIDPipe()) id: string, @Headers("authorization") authorization: string | undefined, @Body() input: unknown) {
    return this.execution.finish(id, bearer(authorization), input)
  }
}
