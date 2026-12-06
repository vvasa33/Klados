import { Module } from "@nestjs/common"
import { TenancyModule } from "../tenancy.module"
import { PackagesController } from "./packages.controller"
import { PackagesService } from "./packages.service"

@Module({
  imports: [TenancyModule],
  controllers: [PackagesController],
  providers: [PackagesService],
})
export class PackagesModule {}