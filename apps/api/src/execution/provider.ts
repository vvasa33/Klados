export const EXECUTION = Symbol("EXECUTION")

export interface ExecutionBudget {
  maxSubagents: number
  maxWallSeconds: number
  maxModelCents: number
  webCallLimit: number
}

export interface ExecutionStartInput {
  runId: string
  token: string
  repositories: { owner: string; name: string; defaultBranch: string }[]
  budget: ExecutionBudget
  gitToken: string
}

export interface ExecutionProvider {
  start(input: ExecutionStartInput): Promise<void>
  cancel(runId: string): Promise<void>
}