export interface WebSearchHit {
  url: string
  title: string
  snippet: string
}

export interface WebPage {
  url: string
  title: string
  markdown: string
}

export interface WebProvider {
  search(query: string): Promise<WebSearchHit[]>
  fetch(url: string): Promise<WebPage>
}

export const WEB_PROVIDER = Symbol("WEB_PROVIDER")