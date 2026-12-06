import assert from "node:assert/strict"
import { once } from "node:events"
import { createServer } from "node:http"
import { test } from "node:test"
import { createModelProxy } from "../src/model-proxy.js"

test("model proxy refuses missing run token and never echoes api key", async () => {
  const anthropicKey = "sk-ant-test-key"
  const anthropic = createServer((request, response) => {
    assert.equal(request.headers["x-api-key"], anthropicKey)
    response.writeHead(200).end(JSON.stringify({ usage: { output_tokens: 120 } }))
  })
  anthropic.listen(0, "127.0.0.1")
  await once(anthropic, "listening")
  const address = anthropic.address()
  if (!address || typeof address === "string") throw new Error("bad address")

  let usageReports = 0
  const nest = createServer(async (request, response) => {
    for await (const _chunk of request) { /* drain */ }
    if (request.url?.endsWith("/usage")) {
      usageReports += 1
      response.writeHead(204).end()
      return
    }
    response.writeHead(404).end()
  })
  nest.listen(0, "127.0.0.1")
  await once(nest, "listening")
  const nestAddress = nest.address()
  if (!nestAddress || typeof nestAddress === "string") throw new Error("bad nest address")

  const proxy = createModelProxy({
    anthropicBase: `http://127.0.0.1:${address.port}`,
    anthropicKey,
    runToken: "run-token",
    runId: "00000000-0000-4000-8000-000000000099",
    apiBaseUrl: `http://127.0.0.1:${nestAddress.port}`,
    reportUsage: async () => {
      const response = await fetch(`http://127.0.0.1:${nestAddress.port}/internal/runs/x/usage`, { method: "POST" })
      if (response.status !== 204) throw new Error("usage callback failed")
    },
  })
  proxy.listen(0, "127.0.0.1")
  await once(proxy, "listening")
  const proxyAddress = proxy.address()
  if (!proxyAddress || typeof proxyAddress === "string") throw new Error("bad proxy address")

  const denied = await fetch(`http://127.0.0.1:${proxyAddress.port}/v1/messages`, { method: "POST", body: "{}" })
  assert.equal(denied.status, 401)
  const ok = await fetch(`http://127.0.0.1:${proxyAddress.port}/v1/messages`, {
    method: "POST",
    headers: { Authorization: "Bearer run-token", "Content-Type": "application/json" },
    body: JSON.stringify({ model: "claude" }),
  })
  const body = await ok.text()
  assert.equal(body.includes(anthropicKey), false)
  assert.equal(usageReports, 1)

  proxy.close()
  nest.close()
  anthropic.close()
})