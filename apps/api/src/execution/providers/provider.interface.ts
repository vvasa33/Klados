export type ProviderName = "mock" | "google-cloud"
export type ExecutionState = "queued" | "running" | "completed" | "failed" | "cancelled"

export interface ExecutionProvider {
  start(input: { runId: string; credential: string }): Promise<{ executionId?: string }>
  status(runId: string, executionId?: string): Promise<{ executionId: string; state: ExecutionState } | null>
  cancel(executionId: string): Promise<void>
}

export class LaunchRejected extends Error {}
