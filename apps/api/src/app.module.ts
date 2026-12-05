import { Controller, Get, Module } from "@nestjs/common"
import { AuthGuard, SUPABASE, supabaseGateway } from "./auth/auth.guard"
import { OrganizationsService } from "./organizations/organizations.service"
import { ProjectsService } from "./projects/projects.service"
import { UsersService } from "./users/users.service"
import { TenancyController } from "./tenancy.controller"

@Controller()
class HealthController {
  @Get("health")
  health() {
    return { status: "ok" }
  }
}

function required(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`Missing environment variable ${name}`)
  return value
}

@Module({
  controllers: [HealthController, TenancyController],
  providers: [
    AuthGuard, OrganizationsService, ProjectsService, UsersService,
    { provide: SUPABASE, useFactory: () => supabaseGateway(required("SUPABASE_URL"), required("SUPABASE_PUBLISHABLE_KEY")) },
  ],
})
export class AppModule {}
