import assert from "node:assert/strict"
import { test } from "node:test"
import { startRunner } from "../src/main.js"

test("runner refuses boot when anthropic api key is set", async () => {
  await assert.rejects(startRunner({
    RUN_TOKEN: "t",
    RUN_ID: "r",
    MCP_URL: "http://localhost/mcp",
    MODEL_PROXY_URL: "http://localhost/proxy",
    WORKDIR: "/work",
    ANTHROPIC_API_KEY: "sk-ant-should-not-be-here",
  }))
})