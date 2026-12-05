import "reflect-metadata"
import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { apiClient } from "./support/coordination"
import { fixtures, workspace } from "./support/workspace"

const { alice, bob, carol, lab, project, other, otherProject } = fixtures
const a = { id: alice, token: "alice-token" }
const b = { id: bob, token: "bob-token" }
const c = { id: carol, token: "carol-token" }
const input = {
  organizationId: lab, projectId: project, name: "Authentication reviewer",
  description: "Review organizational authentication requirements.",
  modelProvider: "anthropic", model: "example-model",
  instructions: "Summarize the relevant organizational requirements.",
  allowedCapabilities: ["context:read"],
}
type Agent = { id: string; owner_user_id: string; status: string; allowed_capabilities: string[] }
let fixture: Awaited<ReturnType<typeof workspace>>
let call: ReturnType<typeof apiClient>

before(async () => {
  fixture = await workspace()
  call = apiClient(fixture.url)
})
after(async () => fixture?.close())

test("agent REST routes enforce scope, ownership and typed configuration", async () => {
  await call(null, "GET", "/agents", 401)
  for (const patch of [
    { ownerUserId: bob }, { status: "running" }, { allowedCapabilities: ["run:execute"] },
    { allowedCapabilities: ["context:read", "context:read"] }, { instructions: "x".repeat(20001) },
  ]) await call(a, "POST", "/agents", 400, { ...input, ...patch })
  await call(a, "POST", "/agents", 404, { ...input, projectId: otherProject })
  await call(c, "POST", "/agents", 404, input)
  const agent = await call<Agent>(a, "POST", "/agents", 201, input)
  assert.equal(agent.owner_user_id, alice)
  assert.equal(agent.status, "active")
  assert.deepEqual(agent.allowed_capabilities, ["context:read"])
  assert.equal((await call<Agent>(b, "GET", `/agents/${agent.id}`, 200)).id, agent.id)
  const query = `/agents?organizationId=${lab}&projectId=${project}&ownerUserId=${alice}&status=active&limit=1`
  const list = await call<{ items: Agent[]; nextOffset: number | null }>(b, "GET", query, 200)
  assert.deepEqual(list.items.map(({ id }) => id), [agent.id])
  assert.equal(list.nextOffset, null)
  await call(c, "GET", query, 404)
  await call(c, "GET", `/agents/${agent.id}`, 404)
  await call(c, "PATCH", `/agents/${agent.id}`, 404, { status: "disabled" })
  await call(b, "PATCH", `/agents/${agent.id}`, 403, { status: "disabled" })
  await call(a, "PATCH", `/agents/${agent.id}`, 400, { owner_user_id: bob })
  assert.equal((await call<Agent>(a, "PATCH", `/agents/${agent.id}`, 200, { status: "disabled" })).status, "disabled")
  assert.deepEqual((await call<{ items: Agent[] }>(b, "GET", query, 200)).items, [])
})

test("agent database policies independently limit attribution, configuration and tenant access", async () => {
  const agent = await call<Agent>(a, "POST", "/agents", 201, input)
  const insert = `insert into agents (organization_id,project_id,name,description,model_provider,model,instructions,allowed_capabilities)
    values ($1,$2,'name','description','anthropic','model','instructions',$3)`
  for (const [sql, values, code] of [
    [insert, [lab, otherProject, []], "23503"],
    [insert, [other, otherProject, []], "42501"],
    [insert, [lab, project, ["run:execute"]], "23514"],
    [insert, [lab, project, ["tasks:read", "tasks:read"]], "23514"],
    [`update agents set owner_user_id=$1 where id=$2`, [bob, agent.id], "42501"],
    [`insert into agents (organization_id,project_id,owner_user_id,name,description,model_provider,model,instructions)
      values ($1,$2,$3,'name','description','anthropic','model','instructions')`, [lab, project, bob], "42501"],
  ] as const) {
    await assert.rejects(fixture.asUser(alice, (tx) => tx.query(sql, [...values])), { code })
  }
  await fixture.asUser(bob, async (tx) => {
    assert.deepEqual((await tx.query("update agents set status='disabled' where id=$1 returning id", [agent.id])).rows, [])
  })
  await fixture.asUser(carol, async (tx) => {
    assert.deepEqual((await tx.query("select id from agents where id=$1", [agent.id])).rows, [])
    assert.deepEqual((await tx.query("update agents set status='disabled' where id=$1 returning id", [agent.id])).rows, [])
  })
})
