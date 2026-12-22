import test from "node:test";
import assert from "node:assert/strict";
import { semantic, cosine } from "./semantic.ts";
import { store } from "./store.ts";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
test("semantic retrieval stays opt-in and sends only decision text to loopback", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "klados-embed-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root });
  writeFileSync(join(root, "private.ts"), "private-source");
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
  const db = store(root, true);
  db.save("Account access", "private-next", "Sign in with a passkey", [
    "private.ts",
  ]);
  db.save("Theme", "private-next", "Blue", ["private.ts"]);
  await assert.rejects(semantic(root, "login", 1, ""), /KLADOS_EMBED_MODEL/);
  assert.throws(() => cosine([0], [0]));
  assert.throws(() => cosine([1], [2, 3]));
  const matches = await semantic(
    root,
    "login",
    1,
    "fixture",
    async (url, options) => {
      assert.equal(url, "http://127.0.0.1:11434/api/embed");
      assert.equal(options?.redirect, "error");
      assert.doesNotMatch(String(options?.body), /private/);
      const { input } = JSON.parse(String(options?.body));
      return Response.json({
        embeddings: input.map((s: string) =>
          s.includes("Theme") ? [1, 0] : [0, 1],
        ),
      });
    },
  );
  assert.equal(matches[0].title, "Account access");
  assert.equal(matches[0].score, 1);
});
