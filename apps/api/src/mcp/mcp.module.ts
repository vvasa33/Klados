import { Module } from "@nestjs/common"
import { GitHubModule } from "../github/github.module"
import { AgentsModule } from "../agents/agents.module"
import { ExecutionModule } from "../execution/execution.module"
import { ContextModule } from "../context/context.module"
import { StructuralService } from "../structural/structural.service"
import { TaskBriefService } from "../tasks/task-brief.service"
import { TasksModule } from "../tasks/tasks.module"
import { TenancyModule } from "../tenancy.module"
import { McpController } from "./mcp.controller"
import { McpService } from "./mcp.service"
import { ProfilesModule } from "../profiles/profiles.module"

@Module({
  imports: [TenancyModule, ContextModule, TasksModule, AgentsModule, ExecutionModule, GitHubModule, ProfilesModule],
  controllers: [McpController],
  providers: [McpService, StructuralService, TaskBriefService],
})
export class McpModule {}
