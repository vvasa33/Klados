import { randomUUID } from "node:crypto"
import { ConflictException, Inject, Injectable, ServiceUnavailableException, UnauthorizedException } from "@nestjs/common"
import { z } from "zod"
import type { Principal } from "../auth/auth.guard"
import { checkData } from "../data-errors"
import { EXECUTION_RUNTIME, type ExecutionRuntime } from "../execution/execution.service"
import { LaunchRejected } from "../execution/providers/provider.interface"
import { id, parse, text } from "../validation"
import { profileFact, profileScope } from "./profiles.service"

const source = z.enum(["klados", "github", "slack"])
export const profileSource = profileScope.extend({
  source, enabled: z.boolean(), channels: z.array(z.string().regex(/^[A-Z0-9]{2,64}$/)).max(20).optional(),
})
export const reviewProfileSuggestion = profileScope.extend({ suggestionId: id, decision: z.enum(["approve", "dismiss"]) })

const events = z.array(z.strictObject({ eventId: id, source, body: text(1500) })).max(12)
const proposal = z.strictObject({ eventId: id, fact: profileFact, quote: z.string().min(1).max(240) })
const outcome = z.union([z.strictObject({ proposals: z.array(z.unknown()).max(12) }), z.strictObject({ failed: z.literal(true) })])

@Injectable()
export class ProfileLearning {
  private readonly googleKeys = import("jose").then(({ createRemoteJWKSet }) =>
    createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs")))

  constructor(@Inject(EXECUTION_RUNTIME) private readonly runtime: ExecutionRuntime) {}

  status(principal: Principal, input: unknown) {
    const { organizationId } = parse(profileScope, input)
    return this.change(principal, organizationId, "status", {})
  }

  setSource(principal: Principal, input: unknown) {
    const { organizationId, ...args } = parse(profileSource, input)
    return this.change(principal, organizationId, "set_source", args)
  }

  async suggestions(principal: Principal, input: unknown) {
    const { organizationId } = parse(profileScope, input)
    return { items: await this.change(principal, organizationId, "list", {}) }
  }

  review(principal: Principal, input: unknown) {
    const { organizationId, ...args } = parse(reviewProfileSuggestion, input)
    return this.change(principal, organizationId, "review", args)
  }

  async verifyScheduler(token: string | undefined) {
    const audience = process.env.PROFILE_SCHEDULER_AUDIENCE
    const subject = process.env.PROFILE_SCHEDULER_SUBJECT
    if (!audience || !subject) throw new ServiceUnavailableException("Profile scheduling is disabled")
    if (!token || token.length > 4096) throw new UnauthorizedException("Invalid profile scheduler credential")
    try {
      const { jwtVerify } = await import("jose")
      await jwtVerify(token, await this.googleKeys, {
        issuer: ["https://accounts.google.com", "accounts.google.com"], audience, subject,
        algorithms: ["RS256"], requiredClaims: ["exp", "sub"],
      })
    } catch {
      throw new UnauthorizedException("Invalid profile scheduler credential")
    }
  }

  async dispatch() {
    const db = this.runtime.database()
    const provider = this.runtime.provider(this.runtime.currentProvider())
    let accepted = 0
    for (let index = 0; index < 3; index++) {
      const runId = randomUUID()
      const { data: sourceId, error } = await db.rpc("reserve_developer_profile_job", { job_key: runId })
      checkData(error)
      if (!sourceId) break
      const credential = this.runtime.credentials.issue("kp1", { subject: runId, binding: sourceId, expires: Date.now() + 420000 })
      let launch
      try {
        launch = await provider.start({ runId, credential })
      } catch (error) {
        if (error instanceof LaunchRejected) await this.persist(runId, sourceId, [], true)
        // An ambiguous launch may still claim and finish this reservation.
        break
      }
      const { error: saveError } = await db.from("developer_profile_jobs").update({
        acknowledged_at: new Date().toISOString(), provider_reference: launch.executionId ?? null,
      }).eq("id", runId)
      checkData(saveError)
      accepted++
    }
    return { accepted }
  }

  async claim(runId: string, token: string | undefined) {
    const sourceId = this.verify(runId, token)
    const { data, error } = await this.runtime.database().rpc("claim_developer_profile_job", { job_key: runId, source_key: sourceId })
    checkData(error)
    return { events: events.parse(data) }
  }

  async finish(runId: string, token: string | undefined, input: unknown) {
    const sourceId = this.verify(runId, token)
    const result = parse(outcome, input)
    const items = "proposals" in result ? result.proposals.flatMap((item) => {
      const parsed = proposal.safeParse(item)
      if (!parsed.success) return []
      const { eventId, fact, quote } = parsed.data
      return [{ eventId, kind: fact.kind, value: fact.value, quote }]
    }) : []
    await this.persist(runId, sourceId, items, "failed" in result)
    return { accepted: true }
  }

  private async change({ db }: Principal, org: string, operation: string, args: object): Promise<unknown> {
    const { data, error } = await db.rpc("developer_profile_learning", { org, operation, args })
    if (error?.code === "PT409") throw new ConflictException("Profile suggestion is unavailable or stale")
    checkData(error)
    return data
  }

  private async persist(runId: string, sourceId: string, items: object[], failure: boolean) {
    const { error } = await this.runtime.database().rpc("finish_developer_profile_job", {
      job_key: runId, source_key: sourceId, proposals: items, failure,
    })
    checkData(error)
  }

  private verify(runId: string, token: string | undefined) {
    const { subject, binding } = this.runtime.credentials.verify("kp1", token)
    if (subject !== runId) throw new UnauthorizedException("Profile job credential is invalid")
    return binding
  }
}
