import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, unlinkSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync, spawnSync } from "node:child_process";
test("round trip, scope, invalid paths and change detection", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "klados-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync("git", args, { cwd });
  const cli = (...args: string[]) =>
    spawnSync(
      process.execPath,
      [join(import.meta.dirname, "cli.ts"), ...args],
      { cwd, encoding: "utf8" },
    );
  const write = (file: string, s: string) => writeFileSync(join(cwd, file), s);
  git("init", "-q");
  write("a b", "original");
  write("other", "docs");
  write(".env", "private");
  git("add", "-f", ".");
  git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.com",
    "commit",
    "-qm",
    "fixture",
  );
  const save = (file: string) => cli("save", "Retry", "--next", "Test", file);
  for (const file of [".env", "../outside", "absent"])
    assert.equal(save(file).status, 1);
  const result = save("a b");
  assert.equal(result.status, 0, result.stderr);
  assert.match(cli("list").stdout, /Retry/);
  write("other", "edited");
  assert.equal(cli("check").status, 0);
  write("a b", "secret content");
  assert.equal(cli("check").status, 2);
  const brief = cli("brief").stdout;
  assert.match(brief, /changed/);
  assert.doesNotMatch(brief, /secret content/);
  unlinkSync(join(cwd, "a b"));
  assert.match(cli("check").stdout, /unavailable/);
  assert.equal(cli("brief", "../bad").status, 1);
});
