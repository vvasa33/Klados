import { Body, Controller, Delete, Get, Header, Headers, HttpCode, Inject, Module, Param, Post, Query, UseGuards } from "@nestjs/common"
import { AuthGuard, type Principal } from "../auth/auth.guard"
import { Caller } from "../auth/principal.decorator"
import { ExecutionModule } from "../execution/execution.module"
import { bearer } from "../execution/run-credentials"
import { TenancyModule } from "../tenancy.module"
import { CallsService } from "./calls.service"
import { MeetClient } from "./meet.client"

@Controller("calls")
@UseGuards(AuthGuard)
class CallController {
  constructor(@Inject(CallsService) private readonly calls: CallsService) {}

  @Get() list(@Caller() principal: Principal, @Query() input: unknown) { return this.calls.list(principal, input) }
  @Post() register(@Caller() principal: Principal, @Body() input: unknown) { return this.calls.register(principal, input) }
  @Post("meet/authorize") authorize(@Caller() principal: Principal, @Body() input: unknown) { return this.calls.authorize(principal, input) }
  @Post("meet/connect") connect(@Caller() principal: Principal, @Body() input: unknown) { return this.calls.connect(principal, input) }
  @Get(":id") @Header("Cache-Control", "no-store")
  read(@Caller() principal: Principal, @Param("id") key: string) { return this.calls.read(principal, key) }
  @Get(":id/transcript") @Header("Cache-Control", "no-store")
  transcript(@Caller() principal: Principal, @Param("id") key: string, @Query() input: unknown) {
    return this.calls.transcript(principal, key, input)
  }
  @Delete(":id/transcript") @HttpCode(204)
  async remove(@Caller() principal: Principal, @Param("id") key: string) { await this.calls.review(principal, key, "delete") }
  @Post(":id/process") process(@Caller() principal: Principal, @Param("id") key: string) {
    return this.calls.review(principal, key, "process")
  }
  @Post(":id/reconnect") reconnect(@Caller() principal: Principal, @Param("id") key: string) {
    return this.calls.review(principal, key, "reconnect")
  }
  @Post(":id/retry") retry(@Caller() principal: Principal, @Param("id") key: string) {
    return this.calls.review(principal, key, "retry")
  }
  @Post(":id/items/:item/clarify")
  clarify(@Caller() principal: Principal, @Param("id") key: string, @Param("item") item: string, @Body() input: unknown) {
    return this.calls.clarify(principal, key, item, input)
  }
}

@Controller()
class MeetCallbacks {
  constructor(@Inject(CallsService) private readonly calls: CallsService) {}

  @Post("internal/meet/events") @HttpCode(200)
  receive(@Headers("authorization") auth: string | undefined, @Body() input: unknown) {
    return this.calls.receive(bearer(auth), input)
  }

  @Post("internal/meet/reconcile") @HttpCode(200)
  reconcile(@Headers("authorization") auth: string | undefined) { return this.calls.reconcile(bearer(auth)) }

  @Post("internal/meet-extraction/:id/claim")
  claim(@Param("id") key: string, @Headers("authorization") auth: string | undefined) {
    return this.calls.claim(key, bearer(auth))
  }

  @Post("internal/meet-extraction/:id/finish")
  finish(@Param("id") key: string, @Headers("authorization") auth: string | undefined, @Body() input: unknown) {
    return this.calls.finish(key, bearer(auth), input)
  }
}

@Module({
  imports: [TenancyModule, ExecutionModule],
  controllers: [CallController, MeetCallbacks],
  providers: [MeetClient, CallsService],
})
export class CallsModule {}
