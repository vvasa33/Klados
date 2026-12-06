import { RUNNER_TOOLS } from "./allowlist.js"

export interface AgentDriver {
  run(): Promise<void>
}

export class UnconfiguredAgentDriver implements AgentDriver {
  async run() {
    throw new Error("The Claude Agent SDK command is not configured for this runner image")
  }
}

export async function createAgentDriver(env: {
  runToken: string
  runId: string
  mcpUrl: string
  modelProxyUrl: string
  workdir: string
}): Promise<AgentDriver> {
  if (process.env.CLAUDE_SDK !== "1") return new UnconfiguredAgentDriver()
  try {
    const sdk = await import("@anthropic-ai/claude-agent-sdk") as {
      runAgent?: (input: Record<string, unknown>) => Promise<void>
    }
    if (typeof sdk.runAgent !== "function") return new UnconfiguredAgentDriver()
    return {
      async run() {
        await sdk.runAgent!({
          tools: [...RUNNER_TOOLS],
          modelBaseUrl: env.modelProxyUrl,
          mcpUrl: env.mcpUrl,
          authorization: `Bearer ${env.runToken}`,
          workdir: env.workdir,
          runId: env.runId,
        })
      },
    }
  } catch {
    return new UnconfiguredAgentDriver()
  }
}