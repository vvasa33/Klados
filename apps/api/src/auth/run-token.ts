import { ServiceUnavailableException, UnauthorizedException } from "@nestjs/common"
import type { AuthGateway, Principal, RunClaims } from "./auth.guard"
import { peekJwtPayload, signHs256Jwt, verifyHs256Jwt } from "./jwt"

export type RunCapability = "context:read" | "context:write" | "task:result" | "web"

export interface IssueRunTokenInput {
  sub: string
  org: string
  project: string
  run_id: string
  capabilities: RunCapability[]
  exp?: number
}

const issuer = "klados"
const audience = "klados-run"

export function issueRunToken(input: IssueRunTokenInput, signingKey = process.env.RUN_TOKEN_SIGNING_KEY) {
  if (!signingKey) throw new Error("RUN_TOKEN_SIGNING_KEY is required")
  const exp = input.exp ?? Math.floor(Date.now() / 1000) + 3600
  return signHs256Jwt({
    sub: input.sub,
    org: input.org,
    project: input.project,
    run_id: input.run_id,
    capabilities: input.capabilities,
    iss: issuer,
    aud: audience,
    exp,
  }, signingKey)
}

function parseRunClaims(payload: Record<string, unknown>): RunClaims {
  const capabilities = payload.capabilities
  if (
    typeof payload.sub !== "string" || typeof payload.org !== "string" || typeof payload.project !== "string" ||
    typeof payload.run_id !== "string" || !Array.isArray(capabilities) ||
    !capabilities.every((value): value is RunCapability => typeof value === "string")
  ) {
    throw new UnauthorizedException("Invalid or expired access token")
  }
  if (payload.aud !== audience) throw new UnauthorizedException("Invalid or expired access token")
  return {
    runId: payload.run_id,
    organizationId: payload.org,
    projectId: payload.project,
    capabilities,
  }
}

export async function resolvePrincipal(gateway: AuthGateway, token: string): Promise<Principal> {
  if (peekJwtPayload(token)?.iss === issuer) {
    const signingKey = process.env.RUN_TOKEN_SIGNING_KEY
    if (!signingKey) throw new UnauthorizedException("Invalid or expired access token")
    let payload: Record<string, unknown>
    try {
      payload = verifyHs256Jwt(token, signingKey)
    } catch {
      throw new UnauthorizedException("Invalid or expired access token")
    }
    if (payload.iss !== issuer) throw new UnauthorizedException("Invalid or expired access token")
    const run = parseRunClaims(payload)
    if (!process.env.SUPABASE_JWT_SECRET && process.env.NODE_ENV === "production") {
      throw new ServiceUnavailableException("Run token database access is not configured")
    }
    const userId = payload.sub
    if (typeof userId !== "string") throw new UnauthorizedException("Invalid or expired access token")
    return { userId, db: gateway.databaseAs(userId), run }
  }

  const { data, error } = await gateway.verify(token)
  if (error && (!error.status || error.status >= 500)) {
    throw new ServiceUnavailableException("Authentication is unavailable")
  }
  if (error || !data.user) throw new UnauthorizedException("Invalid or expired access token")
  return { userId: data.user.id, db: gateway.database(token) }
}