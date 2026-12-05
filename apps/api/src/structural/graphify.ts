import { gunzipSync } from "node:zlib"
import { BadRequestException } from "@nestjs/common"
import { z } from "zod"
import { text } from "../validation"

export const entityId = text(300)
const relativePath = text(400).refine((value) => !value.startsWith("/") && !value.includes("\\") &&
  !value.includes(":") && value.split("/").every((part) => part && !part.startsWith(".") &&
    !/^(?:node_modules|credentials?|secrets?)(?:\.|$)/i.test(part) && !/\.(?:pem|key|p12|pfx)$/i.test(part)),
"Use a repository-relative source path")

const graphify = z.object({
  nodes: z.array(z.object({
    id: entityId, label: text(300), source_file: z.union([relativePath, z.literal(""), z.null()]).optional(),
    file_type: text(50).optional(), source_location: z.union([z.string().regex(/^L\d+(?:-L?\d+)?$/), z.literal(""), z.null()]).optional(),
  })).min(1).max(5000),
  links: z.array(z.object({
    source: entityId, target: entityId, relation: text(100), confidence: text(30).optional(),
  })).max(20000),
})

export type StructuralGraph = z.output<typeof graphify>

export function decodeGraphify(value: string): StructuralGraph {
  let json: unknown
  try {
    json = JSON.parse(gunzipSync(Buffer.from(value, "base64"), { maxOutputLength: 2_097_152 }).toString("utf8"))
  } catch {
    throw new BadRequestException("Expected gzip-compressed Graphify graph.json within 2 MiB")
  }
  const parsed = graphify.safeParse(json)
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 5).map(({ path, message }) => `${path.join(".")}: ${message}`)
    throw new BadRequestException(issues)
  }
  const graph = parsed.data
  const ids = new Set(graph.nodes.map(({ id }) => id))
  if (ids.size !== graph.nodes.length || graph.links.some(({ source, target }) => !ids.has(source) || !ids.has(target))) {
    throw new BadRequestException("Graphify graph contains duplicate IDs or dangling links")
  }
  return graph
}
