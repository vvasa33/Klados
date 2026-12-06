import assert from "node:assert/strict"
import test from "node:test"
import { readFile } from "node:fs/promises"
import { invitationCode, query, safeLink } from "../src/routes.ts"

test("task filters are encoded and empty filters are omitted", () => {
  assert.equal(query("/tasks", { projectId: "", assignee: "me", q: "auth & tests", offset: 0 }),
    "/tasks?assignee=me&q=auth+%26+tests&offset=0")
})

test("provenance links accept only HTTP and HTTPS", () => {
  assert.equal(safeLink("https://github.com/owner/repo"), "https://github.com/owner/repo")
  assert.equal(safeLink("javascript:alert(1)"), undefined)
  assert.equal(safeLink("data:text/html,bad"), undefined)
})

test("Vercel serves the SPA document for direct navigation", async () => {
  const config = JSON.parse(await readFile(new URL("../vercel.json", import.meta.url), "utf8"))
  assert.equal(config.outputDirectory, "dist")
  assert.deepEqual(config.rewrites, [{ source: "/(.*)", destination: "/index.html" }])
})

test("workspace invitations accept pasted links and codes", () => {
  const id = "01234567-89ab-4def-8abc-0123456789ab"
  assert.equal(invitationCode(`  ${id}  `), id)
  assert.equal(invitationCode(`https://klados-web.vercel.app/join?invite=${id}`), id)
  assert.equal(invitationCode(`https://klados-web.vercel.app/other?invite=${id}`), undefined)
  assert.equal(invitationCode("https://klados-web.vercel.app/join?invite=invalid"), undefined)
})
