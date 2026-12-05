import { Module } from "@nestjs/common"
import { AuthGuard, SUPABASE, supabaseGateway } from "./auth/auth.guard"
import { OrganizationsService } from "./organizations/organizations.service"
import { ProjectsService } from "./projects/projects.service"
import { TenancyController } from "./tenancy.controller"
import { UsersService } from "./users/users.service"

function required(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`Missing environment variable ${name}`)
  return value
}

@Module({
  controllers: [TenancyController],
  providers: [
    AuthGuard, OrganizationsService, ProjectsService, UsersService,
    { provide: SUPABASE, useFactory: () => supabaseGateway(required("SUPABASE_URL"), required("SUPABASE_PUBLISHABLE_KEY")) },
  ],
  exports: [AuthGuard, SUPABASE, OrganizationsService, ProjectsService],
})
export class TenancyModule {}
