import { getVercelOidcToken } from "@vercel/oidc"
import { LaunchRejected, type ExecutionProvider, type ExecutionState } from "./provider.interface"

type Execution = {
  name: string
  completionTime?: string
  cancelledCount?: number
  succeededCount?: number
  taskCount?: number
  runningCount?: number
  conditions?: { type?: string; state?: string; reason?: string; executionReason?: string }[]
  template?: { containers?: { env?: { name: string; value?: string }[] }[] }
}

export class GoogleCloudProvider implements ExecutionProvider {
  constructor(
    private readonly job: string,
    private readonly audience: string,
    private readonly serviceAccount: string,
  ) {
    if (!/^projects\/[a-z0-9-]+\/locations\/[a-z0-9-]+\/jobs\/[a-z0-9-]+$/.test(job)) throw new Error("Invalid Cloud Run job resource")
    if (!/^[a-z0-9.-]+@[a-z0-9.-]+\.gserviceaccount\.com$/.test(serviceAccount)) throw new Error("Invalid invoker service account")
  }

  async start({ runId, credential }: { runId: string; credential: string }) {
    const token = await this.accessToken().catch(() => { throw new LaunchRejected("Google authorization failed before launch") })
    const response = await this.request(token, `${this.job}:run`, {
      overrides: { taskCount: 1, timeout: "300s", containerOverrides: [{ name: "runner", env: [
        { name: "KLADOS_RUN_ID", value: runId },
        { name: "KLADOS_RUN_CREDENTIAL", value: credential },
        { name: "KLADOS_JOB_RESOURCE", value: this.job },
      ] }] },
    })
    if ([400, 401, 403, 404].includes(response.status)) throw new LaunchRejected("Cloud Run rejected the job request")
    if (!response.ok) throw new Error("Cloud Run did not acknowledge the launch")
    const operation: { metadata?: { name?: string }; response?: { name?: string } } = await response.json()
    const name = operation.response?.name ?? operation.metadata?.name
    return { executionId: name ? this.canonicalExecution(name) : undefined }
  }

  async status(runId: string, executionId?: string) {
    const token = await this.accessToken()
    if (executionId) {
      this.assertExecution(executionId)
      const response = await this.request(token, executionId)
      if (response.status === 404) return null
      if (!response.ok) throw new Error("Cloud Run execution lookup failed")
      return this.describe(await response.json())
    }
    let pageToken: string | undefined
    for (let page = 0; page < 3; page++) {
      const query = new URLSearchParams({ pageSize: "100", ...(pageToken ? { pageToken } : {}) })
      const response = await this.request(token, `${this.job}/executions?${query}`)
      if (!response.ok) throw new Error("Cloud Run execution discovery failed")
      const data: { executions?: Execution[]; nextPageToken?: string } = await response.json()
      const match = data.executions?.find(({ template }) => template?.containers?.some(({ env }) =>
        env?.some(({ name, value }) => name === "KLADOS_RUN_ID" && value === runId)))
      if (match) return this.describe(match)
      pageToken = data.nextPageToken
      if (!pageToken) break
    }
    return null
  }

  async cancel(executionId: string) {
    this.assertExecution(executionId)
    const response = await this.request(await this.accessToken(), `${executionId}:cancel`, {})
    if (!response.ok) throw new Error("Cloud Run cancellation was not acknowledged")
  }

  private isExecution(name: string) {
    return name.startsWith(`${this.job}/executions/`) && /^[a-z0-9-]+$/.test(name.slice(this.job.length + 12))
  }

  private canonicalExecution(name: string) {
    const resource = name.replace(/^projects\/[a-z0-9-]+/, this.job.split("/").slice(0, 2).join("/"))
    return this.isExecution(resource) ? resource : undefined
  }

  private assertExecution(name: string) {
    if (!this.isExecution(name)) throw new Error("Execution outside configured Cloud Run job")
  }

  private describe(execution: Execution): { executionId: string; state: ExecutionState } {
    const executionId = this.canonicalExecution(execution.name)
    if (!executionId) throw new Error("Unexpected execution in Cloud Run response")
    const completed = execution.conditions?.find(({ type }) => type === "Completed")
    let state: ExecutionState = execution.runningCount ? "running" : "queued"
    if (execution.cancelledCount || completed?.executionReason === "CANCELLED" || completed?.reason === "CANCELLED") state = "cancelled"
    else if (completed?.state === "CONDITION_SUCCEEDED" || (execution.taskCount && execution.succeededCount === execution.taskCount)) state = "completed"
    else if (completed?.state === "CONDITION_FAILED" || execution.completionTime) state = "failed"
    return { executionId, state }
  }

  private request(token: string, resource: string, body?: object) {
    return fetch(`https://run.googleapis.com/v2/${resource}`, {
      method: body ? "POST" : "GET",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    })
  }

  private async accessToken() {
    const sts = await fetch("https://sts.googleapis.com/v1/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
        requested_token_type: "urn:ietf:params:oauth:token-type:access_token",
        subject_token_type: "urn:ietf:params:oauth:token-type:jwt",
        subject_token: await getVercelOidcToken(),
        scope: "https://www.googleapis.com/auth/cloud-platform",
        audience: this.audience,
      }),
      signal: AbortSignal.timeout(4000),
    })
    if (!sts.ok) throw new Error("Google workload federation failed")
    const { access_token }: { access_token: string } = await sts.json()
    const impersonation = await fetch(
      `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${this.serviceAccount}:generateAccessToken`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${access_token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ scope: ["https://www.googleapis.com/auth/cloud-platform"], lifetime: "600s" }),
        signal: AbortSignal.timeout(4000),
      },
    )
    if (!impersonation.ok) throw new Error("Google invoker impersonation failed")
    const { accessToken }: { accessToken: string } = await impersonation.json()
    return accessToken
  }
}
