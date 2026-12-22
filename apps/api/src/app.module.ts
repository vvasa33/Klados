import { Controller, Get, Module } from "@nestjs/common"
import { CallsModule } from "./calls/calls.module"
import { AgentsModule } from "./agents/agents.module"
import { ContextModule } from "./context/context.module"
import { McpModule } from "./mcp/mcp.module"
import { TasksModule } from "./tasks/tasks.module"
import { TenancyModule } from "./tenancy.module"

@Controller()
class HealthController {
  @Get("health")
  health() {
    return { status: "ok" }
  }
}

@Module({
  imports: [TenancyModule, ContextModule, TasksModule, AgentsModule, McpModule, CallsModule],
  controllers: [HealthController],
})
export class AppModule {}
