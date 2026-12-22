import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import {
  writeFileSync,
  mkdtempSync,
  mkdirSync,
  rmSync,
  unlinkSync,
  existsSync,
} from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { store } from "./store.ts";
import { context } from "./context.ts";
import { cosine } from "./semantic.ts";
import { rank, suggested } from "./relevance.ts";

function fixture(t: TestContext) {
  const base = mkdtempSync(join(tmpdir(), "klados invariant "));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, "repo");
  mkdirSync(root);
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.org",
        "-c",
        "commit.gpgSign=false",
        ...args,
      ],
      { cwd: root },
    );
  function write(file: string, content: string | Buffer) {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
  git("init", "-q");
  const files = [
    "src/one.ts",
    "src/space name.ts",
    "src/Δ.ts",
    "src/data.bin",
    "src/target.ts",
  ];
  files.forEach((file) => write(file, "baseline"));
  write("..release", "tracked");
  write("secret.key", "excluded");
  git("add", "-f", ".");
  git("commit", "-qm", "initial");
  return { root, base, files, write, git };
}
function random(seed: number) {
  return (n: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed * n) / 4294967296);
  };
}
test("model: arbitrary edits, restores and deletions report exactly the selected byte changes", (t) => {
  const { root, files, write } = fixture(t);
  const db = store(root),
    rand = random(9137);
  const selected = files.slice(0, 4);
  const item = db.save("goal", "next", "why", selected);
  const expected = new Map(files.map((file) => [file, "unchanged"]));
  for (let step = 0; step < 120; step++) {
    const file = files[rand(files.length)],
      operation = rand(3);
    if (operation === 0) {
      if (existsSync(join(root, file))) unlinkSync(join(root, file));
      expected.set(file, "unavailable");
    } else {
      write(
        file,
        operation === 1 ? "baseline" : Buffer.from([0, rand(256), 255]),
      );
      expected.set(file, operation === 1 ? "unchanged" : "changed");
    }
    const result = db.check(item.id);
    assert.deepEqual(
      result.refs,
      selected.map((file) => ({ file, status: expected.get(file) })),
      "seed 9137 step " + step,
    );
    assert.equal(
      result.changed,
      selected.some((file) => expected.get(file) !== "unchanged"),
    );
  }
});
test("linked worktrees keep detached checkpoints private and support subdirectory diffs", (t) => {
  const { base, root, write, git } = fixture(t);
  const child = store(join(root, "src"));
  const id = child.save("original", "next", "", ["one.ts"]).id;
  write("src/one.ts", "different");
  assert.match(
    child.git.diff(child.read(id).head, "src/one.ts"),
    /\+different/,
  );
  const other = join(base, "sibling");
  git("worktree", "add", "-q", "--detach", other, "HEAD");
  const detached = store(other);
  assert.deepEqual(detached.ids(), []);
  assert.equal(detached.git.branch, "Detached HEAD");
  detached.save("other", "next", "", ["src/one.ts"]);
  assert.deepEqual(store(root).ids(), [id]);
  assert.equal(child.read(id).goal, "original");
});
test("valid dot-prefixed tracked files work, and excluded or missing references leave no partial handoff", (t) => {
  const { root } = fixture(t);
  const db = store(root);
  for (const invalid of ["secret.key", "../outside", "missing"]) {
    assert.throws(() => db.save("goal", "next", "", ["src/one.ts", invalid]));
    assert.deepEqual(db.ids(), []);
  }
  assert.equal(
    db.check(db.save("goal", "next", "", ["..release"]).id).changed,
    false,
  );
});
test("path-filtered context always shows the requested evidence before unrelated references", (t) => {
  const { root, files, write } = fixture(t);
  store(root, true).save("one", "two", "three", files);
  write(files[0], "unrelated edit");
  const before = context(root, [files[4]]);
  assert.ok(
    before.includes(files[4] + " [unchanged]") &&
      before.indexOf(files[4]) < before.indexOf(files[0]),
    before,
  );
  write(files[4], "new");
  const output = context(root, [files[4]]);
  assert.match(output, /RECHECK/);
  assert.ok(output.includes(files[4] + " [changed]"), output);
});
test("context honors a strict character budget even when empty and at Unicode boundaries", (t) => {
  const { root, files } = fixture(t);
  assert.ok(context(root, [], 4).length <= 4);
  store(root, true).save("😀".repeat(160), "next", "why", files);
  for (const size of [0, 1, 31, 256, 257]) {
    const output = context(root, [], size);
    assert.ok(output.length <= size);
    assert.ok(output.isWellFormed());
  }
});
test("generated ranking: synonym expansion, case invariance, duplicate suppression and immutable inputs", () => {
  const rand = random(571);
  for (let i = 0; i < 200; i++) {
    const key = "topic" + rand(100000);
    const item = {
      goal: "Login " + key,
      why: "Use the original key",
      next: "verify",
      refs: [],
      branch: "feature",
      changed: false,
    };
    const list = [
      { ...item, goal: "database" },
      item,
      { ...item, goal: "authentication " + key },
    ];
    const before = structuredClone(list);
    assert.deepEqual(rank(list, "authentication " + key), [list[2], item]);
    assert.deepEqual(rank(list, key.toUpperCase() + " LOGIN"), [item, list[2]]);
    assert.deepEqual(
      suggested(
        [
          { ...item, changed: true },
          item,
          { ...item, why: "  USE THE ORIGINAL KEY " },
        ],
        [],
      ),
      [item],
    );
    assert.deepEqual(suggested(list, [item]), []);
    assert.deepEqual(list, before);
  }
});
test("generated cosine: symmetric, scale invariant, bounded and sensitive to opposite direction", () => {
  const rand = random(912);
  for (let i = 0; i < 250; i++) {
    const a = Array.from({ length: 2 + rand(30) }, () => 1 + rand(100));
    const b = a.map(() => 1 + rand(100));
    const value = cosine(a, b);
    assert.ok(Math.abs(value) <= 1 + 1e-12);
    assert.ok(Math.abs(value - cosine(b, a)) < 1e-12);
    assert.ok(
      Math.abs(
        value -
          cosine(
            a.map((x) => x * 7),
            b,
          ),
      ) < 1e-12,
    );
    assert.ok(
      Math.abs(
        cosine(
          a,
          a.map((x) => -x),
        ) + 1,
      ) < 1e-12,
    );
  }
});
