import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { store } from "./store.ts";
import { serve } from "./server.ts";
export function demo() {
  for (const key of Object.keys(process.env))
    if (key.startsWith("GIT_")) delete process.env[key];
  const cwd = mkdtempSync(join(tmpdir(), "checkout-demo-"));
  process.on("exit", () => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      [
        "-c",
        "core.hooksPath=disabled",
        "-c",
        "commit.gpgSign=false",
        "-c",
        "user.name=Klados",
        "-c",
        "user.email=demo@example.org",
        ...args,
      ],
      { cwd },
    );
  const write = (name: string, value: string) =>
    writeFileSync(join(cwd, name), value);
  git("init", "-q", "-b", "main");
  write("checkout.ts", "send(order, order.key)");
  write("receipt.ts", "receipt(order.id)");
  git("add", ".");
  git("commit", "-qm", "Initial checkout");
  const db = store(cwd);
  db.save(
    "Verify receipt delivery",
    "Test one receipt per order",
    "Receipts use the order ID.",
    ["receipt.ts"],
  );
  db.save(
    "Prevent duplicate orders",
    "Verify key reuse before implementing retries",
    "Retries assume a stable order key.",
    ["checkout.ts", "receipt.ts"],
  );
  write("checkout.ts", "send(order, newKey())");
  git("commit", "-qam", "Change retry key");
  console.log(
    "Temporary demo. The retry key changed after capture. Stop with Ctrl+C.",
  );
  serve(cwd);
}
