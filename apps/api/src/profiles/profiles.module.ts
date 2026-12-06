import { Body, Controller, Get, Header, Headers, HttpCode, Inject, Module, Param, Post, Query } from "@nestjs/common"
import { ExecutionModule } from "../execution/execution.module"
import { bearer } from "../execution/run-credentials"
import { TenancyModule } from "../tenancy.module"
import { ProfileIdentities } from "./profile-identities"
import { ProfileLearning } from "./profile-learning"
import { ProfilesService } from "./profiles.service"

@Controller()
class ProfileCallbacks {
  constructor(
    @Inject(ProfileIdentities) private readonly identities: ProfileIdentities,
    @Inject(ProfileLearning) private readonly learning: ProfileLearning,
  ) {}

  @Get("developer-profile/link/:source/callback")
  @Header("Content-Type", "text/plain; charset=utf-8")
  @Header("Cache-Control", "no-store")
  @Header("Referrer-Policy", "no-referrer")
  async callback(@Param("source") source: string, @Query() query: unknown) {
    try {
      await this.identities.callback(source, query)
      return "Account verified. Return to your editor and ask your agent to enable learning from this source."
    } catch {
      return "Account verification failed. Return to your editor to request a new link."
    }
  }

  @Post("internal/developer-profiles/dispatch")
  @HttpCode(200)
  async dispatch(@Headers("authorization") authorization: string | undefined) {
    await this.learning.verifyScheduler(bearer(authorization))
    return this.learning.dispatch()
  }

  @Post("internal/developer-profiles/:id/claim")
  @HttpCode(200)
  claim(@Param("id") id: string, @Headers("authorization") authorization: string | undefined) {
    return this.learning.claim(id, bearer(authorization))
  }

  @Post("internal/developer-profiles/:id/finish")
  @HttpCode(200)
  finish(@Param("id") id: string, @Headers("authorization") authorization: string | undefined, @Body() input: unknown) {
    return this.learning.finish(id, bearer(authorization), input)
  }
}

@Module({
  imports: [TenancyModule, ExecutionModule],
  controllers: [ProfileCallbacks],
  providers: [ProfilesService, ProfileIdentities, ProfileLearning],
  exports: [ProfilesService, ProfileIdentities, ProfileLearning],
})
export class ProfilesModule {}
