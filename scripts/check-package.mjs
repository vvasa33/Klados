import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  rmSync,
  readFileSync,
  writeFileSync,
  realpathSync,
  mkdirSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

// Exercise the installed binary instead of relying on source-tree module resolution.
const cli = resolve(process.argv[2] || "dist/cli.js");
const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "klados clients ")));
const cwd = join(dir, "fixture");
mkdirSync(cwd);
const git = (...args) => execFileSync("git", args, { cwd });
const run = (...args) =>
  execFileSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8" });
try {
  git("init", "-q");
  writeFileSync(join(cwd, "sample.ts"), "export const value = 1");
  git("add", ".");
  git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.org",
    "commit",
    "-qm",
    "fixture",
  );
  run("save", "Smoke test", "--next", "Review", "sample.ts");
  for (const [agent, path] of [
    ["claude", ".mcp.json"],
    ["cursor", ".cursor/mcp.json"],
    ["codex", ".codex/config.toml"],
  ]) {
    run("init", agent, "--write");
    const text = readFileSync(join(cwd, path), "utf8");
    const config =
      agent === "codex"
        ? Object.fromEntries(
            text
              .trim()
              .split("\n")
              .slice(1)
              .map((line) => {
                const index = line.indexOf(" = ");
                return [
                  line.slice(0, index),
                  JSON.parse(line.slice(index + 3)),
                ];
              }),
          )
        : JSON.parse(text).mcpServers.klados;
    assert.equal(config.command, process.execPath);
    assert.deepEqual(config.args, [realpathSync(cli), "mcp", cwd]);
    const client = new Client({ name: "klados-package-check", version: "1" });
    try {
      await client.connect(new StdioClientTransport({ ...config, cwd: dir }));
      const response = await client.callTool({
        name: "resume_work",
        arguments: {},
      });
      assert.match(JSON.stringify(response), /Smoke test/);
      console.log(agent, "configuration resumed the fixture handoff");
    } finally {
      await client.close();
    }
    run("init", agent, "--remove");
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
