import assert from "node:assert/strict"
import { once } from "node:events"
import { createServer } from "node:http"
import { test } from "node:test"
import { createRegistryProxy } from "../src/registry-proxy.js"

test("registry proxy rejects packages outside allowlist", async () => {
  const upstream = createServer((request, response) => {
    response.writeHead(200).end(JSON.stringify({ name: "zod" }))
  })
  upstream.listen(0, "127.0.0.1")
  await once(upstream, "listening")
  const address = upstream.address()
  if (!address || typeof address === "string") throw new Error("bad listen address")
  const proxy = createRegistryProxy({
    allowlist: [{ ecosystem: "npm", name: "zod", versionRange: "^4" }],
    upstream: `http://127.0.0.1:${address.port}`,
  })
  proxy.listen(0, "127.0.0.1")
  await once(proxy, "listening")
  const proxyAddress = proxy.address()
  if (!proxyAddress || typeof proxyAddress === "string") throw new Error("bad proxy address")
  const denied = await fetch(`http://127.0.0.1:${proxyAddress.port}/lodash`)
  assert.equal(denied.status, 403)
  const allowed = await fetch(`http://127.0.0.1:${proxyAddress.port}/zod`)
  assert.equal(allowed.status, 200)
  proxy.close()
  upstream.close()
})