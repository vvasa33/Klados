import { HttpException, Inject, Injectable } from "@nestjs/common"
import { z } from "zod"
import type { Principal } from "../auth/auth.guard"
import { enforceRunScope } from "../mcp/scope"
import { checkData } from "../data-errors"
import { ProjectsService } from "../projects/projects.service"
import { parse, scope, text } from "../validation"
import { assertPublicHttpUrl } from "./ssrf"
import { WEB_PROVIDER, type WebProvider } from "./web-provider"

const quotaPerWindow = 20
const maxToolChars = 100_000
const truncatedMarker = "\n[truncated]"

const searchInput = z.strictObject({ ...scope, query: text(400) })
const fetchInput = z.strictObject({ ...scope, url: z.string().trim().min(1).max(2000) })

function utcDayStartIso() {
  const now = new Date()
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString()
}

function truncateText(value: string) {
  if (value.length <= maxToolChars) return value
  return value.slice(0, maxToolChars - truncatedMarker.length) + truncatedMarker
}

@Injectable()
export class WebService {
  constructor(
    @Inject(WEB_PROVIDER) private readonly provider: WebProvider,
    @Inject(ProjectsService) private readonly projects: ProjectsService,
  ) {}

  async search(principal: Principal, input: unknown) {
    const { organizationId, projectId, query } = parse(searchInput, input)
    enforceRunScope(principal, organizationId, projectId)
    await this.projects.requireProject(principal, organizationId, projectId)
    await this.assertUnderQuota(principal, organizationId, projectId)
    await this.insertEvent(principal, organizationId, projectId, { kind: "search", query })
    const hits = await this.provider.search(query)
    return {
      hits: hits.map((hit) => ({
        url: hit.url,
        title: hit.title,
        snippet: truncateText(hit.snippet),
      })),
    }
  }

  async fetch(principal: Principal, input: unknown) {
    const { organizationId, projectId, url } = parse(fetchInput, input)
    enforceRunScope(principal, organizationId, projectId)
    await this.projects.requireProject(principal, organizationId, projectId)
    await this.assertUnderQuota(principal, organizationId, projectId)
    await this.insertEvent(principal, organizationId, projectId, { kind: "fetch", url })
    assertPublicHttpUrl(url)
    const page = await this.provider.fetch(url)
    return {
      url: page.url,
      title: page.title,
      markdown: truncateText(page.markdown),
    }
  }

  private async assertUnderQuota(principal: Principal, organizationId: string, projectId: string) {
    const count = await this.countEvents(principal, organizationId, projectId)
    if (count >= quotaPerWindow) {
      throw new HttpException("Web tool quota exceeded", 429)
    }
  }

  private async countEvents(principal: Principal, organizationId: string, projectId: string) {
    let query = principal.db.from("run_web_events").select("id").eq("organization_id", organizationId)
      .eq("project_id", projectId)
    if (principal.run) {
      query = query.eq("run_id", principal.run.runId)
    } else {
      query = query.eq("actor_user_id", principal.userId).gte("created_at", utcDayStartIso())
    }
    const { data, error } = await query.returns<{ id: string }[]>()
    checkData(error)
    return data?.length ?? 0
  }

  private async insertEvent(
    principal: Principal,
    organizationId: string,
    projectId: string,
    event: { kind: "search"; query: string } | { kind: "fetch"; url: string },
  ) {
    const row = {
      organization_id: organizationId,
      project_id: projectId,
      run_id: principal.run?.runId ?? null,
      kind: event.kind,
      query: event.kind === "search" ? event.query : null,
      url: event.kind === "fetch" ? event.url : null,
    }
    const { error } = await principal.db.from("run_web_events").insert(row)
    checkData(error)
  }
}