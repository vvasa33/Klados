import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { context, memoryCommand } from "./context.ts";
import { store } from "./store.ts";
test("headings only, bounded targeted retrieval, stale labels and scoped removal", (t) => {
  const root = mkdtempSync(join(tmpdir(), "memory-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root });
  const file = join(root, "AGENTS.md");
  writeFileSync(file, "# Checkout\nprivate body");
  git("init", "-q");
  git("add", ".");
  git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.org",
    "commit",
    "-qm",
    "init",
  );
  const run = (...args: string[]) => memoryCommand(root, args);
  assert.doesNotMatch(run("import", "AGENTS.md"), /private body/);
  assert.equal(run("list"), "");
  const task = store(root);
  task.save("Login flow", "Review", "Use a stable identifier", ["AGENTS.md"]);
  assert.match(run("suggest"), /Login flow/);
  const memory = store(root, true);
  const temp = memory.save("Login flow", "Review", "Use a stable identifier", [
    "AGENTS.md",
  ]);
  assert.equal(run("suggest"), "[]");
  assert.match(run("search", "authentication"), /Login flow/);
  run("forget", temp.id, "--confirm");
  run("import", "AGENTS.md", "--confirm");
  assert.match(run("import", "AGENTS.md", "--confirm"), /Already/);
  assert.match(context(root, ["AGENTS.md"]), /MATCH/);
  assert.doesNotMatch(context(root, ["unrelated"]), /Checkout/);
  writeFileSync(file, "# New");
  assert.match(context(root), /RECHECK/);
  assert.ok(context(root, [], 80).length <= 80);
  const id = store(root, true).ids()[0];
  assert.throws(() => run("forget", id));
  run("forget", id, "--confirm");
  assert.equal(run("list"), "");
});
