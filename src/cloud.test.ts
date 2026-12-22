import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { cloud } from "./cloud.ts";
import { store } from "./store.ts";
test("hosted sharing is explicit, scoped, checked locally and never retries writes", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "klados-share-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root });
  const file = join(root, "app.ts");
  writeFileSync(file, "private-source");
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
  const env = {
    KLADOS_ORG_ID: randomUUID(),
    KLADOS_PROJECT_ID: randomUUID(),
    KLADOS_ACCESS_TOKEN: "test-session",
  };
  const { id } = store(root).save("Fix checkout", "test", "reuse key", [
    "app.ts",
  ]);
  const uuid = randomUUID();
  let writes = 0,
    record: Record<string, unknown> = {};
  const send: typeof fetch = async (url, init) => {
    assert.equal(init?.redirect, "error");
    assert.equal(
      new Headers(init?.headers).get("authorization"),
      "Bearer test-session",
    );
    assert.ok(String(url).startsWith("https://klados.vercel.app/context"));
    if (init?.body) {
      writes++;
      assert.doesNotMatch(String(init.body), /private-source|test-session/);
      record = {
        ...JSON.parse(String(init.body)),
        organization_id: env.KLADOS_ORG_ID,
        project_id: env.KLADOS_PROJECT_ID,
        id: uuid,
        updated_at: "now",
      };
    }
    return Response.json(
      String(url).includes("?") ? { items: [record] } : record,
    );
  };
  const run = (...args: string[]) => cloud(root, args, env, send);
  const push = ["push", "handoff", id];
  assert.match(await run(...push), /Preview only/);
  assert.equal(writes, 0);
  await run(...push, "--confirm");
  assert.equal(writes, 1);
  assert.match(await run("list"), /Fix checkout/);
  assert.match(await run("check", uuid), /unchanged/);
  writeFileSync(file, "new");
  assert.match(await run("check", uuid), /changed/);
  const other = randomUUID();
  await assert.rejects(run("check", other), /Unexpected record/);
  await assert.rejects(
    cloud(root, ["list"], { ...env, KLADOS_ACCESS_TOKEN: "" }, async () => {
      throw Error("unexpected network request");
    }),
    /Set KLADOS_ACCESS_TOKEN/,
  );
  record.organization_id = randomUUID();
  await assert.rejects(run("list"), /Unexpected project/);
  record.organization_id = env.KLADOS_ORG_ID;
  record.project_id = randomUUID();
  await assert.rejects(run("check", uuid), /Unexpected project/);
  let calls = 0;
  await assert.rejects(
    cloud(root, [...push, "--confirm"], env, async () => {
      calls++;
      return new Response(null, { status: 403 });
    }),
    /403/,
  );
  assert.equal(calls, 1);
});
