declare module "@anthropic-ai/claude-agent-sdk" {
  export function runAgent(input: Record<string, unknown>): Promise<void>
}