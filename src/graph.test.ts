import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { impact } from "./graph.ts";
test("relative dependencies, cycles, unresolved imports and changes", (t) => {
  const root = mkdtempSync(join(tmpdir(), "graph-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root });
  const write = (name: string, text: string) =>
    writeFileSync(join(root, name), text);
  write("a.ts", "import './b.js'; import './missing'");
  write("b.ts", "export * from './a'");
  write("c.js", "require('./a'); // import './b'");
  write(
    "app.py",
    "from . import checkout\nfrom auth import login\n# import unused",
  );
  write("checkout.py", "import auth as authn");
  write("auth.py", "");
  write("lib.rs", "pub(crate) mod checkout;\n// mod other;");
  write("checkout.rs", "");
  git("init", "-q");
  git("add", ".");
  git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.org",
    "commit",
    "-qm",
    "test",
  );
  assert.deepEqual(impact(root, "auth.py").affected.sort(), [
    "app.py",
    "checkout.py",
  ]);
  assert.deepEqual(impact(root, "checkout.rs").affected, ["lib.rs"]);
  const view = impact(root, "b.ts");
  assert.equal(view.unresolved, 1);
  assert.deepEqual(view.affected, ["a.ts", "c.js"]);
  write("a.ts", "");
  assert.equal(impact(root, "b.ts").total, 0);
});

test("impact equals independent transitive closure on a generated cyclic graph", (t) => {
  const root = mkdtempSync(join(tmpdir(), "impact-model-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root });
  const names = Array.from({ length: 10 }, (_, i) => "node" + i + ".ts");
  let seed = 412;
  const edges = names.map((_, i) =>
    names.map((_, j) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return (
        i !== j &&
        (seed % 9 === 0 || (i === 0 && j === 1) || (i === 1 && j === 0))
      );
    }),
  );
  for (const [i, name] of names.entries()) {
    const imports = names
      .filter((_, j) => edges[i][j])
      .map((path) => "import './" + path + "';")
      .join("\n");
    writeFileSync(join(root, name), imports + "\n" + imports);
  }
  git("init", "-q");
  git("add", ".");
  git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.org",
    "commit",
    "-qm",
    "graph",
  );
  // Compute all-pairs reachability from the input matrix, independently of the parser and traversal.
  const reachable = edges.map((r) => r.slice());
  for (let k = 0; k < names.length; k++)
    for (let i = 0; i < names.length; i++)
      for (let j = 0; j < names.length; j++)
        reachable[i][j] ||= reachable[i][k] && reachable[k][j];
  for (const [i, name] of names.entries()) {
    const actual = impact(root, name);
    const expected = names.filter((_, j) => j !== i && reachable[j][i]);
    assert.deepEqual(actual.affected.sort(), expected, name);
    assert.equal(actual.total, expected.length);
    assert.deepEqual(
      actual.imports.sort(),
      names.filter((_, j) => edges[i][j]),
    );
    assert.deepEqual(
      actual.usedBy.sort(),
      names.filter((_, j) => edges[j][i]),
    );
  }
});
