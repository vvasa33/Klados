import { Module } from "@nestjs/common"
import { TenancyModule } from "../tenancy.module"
import { ExecutionModule } from "../execution/execution.module"
import { RunsController } from "./runs.controller"
import { RunsService } from "./runs.service"

@Module({
  imports: [TenancyModule, ExecutionModule],
  controllers: [RunsController],
  providers: [RunsService],
  exports: [RunsService],
})
export class RunsModule {}