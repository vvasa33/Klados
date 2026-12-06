import { Injectable, ServiceUnavailableException } from "@nestjs/common"
import type { ExecutionProvider, ExecutionStartInput } from "./provider"

@Injectable()
export class GceExecutionProvider implements ExecutionProvider {
  private baseUrl() {
    const url = process.env.HOST_BASE_URL
    if (!url) throw new ServiceUnavailableException("Host execution is not configured")
    return url.replace(/\/$/, "")
  }

  private oidcToken() {
    const token = process.env.VERCEL_OIDC_TOKEN
    if (!token) throw new ServiceUnavailableException("Host execution is not configured")
    return token
  }

  async start(input: ExecutionStartInput) {
    await this.post("/runs", {
      runId: input.runId,
      token: input.token,
      organizationId: input.organizationId,
      userId: input.userId,
      repositories: input.repositories,
      budget: input.budget,
      gitToken: input.gitToken,
      packages: input.packages,
      apiBaseUrl: input.apiBaseUrl,
    })
  }

  async cancel(runId: string) {
    await this.post(`/runs/${runId}/cancel`, {})
  }

  private async post(path: string, body: unknown) {
    const response = await fetch(`${this.baseUrl()}${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.oidcToken()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    })
    if (!response.ok) throw new ServiceUnavailableException("Host execution is not configured")
  }
}