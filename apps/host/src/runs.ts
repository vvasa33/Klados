import { redactLog } from "./redact.js"
import type { RunCallbacks } from "./callbacks.js"
import type { GitService, PreparedWorktree, RepositoryRef } from "./git.js"
import { assertLockfileOnly, type PackageAllowlistEntry } from "./registry-proxy.js"
import type { HostRuntime } from "./runtime.js"
import { bwrapArgs, sandboxUidForUser, type SandboxSpec } from "./sandbox.js"

export interface StartRunInput {
  runId: string
  token: string
  organizationId: string
  userId: string
  repositories: RepositoryRef[]
  gitToken: string
  packages: PackageAllowlistEntry[]
  apiBaseUrl: string
  budget: { maxWallSeconds: number }
}

export interface RunOrchestratorDeps {
  runsRoot: string
  rootfs: string
  runtime: HostRuntime
  git: GitService
  runnerCommand: string[]
  remoteBase?: string
  waitExit?: (runId: string) => Promise<number>
  onLog?: (runId: string, line: string) => Promise<void>
}

interface ActiveRun {
  cancelled: boolean
  gitToken: string
  worktrees: PreparedWorktree[]
}

export class RunOrchestrator {
  private readonly active = new Map<string, ActiveRun>()
  private readonly secrets = new Map<string, string>()

  constructor(private readonly deps: RunOrchestratorDeps) {}

  storeGitToken(runId: string, token: string) {
    this.secrets.set(runId, token)
  }

  forgetGitToken(runId: string) {
    this.secrets.delete(runId)
  }

  async cancel(runId: string) {
    const active = this.active.get(runId)
    if (active) active.cancelled = true
    await this.deps.runtime.stopSandbox(runId)
  }

  async execute(input: StartRunInput, callbacks: RunCallbacks) {
    const gitToken = this.secrets.get(input.runId)
    if (!gitToken) throw new Error("Missing in-memory git token")
    let worktrees: PreparedWorktree[] = []
    const active: ActiveRun = { cancelled: false, gitToken, worktrees: [] }
    this.active.set(input.runId, active)
    try {
      worktrees = await this.deps.git.prepare({
        runId: input.runId,
        repositories: input.repositories,
        token: gitToken,
        runsRoot: this.deps.runsRoot,
        remoteBase: this.deps.remoteBase,
      })
      active.worktrees = worktrees
      if (active.cancelled) {
        await callbacks.outcome("cancelled", "cancelled")
        return
      }
      if (worktrees[0]) {
        await assertLockfileOnly(worktrees[0].path, input.packages)
      }
      await this.deps.runtime.ensureContainer({ orgId: input.organizationId, userId: input.userId })
      const uid = sandboxUidForUser(input.userId)
      const spec: SandboxSpec = {
        runId: input.runId,
        workdir: worktrees[0]?.path ?? `${this.deps.runsRoot}/work/${input.runId}`,
        runsRoot: this.deps.runsRoot,
        rootfs: this.deps.rootfs,
        uid,
        gid: uid,
        command: this.deps.runnerCommand,
        env: {
          RUN_TOKEN: input.token,
          RUN_ID: input.runId,
          MCP_URL: `${input.apiBaseUrl}/mcp`,
          MODEL_PROXY_URL: `http://127.0.0.1:${process.env.MODEL_PROXY_PORT ?? "19001"}`,
          WORKDIR: "/work",
        },
      }
      bwrapArgs(spec)
      await this.deps.runtime.startSandbox(spec)
      await callbacks.heartbeat()
      const exitCode = this.deps.waitExit
        ? await this.deps.waitExit(input.runId)
        : 0
      if (active.cancelled || exitCode === 130) {
        await callbacks.outcome("cancelled", "cancelled")
        return
      }
      if (exitCode === 0) {
        await this.deps.git.push({ worktrees, token: gitToken })
        await callbacks.outcome("succeeded")
      } else {
        await callbacks.outcome("failed", `sandbox exited with ${exitCode}`)
      }
    } catch (error) {
      const message = redactLog(error instanceof Error ? error.message : String(error))
      if (this.deps.onLog) await this.deps.onLog(input.runId, message)
      await callbacks.outcome("failed", message.slice(0, 2000))
    } finally {
      await this.deps.git.cleanup(worktrees)
      this.forgetGitToken(input.runId)
      this.active.delete(input.runId)
    }
  }
}