import { execFile } from "node:child_process"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { promisify } from "node:util"

const exec = promisify(execFile)

export interface RepositoryRef {
  owner: string
  name: string
  defaultBranch: string
}

export interface PreparedWorktree {
  owner: string
  name: string
  path: string
  branch: string
}

export interface GitService {
  prepare(input: {
    runId: string
    repositories: RepositoryRef[]
    token: string
    runsRoot: string
    remoteBase?: string
  }): Promise<PreparedWorktree[]>
  push(input: { worktrees: PreparedWorktree[]; token: string }): Promise<void>
  cleanup(worktrees: PreparedWorktree[]): Promise<void>
}

async function withAskpass<T>(token: string, fn: (env: NodeJS.ProcessEnv) => Promise<T>) {
  const dir = await mkdtemp(join(tmpdir(), "klados-git-"))
  const script = join(dir, "askpass.sh")
  await writeFile(script, `#!/bin/sh\necho '${token.replace(/'/g, "'\\''")}'\n`, { mode: 0o700 })
  try {
    return await fn(gitEnv({
      ...process.env,
      GIT_ASKPASS: script,
    }))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

function gitEnv(extra: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return {
    ...extra,
    GIT_TERMINAL_PROMPT: "0",
    GIT_AUTHOR_NAME: "Klados Test",
    GIT_AUTHOR_EMAIL: "test@klados.local",
    GIT_COMMITTER_NAME: "Klados Test",
    GIT_COMMITTER_EMAIL: "test@klados.local",
  }
}

async function git(cwd: string, args: string[], env: NodeJS.ProcessEnv = gitEnv()) {
  const clean = { ...env }
  if (!clean.GIT_ASKPASS) delete clean.GIT_ASKPASS
  delete clean.SSH_ASKPASS
  await exec("git", ["-c", "credential.helper=", "-c", "safe.directory=*", ...args], {
    cwd,
    env: clean,
    timeout: 15_000,
    killSignal: "SIGKILL",
  })
}

async function assertNoTokenInWorktree(workdir: string, token: string) {
  const config = await exec("git", ["config", "--list"], { cwd: workdir }).catch(() => ({ stdout: "" }))
  if (config.stdout.includes(token)) throw new Error("Token leaked into git config")
  if (token && config.stdout.toLowerCase().includes(token.toLowerCase())) {
    throw new Error("Token leaked into git config")
  }
  const walk = async (path: string) => {
    const entries = await import("node:fs/promises").then((fs) => fs.readdir(path, { withFileTypes: true }))
    for (const entry of entries) {
      if (entry.name === ".git") continue
      const full = join(path, entry.name)
      if (entry.isDirectory()) await walk(full)
      else {
        const body = await readFile(full, "utf8").catch(() => "")
        if (token && body.includes(token)) throw new Error(`Token leaked into file ${full}`)
      }
    }
  }
  await walk(workdir)
}

export function createGitService(): GitService {
  return {
    async prepare({ runId, repositories, token, runsRoot, remoteBase }) {
      const branch = `klados/run-${runId}`
      const base = remoteBase ?? "https://github.com"
      const workRoot = join(runsRoot, "work", runId)
      await mkdir(workRoot, { recursive: true })
      const prepared: PreparedWorktree[] = []
      await withAskpass(token, async (env) => {
        for (const repo of repositories) {
          const path = join(workRoot, `${repo.owner}-${repo.name}`)
          const remote = `${base.replace(/\/$/, "")}/${repo.owner}/${repo.name}.git`
          await git(workRoot, ["clone", "--no-checkout", remote, path], env)
          await git(path, ["checkout", "-B", branch, repo.defaultBranch], env)
          await assertNoTokenInWorktree(path, token)
          prepared.push({ owner: repo.owner, name: repo.name, path, branch })
        }
      })
      return prepared
    },

    async push({ worktrees, token }) {
      await withAskpass(token, async (env) => {
        for (const tree of worktrees) {
          await git(tree.path, ["push", "-u", "origin", tree.branch], env)
          await assertNoTokenInWorktree(tree.path, token)
        }
      })
    },

    async cleanup(worktrees) {
      for (const tree of worktrees) {
        await rm(tree.path, { recursive: true, force: true })
      }
    },
  }
}

export async function initLocalBareRepo(path: string, defaultBranch = "main") {
  await mkdir(dirname(path), { recursive: true })
  await exec("git", ["init", "--bare", "-b", defaultBranch, path])
  const work = await mkdtemp(join(tmpdir(), "klados-seed-"))
  try {
    const repoDir = join(work, "repo")
    await git(work, ["clone", path, "repo"])
    await writeFile(join(repoDir, "README.md"), "seed\n")
    await git(repoDir, ["add", "README.md"])
    await git(repoDir, ["config", "user.email", "test@klados.local"])
    await git(repoDir, ["config", "user.name", "Klados Test"])
    await git(repoDir, ["commit", "-m", "seed"])
    await git(repoDir, ["push", "origin", defaultBranch])
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}