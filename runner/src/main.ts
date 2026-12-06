import { createAgentDriver } from "./driver.js"

const forbidden = ["ANTHROPIC_API_KEY", "GIT_TOKEN", "GITHUB_TOKEN"] as const

export async function startRunner(env: NodeJS.ProcessEnv = process.env) {
  for (const key of forbidden) {
    if (env[key]) {
      throw new Error(`Refusing to start runner with ${key} in the environment`)
    }
  }
  const runToken = env.RUN_TOKEN
  const runId = env.RUN_ID
  const mcpUrl = env.MCP_URL
  const modelProxyUrl = env.MODEL_PROXY_URL
  const workdir = env.WORKDIR
  if (!runToken || !runId || !mcpUrl || !modelProxyUrl || !workdir) {
    throw new Error("RUN_TOKEN, RUN_ID, MCP_URL, MODEL_PROXY_URL, and WORKDIR are required")
  }
  const driver = await createAgentDriver({ runToken, runId, mcpUrl, modelProxyUrl, workdir })
  await driver.run()
}

import { pathToFileURL } from "node:url"

const entry = process.argv[1] ? pathToFileURL(process.argv[1]).href : ""
if (entry && import.meta.url === entry) {
  startRunner().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  })
}