import { createHash } from "node:crypto"
import {
  BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException,
} from "@nestjs/common"
import { z } from "zod"
import type { Principal } from "../auth/auth.guard"
import { SUPABASE, type AuthGateway } from "../auth/auth.guard"
import { issueRunToken, type RunCapability } from "../auth/run-token"
import { checkData, isManager } from "../data-errors"
import { EXECUTION, type ExecutionProvider } from "../execution/provider"
import { GitHubAppService } from "../github/github-app.service"
import { OrganizationsService } from "../organizations/organizations.service"
import { id, parse } from "../validation"

const budgetSchema = z.strictObject({
  maxSubagents: z.number().int().min(0).max(10).optional().default(3),
  maxWallSeconds: z.number().int().min(60).max(7200).optional().default(1800),
  maxModelCents: z.number().int().min(1).max(100000).optional().default(500),
  webCallLimit: z.number().int().min(0).max(100).optional().default(20),
})

const rootCapabilities: RunCapability[] = ["context:read", "context:write", "task:result", "web"]

interface RunRow {
  id: string
  organization_id: string
  project_id: string
  task_id: string
  assignee_user_id: string
  parent_run_id: string | null
  status: string
  max_subagents: number
  max_wall_seconds: number
  max_model_cents: number
  web_call_limit: number
  idempotency_key: string
  heartbeat_at?: string | null
  created_at?: string
  child_count?: number
}

interface RepositoryRow {
  owner: string
  name: string
  default_branch: string
}

@Injectable()
export class RunsService {
  constructor(
    @Inject(SUPABASE) private readonly gateway: AuthGateway,
    @Inject(EXECUTION) private readonly execution: ExecutionProvider,
    @Inject(GitHubAppService) private readonly github: GitHubAppService,
    @Inject(OrganizationsService) private readonly organizations: OrganizationsService,
  ) {}

  parseBudget(input: unknown) {
    return parse(budgetSchema, input ?? {})
  }

  async repositoryLinkCount(principal: Principal, task: { organization_id: string; project_id: string; id: string }) {
    const { data, error } = await principal.db.from("task_repositories").select("repository_id")
      .eq("organization_id", task.organization_id).eq("project_id", task.project_id).eq("task_id", task.id)
      .returns<{ repository_id: string }[]>()
    checkData(error)
    return data?.length ?? 0
  }

  async launchApprovedTask(principal: Principal, task: {
    id: string; organization_id: string; project_id: string; assigned_user_id: string | null
  }, budgetInput: unknown) {
    if (!task.assigned_user_id) throw new ConflictException("Task changed or is no longer editable")
    const budget = this.parseBudget(budgetInput)
    const idempotencyKey = `task:${task.id}:attempt:1`
    const { data: runId, error } = await principal.db.rpc("launch_task", {
      task: task.id,
      max_subagents: budget.maxSubagents,
      max_wall_seconds: budget.maxWallSeconds,
      max_model_cents: budget.maxModelCents,
      web_call_limit: budget.webCallLimit,
      idempotency_key: idempotencyKey,
    }).single<string>()
    checkData(error)
    await this.startRun(runId!, task.organization_id, task.project_id, task.assigned_user_id, budget.maxWallSeconds)
    return runId!
  }

  async relaunch(principal: Principal, task: {
    id: string; organization_id: string; project_id: string; assigned_user_id: string | null; status: string
  }) {
    if (task.status !== "approved") throw new ConflictException("Invalid task transition")
    if (!task.assigned_user_id) throw new ConflictException("Task changed or is no longer editable")
    const links = await this.repositoryLinkCount(principal, task)
    if (!links) throw new BadRequestException("A linked repository is required to launch")
    await this.requireRunManager(principal, task)
    const { data: runs, error } = await principal.db.from("runs").select(
      "id,status,max_subagents,max_wall_seconds,max_model_cents,web_call_limit,parent_run_id,created_at",
    ).eq("organization_id", task.organization_id).eq("project_id", task.project_id).eq("task_id", task.id)
      .is("parent_run_id", null).order("created_at", { ascending: false }).returns<RunRow[]>()
    checkData(error)
    const latest = runs?.[0]
    if (!latest || !["failed", "cancelled"].includes(latest.status)) {
      throw new ConflictException("Task changed or the requested operation is invalid in its current state")
    }
    const attempt = (runs?.length ?? 0) + 1
    const { data: runId, error: launchError } = await principal.db.rpc("launch_task", {
      task: task.id,
      max_subagents: latest.max_subagents,
      max_wall_seconds: latest.max_wall_seconds,
      max_model_cents: latest.max_model_cents,
      web_call_limit: latest.web_call_limit,
      idempotency_key: `task:${task.id}:attempt:${attempt}`,
    }).single<string>()
    checkData(launchError)
    await this.startRun(runId!, task.organization_id, task.project_id, task.assigned_user_id, latest.max_wall_seconds)
    return runId!
  }

  async spawnChild(principal: Principal, parentRunId: string) {
    const parent = await this.getRun(principal, parentRunId)
    if (parent.parent_run_id) throw new ForbiddenException("Child runs cannot spawn subagents")
    if (parent.status !== "running") {
      throw new ConflictException("Task changed or the requested operation is invalid in its current state")
    }
    if (principal.run) {
      if (principal.run.runId !== parentRunId) throw new ForbiddenException("Run token scope mismatch")
    } else if (principal.userId !== parent.assignee_user_id) {
      throw new ForbiddenException("Only the assignee can spawn subagents")
    }
    const idempotencyKey = `child:${parentRunId}:${crypto.randomUUID()}`
    const { data: childId, error } = await principal.db.rpc("spawn_child", {
      parent: parentRunId,
      idempotency_key: idempotencyKey,
    }).single<string>()
    checkData(error)
    await this.startRun(childId!, parent.organization_id, parent.project_id, parent.assignee_user_id, parent.max_wall_seconds)
    return childId!
  }

  async spawnFromRunToken(principal: Principal) {
    if (!principal.run) throw new ForbiddenException("A run token is required")
    return this.spawnChild(principal, principal.run.runId)
  }

  async cancelActiveRun(principal: Principal, task: {
    id: string; organization_id: string; project_id: string; assigned_user_id: string | null
  }) {
    await this.requireRunManager(principal, task)
    const run = await this.activeRootRun(principal, task)
    if (!run) throw new ConflictException("Task changed or the requested operation is invalid in its current state")
    await this.execution.cancel(run.id)
    await this.applyOutcome(run.id, "cancelled", "cancelled by user")
  }

  private async startRun(
    runId: string, organizationId: string, projectId: string, assigneeUserId: string, maxWallSeconds: number,
  ) {
    const system = this.gateway.system()
    const run = await this.getRunById(system, runId)
    const repositories = await this.repositoriesForRun(system, organizationId, projectId, run.task_id)
    const token = issueRunToken({
      sub: assigneeUserId,
      org: organizationId,
      project: projectId,
      run_id: runId,
      capabilities: rootCapabilities,
      exp: Math.floor(Date.now() / 1000) + maxWallSeconds,
    })
    const hash = createHash("sha256").update(token).digest("hex")
    const { error } = await system.rpc("set_run_token_hash", { run: runId, hash })
    checkData(error)
    const { token: gitToken } = await this.github.installationToken()
    const { data: packageRows, error: packageError } = await system.from("package_allowlist")
      .select("ecosystem,name,version_range").eq("organization_id", organizationId)
      .returns<{ ecosystem: "npm" | "pypi"; name: string; version_range: string }[]>()
    checkData(packageError)
    const apiBaseUrl = (process.env.API_PUBLIC_URL ?? "https://klados.vercel.app").replace(/\/$/, "")
    await this.execution.start({
      runId,
      token,
      organizationId,
      userId: assigneeUserId,
      repositories,
      budget: {
        maxSubagents: run.max_subagents,
        maxWallSeconds: run.max_wall_seconds,
        maxModelCents: run.max_model_cents,
        webCallLimit: run.web_call_limit,
      },
      gitToken,
      packages: (packageRows ?? []).map(({ ecosystem, name, version_range }) => ({
        ecosystem, name, versionRange: version_range,
      })),
      apiBaseUrl,
    })
  }

  async appendLog(runId: string, text: string) {
    const system = this.gateway.system()
    const { error } = await system.rpc("append_run_log", { run: runId, body: text })
    checkData(error)
  }

  async heartbeat(runId: string, status?: "running") {
    const system = this.gateway.system()
    const next = status === "running" ? "running" : ""
    const { error } = await system.rpc("touch_run", { run: runId, next_status: next })
    checkData(error)
  }

  async applyOutcome(runId: string, status: "failed" | "cancelled" | "succeeded", summary?: string) {
    const system = this.gateway.system()
    const { error } = await system.rpc("apply_run_outcome", { run: runId, next_status: status, summary: summary ?? null })
    checkData(error)
  }

  async reportUsage(runId: string, modelCents: number) {
    const system = this.gateway.system()
    const { error } = await system.rpc("report_run_usage", { run: runId, model_cents: modelCents })
    checkData(error)
  }

  async reconcileStaleRuns() {
    const system = this.gateway.system()
    const { data, error } = await system.from("runs").select("id,status,heartbeat_at,created_at")
      .in("status", ["running", "starting"]).returns<RunRow[]>()
    checkData(error)
    const cutoff = Date.now() - 2 * 60 * 1000
    for (const run of data ?? []) {
      const heartbeat = run.heartbeat_at ? Date.parse(run.heartbeat_at) : 0
      const created = Date.parse(run.created_at ?? "")
      if ((heartbeat < cutoff || !run.heartbeat_at) && created < cutoff) {
        await this.applyOutcome(run.id, "failed", "heartbeat timeout")
      }
    }
  }

  private async repositoriesForRun(
    client: Principal["db"], organizationId: string, projectId: string, taskId: string,
  ) {
    const { data: links, error: linkError } = await client.from("task_repositories")
      .select("repository_id").eq("organization_id", organizationId).eq("project_id", projectId)
      .eq("task_id", taskId).returns<{ repository_id: string }[]>()
    checkData(linkError)
    const ids = links?.map(({ repository_id }) => repository_id) ?? []
    if (!ids.length) return []
    const { data, error } = await client.from("repositories").select("owner,name,default_branch")
      .eq("organization_id", organizationId).eq("project_id", projectId).in("id", ids).returns<RepositoryRow[]>()
    checkData(error)
    return (data ?? []).map(({ owner, name, default_branch }) => ({
      owner, name, defaultBranch: default_branch,
    }))
  }

  private async activeRootRun(principal: Principal, task: { organization_id: string; project_id: string; id: string }) {
    const { data, error } = await principal.db.from("runs").select("id,status")
      .eq("organization_id", task.organization_id).eq("project_id", task.project_id).eq("task_id", task.id)
      .is("parent_run_id", null).in("status", ["queued", "starting", "running"])
      .order("created_at", { ascending: false }).limit(1).maybeSingle<{ id: string; status: string }>()
    checkData(error)
    return data ?? null
  }

  private async getRun(principal: Principal, runId: string) {
    const { data, error } = await principal.db.from("runs").select(
      "id,organization_id,project_id,task_id,assignee_user_id,parent_run_id,status,max_subagents,max_wall_seconds,max_model_cents,web_call_limit,child_count",
    ).eq("id", parse(id, runId)).maybeSingle<RunRow & { child_count: number }>()
    checkData(error)
    if (!data) throw new NotFoundException("Run not found")
    if (principal.run && principal.run.runId !== data.id) {
      throw new ForbiddenException("Run token scope mismatch")
    }
    if (!principal.run) {
      await this.organizations.requireMembership(principal, data.organization_id)
    }
    return data
  }

  private async getRunById(client: Principal["db"], runId: string) {
    const { data, error } = await client.from("runs").select(
      "id,task_id,max_subagents,max_wall_seconds,max_model_cents,web_call_limit",
    ).eq("id", runId).maybeSingle<RunRow>()
    checkData(error)
    if (!data) throw new NotFoundException("Run not found")
    return data
  }

  private async requireRunManager(
    principal: Principal,
    task: { organization_id: string; assigned_user_id: string | null },
  ) {
    if (task.assigned_user_id === principal.userId) return
    if (!isManager(await this.organizations.requireMembership(principal, task.organization_id))) {
      throw new ForbiddenException("Only the assignee or a manager can perform this action")
    }
  }
}