import { createHash } from "node:crypto"
import {
  ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, ServiceUnavailableException,
} from "@nestjs/common"
import { createClient, type SupabaseClient } from "@supabase/supabase-js"
import { AgentsService } from "../agents/agents.service"
import type { Principal } from "../auth/auth.guard"
import type { ContextRecord } from "../context/context.service"
import { checkData, isManager } from "../data-errors"
import { OrganizationsService } from "../organizations/organizations.service"
import { id, parse } from "../validation"
import { authorizeRun, claimInput, finishInput, launchRun, runList, type RunInput } from "./execution.schemas"
import { LaunchRejected, type ExecutionProvider, type ProviderName } from "./providers/provider.interface"
import { GoogleCloudProvider } from "./providers/google-cloud.provider"
import { MockProvider } from "./providers/mock.provider"
import { RunCredentials } from "./run-credentials"

export const EXECUTION_RUNTIME = Symbol("EXECUTION_RUNTIME")
export const active = ["launching", "queued", "running", "cancelling"] as const
type RunStatus = typeof active[number] | "completed" | "failed" | "cancelled"
const fields = "id,organization_id,project_id,agent_id,agent_revision,initiated_by,task_id,request_id,prompt,provider,external_execution_id,status,result,error,usage,created_at,started_at,completed_at,expires_at"
const summaryFields = "id,organization_id,project_id,agent_id,initiated_by,task_id,provider,external_execution_id,status,created_at,started_at,completed_at,expires_at"
export interface AgentRun {
  id: string
  organization_id: string
  project_id: string
  agent_id: string
  agent_revision: string
  initiated_by: string
  task_id: string | null
  prompt: string
  provider: ProviderName
  external_execution_id: string | null
  status: RunStatus
  result: string | null
  error: string | null
  usage: { inputTokens: number; outputTokens: number } | null
  completed_at: string | null
  expires_at: string
}
export interface ExecutionRuntime {
  database(): SupabaseClient
  currentProvider(): ProviderName
  provider(name: ProviderName): ExecutionProvider
  credentials: RunCredentials
}

export function configuredRuntime(): ExecutionRuntime {
  const required = (name: string) => {
    const value = process.env[name]
    if (!value) throw new ServiceUnavailableException(`Missing execution configuration ${name}`)
    return value
  }
  return {
    credentials: new RunCredentials(process.env.EXECUTION_SIGNING_SECRET),
    database: () => createClient(required("SUPABASE_URL"), required("SUPABASE_SECRET_KEY"), {
      auth: { persistSession: false, autoRefreshToken: false },
    }),
    currentProvider: () => {
      const provider = process.env.EXECUTION_PROVIDER ?? "mock"
      if (provider !== "mock" && provider !== "google-cloud") throw new ServiceUnavailableException("Unsupported execution provider")
      return provider
    },
    provider: (name) => name === "mock" ? new MockProvider() : new GoogleCloudProvider(
      required("GCP_RUN_JOB"), required("GCP_WIF_AUDIENCE"), required("GCP_INVOKER_SERVICE_ACCOUNT"),
    ),
  }
}

function fingerprint({ requestId, agentId, taskId, prompt }: RunInput) {
  return createHash("sha256").update(JSON.stringify([requestId, agentId, taskId ?? null, prompt])).digest("hex")
}

function isActive(status: RunStatus) {
  return status === "launching" || status === "queued" || status === "running" || status === "cancelling"
}

@Injectable()
export class ExecutionService {
  constructor(
    @Inject(EXECUTION_RUNTIME) private readonly runtime: ExecutionRuntime,
    @Inject(AgentsService) private readonly agents: AgentsService,
    @Inject(OrganizationsService) private readonly organizations: OrganizationsService,
  ) {}

  async authorize(principal: Principal, input: unknown) {
    const request = parse(authorizeRun, input)
    const agent = await this.agents.get(principal, request.agentId)
    const role = await this.organizations.requireMembership(principal, agent.organization_id)
    if (agent.status !== "active" || agent.model_provider !== "openai" ||
      (agent.owner_user_id !== principal.userId && !isManager(role))) {
      throw new ForbiddenException("Only an owner or manager may launch an active OpenAI agent")
    }
    const expires = Date.now() + 5 * 60_000
    return {
      grant: this.runtime.credentials.issue("kg1", {
        subject: principal.userId, binding: `${fingerprint(request)}:${agent.updated_at}`, expires,
      }),
      expiresAt: new Date(expires).toISOString(),
    }
  }

  async launch(principal: Principal, input: unknown) {
    const { grant, ...request } = parse(launchRun, input)
    const authorization = this.runtime.credentials.verify("kg1", grant)
    const prefix = `${fingerprint(request)}:`
    if (authorization.subject !== principal.userId || !authorization.binding.startsWith(prefix)) {
      throw new ForbiddenException("Grant does not authorize this run")
    }
    await this.agents.get(principal, request.agentId)
    const providerName = this.runtime.currentProvider()
    const provider = this.runtime.provider(providerName)
    const { data, error } = await this.runtime.database().rpc("reserve_agent_run", {
      actor: principal.userId, request_key: request.requestId, agent_key: request.agentId,
      task_key: request.taskId ?? null, run_prompt: request.prompt, run_provider: providerName,
      expected_revision: authorization.binding.slice(prefix.length),
    }).single<{ run_id: string; created: boolean }>()
    if (error?.code === "PT409") throw new ConflictException("Request ID conflicts or the organization already has an active run")
    checkData(error)
    const { run_id: runId, created } = data!
    if (!created) return { runId }

    const run = await this.read(this.runtime.database(), runId)
    const credential = this.runtime.credentials.issue("kr1", {
      subject: runId, binding: "", expires: Date.parse(run.expires_at),
    })
    let handle: Awaited<ReturnType<ExecutionProvider["start"]>>
    try {
      handle = await provider.start({ runId, credential })
    } catch (cause) {
      const rejected = cause instanceof LaunchRejected
      await this.update(run, rejected
        ? { status: "failed", error: cause.message, completed_at: new Date().toISOString() }
        : { error: "Launch acknowledgement unavailable. Status lookup reconciles this run." })
      return { runId }
    }
    if (handle.executionId) {
      const queued = await this.update(run, { external_execution_id: handle.executionId, status: "queued", error: null })
      if (!queued) {
        const current = await this.read(this.runtime.database(), runId)
        if (current.status === "cancelling" && !current.external_execution_id) {
          await this.update(current, { external_execution_id: handle.executionId })
        }
      }
    }
    return { runId }
  }

  async list(principal: Principal, input: unknown) {
    const { organizationId, agentId, taskId, limit, offset } = parse(runList, input)
    await this.organizations.requireMembership(principal, organizationId)
    let query = principal.db.from("agent_runs").select(summaryFields).eq("organization_id", organizationId)
    if (agentId) query = query.eq("agent_id", agentId)
    if (taskId) query = query.eq("task_id", taskId)
    const { data, error } = await query.order("created_at", { ascending: false }).order("id", { ascending: false })
      .range(offset, offset + limit)
    checkData(error)
    return { items: data!.slice(0, limit), nextOffset: data!.length > limit && offset + limit <= 10000 ? offset + limit : null }
  }

  async status(principal: Principal, runId: string) {
    const run = await this.reconcile(await this.authorizedRead(principal, runId))
    return {
      runId: run.id, status: run.status, provider: run.provider, executionId: run.external_execution_id,
      completedAt: run.completed_at, error: run.error,
    }
  }

  async result(principal: Principal, runId: string) {
    const run = await this.reconcile(await this.authorizedRead(principal, runId))
    return { runId: run.id, taskId: run.task_id, status: run.status, result: run.result, error: run.error, usage: run.usage }
  }

  async cancel(principal: Principal, runId: string) {
    let run = await this.authorizedRead(principal, runId)
    const role = await this.organizations.requireMembership(principal, run.organization_id)
    if (run.initiated_by !== principal.userId && !isManager(role)) {
      throw new ForbiddenException("Only the initiating employee or a manager can cancel")
    }
    if (!isActive(run.status)) return { runId, status: run.status }
    if (run.status !== "cancelling") {
      run = await this.update(run, { status: "cancelling" }) ?? await this.read(this.runtime.database(), run.id)
    }
    if (run.status === "cancelling") run = await this.reconcile(run)
    return { runId, status: run.status }
  }

  async claim(runId: string, token: string | undefined, input: unknown) {
    this.checkCallback(runId, token)
    const { executionId } = parse(claimInput, input)
    const run = await this.read(this.runtime.database(), runId)
    this.requireFresh(run)
    if ((run.status !== "launching" && run.status !== "queued") ||
      (run.external_execution_id && run.external_execution_id !== executionId)) {
      throw new ConflictException("Run cannot be claimed")
    }
    const { agent } = await this.agentAccess(run)
    const claimed = await this.update(run, {
      status: "running", external_execution_id: executionId, started_at: new Date().toISOString(), error: null,
    })
    if (!claimed) throw new ConflictException("Run already claimed or cancelled")
    return {
      prompt: run.prompt, taskId: run.task_id, model: agent.model, instructions: agent.instructions,
      capabilities: agent.allowed_capabilities,
      mcpToken: this.runtime.credentials.issue("km1", { subject: run.id, binding: executionId, expires: Date.parse(run.expires_at) }),
    }
  }

  async finish(runId: string, token: string | undefined, input: unknown): Promise<{ status: RunStatus }> {
    this.checkCallback(runId, token)
    const body = parse(finishInput, input)
    const run = await this.read(this.runtime.database(), runId)
    if (run.status === body.status) {
      const sameBody = body.status === "completed" ? run.result === body.result : run.error === body.error
      if (!sameBody || (body.usage?.inputTokens ?? null) !== (run.usage?.inputTokens ?? null) ||
        (body.usage?.outputTokens ?? null) !== (run.usage?.outputTokens ?? null)) {
        throw new ConflictException("Run already has a different outcome")
      }
      return { status: run.status }
    }
    if (run.status === "cancelled" || run.status === "cancelling") return { status: run.status }
    this.requireFresh(run)
    if (run.status !== "running") throw new ConflictException("Run is not running")
    const updated = await this.update(run, {
      status: body.status, completed_at: new Date().toISOString(), usage: body.usage ?? null,
      result: body.status === "completed" ? body.result : null,
      error: body.status === "failed" ? body.error : null,
    })
    if (!updated) return this.finish(runId, token, body)
    return { status: updated.status }
  }

  async runnerAccess(token: string) {
    const { subject, binding } = this.runtime.credentials.verify("km1", token)
    const run = await this.read(this.runtime.database(), subject)
    this.requireFresh(run)
    if (run.status !== "running" || run.external_execution_id !== binding) throw new ForbiddenException("Runner access ended")
    return { run, ...await this.agentAccess(run) }
  }

  async publishFinding(token: string, input: { title: string; content: string }) {
    const { run } = await this.runnerAccess(token)
    const { data, error } = await this.runtime.database().rpc("publish_run_finding", {
      run_key: run.id, finding_title: input.title, finding_content: input.content,
    }).select("id,organization_id,project_id,author_user_id,type,title,content,source,created_at,updated_at")
      .single<ContextRecord>()
    checkData(error)
    return data
  }

  private async agentAccess(run: AgentRun) {
    const principal = { userId: run.initiated_by, db: this.runtime.database() }
    const role = await this.organizations.requireMembership(principal, run.organization_id)
    const agent = await this.agents.get(principal, run.agent_id)
    if (agent.status !== "active" || agent.updated_at !== run.agent_revision ||
      (agent.owner_user_id !== run.initiated_by && !isManager(role))) throw new ForbiddenException("Run authorization changed")
    return { principal, agent }
  }

  private checkCallback(runId: string, token: string | undefined) {
    const { subject } = this.runtime.credentials.verify("kr1", token)
    if (subject !== runId) throw new ForbiddenException("Credential is scoped to another run")
  }

  private requireFresh(run: AgentRun) {
    if (Date.parse(run.expires_at) <= Date.now()) throw new ForbiddenException("Run deadline expired")
  }

  private async authorizedRead(principal: Principal, runId: string) {
    const run = await this.read(principal.db, parse(id, runId))
    await this.organizations.requireMembership(principal, run.organization_id)
    return run
  }

  private async read(db: SupabaseClient, runId: string) {
    const { data, error } = await db.from("agent_runs").select(fields).eq("id", runId).maybeSingle<AgentRun>()
    checkData(error)
    if (!data) throw new NotFoundException("Run not found")
    return data
  }

  private async update(run: AgentRun, patch: Partial<AgentRun> & { started_at?: string }) {
    const { data, error } = await this.runtime.database().from("agent_runs").update(patch)
      .eq("id", run.id).eq("status", run.status).select(fields).maybeSingle<AgentRun>()
    checkData(error)
    return data
  }

  private async reconcile(run: AgentRun): Promise<AgentRun> {
    if (!isActive(run.status)) return run
    const deadline = Date.parse(run.expires_at) <= Date.now()
    const provider = this.runtime.provider(run.provider)
    const observed = await provider.status(run.id, run.external_execution_id ?? undefined).catch(() => null)
    const executionId = observed?.executionId ?? run.external_execution_id
    let patch: Partial<AgentRun> | undefined
    if (observed?.state === "cancelled" || (run.status === "cancelling" &&
      (observed?.state === "completed" || observed?.state === "failed"))) {
      patch = { status: "cancelled", completed_at: new Date().toISOString(), error: null }
    } else if (observed?.state === "failed" || observed?.state === "completed" || deadline) {
      patch = {
        status: "failed", completed_at: new Date().toISOString(),
        error: observed?.state === "completed" ? "Provider completed without a result callback"
          : deadline ? "Run deadline expired before completion" : "Cloud workload failed",
      }
    } else if (run.status === "cancelling" && executionId) {
      const acknowledged = await provider.cancel(executionId).then(() => true, () => false)
      if (acknowledged && run.provider === "mock") {
        patch = { status: "cancelled", completed_at: new Date().toISOString(), error: null }
      }
    } else if (run.status === "launching" && executionId) {
      patch = { status: "queued", error: null }
    }
    if (!patch && executionId === run.external_execution_id) return run
    return await this.update(run, { ...patch, external_execution_id: executionId }) ??
      await this.read(this.runtime.database(), run.id)
  }
}
