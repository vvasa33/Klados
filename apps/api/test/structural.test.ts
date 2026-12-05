import "reflect-metadata"
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { test } from "node:test"
import { gzipSync } from "node:zlib"
import { decodeGraphify } from "../src/structural/graphify"
import { connectMcp, deny, invoke } from "./support/mcp"
import { fixtures, workspace } from "./support/workspace"

const sample = {
  nodes: [
    { id: "mcp", label: "McpService", source_file: "apps/api/src/mcp/mcp.service.ts", metadata: { discarded: "private" } },
    { id: "context", label: "ContextService", source_file: "apps/api/src/context/context.service.ts" },
  ],
  links: [{ source: "mcp", target: "context", relation: "references", context: "discard me" }],
}
const encode = (value: unknown) => gzipSync(JSON.stringify(value)).toString("base64")

test("Graphify adapter rejects invalid links, source paths and inflated artifacts", () => {
  assert.equal("metadata" in decodeGraphify(encode(sample)).nodes[0]!, false)
  assert.throws(() => decodeGraphify(encode({ ...sample, links: [{ source: "mcp", target: "absent", relation: "references" }] })))
  assert.throws(() => decodeGraphify(encode({ ...sample, nodes: [{ id: "1", label: "secret", source_file: ".env" }] })))
  assert.throws(() => decodeGraphify(encode("x".repeat(2_097_153))))
})

type Snapshot = { id: string; revision: string; digest: string }
type Search = { snapshot: Snapshot; stale: boolean | null; items: { id: string; label: string }[] }
type Entity = { relationships: { relation: string }[]; relatedContext: { id: string }[] }

test("MCP graph import, pinned relationships, findings, refresh and tenant isolation", async () => {
  const ws = await workspace(undefined, "owner")
  const clients: Awaited<ReturnType<typeof connectMcp>>[] = []
  try {
    for (const [id, token] of [[fixtures.alice, "alice-token"], [fixtures.bob, "bob-token"], [fixtures.carol, "carol-token"]] as const) {
      clients.push(await connectMcp(ws.url, { id, token }))
    }
    const [manager, colleague, outsider] = clients
    assert(manager && colleague && outsider)
    const scope = { organizationId: fixtures.lab, projectId: fixtures.project, repository: "vvasa33/klados" }
    const artifact = process.env.KLADOS_GRAPHIFY_FIXTURE
      ? gzipSync(await readFile(process.env.KLADOS_GRAPHIFY_FIXTURE)).toString("base64") : encode(sample)
    const revision = process.env.KLADOS_GRAPHIFY_REVISION ?? "a".repeat(40)
    const payload = { ...scope, revision, generatedAt: "2026-12-05T12:00:00Z", graphGzipBase64: artifact }
    await deny(colleague, "import_structural_graph", payload, 403)
    await deny(outsider, "import_structural_graph", payload, 404)
    const first = await invoke<Snapshot>(manager, "import_structural_graph", payload)
    assert.equal((await invoke<Snapshot>(manager, "import_structural_graph", payload)).id, first.id)
    const search = await invoke<Search>(manager, "search_structural_context", { ...scope, q: "McpService", sourceRevision: revision })
    assert.equal(search.stale, false)
    const entityId = search.items.find(({ label }) => label === "McpService")?.id
    assert(entityId)
    const reference = { graphId: first.id, entityId }
    const lookup = { ...scope, ...reference }
    assert((await invoke<Entity>(manager, "get_structural_entity", lookup)).relationships.length > 0)
    const finding = await invoke<{ id: string }>(manager, "publish_context", {
      organizationId: scope.organizationId, projectId: scope.projectId,
      type: "finding", title: "MCP structure", content: "Review the MCP service boundaries.",
      source: { structural: reference },
    })
    const retrieved = await invoke<{ source: { structural: typeof reference } }>(colleague, "get_context", { contextId: finding.id })
    assert.deepEqual(retrieved.source.structural, reference)
    assert.deepEqual((await invoke<Entity>(colleague, "get_structural_entity", lookup)).relatedContext.map(({ id }) => id), [finding.id])
    await deny(outsider, "get_structural_entity", lookup, 404)
    await deny(outsider, "search_structural_context", { ...scope, q: "McpService" }, 404)
    await deny(colleague, "get_structural_entity", { ...lookup, projectId: fixtures.secondProject }, 404)
    const next = "b".repeat(40)
    assert.equal((await invoke<Search>(colleague, "search_structural_context", { ...scope, q: "McpService", sourceRevision: next })).stale, true)
    const refreshed = await invoke<Snapshot>(manager, "import_structural_graph", {
      ...payload, revision: next, generatedAt: "2026-12-05T13:00:00Z",
    })
    assert.notEqual(refreshed.id, first.id)
    assert.equal((await invoke<Search>(colleague, "search_structural_context", { ...scope, q: "McpService", sourceRevision: next })).stale, false)
    assert.equal((await invoke<Entity>(colleague, "get_structural_entity", lookup)).relatedContext[0]?.id, finding.id)
    await ws.asUser(fixtures.carol, async (tx) => {
      assert.deepEqual((await tx.query("select id from structural_graphs where id=$1", [first.id])).rows, [])
      assert.deepEqual((await tx.query("select name from storage.objects")).rows, [])
    })
    await ws.asUser(fixtures.bob, async (tx) => {
      assert.equal((await tx.query("select name from storage.objects")).rows.length, 1)
    })
  } finally {
    await Promise.all(clients.map((client) => client.close()))
    await ws.close()
  }
})
