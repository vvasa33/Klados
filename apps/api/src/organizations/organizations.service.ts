import { Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common"
import type { MembershipRole, Organization } from "@klados/shared"
import type { Principal } from "../auth/auth.guard"

@Injectable()
export class OrganizationsService {
  async list({ db, userId }: Principal): Promise<(Organization & { role: MembershipRole })[]> {
    const { data, error } = await db.from("memberships")
      .select("role, organization:organizations!inner(id,name,slug)")
      .eq("user_id", userId).order("organization_id").limit(100)
      .returns<{ role: MembershipRole; organization: Organization }[]>()
    if (error) throw new ServiceUnavailableException("Organizations are unavailable")
    return data.map(({ organization, role }) => ({ ...organization, role }))
  }

  async requireMembership({ db, userId }: Principal, organizationId: string): Promise<MembershipRole> {
    const { data, error } = await db.from("memberships").select("role")
      .eq("organization_id", organizationId).eq("user_id", userId).maybeSingle<{ role: MembershipRole }>()
    if (error) throw new ServiceUnavailableException("Membership is unavailable")
    if (!data) throw new NotFoundException("Organization not found")
    return data.role
  }
}
