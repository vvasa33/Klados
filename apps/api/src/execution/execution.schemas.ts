import { z } from "zod"
import { id, page, text } from "../validation"

export const runInput = z.strictObject({
  requestId: id, agentId: id, taskId: id.optional(), prompt: text(16000),
})
export const authorizeRun = runInput.extend({ authorize: z.literal(true) })
export const launchRun = runInput.extend({ grant: text(2048) })
export const runList = z.strictObject({
  organizationId: id, agentId: id.optional(), taskId: id.optional(), ...page,
})
export const claimInput = z.strictObject({ executionId: text(400) })
const tokens = z.number().int().nonnegative().max(10000000)
const usage = z.strictObject({ inputTokens: tokens, outputTokens: tokens }).optional()
export const finishInput = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("completed"), result: text(20000), usage }),
  z.strictObject({ status: z.literal("failed"), error: text(1000), usage }),
])
export type RunInput = z.output<typeof runInput>
