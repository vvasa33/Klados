import { Module } from "@nestjs/common"
import { AgentsModule } from "../agents/agents.module"
import { TenancyModule } from "../tenancy.module"
import { ExecutionController, RunnerController } from "./execution.controller"
import { configuredRuntime, EXECUTION_RUNTIME, ExecutionService } from "./execution.service"

@Module({
  imports: [TenancyModule, AgentsModule],
  controllers: [ExecutionController, RunnerController],
  providers: [ExecutionService, { provide: EXECUTION_RUNTIME, useFactory: configuredRuntime }],
  exports: [ExecutionService, EXECUTION_RUNTIME],
})
export class ExecutionModule {}
