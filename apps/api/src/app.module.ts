import { Controller, Get, Module } from "@nestjs/common"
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
  imports: [TenancyModule, ContextModule, TasksModule, McpModule],
  controllers: [HealthController],
})
export class AppModule {}
