import { Module } from "@nestjs/common"
import { TenancyModule } from "../tenancy.module"
import { ContextController } from "./context.controller"
import { ContextService } from "./context.service"

@Module({
  imports: [TenancyModule],
  controllers: [ContextController],
  providers: [ContextService],
  exports: [ContextService],
})
export class ContextModule {}
