import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { once } from "node:events"
import { createServer } from "node:http"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import { test } from "node:test"
import { createRunCallbacks } from "../src/callbacks.js"
import { createGitService, initLocalBareRepo } from "../src/git.js"
import { FakeRuntime } from "../src/runtime.js"
import { RunOrchestrator } from "../src/runs.js"

const exec = promisify(execFile)

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "klados-orch-"))
  const runsRoot = join(root, "runs")
  const mirror = join(root, "mirror")
  const bare = join(mirror, "acme", "app.git")
  await initLocalBareRepo(bare)
  const events: { path: string; body: string }[] = []
  const nest = createServer(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk as Buffer)
    events.push({ path: request.url ?? "", body: Buffer.concat(chunks).toString("utf8") })
    response.writeHead(204).end()
  })
  nest.requestTimeout = 5000
  nest.listen(0, "127.0.0.1")
  await once(nest, "listening")
  const address = nest.address()
  if (!address || typeof address === "string") throw new Error("bad nest")
  const apiBaseUrl = `http://127.0.0.1:${address.port}`
  const runtime = new FakeRuntime()
  const git = createGitService()
  const orchestrator = new RunOrchestrator({
    runsRoot,
    rootfs: "/",
    runtime,
    git,
    runnerCommand: ["true"],
    remoteBase: `file://${mirror}`,
    waitExit: (runId) => runtime.waitForExit(runId),
  })
  return { root, runsRoot, mirror, bare, apiBaseUrl, events, runtime, git, orchestrator, nest }
}

test("orchestrator reports heartbeat and success pushes", async () => {
  const fx = await fixture()
  const runId = "00000000-0000-4000-8000-0000000000bb"
  const token = "ghs_orchestrator_secret"
  const input = {
    runId,
    token: "run-jwt",
    organizationId: "00000000-0000-4000-8000-000000000001",
    userId: "00000000-0000-4000-8000-000000000011",
    repositories: [{ owner: "acme", name: "app", defaultBranch: "main" }],
    gitToken: token,
    packages: [],
    apiBaseUrl: fx.apiBaseUrl,
    budget: { maxWallSeconds: 600 },
  }
  fx.orchestrator.storeGitToken(runId, token)
  process.env.KLADOS_FAKE_HOST_AUTH = "1"
  const callbacks = createRunCallbacks(fx.apiBaseUrl, runId, { token: async () => "host-token" })
  await fx.orchestrator.execute({
    ...input,
    repositories: input.repositories,
  }, callbacks)
  assert.ok(fx.events.some(({ path }) => path.endsWith("/heartbeat")))
  assert.ok(fx.events.some(({ path, body }) => path.endsWith("/outcome") && body.includes("succeeded")))
  const branches = await exec("git", ["branch", "--list", `klados/run-${runId}`], { cwd: fx.bare })
  assert.match(branches.stdout, new RegExp(`klados/run-${runId}`))
  fx.nest.close()
  await rm(fx.root, { recursive: true, force: true })
})

test("cancel skips push", async () => {
  const fx = await fixture()
  const runId = "00000000-0000-4000-8000-0000000000cc"
  const token = "ghs_orchestrator_secret"
  const input = {
    runId,
    token: "run-jwt",
    organizationId: "00000000-0000-4000-8000-000000000001",
    userId: "00000000-0000-4000-8000-000000000011",
    repositories: [{ owner: "acme", name: "app", defaultBranch: "main" }],
    gitToken: token,
    packages: [],
    apiBaseUrl: fx.apiBaseUrl,
    budget: { maxWallSeconds: 600 },
  }
  fx.orchestrator.storeGitToken(runId, token)
  process.env.KLADOS_FAKE_HOST_AUTH = "1"
  const callbacks = createRunCallbacks(fx.apiBaseUrl, runId, { token: async () => "host-token" })
  const runPromise = fx.orchestrator.execute(input, callbacks)
  setTimeout(() => void fx.orchestrator.cancel(runId), 5)
  await runPromise
  const cancelBranches = await exec("git", ["branch", "--list", `klados/run-${runId}`], { cwd: fx.bare })
  assert.equal(cancelBranches.stdout.trim(), "")
  assert.ok(fx.events.some(({ path, body }) => path.endsWith("/outcome") && body.includes("cancelled")))
  fx.nest.close()
  await rm(fx.root, { recursive: true, force: true })
})