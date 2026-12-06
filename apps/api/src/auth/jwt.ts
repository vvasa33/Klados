import { createHmac, timingSafeEqual } from "node:crypto"

function segment(data: string) {
  return Buffer.from(data, "utf8").toString("base64url")
}

export function signHs256Jwt(payload: Record<string, unknown>, secret: string) {
  const header = segment(JSON.stringify({ alg: "HS256", typ: "JWT" }))
  const body = segment(JSON.stringify(payload))
  const signingInput = `${header}.${body}`
  const signature = createHmac("sha256", secret).update(signingInput).digest("base64url")
  return `${signingInput}.${signature}`
}

export function peekJwtPayload(token: string): Record<string, unknown> | undefined {
  const parts = token.split(".")
  if (parts.length !== 3) return undefined
  try {
    const json = Buffer.from(parts[1] ?? "", "base64url").toString("utf8")
    const payload: unknown = JSON.parse(json)
    return typeof payload === "object" && payload !== null ? payload as Record<string, unknown> : undefined
  } catch {
    return undefined
  }
}

export function verifyHs256Jwt(token: string, secret: string): Record<string, unknown> {
  const parts = token.split(".")
  if (parts.length !== 3) throw new Error("Invalid token")
  const signingInput = `${parts[0]}.${parts[1]}`
  const expected = createHmac("sha256", secret).update(signingInput).digest("base64url")
  const actual = parts[2] ?? ""
  if (expected.length !== actual.length || !timingSafeEqual(Buffer.from(expected), Buffer.from(actual))) {
    throw new Error("Invalid token")
  }
  const payload = peekJwtPayload(token)
  if (!payload) throw new Error("Invalid token")
  const exp = payload.exp
  if (typeof exp === "number" && exp <= Math.floor(Date.now() / 1000)) throw new Error("Token expired")
  return payload
}