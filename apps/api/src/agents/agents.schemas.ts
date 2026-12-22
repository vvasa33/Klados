import { z } from "zod"
import { id, page, scope, text } from "../validation"

const capability = z.enum(["context:read", "context:write", "tasks:read", "tasks:write"])
const status = z.enum(["active", "disabled"])
const fields = {
  name: text(120),
  description: text(2000),
  modelProvider: z.string().regex(/^[a-z][a-z0-9_-]{0,49}$/),
  model: text(200),
  instructions: text(20000),
  allowedCapabilities: z.array(capability).max(4)
    .refine((value) => new Set(value).size === value.length, "Capabilities must be unique"),
  status,
}

export const createAgent = z.strictObject({
  ...scope, ...fields, allowedCapabilities: fields.allowedCapabilities.optional(), status: status.optional(),
})
export const updateAgent = z.strictObject(fields).partial()
  .refine((value) => Object.keys(value).length > 0, "Provide an update")
export const listAgents = z.strictObject({
  organizationId: id, projectId: id.optional(), ownerUserId: id.optional(), status: status.optional(), ...page,
})
