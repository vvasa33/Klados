import { createServer } from "node:http"

export interface ModelProxyOptions {
  anthropicBase?: string
  anthropicKey?: string
  runToken: string
  runId: string
  apiBaseUrl: string
  reportUsage(modelCents: number): Promise<void>
}

export function createModelProxy(options: ModelProxyOptions) {
  const anthropicBase = (options.anthropicBase ?? "https://api.anthropic.com").replace(/\/$/, "")
  const server = createServer(async (request, response) => {
    if (request.url !== "/v1/messages" || request.method !== "POST") {
      response.writeHead(404).end()
      return
    }
    const auth = request.headers.authorization ?? ""
    const token = /^Bearer (.+)$/i.exec(auth)?.[1]
    if (!token || token !== options.runToken) {
      response.writeHead(401).end()
      return
    }
    const key = options.anthropicKey ?? process.env.ANTHROPIC_API_KEY
    if (!key) {
      response.writeHead(503).end()
      return
    }
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk as Buffer)
    const upstream = await fetch(`${anthropicBase}/v1/messages`, {
      method: "POST",
      headers: {
        "x-api-key": key,
        "Content-Type": "application/json",
        "anthropic-version": request.headers["anthropic-version"]?.toString() ?? "2023-06-01",
      },
      body: Buffer.concat(chunks),
      signal: AbortSignal.timeout(120000),
    })
    const body = Buffer.from(await upstream.arrayBuffer())
  if (upstream.ok) {
      const text = body.toString("utf8")
      if (text.includes(key)) {
        throw new Error("Anthropic API key echoed in response")
      }
      let modelCents = 1
      try {
        const parsed = JSON.parse(text) as { usage?: { output_tokens?: number } }
        modelCents = Math.max(1, Math.ceil((parsed.usage?.output_tokens ?? 1) / 100))
      } catch {
        modelCents = 1
      }
      await options.reportUsage(modelCents)
    }
    response.writeHead(upstream.status, { "Content-Type": upstream.headers.get("content-type") ?? "application/json" })
    response.end(body)
  })
  return server
}