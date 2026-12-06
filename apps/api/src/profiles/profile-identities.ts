import { createHash, createHmac, randomBytes } from "node:crypto"
import { ForbiddenException, Inject, Injectable, ServiceUnavailableException } from "@nestjs/common"
import { z } from "zod"
import type { Principal } from "../auth/auth.guard"
import { checkData } from "../data-errors"
import { EXECUTION_RUNTIME, type ExecutionRuntime } from "../execution/execution.service"
import { parse } from "../validation"
import { profileScope } from "./profiles.service"

export const identitySource = z.enum(["github", "slack"])
type IdentitySource = z.output<typeof identitySource>
export const linkProfile = profileScope.extend({ source: identitySource })
const callbackQuery = z.object({ code: z.string().min(1).max(2048), state: z.string().regex(/^[a-f0-9]{64}$/) })
const slackId = z.string().regex(/^[A-Z0-9]{2,64}$/)

function setting(name: string) {
  const value = process.env[name]
  if (!value) throw new ServiceUnavailableException("Developer profile identity verification is unavailable")
  return value
}

function configuration(source: IdentitySource) {
  const prefix = `PROFILE_${source.toUpperCase()}`
  const redirectUri = new URL(setting(`${prefix}_REDIRECT_URI`))
  if ((redirectUri.protocol !== "https:" && !(redirectUri.protocol === "http:" && redirectUri.hostname === "127.0.0.1")) ||
    redirectUri.pathname !== `/developer-profile/link/${source}/callback` || redirectUri.search || redirectUri.hash ||
    redirectUri.username || redirectUri.password) {
    throw new ServiceUnavailableException("Developer profile identity callback is invalid")
  }
  return {
    client_id: setting(`${prefix}_CLIENT_ID`), client_secret: setting(`${prefix}_CLIENT_SECRET`),
    redirect_uri: redirectUri.href,
  }
}

function digest(state: string) {
  return createHash("sha256").update(state).digest("hex")
}

function verifier(state: string, secret: string) {
  return createHmac("sha256", secret).update("klados-profile-pkce:" + state).digest("base64url")
}

@Injectable()
export class ProfileIdentities {
  private readonly slackKeys = import("jose").then(({ createRemoteJWKSet }) =>
    createRemoteJWKSet(new URL("https://slack.com/openid/connect/keys")))

  constructor(@Inject(EXECUTION_RUNTIME) private readonly runtime: ExecutionRuntime) {}

  async start({ db }: Principal, input: unknown) {
    const { organizationId, source } = parse(linkProfile, input)
    const { client_id, client_secret, redirect_uri } = configuration(source)
    const state = randomBytes(32).toString("hex")
    const params = new URLSearchParams({ client_id, redirect_uri, state })
    let url: URL
    if (source === "github") {
      url = new URL("https://github.com/login/oauth/authorize")
      params.set("code_challenge", createHash("sha256").update(verifier(state, client_secret)).digest("base64url"))
      params.set("code_challenge_method", "S256")
    } else {
      url = new URL("https://slack.com/openid/connect/authorize")
      params.set("response_type", "code")
      params.set("scope", "openid profile")
      params.set("nonce", digest(state))
    }
    url.search = params.toString()
    const { error } = await db.rpc("developer_profile_learning", {
      org: organizationId, operation: "link", args: { source, digest: digest(state) },
    })
    checkData(error)
    return { url: url.href }
  }

  async callback(sourceValue: string, query: unknown) {
    const source = parse(identitySource, sourceValue)
    const { state, code } = parse(callbackQuery, query)
    const db = this.runtime.database()
    const stateDigest = digest(state)
    const { data: pending, error: pendingError } = await db.from("developer_profile_link_requests")
      .select("digest").eq("digest", stateDigest).eq("source", source).gt("expires_at", new Date().toISOString()).maybeSingle()
    checkData(pendingError)
    if (!pending) throw new ForbiddenException("Link request is expired or has been used")
    const { externalUser, team } = await this.verify(source, code, state)
    const { data, error } = await db.rpc("finish_developer_profile_link", {
      state_digest: stateDigest, provider: source, external_account: externalUser, team,
    })
    checkData(error)
    if (!data) throw new ForbiddenException("Link request is expired or has been used")
  }

  async verify(source: IdentitySource, code: string, state: string) {
    const config = configuration(source)
    if (source === "github") {
      const token = z.object({ access_token: z.string().min(1) }).parse(await this.json("https://github.com/login/oauth/access_token", {
        method: "POST", body: new URLSearchParams({ ...config, code, code_verifier: verifier(state, config.client_secret) }),
      })).access_token
      const user = z.object({ id: z.number().int().positive() }).parse(await this.json("https://api.github.com/user", {
        headers: { Authorization: `Bearer ${token}` },
      }))
      return { externalUser: String(user.id), team: "" }
    }

    const token = z.object({ id_token: z.string().min(1) }).parse(await this.json("https://slack.com/api/openid.connect.token", {
      method: "POST", body: new URLSearchParams({ ...config, code, grant_type: "authorization_code" }),
    })).id_token
    const { jwtVerify } = await import("jose")
    const { payload } = await jwtVerify(token, await this.slackKeys, {
      issuer: "https://slack.com", audience: config.client_id, algorithms: ["RS256"], requiredClaims: ["exp", "sub", "nonce"],
    })
    const claims = z.object({
      nonce: z.literal(digest(state)), sub: slackId, "https://slack.com/team_id": slackId,
      "https://slack.com/user_id": slackId,
    }).parse(payload)
    if (claims.sub !== claims["https://slack.com/user_id"]) throw new ForbiddenException("Slack identity could not be verified")
    return { externalUser: claims.sub, team: claims["https://slack.com/team_id"] }
  }

  private async json(url: string, init: RequestInit): Promise<unknown> {
    const headers = new Headers(init.headers)
    headers.set("Accept", "application/json")
    const response = await fetch(url, { ...init, headers, redirect: "error", signal: AbortSignal.timeout(7000) })
    if (!response.ok) throw new ForbiddenException("Identity provider rejected verification")
    return response.json()
  }
}
