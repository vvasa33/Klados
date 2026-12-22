import { team } from "./team.ts";
import { store } from "./store.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
test("only explicitly selected notes reach another clone and retain their baseline", (t) => {
  const home = mkdtempSync(join(tmpdir(), "team-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const root = join(home, "a"),
    other = join(home, "b");
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      ["-c", "user.name=Test", "-c", "user.email=test@example.org", ...args],
      { cwd: home },
    );
  git("init", "-q", "a");
  writeFileSync(join(root, "cart.ts"), "private source");
  git("-C", "a", "add", ".");
  git("-C", "a", "commit", "-qm", "start");
  const db = store(root, true);
  db.save("private decision", "review", "private note", ["cart.ts"]);
  const { id } = db.save("team note", "review", "reason", ["cart.ts"]);
  const request = ["share", "decision", id];
  assert.doesNotMatch(team(root, request), /private/);
  assert.ok(!existsSync(join(root, ".klados-shared")));
  team(root, [...request, "--write"]);
  assert.throws(() => team(root, [...request, "--write"]));
  git("-C", "a", "add", ".klados-shared");
  git("-C", "a", "commit", "-qm", "share");
  git("clone", "-q", "a", "b");
  const name = team(other, ["list"]);
  assert.match(team(other, ["check", name]), /unchanged/);
  writeFileSync(join(other, "cart.ts"), "changed");
  assert.match(team(other, ["check", name]), /changed/);
  assert.throws(() => team(other, ["check", "../" + name]));
  assert.deepEqual(store(other, true).ids(), []);
});
