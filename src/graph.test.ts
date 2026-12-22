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
