import { Controller, Get, Module } from "@nestjs/common"
import { ContextModule } from "./context/context.module"
import { InternalModule } from "./internal/internal.module"
import { McpModule } from "./mcp/mcp.module"
import { PackagesModule } from "./packages/packages.module"
import { RepositoriesModule } from "./repositories/repositories.module"
import { RunsModule } from "./runs/runs.module"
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
  imports: [TenancyModule, ContextModule, TasksModule, McpModule, RepositoriesModule, PackagesModule, RunsModule, InternalModule],
  controllers: [HealthController],
})
export class AppModule {}
