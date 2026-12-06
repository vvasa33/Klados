import {
  Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Req, UnauthorizedException,
} from "@nestjs/common"
import type { Request } from "express"
import { z } from "zod"
import { RunsService } from "../runs/runs.service"
import { parse } from "../validation"
import { hostBearer, verifyHostBearer } from "./host-auth"

const heartbeatBody = z.strictObject({ status: z.literal("running").optional() }).optional()
const outcomeBody = z.strictObject({
  status: z.enum(["failed", "cancelled", "succeeded"]),
  summary: z.string().max(2000).optional(),
})
const usageBody = z.strictObject({ modelCents: z.number().int().min(1) })
const logBody = z.strictObject({ text: z.string().min(1).max(20000) })

@Controller("internal/runs")
export class InternalRunsController {
  constructor(@Inject(RunsService) private readonly runs: RunsService) {}

  @Post(":id/heartbeat")
  @HttpCode(204)
  async heartbeat(@Param("id", new ParseUUIDPipe()) id: string, @Req() request: Request, @Body() body: unknown) {
    await verifyHostBearer(hostBearer(request.headers.authorization), process.env.HOST_CALLBACK_AUDIENCE)
    const parsed = parse(heartbeatBody, body)
    await this.runs.heartbeat(id, parsed?.status)
  }

  @Post(":id/outcome")
  @HttpCode(204)
  async outcome(@Param("id", new ParseUUIDPipe()) id: string, @Req() request: Request, @Body() body: unknown) {
    await verifyHostBearer(hostBearer(request.headers.authorization), process.env.HOST_CALLBACK_AUDIENCE)
    const { status, summary } = parse(outcomeBody, body)
    await this.runs.applyOutcome(id, status, summary)
  }

  @Post(":id/usage")
  @HttpCode(204)
  async usage(@Param("id", new ParseUUIDPipe()) id: string, @Req() request: Request, @Body() body: unknown) {
    await verifyHostBearer(hostBearer(request.headers.authorization), process.env.HOST_CALLBACK_AUDIENCE)
    const { modelCents } = parse(usageBody, body)
    await this.runs.reportUsage(id, modelCents)
  }

  @Post(":id/logs")
  @HttpCode(204)
  async logs(@Param("id", new ParseUUIDPipe()) id: string, @Req() request: Request, @Body() body: unknown) {
    await verifyHostBearer(hostBearer(request.headers.authorization), process.env.HOST_CALLBACK_AUDIENCE)
    const { text } = parse(logBody, body)
    await this.runs.appendLog(id, text)
  }

  @Get("reconcile")
  @HttpCode(204)
  async reconcile(@Req() request: Request) {
    const secret = process.env.CRON_SECRET
    const token = /^Bearer ([^\s,]+)$/i.exec(request.headers.authorization ?? "")?.[1]
    if (!secret || token !== secret) throw new UnauthorizedException("Invalid cron authorization")
    await this.runs.reconcileStaleRuns()
  }
}