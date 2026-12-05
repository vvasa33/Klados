import assert from "node:assert/strict"
import test from "node:test"
import { z } from "zod"
import { checkData } from "../src/data-errors"
import { page, parse } from "../src/validation"

test("pagination validates query strings and defaults", () => {
  const schema = z.strictObject(page)
  assert.deepEqual(parse(schema, {}), { limit: 25, offset: 0 })
  assert.deepEqual(parse(schema, { limit: "100", offset: "10000" }), { limit: 100, offset: 10000 })
  for (const input of [{ limit: "101" }, { offset: "10001" }, { limit: "1.5" }, { offset: ["1", "2"] }, { extra: "1" }]) {
    assert.throws(() => parse(schema, input), { status: 400 })
  }
})

test("database failures map to safe HTTP responses", () => {
  for (const [code, status] of [["42501", 403], ["23503", 400], ["23514", 400], ["23505", 409], ["PT409", 409], ["unknown", 503]] as const) {
    assert.throws(() => checkData({ code }), { status })
  }
})
