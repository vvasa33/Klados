import { Controller, HttpCode, Inject, Param, ParseUUIDPipe, Post, UseGuards } from "@nestjs/common"
import type { Principal } from "../auth/auth.guard"
import { RunOrUserGuard } from "../auth/run-or-user.guard"
import { Caller } from "../auth/principal.decorator"
import { RunsService } from "./runs.service"

@Controller("runs")
@UseGuards(RunOrUserGuard)
export class RunsController {
  constructor(@Inject(RunsService) private readonly runs: RunsService) {}

  @Post(":id/children")
  @HttpCode(201)
  async spawn(@Caller() principal: Principal, @Param("id", new ParseUUIDPipe()) id: string) {
    const runId = await this.runs.spawnChild(principal, id)
    return { runId }
  }
}