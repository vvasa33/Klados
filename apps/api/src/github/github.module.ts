import { Body, Controller, Headers, HttpCode, Inject, Module, Param, Post, Req, UseGuards, type RawBodyRequest } from "@nestjs/common"
import type { Request } from "express"
import { AuthGuard, type AuthenticatedRequest } from "../auth/auth.guard"
import { ExecutionModule } from "../execution/execution.module"
import { bearer } from "../execution/run-credentials"
import { IntelligenceModule } from "../intelligence/intelligence.module"
import { TenancyModule } from "../tenancy.module"
import { GitHubClient } from "./github.client"
import { GitHubService } from "./github.service"

@Controller("github")
@UseGuards(AuthGuard)
class GitHubController {
  constructor(@Inject(GitHubService) private readonly github: GitHubService) {}

  @Post("setup")
  setup(@Req() request: AuthenticatedRequest, @Body() body: unknown) {
    return this.github.setup(request.principal, body)
  }

  @Post("install")
  install(@Req() request: AuthenticatedRequest, @Body() body: unknown) {
    return this.github.install(request.principal, body)
  }

  @Post("available")
  available(@Req() request: AuthenticatedRequest, @Body() body: unknown) {
    return this.github.available(request.principal, body)
  }

  @Post("connect")
  connect(@Req() request: AuthenticatedRequest, @Body() body: unknown) {
    return this.github.connect(request.principal, body)
  }

  @Post("disconnect")
  disconnect(@Req() request: AuthenticatedRequest, @Body() body: unknown) {
    return this.github.disconnect(request.principal, body)
  }
}

@Controller()
class GitHubCallbacks {
  constructor(@Inject(GitHubService) private readonly github: GitHubService) {}

  @Post("github/webhook")
  @HttpCode(200)
  webhook(@Req() request: RawBodyRequest<Request>, @Headers("x-hub-signature-256") signature: string | undefined,
    @Headers("x-github-delivery") delivery: string | undefined, @Headers("x-github-event") event: string | undefined) {
    return this.github.webhook(request.rawBody, signature, delivery, event, request.body)
  }

  @Post("internal/github-refresh/:id/claim")
  claim(@Param("id") id: string, @Headers("authorization") authorization: string | undefined) {
    return this.github.claim(id, bearer(authorization))
  }

  @Post("internal/github-refresh/:id/finish")
  finish(@Param("id") id: string, @Headers("authorization") authorization: string | undefined, @Body() body: unknown) {
    return this.github.finish(id, bearer(authorization), body)
  }
}

@Module({
  imports: [TenancyModule, ExecutionModule, IntelligenceModule],
  controllers: [GitHubController, GitHubCallbacks],
  providers: [GitHubClient, GitHubService],
  exports: [GitHubService],
})
export class GitHubModule {}
