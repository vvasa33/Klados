import { Body, Controller, Get, Headers, HttpCode, Inject, Module, Param, Post, Query, Req, UseGuards, type RawBodyRequest } from "@nestjs/common"
import type { Request } from "express"
import { AuthGuard, type AuthenticatedRequest } from "../auth/auth.guard"
import { ContextModule } from "../context/context.module"
import { ExecutionModule } from "../execution/execution.module"
import { bearer } from "../execution/run-credentials"
import { TenancyModule } from "../tenancy.module"
import { IntelligenceService } from "./intelligence.service"
import { SlackClient } from "./slack.client"
import { SlackService } from "./slack.service"

@Controller("slack")
@UseGuards(AuthGuard)
class SlackManagement {
  constructor(@Inject(SlackService) private readonly slack: SlackService) {}

  @Get("status/:organizationId") status(@Req() req: AuthenticatedRequest, @Param("organizationId") organizationId: string) {
    return this.slack.status(req.principal, organizationId)
  }

  @Post("authorize") authorize(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.slack.authorize(req.principal, body)
  }

  @Post("connect") connect(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.slack.connect(req.principal, body)
  }

  @Post("disconnect") disconnect(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.slack.disconnect(req.principal, body)
  }

  @Post("map-user") mapUser(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.slack.mapUser(req.principal, body)
  }

  @Post("revoke") revoke(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.slack.revoke(req.principal, body)
  }

  @Post("retry") retry(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.slack.retry(req.principal, body)
  }
}

@Controller()
class IntelligenceCallbacks {
  constructor(@Inject(SlackService) private readonly slack: SlackService,
    @Inject(IntelligenceService) private readonly intelligence: IntelligenceService) {}

  @Get("slack/oauth/callback") callback(@Query() query: unknown) {
    return this.slack.callback(query)
  }

  @Post("slack/events")
  @HttpCode(200)
  event(@Req() req: RawBodyRequest<Request>, @Headers("x-slack-request-timestamp") timestamp: string | undefined,
    @Headers("x-slack-signature") signature: string | undefined) {
    return this.slack.event(req.rawBody, timestamp, signature, req.body)
  }

  @Post("internal/intelligence/:id/claim")
  claim(@Param("id") id: string, @Headers("authorization") auth: string | undefined) {
    return this.intelligence.claim(id, bearer(auth))
  }

  @Post("internal/intelligence/:id/finish")
  finish(@Param("id") id: string, @Headers("authorization") auth: string | undefined, @Body() body: unknown) {
    return this.intelligence.finish(id, bearer(auth), body)
  }
}

@Module({
  imports: [TenancyModule, ExecutionModule, ContextModule],
  controllers: [SlackManagement, IntelligenceCallbacks],
  providers: [SlackClient, SlackService, IntelligenceService],
  exports: [IntelligenceService],
})
export class IntelligenceModule {}
