export const RUNNER_TOOLS = [
  "read",
  "grep",
  "edit",
  "bash",
  "git_diff",
  "git_commit",
  "context_search",
  "context_get",
  "context_publish",
  "task_submit_result",
  "web_search",
  "web_fetch",
  "run_spawn",
] as const

export type RunnerTool = (typeof RUNNER_TOOLS)[number]

export function isAllowedTool(name: string): name is RunnerTool {
  return (RUNNER_TOOLS as readonly string[]).includes(name)
}