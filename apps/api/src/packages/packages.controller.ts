import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, UseGuards } from "@nestjs/common"
import { AuthGuard, type Principal } from "../auth/auth.guard"
import { Caller } from "../auth/principal.decorator"
import { PackagesService } from "./packages.service"

@Controller("organizations/:orgId/packages")
@UseGuards(AuthGuard)
export class PackagesController {
  constructor(@Inject(PackagesService) private readonly packages: PackagesService) {}

  @Get()
  list(@Caller() principal: Principal, @Param("orgId", new ParseUUIDPipe()) orgId: string) {
    return this.packages.list(principal, orgId)
  }

  @Post()
  create(@Caller() principal: Principal, @Param("orgId", new ParseUUIDPipe()) orgId: string, @Body() body: unknown) {
    return this.packages.create(principal, orgId, body)
  }

  @Delete(":ecosystem/:name")
  @HttpCode(204)
  remove(
    @Caller() principal: Principal,
    @Param("orgId", new ParseUUIDPipe()) orgId: string,
    @Param("ecosystem") ecosystem: string,
    @Param("name") name: string,
  ) {
    return this.packages.remove(principal, orgId, ecosystem, name)
  }
}