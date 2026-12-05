import type { ExecutionProvider } from "./provider.interface"

export class MockProvider implements ExecutionProvider {
  async start({ runId }: { runId: string }) {
    return { executionId: `mock:${runId}` }
  }

  async status() {
    return null
  }

  async cancel() {}
}
