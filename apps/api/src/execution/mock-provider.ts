import type { ExecutionProvider, ExecutionStartInput } from "./provider"

export const mockExecutionEvents: { type: "start" | "cancel"; input?: ExecutionStartInput; runId?: string }[] = []

export class MockExecutionProvider implements ExecutionProvider {
  async start(input: ExecutionStartInput) {
    mockExecutionEvents.push({ type: "start", input })
  }

  async cancel(runId: string) {
    mockExecutionEvents.push({ type: "cancel", runId })
  }
}