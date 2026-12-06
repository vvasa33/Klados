import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import { test } from "node:test"
import { createGitService, initLocalBareRepo } from "../src/git.js"

const exec = promisify(execFile)

test("git prepare and push keep token out of worktree", async () => {
  const root = await mkdtemp(join(tmpdir(), "klados-git-"))
  const runsRoot = join(root, "runs")
  const mirror = join(root, "mirror")
  const bare = join(mirror, "acme", "app.git")
  const token = "ghs_test_token_secret"
  try {
    await initLocalBareRepo(bare)
    const git = createGitService()
    const runId = "00000000-0000-4000-8000-0000000000aa"
    const worktrees = await git.prepare({
      runId,
      repositories: [{ owner: "acme", name: "app", defaultBranch: "main" }],
      token,
      runsRoot,
      remoteBase: `file://${mirror}`,
    })
    assert.equal(worktrees.length, 1)
    const config = await exec("git", ["config", "--list"], { cwd: worktrees[0]!.path })
    assert.equal(config.stdout.includes(token), false)
    await git.push({ worktrees, token })
    const branches = await exec("git", ["branch", "--list", `klados/run-${runId}`], { cwd: bare })
    assert.match(branches.stdout, new RegExp(`klados/run-${runId}`))
    await git.cleanup(worktrees)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})