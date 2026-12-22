import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  existsSync,
  appendFileSync,
  rmSync,
  readFileSync,
  realpathSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setup } from "./setup.ts";
test("onboarding previews, writes, removes and protects edits", (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "setup space ")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [client, file] of [
    ["codex", ".codex/config.toml"],
    ["claude", ".mcp.json"],
    ["cursor", ".cursor/mcp.json"],
  ]) {
    const path = join(root, file);
    setup(root, [client]);
    assert.ok(!existsSync(path));
    setup(root, [client, "--write"]);
    assert.match(readFileSync(path, "utf8"), /klados/);
    assert.throws(() => setup(root, [client, "--write"]));
    setup(root, [client, "--remove"]);
    assert.ok(!existsSync(path));
    setup(root, [client, "--write"]);
    appendFileSync(path, " ");
    assert.throws(() => setup(root, [client, "--remove"]));
  }
});
