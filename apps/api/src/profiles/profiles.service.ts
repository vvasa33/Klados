import { Inject, Injectable } from "@nestjs/common"
import { z } from "zod"
import type { Principal } from "../auth/auth.guard"
import { checkData } from "../data-errors"
import { OrganizationsService } from "../organizations/organizations.service"
import { id, parse, text } from "../validation"

export const profileScope = z.strictObject({ organizationId: id })
export const profileFact = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("detail"), value: z.enum(["concise", "balanced", "detailed"]) }),
  z.strictObject({ kind: z.literal("format"), value: z.enum(["prose", "bullets", "steps"]) }),
  z.strictObject({ kind: z.literal("work_area"), value: text(80).regex(/[\p{L}\p{N}]/u), projectId: id.optional() }),
])
export const rememberProfile = profileScope.extend({ fact: profileFact })
export const forgetProfile = profileScope.extend({ factId: id })
export const profileRouting = profileScope.extend({ enabled: z.boolean() })

@Injectable()
export class ProfilesService {
  constructor(@Inject(OrganizationsService) private readonly organizations: OrganizationsService) {}

  async read(principal: Principal, input: unknown) {
    const { organizationId } = parse(profileScope, input)
    await this.organizations.requireMembership(principal, organizationId)
    const { userId, db } = principal
    const [profile, facts] = await Promise.all([
      db.from("developer_profiles").select("routing_enabled").eq("organization_id", organizationId).eq("user_id", userId).maybeSingle<{ routing_enabled: boolean }>(),
      db.from("developer_profile_facts").select("id,kind,value,project_id").eq("organization_id", organizationId).eq("user_id", userId)
        .order("created_at").order("id").returns<{ id: string; kind: string; value: string; project_id: string | null }[]>(),
    ])
    checkData(profile.error)
    checkData(facts.error)
    return { routingEnabled: profile.data?.routing_enabled ?? false, facts: facts.data!.map(({ project_id, ...fact }) => ({ ...fact, projectId: project_id })) }
  }

  remember(principal: Principal, input: unknown) {
    const { organizationId, fact } = parse(rememberProfile, input)
    return this.change(principal, organizationId, "remember", fact)
  }

  forget(principal: Principal, input: unknown) {
    const { organizationId, factId } = parse(forgetProfile, input)
    return this.change(principal, organizationId, "forget", { factId })
  }

  routing(principal: Principal, input: unknown) {
    const { organizationId, enabled } = parse(profileRouting, input)
    return this.change(principal, organizationId, "routing", { enabled })
  }

  reset(principal: Principal, input: unknown) {
    const { organizationId } = parse(profileScope, input)
    return this.change(principal, organizationId, "reset", {})
  }

  private async change({ db }: Principal, organizationId: string, action: string, args: object): Promise<unknown> {
    const { data, error } = await db.rpc("change_developer_profile", { org: organizationId, action, args })
    checkData(error)
    return data
  }
}
