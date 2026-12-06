import { Module } from "@nestjs/common"
import { ContextModule } from "../context/context.module"
import { RunsModule } from "../runs/runs.module"
import { TenancyModule } from "../tenancy.module"
import { TasksController } from "./tasks.controller"
import { TasksService } from "./tasks.service"

@Module({
  imports: [TenancyModule, ContextModule, RunsModule],
  controllers: [TasksController],
  providers: [TasksService],
  exports: [TasksService],
})
export class TasksModule {}
