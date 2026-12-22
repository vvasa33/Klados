import { createCipheriv, createDecipheriv, createHash, createPublicKey, randomBytes, verify } from "node:crypto"
import { BadRequestException, ForbiddenException, Injectable, ServiceUnavailableException, UnauthorizedException } from "@nestjs/common"
import { z } from "zod"

const readScope = "https://www.googleapis.com/auth/meetings.space.readonly"
const resourceId = "[A-Za-z0-9_-]+"
const spaceName = z.string().regex(new RegExp(`^spaces/${resourceId}$`))
export const conferenceName = z.string().regex(new RegExp(`^conferenceRecords/${resourceId}$`))
const transcriptName = z.string().regex(new RegExp(`^conferenceRecords/${resourceId}/transcripts/${resourceId}$`))
const timestamp = z.iso.datetime({ offset: true })
const entry = z.object({
  name: z.string().regex(new RegExp(`^conferenceRecords/${resourceId}/transcripts/${resourceId}/entries/${resourceId}$`)),
  participant: z.string().max(500), text: z.string().max(10000), startTime: timestamp, endTime: timestamp,
})
const participant = z.object({
  name: z.string().max(500),
  signedinUser: z.object({ user: z.string().max(200), displayName: z.string().max(500).optional() }).optional(),
  anonymousUser: z.object({ displayName: z.string().max(500).optional() }).optional(),
  phoneUser: z.object({ displayName: z.string().max(500).optional() }).optional(),
})
const claims = z.object({
  iss: z.enum(["https://accounts.google.com", "accounts.google.com"]), aud: z.string(),
  exp: z.number(), iat: z.number(), sub: z.string().max(200), hd: z.string().optional(), nonce: z.string().optional(),
  email: z.string().optional(), email_verified: z.boolean().optional(),
})
const jwk = z.object({ kty: z.literal("RSA"), kid: z.string(), n: z.string(), e: z.string() })
const tokenResult = z.object({ access_token: z.string().min(1), refresh_token: z.string().min(1).optional(), id_token: z.string().optional() })
const operation = z.object({ name: z.string().regex(new RegExp(`^operations/${resourceId}$`)), done: z.boolean().optional(), error: z.unknown().optional() })
export type MeetEntry = {
  segment: string; speaker: string | null; googleUser: string | null; start_at: string; end_at: string; body: string
}

export function meetConfig(name: string) {
  const value = process.env[name]
  if (!value) throw new ServiceUnavailableException("Google Meet is not configured")
  return value
}

export function meetLink(value: string) {
  const match = /^https:\/\/meet\.google\.com\/([a-z]{3}-[a-z]{4}-[a-z]{3})\/?(?:\?[^#]*)?$/.exec(value)
  if (!match?.[1]) throw new BadRequestException("Use a Google Meet link with a meeting code")
  return { code: match[1], url: `https://meet.google.com/${match[1]}` }
}

export const digest = (value: string) => createHash("sha256").update(value).digest("base64url")

export class MeetHttpError extends Error {
  constructor(readonly status: number) { super(`Google Meet request failed (${status})`) }
}

@Injectable()
export class MeetClient {
  private keys?: { values: z.infer<typeof jwk>[]; expiresAt: number }

  authorize(state: string, verifier: string) {
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth")
    url.search = new URLSearchParams({
      client_id: meetConfig("MEET_CLIENT_ID"), redirect_uri: meetConfig("MEET_REDIRECT_URI"),
      response_type: "code", access_type: "offline", prompt: "consent", scope: `openid ${readScope}`,
      hd: meetConfig("MEET_WORKSPACE_DOMAIN"), state, nonce: digest(`nonce:${verifier}`),
      code_challenge: digest(verifier), code_challenge_method: "S256",
    }).toString()
    return url.toString()
  }

  async exchange(code: string, verifier: string) {
    const token = await this.token({
      code, code_verifier: verifier, grant_type: "authorization_code", redirect_uri: meetConfig("MEET_REDIRECT_URI"),
    })
    const identity = await this.identity(token.id_token, meetConfig("MEET_CLIENT_ID"))
    if (identity.hd !== meetConfig("MEET_WORKSPACE_DOMAIN") || identity.nonce !== digest(`nonce:${verifier}`) || !token.refresh_token) {
      throw new ForbiddenException("Connect an account from the pilot Google Workspace")
    }
    return { googleUser: `users/${identity.sub}`, encrypted: this.encrypt(token.refresh_token) }
  }

  async assertIngress(token: string | undefined, audience: string, serviceAccount: string) {
    const identity = await this.identity(token, audience)
    if (identity.email_verified !== true || identity.email !== serviceAccount) {
      throw new UnauthorizedException("Invalid Google service identity")
    }
  }

  async refresh(encrypted: string) {
    return (await this.token({ grant_type: "refresh_token", refresh_token: this.decrypt(encrypted) })).access_token
  }

  async activeConference(access: string, code: string) {
    const result = z.object({
      name: spaceName, activeConference: z.object({ conferenceRecord: conferenceName }).optional(),
    }).parse(await this.get(access, `spaces/${code}`))
    if (!result.activeConference) throw new BadRequestException("Join the Meet call before registering it in Klados")
    return { space: result.name, conference: result.activeConference.conferenceRecord }
  }

  async subscribe(access: string, space: string) {
    const response = await this.request("https://workspaceevents.googleapis.com/v1/subscriptions", {
      method: "POST", headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        targetResource: `//meet.googleapis.com/${spaceName.parse(space)}`,
        eventTypes: ["google.workspace.meet.transcript.v2.fileGenerated"],
        notificationEndpoint: { pubsubTopic: meetConfig("MEET_PUBSUB_TOPIC") },
        payloadOptions: { includeResource: false }, ttl: "86400s",
      }),
    })
    return operation.parse(response).name
  }

  async transcript(access: string, conference: string, finalAttempt: boolean) {
    const key = conferenceName.parse(conference)
    const record = z.object({ endTime: timestamp.optional(), startTime: timestamp.optional() }).parse(await this.get(access, key))
    if (!record.endTime) return null
    const sessions = await this.pages(access, `${key}/transcripts`, "transcripts", z.object({
      name: transcriptName, state: z.enum(["STATE_UNSPECIFIED", "STARTED", "ENDED", "FILE_GENERATED"]),
      startTime: timestamp.optional(), endTime: timestamp.optional(),
    }))
    if (!sessions.length || (!finalAttempt && sessions.some(({ state }) => state !== "FILE_GENERATED"))) return null

    const speakers = await this.pages(access, `${key}/participants`, "participants", participant)
    const byName = new Map(speakers.map((speaker) => [speaker.name, speaker]))
    const entries: MeetEntry[] = []
    let incomplete = false
    for (const session of sessions) {
      if (session.state !== "FILE_GENERATED") { incomplete = true; continue }
      if (!session.name.startsWith(`${key}/transcripts/`)) throw new Error("Unexpected transcript resource")
      const lines = await this.pages(access, `${session.name}/entries`, "transcriptEntries", entry)
      if (!lines.some((line) => line.text.trim())) incomplete = true
      for (const line of lines) {
        if (!line.name.startsWith(`${session.name}/entries/`)) throw new Error("Unexpected transcript entry")
        if (!line.text.trim()) continue
        const speaker = byName.get(line.participant)
        entries.push({
          segment: line.name, body: line.text, start_at: line.startTime, end_at: line.endTime,
          speaker: speaker?.signedinUser?.displayName ?? speaker?.anonymousUser?.displayName ?? speaker?.phoneUser?.displayName ?? null,
          googleUser: speaker?.signedinUser?.user ?? null,
        })
      }
    }
    // A pause or late start is detectable from sessions, but silent gaps within a session are not.
    const first = sessions.reduce((start, session) => session.startTime ? Math.min(start, Date.parse(session.startTime)) : start, Infinity)
    const last = sessions.reduce((end, session) => session.endTime ? Math.max(end, Date.parse(session.endTime)) : end, 0)
    const conferenceStart = record.startTime
    return entries.length ? { entries, incomplete: incomplete || sessions.length > 1 ||
      Boolean(conferenceStart && Number.isFinite(first) && first - Date.parse(conferenceStart) > 120000) ||
      (last > 0 && Date.parse(record.endTime) - last > 120000) } : null
  }

  private async pages<T>(access: string, path: string, field: "participants" | "transcripts" | "transcriptEntries", schema: z.ZodType<T>) {
    const output: T[] = []
    let next: string | undefined
    for (let page = 0; page < 120; page++) {
      const query = new URLSearchParams({ pageSize: "100", ...(next ? { pageToken: next } : {}) })
      const value = z.looseObject({ nextPageToken: z.string().optional() }).parse(await this.get(access, `${path}?${query}`))
      output.push(...z.array(schema).parse(value[field] ?? []))
      next = value.nextPageToken
      if (!next) return output
    }
    throw new Error("Meet pagination limit exceeded")
  }

  private async identity(token: string | undefined, audience: string) {
    try {
      if (!token || token.length > 8192) throw new Error("Token absent")
      const [header, payload, signature, extra] = token.split(".")
      if (!header || !payload || !signature || extra !== undefined) throw new Error("Token format")
      const decoded = z.object({ alg: z.literal("RS256"), kid: z.string() })
        .parse(JSON.parse(Buffer.from(header, "base64url").toString()))
      if (!this.keys || this.keys.expiresAt <= Date.now() || !this.keys.values.some(({ kid }) => kid === decoded.kid)) {
        const response = await this.request("https://www.googleapis.com/oauth2/v3/certs")
        this.keys = { values: z.object({ keys: z.array(jwk) }).parse(response).keys, expiresAt: Date.now() + 600000 }
      }
      const key = this.keys.values.find(({ kid }) => kid === decoded.kid)
      if (!key || !verify("RSA-SHA256", Buffer.from(`${header}.${payload}`),
        createPublicKey({ key, format: "jwk" }), Buffer.from(signature, "base64url"))) throw new Error("Token signature")
      const result = claims.parse(JSON.parse(Buffer.from(payload, "base64url").toString()))
      const now = Date.now() / 1000
      if (result.aud !== audience || result.exp <= now || result.iat > now + 30) throw new Error("Token claims")
      return result
    } catch {
      throw new UnauthorizedException("Invalid Google identity")
    }
  }

  private key() {
    const key = Buffer.from(meetConfig("MEET_TOKEN_KEY"), "base64")
    if (key.length !== 32) throw new ServiceUnavailableException("Google Meet encryption is unavailable")
    return key
  }

  private encrypt(value: string) {
    const iv = randomBytes(12)
    const cipher = createCipheriv("aes-256-gcm", this.key(), iv)
    const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()])
    return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64")
  }

  private decrypt(value: string) {
    const buffer = Buffer.from(value, "base64")
    const cipher = createDecipheriv("aes-256-gcm", this.key(), buffer.subarray(0, 12))
    cipher.setAuthTag(buffer.subarray(12, 28))
    return Buffer.concat([cipher.update(buffer.subarray(28)), cipher.final()]).toString("utf8")
  }

  private async token(params: Record<string, string>) {
    return tokenResult.parse(await this.request("https://oauth2.googleapis.com/token", {
      method: "POST", body: new URLSearchParams({
        client_id: meetConfig("MEET_CLIENT_ID"), client_secret: meetConfig("MEET_CLIENT_SECRET"), ...params,
      }),
    }))
  }

  private get(access: string, path: string) {
    return this.request(`https://meet.googleapis.com/v2/${path}`, { headers: { Authorization: `Bearer ${access}` } })
  }

  private async request(url: string, init: RequestInit = {}): Promise<unknown> {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(5000), redirect: "error" })
    if (!response.ok) throw new MeetHttpError(response.status)
    return response.json()
  }
}
