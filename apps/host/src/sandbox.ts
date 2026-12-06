export const SANDBOX_ENV_KEYS = new Set(["RUN_TOKEN", "RUN_ID", "MCP_URL", "MODEL_PROXY_URL", "WORKDIR"])

const FORBIDDEN_ENV = new Set(["ANTHROPIC_API_KEY", "GIT_TOKEN", "GITHUB_TOKEN"])

export interface SandboxSpec {
  runId: string
  workdir: string
  runsRoot: string
  rootfs: string
  uid: number
  gid: number
  command: string[]
  env: Record<string, string>
}

export function assertSandboxEnv(env: Record<string, string>) {
  for (const key of Object.keys(env)) {
    if (FORBIDDEN_ENV.has(key)) {
      throw new Error(`Forbidden environment variable ${key}`)
    }
    if (!SANDBOX_ENV_KEYS.has(key)) {
      throw new Error(`Environment variable ${key} is not allowlisted`)
    }
  }
}

function assertWorkdir(workdir: string, runsRoot: string) {
  if (!workdir.startsWith("/")) throw new Error("workdir must be absolute")
  if (workdir.includes("..")) throw new Error("workdir must not contain ..")
  const normalizedRoot = runsRoot.replace(/\/+$/, "")
  const normalizedWork = workdir.replace(/\/+$/, "")
  if (normalizedWork !== normalizedRoot && !normalizedWork.startsWith(`${normalizedRoot}/`)) {
    throw new Error("workdir must be under runsRoot")
  }
}

export function bwrapArgs(spec: SandboxSpec) {
  assertWorkdir(spec.workdir, spec.runsRoot)
  assertSandboxEnv(spec.env)
  const args = [
    "bwrap",
    "--unshare-user",
    "--unshare-pid",
    "--unshare-ipc",
    "--unshare-uts",
    "--unshare-net",
    "--die-with-parent",
    `--uid=${spec.uid}`,
    `--gid=${spec.gid}`,
    "--tmpfs",
    "/tmp",
    "--ro-bind",
    spec.rootfs,
    "/",
    "--bind",
    spec.workdir,
    "/work",
    "--chdir",
    "/work",
    ...spec.command,
  ]
  return args
}

export function sandboxUidForUser(userId: string) {
  const slice = userId.replace(/-/g, "").slice(0, 8)
  const n = Number.parseInt(slice, 16)
  return 200_000 + (Number.isFinite(n) ? n % 800_000 : 0)
}