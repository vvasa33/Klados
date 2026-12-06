export const EXECUTION = Symbol("EXECUTION")

export interface ExecutionBudget {
  maxSubagents: number
  maxWallSeconds: number
  maxModelCents: number
  webCallLimit: number
}

export interface ExecutionPackageAllowlistEntry {
  ecosystem: "npm" | "pypi"
  name: string
  versionRange: string
}

export interface ExecutionStartInput {
  runId: string
  token: string
  organizationId: string
  userId: string
  repositories: { owner: string; name: string; defaultBranch: string }[]
  budget: ExecutionBudget
  gitToken: string
  packages: ExecutionPackageAllowlistEntry[]
  apiBaseUrl: string
}

export interface ExecutionProvider {
  start(input: ExecutionStartInput): Promise<void>
  cancel(runId: string): Promise<void>
}