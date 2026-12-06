import assert from "node:assert/strict"
import { test } from "node:test"
import { SANDBOX_ENV_KEYS, assertSandboxEnv, bwrapArgs } from "../src/sandbox.js"

const baseSpec = {
  runId: "run-1",
  workdir: "/var/runs/work/run-1/acme-app",
  runsRoot: "/var/runs",
  rootfs: "/",
  uid: 200001,
  gid: 200001,
  command: ["node", "dist/main.js"],
  env: {
    RUN_TOKEN: "token",
    RUN_ID: "run-1",
    MCP_URL: "https://api/mcp",
    MODEL_PROXY_URL: "http://127.0.0.1:1",
    WORKDIR: "/work",
  },
}

test("bwrap binds only run workdir and rejects traversal", () => {
  const args = bwrapArgs(baseSpec)
  const bindIndex = args.indexOf("--bind")
  assert.equal(args[bindIndex + 1], baseSpec.workdir)
  assert.throws(() => bwrapArgs({ ...baseSpec, workdir: "/var/runs/../etc/passwd" }))
  assert.throws(() => bwrapArgs({ ...baseSpec, workdir: "/tmp/other" }))
})

test("sandbox env allowlist rejects secrets", () => {
  for (const key of SANDBOX_ENV_KEYS) {
    assert.doesNotThrow(() => assertSandboxEnv({ [key]: "ok" }))
  }
  assert.throws(() => assertSandboxEnv({ ...baseSpec.env, ANTHROPIC_API_KEY: "sk-ant-x" }))
  assert.throws(() => assertSandboxEnv({ ...baseSpec.env, GIT_TOKEN: "ghs_nope" }))
})