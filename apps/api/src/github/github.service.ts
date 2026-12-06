import { createHash, randomUUID } from "node:crypto"
import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common"
import { waitUntil } from "@vercel/functions"
import { z } from "zod"
import type { Principal } from "../auth/auth.guard"
import { checkData, isManager } from "../data-errors"
import { EXECUTION_RUNTIME, type ExecutionRuntime } from "../execution/execution.service"
import { LaunchRejected } from "../execution/providers/provider.interface"
import { IntelligenceService } from "../intelligence/intelligence.service"
import { ProjectsService } from "../projects/projects.service"
import { decodeGraphify } from "../structural/graphify"
import { graphImport } from "../structural/structural.service"
import { id, parse, scope } from "../validation"
import { GitHubClient, installationOrganization, organizationInstallations, setting, verifySignature } from "./github.client"

const externalId = z.number().int().positive()
const repositoryName = z.string().toLowerCase().max(160).regex(/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/)
export const projectScope = z.strictObject(scope)
export const repositoryScope = projectScope.extend({ repositoryId: id })
export const installationScope = projectScope.extend({ installationId: externalId, page: z.number().int().min(1).max(100).default(1) })
export const connectRepository = installationScope.omit({ page: true }).extend({ githubRepositoryId: externalId })
export const repositoryEvents = repositoryScope.extend({
  event: z.enum(["push", "issues", "pull_request", "pull_request_review", "pull_request_review_comment", "issue_comment"]).optional(),
  offset: z.number().int().min(0).max(10000).default(0),
})
const finishGraph = z.union([graphImport.pick({ graphGzipBase64: true }), z.strictObject({ failed: z.literal(true) })])
const fields = "id,organization_id,project_id,repository_id,repository,default_branch,desired_revision,snapshot_revision,graph_error"
type Repository = {
  id: string; organization_id: string; project_id: string; repository_id: number; repository: string
  installation_id: number; default_branch: string; desired_revision: string; snapshot_revision: string | null
  run_revision: string; run_deadline: string
}
const eventEnvelope = z.object({
  installation: z.object({ id: externalId }),
  repository: z.object({ id: externalId, full_name: repositoryName, default_branch: z.string().max(255) }).optional(),
  sender: z.object({ login: z.string().max(100), id: externalId }).optional(),
  action: z.string().max(80).optional(),
  ref: z.string().max(500).optional(),
  before: z.string().regex(/^[0-9a-f]{40}$/).optional(),
  after: z.string().regex(/^[0-9a-f]{40}$/).optional(),
  deleted: z.boolean().optional(),
  compare: z.url().max(1000).optional(),
  repositories_removed: z.array(z.object({ id: externalId })).max(500).optional(),
}).passthrough()
const itemSchema = z.object({
  user: z.object({ login: z.string().max(100), id: externalId }).nullish(),
  title: z.string().max(1024).optional(), body: z.string().nullish(), html_url: z.url().max(1000),
  updated_at: z.iso.datetime().optional(), created_at: z.iso.datetime().optional(), submitted_at: z.iso.datetime().nullish(),
  merged: z.boolean().optional(), merged_at: z.iso.datetime().nullish(),
  commit_id: z.string().regex(/^[0-9a-f]{40}$/).optional(),
  head: z.object({ sha: z.string().regex(/^[0-9a-f]{40}$/) }).optional(),
})
const contentEvents = ["push", "issues", "pull_request", "pull_request_review", "pull_request_review_comment", "issue_comment"]

@Injectable()
export class GitHubService {
  constructor(
    @Inject(ProjectsService) private readonly projects: ProjectsService,
    @Inject(EXECUTION_RUNTIME) private readonly runtime: ExecutionRuntime,
    @Inject(IntelligenceService) private readonly intelligence: IntelligenceService,
    @Inject(GitHubClient) private readonly github: GitHubClient,
  ) {}

  async setup(principal: Principal, input: unknown) {
    const request = parse(projectScope, input)
    await this.manager(principal, request)
    return { installationIds: organizationInstallations(request.organizationId),
      installEnabled: /^[a-z0-9-]+$/.test(process.env.GITHUB_APP_SLUG ?? ""), graphEnabled: this.graphEnabled() }
  }

  async install(principal: Principal, input: unknown) {
    const request = parse(projectScope.extend({ state: z.uuid() }), input)
    await this.manager(principal, request)
    const slug = setting("GITHUB_APP_SLUG")
    if (!/^[a-z0-9-]+$/.test(slug)) throw new BadRequestException("Invalid GitHub App slug")
    const url = new URL(`https://github.com/apps/${slug}/installations/new`)
    url.searchParams.set("state", request.state)
    return { url: url.href }
  }

  async available(principal: Principal, input: unknown) {
    const request = parse(installationScope, input)
    await this.manager(principal, request)
    this.checkBinding(request.installationId, request.organizationId)
    return this.github.list(request.installationId, request.page)
  }

  async connect(principal: Principal, input: unknown) {
    const request = parse(connectRepository, input)
    await this.manager(principal, request)
    this.checkBinding(request.installationId, request.organizationId)
    const token = await this.github.token(request.installationId, request.githubRepositoryId)
    const repo = await this.github.repository(request.githubRepositoryId, token)
    if (repo.id !== request.githubRepositoryId) throw new ForbiddenException("Unexpected GitHub repository")
    const name = parse(repositoryName, repo.full_name)
    const revision = await this.github.head(repo, token)
    const db = this.runtime.database()
    const row = { organization_id: request.organizationId, project_id: request.projectId, repository_id: repo.id,
      installation_id: request.installationId, repository: name, default_branch: repo.default_branch,
      connected_by: principal.userId, desired_revision: revision }
    const inserted = await db.from("github_repositories").insert(row).select(fields).single()
    if (inserted.error?.code !== "23505") checkData(inserted.error)
    const repository = inserted.data ?? await this.reconnect(row)
    await this.dispatch(repository.id)
    return repository
  }

  private async reconnect(row: { organization_id: string; project_id: string; repository_id: number; installation_id: number;
    repository: string; default_branch: string; connected_by: string; desired_revision: string }) {
    const { data, error } = await this.runtime.database().from("github_repositories").update({
      active: true, repository: row.repository, default_branch: row.default_branch,
      desired_revision: row.desired_revision, connected_by: row.connected_by,
    }).eq("organization_id", row.organization_id).eq("project_id", row.project_id)
      .eq("installation_id", row.installation_id).eq("repository_id", row.repository_id).eq("repository", row.repository)
      .select(fields).maybeSingle()
    checkData(error)
    if (!data) throw new ForbiddenException("Repository is unavailable for connection")
    return data
  }

  async list(principal: Principal, input: unknown) {
    const request = parse(projectScope.extend({ offset: z.number().int().min(0).max(10000).default(0) }), input)
    await this.projects.requireProject(principal, request.organizationId, request.projectId)
    const { data, error } = await principal.db.from("github_repositories").select(fields)
      .eq("organization_id", request.organizationId).eq("project_id", request.projectId).eq("active", true)
      .order("id").range(request.offset, request.offset + 10)
    checkData(error)
    return { items: data!.slice(0, 10), nextOffset: data!.length > 10 ? request.offset + 10 : null }
  }

  async get(principal: Principal, input: unknown) {
    return this.lookup(principal, parse(repositoryScope, input))
  }

  async events(principal: Principal, input: unknown) {
    const { offset, event, ...scope } = parse(repositoryEvents, input)
    const repository = await this.lookup(principal, scope)
    const { data, error } = await principal.db.from("context").select("id,title,source,created_at")
      .eq("organization_id", scope.organizationId).eq("project_id", scope.projectId)
      .contains("source", { github: { repositoryId: repository.repository_id, ...(event && { event }) } })
      .order("created_at", { ascending: false }).order("id").range(offset, offset + 10)
    checkData(error)
    return { items: data!.slice(0, 10), nextOffset: data!.length > 10 ? offset + 10 : null }
  }

  async disconnect(principal: Principal, input: unknown) {
    const request = parse(repositoryScope, input)
    await this.manager(principal, request)
    const { data, error } = await this.runtime.database().from("github_repositories")
      .update({ active: false, run_id: null, run_revision: null, run_deadline: null })
      .eq("id", request.repositoryId).eq("organization_id", request.organizationId).eq("project_id", request.projectId)
      .select("id").maybeSingle()
    checkData(error)
    if (!data) throw new NotFoundException("Repository connection not found")
    return { disconnected: true }
  }

  async refresh(principal: Principal, input: unknown) {
    const request = parse(repositoryScope, input)
    await this.manager(principal, request)
    await this.lookup(principal, request)
    if (!this.graphEnabled()) throw new ServiceUnavailableException("Graph refresh is not configured for this deployment")
    const db = this.runtime.database()
    const { data: repo, error } = await db.from("github_repositories").select("*")
      .eq("id", request.repositoryId).eq("active", true).single<Repository>()
    checkData(error)
    const { revision, repository } = await this.head(repo!)
    const saved = await db.from("github_repositories").update({ desired_revision: revision, default_branch: repository.default_branch })
      .eq("id", request.repositoryId).eq("active", true)
    checkData(saved.error)
    await this.dispatch(request.repositoryId)
    return { revision }
  }

  async webhook(raw: Buffer | undefined, signature: string | undefined, delivery: string | undefined, event: string | undefined, body: unknown) {
    if (!raw || raw.length > 102400) throw new BadRequestException("Expected a GitHub JSON delivery within 100 KiB")
    verifySignature(raw, signature, setting("GITHUB_WEBHOOK_SECRET"))
    if (!event || ![...contentEvents, "installation", "installation_repositories"].includes(event)) return { accepted: true }
    const key = parse(id, delivery)
    const payload = parse(eventEnvelope, body)
    const installation = payload.installation.id
    const organization = installationOrganization(installation)
    if (!organization) return { accepted: true }
    const db = this.runtime.database()
    const seen = await db.from("github_deliveries").select("id").eq("id", key).maybeSingle()
    checkData(seen.error)
    if (seen.data) return { accepted: true }
    let projectId: string | undefined
    const params = { delivery: key, installation, repository_id_arg: payload.repository?.id ?? null,
      revoked: null as number[] | null, record_title: "", record_content: "", record_source: {}, branch: null as string | null,
      revision: null as string | null }
    if (event === "installation" || event === "installation_repositories") {
      if (event === "installation" && ["suspend", "deleted"].includes(payload.action ?? "")) params.revoked = [-1]
      else if (event === "installation_repositories" && payload.action === "removed") {
        params.revoked = (payload.repositories_removed ?? []).map(({ id }) => id)
      } else return { accepted: true }
    } else {
      if (!payload.repository) throw new BadRequestException("GitHub repository required")
      const { data: repo, error } = await db.from("github_repositories").select("*")
        .eq("installation_id", installation).eq("organization_id", organization)
        .eq("repository_id", payload.repository.id).eq("active", true).maybeSingle<Repository>()
      checkData(error)
      if (!repo || repo.repository !== payload.repository.full_name) return { accepted: true }
      projectId = repo.project_id
      const item = event === "push" ? undefined : parse(itemSchema,
        payload.comment ?? payload.review ?? payload.pull_request ?? payload.issue)
      const url = item?.html_url ?? payload.compare ?? `https://github.com/${repo.repository}`
      const headline = [repo.repository, event, payload.action ?? payload.ref, item?.title].filter(Boolean).join(" ")
      Object.assign(params, {
        record_title: headline.slice(0, 200),
        record_content: item?.body?.trim().replaceAll("\0", "").slice(0, 12000) || headline,
        record_source: { github: { event, action: payload.action, url, deliveryId: key, repositoryId: repo.repository_id,
          repository: repo.repository, author: item?.user ?? payload.sender, actor: payload.sender, timestamp: item?.submitted_at ?? item?.updated_at ??
            item?.created_at ?? this.pushTimestamp(payload.head_commit), before: payload.before,
          ...(event === "pull_request" && payload.action === "closed" && item?.user && item.merged && item.merged_at ? { mergedAt: item.merged_at } : {}),
          commit: item?.commit_id ?? item?.head?.sha ?? payload.after } },
      })
      if (event === "push" && !payload.deleted && payload.after && payload.ref === `refs/heads/${payload.repository.default_branch}`) {
        params.branch = payload.repository.default_branch
        params.revision = payload.after
      }
    }
    const { data, error } = await db.rpc("ingest_github_delivery", params)
    checkData(error)
    if (data) await this.scheduleDispatch(data, true)
    if (projectId && this.graphEnabled()) await this.intelligence.schedule(projectId, 8000)
    return { accepted: true }
  }

  private pushTimestamp(value: unknown) {
    return z.object({ timestamp: z.iso.datetime({ offset: true }) }).safeParse(value).data?.timestamp ?? new Date().toISOString()
  }

  async claim(runId: string, credential: string | undefined) {
    const repo = await this.runnerRepository(runId, credential)
    const token = await this.github.token(repo.installation_id, repo.repository_id)
    const remote = await this.github.repository(repo.repository_id, token)
    if (remote.id !== repo.repository_id || parse(repositoryName, remote.full_name) !== repo.repository) throw new ForbiddenException("GitHub repository changed")
    return { repository: repo.repository, revision: repo.run_revision, token }
  }

  async finish(runId: string, credential: string | undefined, body: unknown) {
    const claims = this.runtime.credentials.verify("gg1", credential)
    if (claims.subject !== runId) throw new ForbiddenException("GitHub refresh credential does not match")
    const outcome = parse(finishGraph, body)
    const db = this.runtime.database()
    const { data: repo, error } = await db.from("github_repositories").select("*")
      .eq("run_id", runId).eq("run_revision", claims.binding).eq("active", true)
      .gt("run_deadline", new Date().toISOString()).maybeSingle<Repository>()
    checkData(error)
    if (!repo) return { accepted: true }
    this.checkBinding(repo.installation_id, repo.organization_id)
    let graph = null
    let digest = null
    if ("graphGzipBase64" in outcome) {
      graph = decodeGraphify(outcome.graphGzipBase64)
      const artifact = JSON.stringify(graph)
      digest = createHash("sha256").update(artifact).digest("hex")
      const { error } = await db.storage.from("structural-graphs").upload(
        `${repo.organization_id}/${repo.project_id}/${digest}.json`, artifact, { contentType: "application/json", upsert: false })
      if (error && error.status !== 409 && !["409", "Duplicate", "ResourceAlreadyExists", "KeyAlreadyExists", "already_exists"].includes(error.statusCode ?? "")
        && !(error.status === 400 && /^Asset already exists$/i.test(error.message))) {
        checkData({ code: "storage" })
      }
    }
    const completed = await db.rpc("finish_github_refresh", {
      job_id: runId, artifact_digest: digest, artifact_graph: graph, failure: graph ? null : "Graphify refresh failed",
    })
    checkData(completed.error)
    if (completed.data) await this.scheduleDispatch(completed.data, true)
    return { accepted: true }
  }

  private async scheduleDispatch(repositoryId: string, verifyHead: boolean) {
    const launch = this.dispatch(repositoryId, verifyHead).catch(() => {
      console.error("GitHub refresh dispatch failed; the committed revision can be retried")
    })
    if (process.env.VERCEL === "1") waitUntil(launch)
    else await launch
  }

  private graphEnabled() {
    return process.env.VERCEL_ENV !== "production"
      || (this.runtime.currentProvider() === "google-cloud" && !!process.env.EXECUTION_SIGNING_SECRET)
  }

  private async dispatch(repositoryId: string, verifyHead = false) {
    if (!this.graphEnabled()) return
    const db = this.runtime.database()
    if (verifyHead) {
      const { data: repo, error } = await db.from("github_repositories").select("*")
        .eq("id", repositoryId).eq("active", true).maybeSingle<Repository>()
      checkData(error)
      if (!repo) return
      const { revision, repository } = await this.head(repo)
      if (revision !== repo.desired_revision || repository.default_branch !== repo.default_branch) {
        const { error } = await db.from("github_repositories")
          .update({ desired_revision: revision, default_branch: repository.default_branch })
          .eq("id", repo.id).eq("active", true).eq("desired_revision", repo.desired_revision)
        checkData(error)
      }
    }
    const provider = this.runtime.provider(this.runtime.currentProvider())
    const runId = randomUUID()
    const { data, error } = await db.rpc("reserve_github_refresh", { repo_id: repositoryId, job_id: runId }).maybeSingle<Repository>()
    checkData(error)
    if (!data) return
    try {
      const credential = this.runtime.credentials.issue("gg1", {
        subject: runId, binding: data.run_revision, expires: Date.parse(data.run_deadline),
      })
      await provider.start({ runId, credential })
    } catch (error) {
      if (!(error instanceof LaunchRejected)) return // An ambiguous launch keeps its lease until expiry.
      const released = await db.rpc("finish_github_refresh", {
        job_id: runId, artifact_digest: null, artifact_graph: null, failure: "Cloud Run rejected GitHub refresh",
      })
      checkData(released.error)
    }
  }

  private async runnerRepository(runId: string, credential: string | undefined) {
    const claims = this.runtime.credentials.verify("gg1", credential)
    if (claims.subject !== runId) throw new ForbiddenException("GitHub refresh credential does not match")
    const { data, error } = await this.runtime.database().from("github_repositories").select("*")
      .eq("run_id", runId).eq("run_revision", claims.binding).eq("active", true)
      .gt("run_deadline", new Date().toISOString()).maybeSingle<Repository>()
    checkData(error)
    if (!data) throw new NotFoundException("GitHub refresh is no longer active")
    this.checkBinding(data.installation_id, data.organization_id)
    return data
  }

  private async head(repo: Repository) {
    this.checkBinding(repo.installation_id, repo.organization_id)
    const token = await this.github.token(repo.installation_id, repo.repository_id)
    const remote = await this.github.repository(repo.repository_id, token)
    if (remote.id !== repo.repository_id || parse(repositoryName, remote.full_name) !== repo.repository) throw new ForbiddenException("GitHub repository changed")
    return { repository: remote, revision: await this.github.head(remote, token) }
  }

  private checkBinding(installationId: number, organizationId: string) {
    if (installationOrganization(installationId) !== organizationId) throw new ForbiddenException("Installation is outside this organization")
  }

  private async manager(principal: Principal, { organizationId, projectId }: z.output<typeof projectScope>) {
    if (!isManager(await this.projects.requireProject(principal, organizationId, projectId))) {
      throw new ForbiddenException("GitHub repository management requires an organization manager")
    }
  }

  private async lookup(principal: Principal, { organizationId, projectId, repositoryId }: z.output<typeof repositoryScope>) {
    await this.projects.requireProject(principal, organizationId, projectId)
    const { data, error } = await principal.db.from("github_repositories").select(fields)
      .eq("id", repositoryId).eq("organization_id", organizationId).eq("project_id", projectId).eq("active", true).maybeSingle()
    checkData(error)
    if (!data) throw new NotFoundException("Connected repository not found")
    return data
  }
}
