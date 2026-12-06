import { createServer } from "node:http"
import { createGitService } from "./git.js"
import { createProductionTokenVendor, createRunCallbacks } from "./callbacks.js"
import { createOidcVerifier, oidcConfigFromEnv } from "./oidc.js"
import { DockerRuntime } from "./runtime.js"
import { RunOrchestrator } from "./runs.js"

interface StartBody {
  runId: string
  token: string
  organizationId: string
  userId: string
  repositories: { owner: string; name: string; defaultBranch: string }[]
  budget: { maxWallSeconds: number }
  gitToken: string
  packages: { ecosystem: "npm" | "pypi"; name: string; versionRange: string }[]
  apiBaseUrl: string
}

async function readJson(request: import("node:http").IncomingMessage): Promise<StartBody> {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(chunk as Buffer)
  if (!chunks.length) throw new Error("Request body is required")
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as StartBody
}

function bearer(authorization: string | undefined) {
  return /^Bearer ([^\s,]+)$/i.exec(authorization ?? "")?.[1]
}

export function createHostApp() {
  const verifyBearer = createOidcVerifier(oidcConfigFromEnv())
  const runtime = new DockerRuntime()
  const git = createGitService()
  const orchestrator = new RunOrchestrator({
    runsRoot: process.env.RUNS_ROOT ?? "/var/lib/klados/runs",
    rootfs: process.env.SANDBOX_ROOTFS ?? "/",
    runtime,
    git,
    runnerCommand: (process.env.RUNNER_COMMAND ?? "node,/work/runner/dist/main.js").split(","),
  })
  const vendor = process.env.KLADOS_FAKE_HOST_AUTH === "1"
    ? { token: async () => "host-token" }
    : createProductionTokenVendor()

  return createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost")
    const token = bearer(request.headers.authorization)
    if (!token) {
      response.writeHead(401).end()
      return
    }
    try {
      await verifyBearer(token)
    } catch {
      response.writeHead(401).end()
      return
    }

    if (request.method === "POST" && url.pathname === "/runs") {
      const body = await readJson(request)
      orchestrator.storeGitToken(body.runId, body.gitToken)
      response.writeHead(202).end()
      const callbacks = createRunCallbacks(body.apiBaseUrl, body.runId, vendor)
      void orchestrator.execute(body, callbacks)
      return
    }

    const cancel = /^\/runs\/([^/]+)\/cancel$/.exec(url.pathname)
    if (request.method === "POST" && cancel) {
      const runId = cancel[1]!
      response.writeHead(202).end()
      void orchestrator.cancel(runId)
      return
    }

    response.writeHead(404).end()
  })
}

import { pathToFileURL } from "node:url"

const port = Number(process.env.PORT ?? "8080")
const entry = process.argv[1] ? pathToFileURL(process.argv[1]).href : ""
if (entry && import.meta.url === entry) {
  createHostApp().listen(port, () => {
    console.log(`host listening on ${port}`)
  })
}