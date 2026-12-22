import { createHash } from "node:crypto"
import { ForbiddenException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common"
import { z } from "zod"
import type { Principal } from "../auth/auth.guard"
import { checkData, isManager } from "../data-errors"
import { ProjectsService } from "../projects/projects.service"
import { id, parse, scope, text } from "../validation"
import { decodeGraphify, entityId, type StructuralGraph } from "./graphify"

const repository = z.string().regex(/^[a-z0-9][a-z0-9._/-]{0,159}$/)
const revision = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/)
const key = z.strictObject({ ...scope, repository })
export const graphImport = key.extend({
  revision, generatedAt: z.iso.datetime(),
  graphGzipBase64: z.string().min(4).max(90000).regex(/^[A-Za-z0-9+/]+={0,2}$/),
})
const pagination = { offset: z.number().int().min(0).max(20000).optional(), limit: z.number().int().min(1).max(10).optional() }
export const graphSearch = key.extend({ q: text(120), sourceRevision: revision.optional(), ...pagination })
export const graphEntity = key.extend({ entityId, graphId: id.optional(), ...pagination })
const metadata = "id,organization_id,project_id,repository,revision,generated_at,imported_at,digest"
type Snapshot = {
  id: string
  organization_id: string
  project_id: string
  repository: string
  revision: string
  generated_at: string
  imported_at: string
  digest: string
  graph: StructuralGraph
}

@Injectable()
export class StructuralService {
  constructor(@Inject(ProjectsService) private readonly projects: ProjectsService) {}

  async import(principal: Principal, input: z.output<typeof graphImport>) {
    const { organizationId, projectId, repository, revision, generatedAt, graphGzipBase64 } = parse(graphImport, input)
    if (!isManager(await this.projects.requireProject(principal, organizationId, projectId))) {
      throw new ForbiddenException("Only project organization managers can import graphs")
    }
    const graph = decodeGraphify(graphGzipBase64)
    const artifact = JSON.stringify(graph)
    const digest = createHash("sha256").update(artifact).digest("hex")
    const object = `${organizationId}/${projectId}/${digest}.json`
    const upload = await principal.db.storage.from("structural-graphs").upload(object, artifact, {
      contentType: "application/json", upsert: false,
    })
    if (upload.error && !("statusCode" in upload.error && String(upload.error.statusCode) === "409")) {
      throw new ServiceUnavailableException("Graph artifact upload failed")
    }
    const row = { organization_id: organizationId, project_id: projectId, repository, revision, generated_at: generatedAt, digest, graph }
    const saved = await principal.db.from("structural_graphs").insert(row).select(metadata).single()
    if (saved.error?.code !== "23505") {
      checkData(saved.error)
      return saved.data
    }
    const existing = await principal.db.from("structural_graphs").select(metadata)
      .eq("organization_id", organizationId).eq("project_id", projectId).eq("repository", repository)
      .eq("revision", revision).eq("digest", digest).single()
    checkData(existing.error)
    return existing.data
  }

  async search(principal: Principal, input: z.output<typeof graphSearch>) {
    const request = parse(graphSearch, input)
    const { graph, ...snapshot } = await this.snapshot(principal, request)
    const terms = request.q.toLowerCase().split(/\s+/)
    const matches = graph.nodes.filter((node) => {
      const haystack = `${node.id} ${node.label} ${node.source_file ?? ""}`.toLowerCase()
      return terms.every((term) => haystack.includes(term))
    })
    return {
      snapshot,
      stale: request.sourceRevision === undefined ? null : request.sourceRevision !== snapshot.revision,
      ...this.page(matches, request),
    }
  }

  async entity(principal: Principal, input: z.output<typeof graphEntity>) {
    const request = parse(graphEntity, input)
    const { graph, ...snapshot } = await this.snapshot(principal, request)
    const entity = graph.nodes.find(({ id }) => id === request.entityId)
    if (!entity) throw new NotFoundException("Structural entity not found")
    const links = graph.links.filter(({ source, target }) => source === entity.id || target === entity.id)
    const nodes = new Map(graph.nodes.map((node) => [node.id, node]))
    const page = this.page(links, request)
    const related = await principal.db.from("context").select("id,title,type")
      .eq("organization_id", snapshot.organization_id).eq("project_id", snapshot.project_id)
      .contains("source", { structural: { graphId: snapshot.id, entityId: entity.id } })
      .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(5)
    checkData(related.error)
    return {
      snapshot, entity, relatedContext: related.data,
      relationships: page.items.map((edge) => ({
        ...edge, entity: nodes.get(edge.source === entity.id ? edge.target : edge.source),
      })),
      nextOffset: page.nextOffset,
    }
  }

  private async snapshot(principal: Principal, request: z.output<typeof key> & { graphId?: string }) {
    const { organizationId, projectId, repository, graphId } = request
    await this.projects.requireProject(principal, organizationId, projectId)
    let query = principal.db.from("structural_graphs").select(`${metadata},graph`)
      .eq("organization_id", organizationId).eq("project_id", projectId).eq("repository", repository)
    if (graphId) query = query.eq("id", graphId)
    else {
      const { data: github, error } = await principal.db.from("github_repositories").select("snapshot_id")
        .eq("organization_id", organizationId).eq("project_id", projectId)
        .eq("repository", repository).eq("active", true).maybeSingle<{ snapshot_id: string | null }>()
      checkData(error)
      if (github?.snapshot_id) query = query.eq("id", github.snapshot_id)
    }
    const { data, error } = await query.order("generated_at", { ascending: false })
      .order("imported_at", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle<Snapshot>()
    checkData(error)
    if (!data) throw new NotFoundException("Structural graph not found")
    return data
  }

  private page<T>(items: T[], { offset = 0, limit = 5 }: { offset?: number; limit?: number }) {
    return { items: items.slice(offset, offset + limit), nextOffset: offset + limit < items.length ? offset + limit : null }
  }
}
