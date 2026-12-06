import { Module } from "@nestjs/common"
import { RunsModule } from "../runs/runs.module"
import { InternalRunsController } from "./internal.controller"

@Module({ imports: [RunsModule], controllers: [InternalRunsController] })
export class InternalModule {}