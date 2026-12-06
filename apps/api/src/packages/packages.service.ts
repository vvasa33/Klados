import { ForbiddenException, Inject, Injectable } from "@nestjs/common"
import { z } from "zod"
import type { Principal } from "../auth/auth.guard"
import { checkData, isManager } from "../data-errors"
import { OrganizationsService } from "../organizations/organizations.service"
import { id, parse, text } from "../validation"

const packageEntry = z.strictObject({
  ecosystem: z.enum(["npm", "pypi"]),
  name: text(200),
  versionRange: text(100),
})

const columns = "organization_id,ecosystem,name,version_range"

@Injectable()
export class PackagesService {
  constructor(@Inject(OrganizationsService) private readonly organizations: OrganizationsService) {}

  async list(principal: Principal, organizationId: string) {
    await this.organizations.requireMembership(principal, organizationId)
    const { data, error } = await principal.db.from("package_allowlist").select(columns)
      .eq("organization_id", organizationId).order("ecosystem").order("name")
    checkData(error)
    return data ?? []
  }

  async create(principal: Principal, organizationId: string, input: unknown) {
    await this.requireManager(principal, organizationId)
    const { ecosystem, name, versionRange } = parse(packageEntry, input)
    const { data, error } = await principal.db.from("package_allowlist").insert({
      organization_id: organizationId,
      ecosystem,
      name,
      version_range: versionRange,
    }).select(columns).single()
    checkData(error)
    return data!
  }

  async remove(principal: Principal, organizationId: string, ecosystem: string, name: string) {
    await this.requireManager(principal, organizationId)
    const entry = parse(z.strictObject({ ecosystem: z.enum(["npm", "pypi"]), name: text(200) }), { ecosystem, name })
    const { error } = await principal.db.from("package_allowlist").delete()
      .eq("organization_id", organizationId).eq("ecosystem", entry.ecosystem).eq("name", entry.name)
    checkData(error)
  }

  private async requireManager(principal: Principal, organizationId: string) {
    if (!isManager(await this.organizations.requireMembership(principal, organizationId))) {
      throw new ForbiddenException("Only an organization manager can perform this action")
    }
  }
}