import { ServiceUnavailableException } from "@nestjs/common"
import type { WebPage, WebProvider, WebSearchHit } from "./web-provider"

const searchUrl = "https://api.firecrawl.dev/v1/search"
const scrapeUrl = "https://api.firecrawl.dev/v1/scrape"

export class FirecrawlWebProvider implements WebProvider {
  constructor(private readonly apiKey: string) {}

  private configured() {
    if (!this.apiKey) {
      throw new ServiceUnavailableException("Web search is not configured")
    }
  }

  private async post<T>(endpoint: string, body: Record<string, unknown>): Promise<T> {
    this.configured()
    let response: Response
    try {
      response = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      })
    } catch {
      throw new ServiceUnavailableException("Web provider is unavailable")
    }
    if (!response.ok) {
      throw new ServiceUnavailableException("Web provider request failed")
    }
    return response.json() as Promise<T>
  }

  async search(query: string): Promise<WebSearchHit[]> {
    const payload = await this.post<{
      success?: boolean
      data?: { url?: string; title?: string; description?: string; markdown?: string }[]
    }>(searchUrl, { query, limit: 5 })
    const rows = Array.isArray(payload.data) ? payload.data : []
    return rows.map((row) => ({
      url: row.url ?? "",
      title: row.title ?? "",
      snippet: row.description ?? row.markdown?.slice(0, 500) ?? "",
    })).filter((hit) => hit.url.length > 0)
  }

  async fetch(url: string): Promise<WebPage> {
    const payload = await this.post<{
      success?: boolean
      data?: { url?: string; metadata?: { title?: string }; markdown?: string }
    }>(scrapeUrl, { url, formats: ["markdown"] })
    const data = payload.data ?? {}
    return {
      url: data.url ?? url,
      title: data.metadata?.title ?? "",
      markdown: data.markdown ?? "",
    }
  }
}