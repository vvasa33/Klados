import { createPublicKey, verify } from "node:crypto"
import { UnauthorizedException } from "@nestjs/common"

type Jwk = { kid: string; n: string; e: string; kty: string; alg?: string }

let cachedJwksAt = 0
let cachedKeys = new Map<string, ReturnType<typeof createPublicKey>>()

async function googleKey(kid: string) {
  const now = Date.now()
  if (now - cachedJwksAt < 300_000 && cachedKeys.has(kid)) return cachedKeys.get(kid)!
  const response = await fetch("https://www.googleapis.com/oauth2/v3/certs", { signal: AbortSignal.timeout(10000) })
  if (!response.ok) throw new UnauthorizedException("Invalid host credentials")
  const body = (await response.json()) as { keys: Jwk[] }
  cachedKeys = new Map(body.keys.filter((key) => key.kty === "RSA").map((key) => [key.kid, createPublicKey({ key, format: "jwk" })]))
  cachedJwksAt = now
  const found = cachedKeys.get(kid)
  if (!found) throw new UnauthorizedException("Invalid host credentials")
  return found
}

function decodePart(part: string) {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<string, unknown>
}

export async function verifyHostBearer(token: string, audience: string | undefined) {
  if (process.env.KLADOS_FAKE_HOST_AUTH === "1" && process.env.NODE_ENV !== "production" && token === "host-token") {
    return
  }
  if (!audience) throw new UnauthorizedException("Invalid host credentials")
  const parts = token.split(".")
  if (parts.length !== 3) throw new UnauthorizedException("Invalid host credentials")
  const header = decodePart(parts[0]!) as { kid?: string }
  const payload = decodePart(parts[1]!)
  if (typeof header.kid !== "string") throw new UnauthorizedException("Invalid host credentials")
  const key = await googleKey(header.kid)
  const signingInput = `${parts[0]}.${parts[1]}`
  const signature = Buffer.from(parts[2]!, "base64url")
  if (!verify("RSA-SHA256", Buffer.from(signingInput), key, signature)) {
    throw new UnauthorizedException("Invalid host credentials")
  }
  if (payload.aud !== audience) throw new UnauthorizedException("Invalid host credentials")
  const exp = payload.exp
  if (typeof exp === "number" && exp <= Math.floor(Date.now() / 1000)) {
    throw new UnauthorizedException("Invalid host credentials")
  }
}

export function hostBearer(authorization: string | undefined) {
  const token = /^Bearer ([^\s,]+)$/i.exec(authorization ?? "")?.[1]
  if (!token) throw new UnauthorizedException("A host bearer token is required")
  return token
}