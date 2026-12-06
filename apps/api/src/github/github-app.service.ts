import { createSign } from "node:crypto"
import { Injectable, ServiceUnavailableException } from "@nestjs/common"

function signGithubAppJwt(payload: Record<string, unknown>, pem: string) {
  const segment = (data: string) => Buffer.from(data, "utf8").toString("base64url")
  const header = segment(JSON.stringify({ alg: "RS256", typ: "JWT" }))
  const body = segment(JSON.stringify(payload))
  const signingInput = `${header}.${body}`
  const signature = createSign("RSA-SHA256").update(signingInput).sign(pem, "base64url")
  return `${signingInput}.${signature}`
}

@Injectable()
export class GitHubAppService {
  async installationToken(): Promise<{ token: string; expiresAt: string }> {
    if (process.env.KLADOS_FAKE_GITHUB === "1" && process.env.NODE_ENV !== "production") {
      return { token: "ghs_test", expiresAt: new Date(Date.now() + 3600_000).toISOString() }
    }
    const appId = process.env.GITHUB_APP_ID
    const pem = process.env.GITHUB_APP_PRIVATE_KEY?.replace(/\\n/g, "\n")
    const installation = process.env.GITHUB_APP_INSTALLATION_ID
    if (!appId || !pem || !installation) {
      throw new ServiceUnavailableException("GitHub App integration is not configured")
    }
    const now = Math.floor(Date.now() / 1000)
    const jwt = signGithubAppJwt({ iss: appId, iat: now - 60, exp: now + 300 }, pem)
    const response = await fetch(`https://api.github.com/app/installations/${installation}/access_tokens`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${jwt}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      signal: AbortSignal.timeout(15000),
    })
    if (!response.ok) throw new ServiceUnavailableException("GitHub App integration is not configured")
    const data = (await response.json()) as { token: string; expires_at: string }
    return { token: data.token, expiresAt: data.expires_at }
  }
}