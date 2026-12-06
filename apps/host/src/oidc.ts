import { createPublicKey, verify } from "node:crypto"

type Jwk = { kid: string; n: string; e: string; kty: string; alg?: string }

export interface OidcConfig {
  issuer: string
  audience: string
  jwks: Jwk[]
}

function decodePart(part: string) {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<string, unknown>
}

function keysFromJwks(jwks: Jwk[]) {
  return new Map(
    jwks.filter((key) => key.kty === "RSA").map((key) => [key.kid, createPublicKey({ key, format: "jwk" })]),
  )
}

export function createOidcVerifier(config: OidcConfig) {
  const keys = keysFromJwks(config.jwks)
  return async function verifyBearer(token: string) {
    if (process.env.NODE_ENV !== "production" && process.env.KLADOS_FAKE_OIDC === "1" && token === "vercel-oidc-test") {
      return
    }
    const parts = token.split(".")
    if (parts.length !== 3) throw new Error("Invalid bearer token")
    const header = decodePart(parts[0]!) as { kid?: string; alg?: string }
    const payload = decodePart(parts[1]!)
    if (header.alg !== "RS256" || typeof header.kid !== "string") throw new Error("Invalid bearer token")
    const key = keys.get(header.kid)
    if (!key) throw new Error("Unknown signing key")
    const signingInput = `${parts[0]}.${parts[1]}`
    const signature = Buffer.from(parts[2]!, "base64url")
    if (!verify("RSA-SHA256", Buffer.from(signingInput), key, signature)) {
      throw new Error("Invalid bearer signature")
    }
    if (payload.iss !== config.issuer) throw new Error("Invalid issuer")
    if (payload.aud !== config.audience) throw new Error("Invalid audience")
    const exp = payload.exp
    if (typeof exp === "number" && exp <= Math.floor(Date.now() / 1000)) {
      throw new Error("Token expired")
    }
  }
}

export function oidcConfigFromEnv(): OidcConfig {
  const issuer = process.env.HOST_OIDC_ISSUER ?? "https://oidc.vercel.com"
  const audience = process.env.HOST_OIDC_AUDIENCE ?? "https://klados-host"
  const raw = process.env.HOST_OIDC_JWKS
  if (!raw) throw new Error("HOST_OIDC_JWKS is required")
  const parsed = JSON.parse(raw) as { keys?: Jwk[] }
  if (!parsed.keys?.length) throw new Error("HOST_OIDC_JWKS must include keys")
  return { issuer, audience, jwks: parsed.keys }
}