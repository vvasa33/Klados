import { createHmac, timingSafeEqual } from "node:crypto"
import { ServiceUnavailableException, UnauthorizedException } from "@nestjs/common"
import { z } from "zod"

const claims = z.strictObject({ subject: z.uuid(), binding: z.string(), expires: z.number().int() })
type Claims = z.output<typeof claims>
export type CredentialKind = "kg1" | "kr1" | "km1" | "gg1" | "ki1" | "kp1"

export class RunCredentials {
  constructor(private readonly secret: string | undefined) {}

  issue(kind: CredentialKind, value: Claims) {
    const payload = Buffer.from(JSON.stringify(value)).toString("base64url")
    const message = `${kind}.${payload}`
    return `${message}.${this.sign(message).toString("base64url")}`
  }

  verify(kind: CredentialKind, token: string | undefined): Claims {
    const parts = token?.split(".")
    if (!parts || parts.length !== 3 || parts[0] !== kind || !parts[1] || !parts[2] ||
      token!.length > 2048 || !/^[A-Za-z0-9_-]+$/.test(parts[1]) || !/^[A-Za-z0-9_-]+$/.test(parts[2])) {
      throw new UnauthorizedException("Invalid run credential")
    }
    const expected = this.sign(`${kind}.${parts[1]}`)
    const actual = Buffer.from(parts[2], "base64url")
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      throw new UnauthorizedException("Invalid run credential")
    }
    const parsed = claims.safeParse(JSON.parse(Buffer.from(parts[1], "base64url").toString()))
    if (!parsed.success || parsed.data.expires <= Date.now()) throw new UnauthorizedException("Run credential expired")
    return parsed.data
  }

  private sign(message: string) {
    if (!this.secret || Buffer.byteLength(this.secret) < 32) {
      throw new ServiceUnavailableException("Execution signing is not configured")
    }
    return createHmac("sha256", this.secret).update(message).digest()
  }
}

export function bearer(header: string | undefined) {
  return /^Bearer ([^\s,]+)$/i.exec(header ?? "")?.[1]
}
