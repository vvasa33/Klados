import type { WebPage, WebProvider, WebSearchHit } from "./web-provider"

export class FakeWebProvider implements WebProvider {
  readonly searches: { query: string }[] = []
  readonly fetches: { url: string }[] = []

  async search(query: string): Promise<WebSearchHit[]> {
    this.searches.push({ query })
    return [{
      url: "https://example.com/article",
      title: "Example Article",
      snippet: "A short snippet from the fake index.",
    }]
  }

  async fetch(url: string): Promise<WebPage> {
    this.fetches.push({ url })
    return {
      url,
      title: "Example Page",
      markdown: "x".repeat(100_001),
    }
  }
}