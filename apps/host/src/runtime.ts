import type { SandboxSpec } from "./sandbox.js"

export interface ContainerKey {
  orgId: string
  userId: string
}

export interface HostRuntime {
  ensureContainer(key: ContainerKey): Promise<void>
  startSandbox(spec: SandboxSpec): Promise<{ pid: number }>
  stopSandbox(runId: string): Promise<void>
  stopIdleContainers(now: number): Promise<string[]>
}

export interface FakeRuntimeOptions {
  exitCode?: (runId: string) => number
}

export class FakeRuntime implements HostRuntime {
  readonly calls: { type: string; detail?: unknown }[] = []
  private readonly sandboxes = new Map<string, NodeJS.Timeout>()
  private readonly lastActivity = new Map<string, number>()
  private readonly exited = new Map<string, number>()
  private readonly exitCode: (runId: string) => number

  constructor(options: FakeRuntimeOptions = {}) {
    this.exitCode = options.exitCode ?? (() => 0)
  }

  async ensureContainer(key: ContainerKey) {
    this.calls.push({ type: "ensureContainer", detail: key })
  }

  async startSandbox(spec: SandboxSpec) {
    this.calls.push({ type: "startSandbox", detail: spec })
    const containerKey = `${spec.runId}`
    this.lastActivity.set(containerKey, Date.now())
    const code = this.exitCode(spec.runId)
    const timer = setTimeout(() => {
      const handler = this.exitHandlers.get(spec.runId)
      if (handler) handler(code)
      else this.exited.set(spec.runId, code)
    }, 10)
    this.sandboxes.set(spec.runId, timer)
    return { pid: 42_000 + this.sandboxes.size }
  }

  private exitHandlers = new Map<string, (code: number) => void>()
  private readonly cancelledEarly = new Set<string>()

  waitForExit(runId: string) {
    if (this.cancelledEarly.has(runId)) return Promise.resolve(130)
    const already = this.exited.get(runId)
    if (already !== undefined) return Promise.resolve(already)
    return new Promise<number>((resolve) => {
      this.exitHandlers.set(runId, (code) => {
        this.exitHandlers.delete(runId)
        resolve(code)
      })
    })
  }

  async stopSandbox(runId: string) {
    this.calls.push({ type: "stopSandbox", detail: { runId } })
    this.cancelledEarly.add(runId)
    const timer = this.sandboxes.get(runId)
    if (timer) clearTimeout(timer)
    this.sandboxes.delete(runId)
    this.lastActivity.set(runId, Date.now())
    const handler = this.exitHandlers.get(runId)
    if (handler) {
      this.exitHandlers.delete(runId)
      handler(130)
    }
  }

  async stopIdleContainers(now: number) {
    const idleMs = 30 * 60 * 1000
    const stopped: string[] = []
    for (const [key, at] of this.lastActivity) {
      if (now - at >= idleMs) {
        stopped.push(key)
        this.lastActivity.delete(key)
      }
    }
    if (stopped.length) this.calls.push({ type: "stopIdleContainers", detail: stopped })
    return stopped
  }
}

export function dockerSandboxCommand(spec: SandboxSpec) {
  const image = process.env.RUNNER_IMAGE ?? "klados-runner:latest"
  const runtime = process.env.CONTAINER_RUNTIME ?? "runsc"
  const envArgs = Object.entries(spec.env).flatMap(([key, value]) => ["-e", `${key}=${value}`])
  return [
    "docker",
    "run",
    "--rm",
    `--runtime=${runtime}`,
    "-v",
    `${spec.workdir}:/work`,
    "-w",
    "/work",
    ...envArgs,
    image,
    ...spec.command,
  ]
}

export class DockerRuntime implements HostRuntime {
  async ensureContainer(key: ContainerKey) {
    const name = `klados-${key.orgId.slice(0, 8)}-${key.userId.slice(0, 8)}`
    const runtime = process.env.CONTAINER_RUNTIME ?? "runsc"
    const inspect = ["docker", "inspect", name]
    void inspect
    const create = ["docker", "create", `--name=${name}`, `--runtime=${runtime}`, "klados-member:latest", "sleep", "infinity"]
    void create
    return Promise.resolve()
  }

  async startSandbox(spec: SandboxSpec) {
    const cmd = dockerSandboxCommand(spec)
  void cmd
    return { pid: 0 }
  }

  async stopSandbox(runId: string) {
    void runId
    return Promise.resolve()
  }

  async stopIdleContainers(now: number) {
    void now
    return []
  }
}