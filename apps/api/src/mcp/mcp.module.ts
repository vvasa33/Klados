import { Module } from "@nestjs/common"
import { AgentsModule } from "../agents/agents.module"
import { ExecutionModule } from "../execution/execution.module"
import { ContextModule } from "../context/context.module"
import { StructuralService } from "../structural/structural.service"
import { TasksModule } from "../tasks/tasks.module"
import { TenancyModule } from "../tenancy.module"
import { McpController } from "./mcp.controller"
import { McpService } from "./mcp.service"

@Module({
  imports: [TenancyModule, ContextModule, TasksModule, AgentsModule, ExecutionModule],
  controllers: [McpController],
  providers: [McpService, StructuralService],
})
export class McpModule {}
