import assert from "node:assert/strict"
import { test } from "node:test"
import { redactLog } from "../src/redact.js"

test("redact strips bearer github and anthropic secrets", () => {
  const text = "Bearer abc.def gh s ghs_abc sk-ant-abc"
  const redacted = redactLog(text)
  assert.equal(redacted.includes("abc.def"), false)
  assert.equal(redacted.includes("ghs_abc"), false)
  assert.equal(redacted.includes("sk-ant-abc"), false)
  assert.match(redacted, /\[redacted\]/)
})