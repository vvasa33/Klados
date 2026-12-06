import { Module } from "@nestjs/common"
import { TenancyModule } from "../tenancy.module"
import { RepositoriesController } from "./repositories.controller"
import { RepositoriesService } from "./repositories.service"

@Module({
  imports: [TenancyModule],
  controllers: [RepositoriesController],
  providers: [RepositoriesService],
  exports: [RepositoriesService],
})
export class RepositoriesModule {}