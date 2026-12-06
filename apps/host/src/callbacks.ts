export interface TokenVendor {
  token(): Promise<string>
}

export class FakeTokenVendor implements TokenVendor {
  async token() {
    return "host-token"
  }
}

export async function fetchGoogleIdToken(audience: string) {
  const url = new URL("http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity")
  url.searchParams.set("audience", audience)
  url.searchParams.set("format", "full")
  const response = await fetch(url, {
    headers: { "Metadata-Flavor": "Google" },
    signal: AbortSignal.timeout(10000),
  })
  if (!response.ok) throw new Error(`Metadata identity request failed with ${response.status}`)
  return response.text()
}

export function createProductionTokenVendor(): TokenVendor {
  return {
    async token() {
      const preset = process.env.GOOGLE_ID_TOKEN
      if (preset) return preset
      const audience = process.env.HOST_CALLBACK_AUDIENCE
      if (!audience) throw new Error("HOST_CALLBACK_AUDIENCE is not configured")
      if (process.env.METADATA_IDENTITY === "1") {
        return fetchGoogleIdToken(audience)
      }
      throw new Error("Google ID token is not available")
    },
  }
}

export interface RunCallbacks {
  heartbeat(): Promise<void>
  outcome(status: "succeeded" | "failed" | "cancelled", summary?: string): Promise<void>
  usage(modelCents: number): Promise<void>
  log(text: string): Promise<void>
}

async function post(apiBaseUrl: string, runId: string, vendor: TokenVendor, path: string, body: unknown) {
  const token = await vendor.token()
  const response = await fetch(`${apiBaseUrl.replace(/\/$/, "")}/internal/runs/${runId}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  })
  if (response.status !== 204) {
    throw new Error(`Callback ${path} failed with ${response.status}`)
  }
}

export function createRunCallbacks(apiBaseUrl: string, runId: string, vendor: TokenVendor): RunCallbacks {
  return {
    heartbeat: () => post(apiBaseUrl, runId, vendor, "/heartbeat", { status: "running" }),
    outcome: (status, summary) => post(apiBaseUrl, runId, vendor, "/outcome", { status, summary }),
    usage: (modelCents) => post(apiBaseUrl, runId, vendor, "/usage", { modelCents }),
    log: (text) => post(apiBaseUrl, runId, vendor, "/logs", { text }),
  }
}