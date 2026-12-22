import { createHmac, createSign, timingSafeEqual } from "node:crypto"
import { ForbiddenException, ServiceUnavailableException, UnauthorizedException } from "@nestjs/common"

export function setting(name: string) {
  const value = process.env[name]
  if (!value) throw new ServiceUnavailableException(`Missing configuration ${name}`)
  return value
}

export function verifySignature(body: Buffer, signature: string | undefined, secret: string) {
  if (!signature || !/^sha256=[a-f0-9]{64}$/.test(signature)) throw new UnauthorizedException("Invalid GitHub signature")
  const digest = createHmac("sha256", secret).update(body).digest()
  if (!timingSafeEqual(digest, Buffer.from(signature.slice(7), "hex"))) throw new UnauthorizedException("Invalid GitHub signature")
}

export function installationOrganization(installation: number) {
  const bindings: Record<string, string> = JSON.parse(process.env.GITHUB_INSTALLATIONS ?? "{}")
  return bindings[String(installation)]
}

export function organizationInstallations(organizationId: string) {
  const bindings: Record<string, string> = JSON.parse(process.env.GITHUB_INSTALLATIONS ?? "{}")
  return Object.entries(bindings).filter(([, org]) => org === organizationId)
    .map(([id]) => Number(id)).filter((id) => Number.isSafeInteger(id) && id > 0)
}

export type GitHubRepository = { id: number; full_name: string; default_branch: string; html_url: string }

export class GitHubClient {
  async list(installation: number, page: number) {
    const token = await this.token(installation)
    return this.request<{ repositories: GitHubRepository[] }>(`/installation/repositories?per_page=25&page=${page}`, token)
  }

  async token(installation: number, repository?: number) {
    const now = Math.floor(Date.now() / 1000)
    const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url")
    const claims = Buffer.from(JSON.stringify({ iss: setting("GITHUB_APP_ID"), iat: now - 60, exp: now + 480 })).toString("base64url")
    const data = `${header}.${claims}`
    const pem = Buffer.from(setting("GITHUB_APP_PRIVATE_KEY_BASE64"), "base64")
    const jwt = `${data}.${createSign("RSA-SHA256").update(data).sign(pem, "base64url")}`
    const result = await this.request<{ token: string }>(`/app/installations/${installation}/access_tokens`, jwt, {
      ...(repository === undefined ? {} : { repository_ids: [repository] }),
      permissions: repository === undefined ? { metadata: "read" } : { contents: "read", metadata: "read" },
    })
    return result.token
  }

  async repository(repository: number, token: string) {
    return this.request<GitHubRepository>(`/repositories/${repository}`, token)
  }

  async head(repository: GitHubRepository, token: string) {
    const data = await this.request<{ sha: string }>(
      `/repos/${repository.full_name}/commits/${encodeURIComponent(repository.default_branch)}`, token)
    if (!/^[0-9a-f]{40}$/.test(data.sha)) throw new ServiceUnavailableException("Unexpected GitHub revision")
    return data.sha
  }

  private async request<T>(path: string, token: string, body?: object): Promise<T> {
    const response = await fetch(`https://api.github.com${path}`, {
      method: body ? "POST" : "GET", body: body && JSON.stringify(body),
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28", "Content-Type": "application/json" },
      redirect: "error", signal: AbortSignal.timeout(5000),
    })
    if ([403, 404, 422].includes(response.status)) throw new ForbiddenException("GitHub installation or repository access unavailable")
    if (!response.ok) throw new ServiceUnavailableException("GitHub API unavailable")
    return response.json()
  }
}
