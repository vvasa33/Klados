import assert from "node:assert/strict"
import { test } from "node:test"
import { fixtures, workspace } from "./support/workspace"

test("workspace onboarding binds invites to confirmed emails and retains role restrictions", async (t) => {
  const app = await workspace()
  t.after(app.close)
  async function request(path: string, method: string, token: string, expected: number, body?: object) {
    const response = await fetch(app.url + path, { method,
      headers: { Authorization: `Bearer ${token}`, ...(body && { "Content-Type": "application/json" }) },
      body: body ? JSON.stringify(body) : undefined })
    assert.equal(response.status, expected, await response.clone().text())
    return expected === 204 ? null : response.json()
  }
  const { id } = await request("/organizations", "POST", "alice-token", 201, { name: "New team", slug: "new-team" })
  const org = `/organizations/${id}`
  await request(`${org}/projects`, "POST", "alice-token", 201, { name: "Dashboard", slug: "dashboard" })
  await request(`${org}/members`, "GET", "carol-token", 404)
  const { invitationId } = await request(`${org}/invitations`, "POST", "alice-token", 201, { email: "bob@example.com" })
  const wrongAccount = await request("/invitations/accept", "POST", "carol-token", 403, { invitationId })
  assert.match(wrongAccount.message, /invited email address/)
  const joined = await request("/invitations/accept", "POST", "bob-token", 201, { invitationId })
  assert.equal(joined.organizationId, id)
  await request("/invitations/accept", "POST", "bob-token", 403, { invitationId })
  await request(`${org}/projects`, "POST", "bob-token", 403, { name: "Unauthorized", slug: "unauthorized" })
  const members = await request(`${org}/members`, "GET", "bob-token", 200)
  assert.deepEqual(members.map(({ user_id }: { user_id: string }) => user_id).sort(), [fixtures.alice, fixtures.bob])
  await request(`${org}/members/${fixtures.bob}`, "PATCH", "bob-token", 403, { role: "admin" })
  await request(`${org}/members/${fixtures.bob}`, "PATCH", "alice-token", 200, { role: "admin" })
  const { id: projectId } = await request(`${org}/projects`, "POST", "bob-token", 201, { name: "Engineering", slug: "engineering" })
  const project = `${org}/projects/${projectId}`
  await request(project, "DELETE", "carol-token", 404)
  await request(project, "PATCH", "bob-token", 409, { name: "Collision", slug: "dashboard" })
  const updated = await request(project, "PATCH", "bob-token", 200, { name: "Platform", slug: "platform" })
  assert.equal(updated.name, "Platform")
  await request("/context", "POST", "bob-token", 201, {
    organizationId: id, projectId, type: "finding", title: "Record", content: "Content to preserve.",
  })
  const blocked = await request(project, "DELETE", "alice-token", 409)
  assert.match(blocked.message, /linked data/)
  const { id: empty } = await request(`${org}/projects`, "POST", "alice-token", 201, { name: "Empty", slug: "empty" })
  await request(`${org}/projects/${empty}`, "DELETE", "bob-token", 204)
  await request(`${org}/projects/${empty}`, "DELETE", "bob-token", 404)
})
