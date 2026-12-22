import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
test("stdio client exchanges local checkpoints and observes fresh Git state", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "klados-mcp-"));
  const client = new Client({ name: "test", version: "1" });
  t.after(async () => {
    await client.close();
    rmSync(cwd, { recursive: true, force: true });
  });
  const git = (...args: string[]) => execFileSync("git", args, { cwd });
  const write = (value: string) => writeFileSync(join(cwd, "app.ts"), value);
  git("init", "-q");
  write("hidden-source");
  git("add", ".");
  git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.com",
    "commit",
    "-qm",
    "init",
  );
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [join(import.meta.dirname, "cli.ts"), "mcp", cwd],
    }),
  );
  const call = (name: string, args = {}) =>
    client.callTool({ name, arguments: args });
  const tools = await client.listTools();
  const names = tools.tools.map((t) => t.name);
  for (const name of [
    "list_handoffs",
    "resume_work",
    "create_handoff",
    "check_freshness",
    "save_decision",
    "get_decision",
    "get_context",
    "get_impact",
    "search_memory",
  ])
    assert.ok(names.includes(name));
  assert.ok(!names.includes("semantic_memory"));
  assert.ok((await call("resume_work")).isError);
  for (const [name, args] of [
    ["get_context", { maxChars: 255 }],
    ["get_context", { maxChars: 8001 }],
    ["check_freshness", { id: "invalid" }],
    ["list_handoffs", { limit: 21 }],
  ] as const) {
    assert.ok((await call(name, args)).isError, name);
  }
  const changes = await call("get_impact", { file: "app.ts" });
  assert.ok(!changes.isError);
  assert.equal(
    JSON.parse((changes.content as { text: string }[])[0].text).total,
    0,
  );
  const input = { goal: "Checkout", next: "Retry", paths: ["app.ts"] };
  assert.ok(
    (await call("create_handoff", { ...input, paths: ["../outside"] })).isError,
  );
  assert.ok(!(await call("create_handoff", input)).isError);
  assert.match(JSON.stringify(await call("list_handoffs")), /Checkout/);
  const resumed = JSON.stringify(await call("resume_work"));
  assert.match(resumed, /unchanged/);
  assert.doesNotMatch(resumed, /hidden-source/);
  const saved = await call("save_decision", {
    title: "API retries",
    decision: "Stable key prevents duplicates",
    paths: ["app.ts"],
  });
  assert.ok(!saved.isError);
  assert.match(
    JSON.stringify(await call("search_memory", { query: "STABLE retries" })),
    /duplicates/,
  );
  const missing = await call("search_memory", { query: "payments" });
  assert.ok(!missing.isError);
  assert.deepEqual(
    JSON.parse((missing.content as { text: string }[])[0].text),
    [],
  );
  assert.match(JSON.stringify(await call("resume_work")), /Checkout/);
  write("new");
  assert.match(
    JSON.stringify(await call("get_context", { paths: ["app.ts"] })),
    /RECHECK/,
  );
  const record = JSON.parse((saved.content as { text: string }[])[0].text);
  assert.match(
    JSON.stringify(await call("get_decision", record)),
    /app.ts.*changed/,
  );
  assert.match(
    JSON.stringify(await call("check_freshness")),
    /app.ts.*changed/,
  );
});
