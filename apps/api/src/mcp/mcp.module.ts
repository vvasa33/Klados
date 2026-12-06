import { Module } from "@nestjs/common"
import { ContextModule } from "../context/context.module"
import { RunsModule } from "../runs/runs.module"
import { TasksModule } from "../tasks/tasks.module"
import { TenancyModule } from "../tenancy.module"
import { WebModule } from "../web/web.module"
import { McpAuthGuard } from "./mcp-auth.guard"
import { McpController } from "./mcp.controller"
import { McpService } from "./mcp.service"

@Module({
  imports: [TenancyModule, ContextModule, TasksModule, RunsModule, WebModule],
  controllers: [McpController],
  providers: [McpAuthGuard, McpService],
})
export class McpModule {}