import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { chromium } from "playwright-core";
test("browser workspace", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "klados-ui-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd });
  const write = (s: string) => writeFileSync(join(cwd, "cart.ts"), s);
  write("old");
  git("init", "-q");
  git("add", ".");
  git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.com",
    "commit",
    "-qm",
    "fixture",
  );
  const child = spawn(
    process.execPath,
    [join(import.meta.dirname, "cli.ts"), "ui"],
    { cwd },
  );
  t.after(async () => {
    child.kill();
    await once(child, "exit");
    rmSync(cwd, { recursive: true, force: true });
  });
  const url = String((await once(child.stdout, "data"))[0]).trim();
  assert.equal((await fetch(new URL("/state", url))).status, 403);
  const session = new URL(url);
  const headers = { Authorization: "Bearer " + session.hash.slice(1) };
  const api = (path: string, init: RequestInit = {}) =>
    fetch(session.origin + path, { headers, ...init });
  for (const route of ["/state", "/state?memory", "/graph", "/diff"]) {
    const attempt = await api(route, {
      method: "POST",
      headers: { ...headers, Origin: "https://example.invalid" },
      body: "{}",
    });
    assert.equal(attempt.status, 403);
  }
  const state = await api("/state");
  assert.equal(state.headers.get("cache-control"), "no-store");
  assert.deepEqual((await state.json()).items, []);
  for (const body of [
    "{",
    JSON.stringify({ goal: "bad", next: "do", why: "", paths: ["../outside"] }),
    "x".repeat(64001),
  ]) {
    assert.equal((await api("/state", { method: "POST", body })).status, 400);
  }
  assert.deepEqual((await (await api("/state")).json()).items, []);
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(30000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#message:not(:empty)");
  await page.click("#add");
  await page.fill("[name=goal]", "Prevent duplicate orders");
  await page.fill("[name=why]", "Retry only when the original key is present.");
  await page.fill("[name=next]", "Simulate a timeout");
  await page.fill("#lookup", "car");
  await page.click("#matches button");

  await page.click("form .primary");
  await page.getByText("References match").waitFor();
  write("updated");
  await page.click("#download");
  await page.getByText(/Evidence changed/).waitFor();
  await page.getByText("View commit diff").click();
  await page.locator(".patch").filter({ hasText: "+updated" }).waitFor();
  const exports: string[] = [];
  page.on("download", (file) => exports.push(file.suggestedFilename()));
  await page.selectOption("#intent", { index: 1 });
  write("edited again");
  await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/state")),
    page.click("#download"),
  ]);
  await page.waitForFunction(
    () =>
      !document.querySelector(".patch") ||
      document.querySelector(".patch")?.textContent === "",
  );
  assert.equal(
    await page.locator("#message").innerText(),
    "Evidence changed. Review the updated brief before exporting again.",
  );
  assert.equal(exports.length, 0);
  await page.getByText("Recheck before continuing").waitFor();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.click("#download"),
  ]);
  assert.match(
    readFileSync(await download.path(), "utf8"),
    /cart.ts \[changed\]/,
  );
  assert.match(readFileSync(await download.path(), "utf8"), /Review the plan/);
  assert.equal(exports.length, 1);
  assert.doesNotMatch(
    readFileSync(await download.path(), "utf8"),
    /updated|edited again|[a-f0-9]{64}/,
  );
  await page.fill("#search", "absent");
  await page.getByText("No matching handoffs").waitFor();
  await page.fill("#search", "cart");
  await page.click("#follow");
  await page.click("form .primary");
  await page.getByText("References match").waitFor();
  assert.equal(await page.locator("nav button").count(), 2);
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 860 });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      width,
    );
    if (process.env.KLADOS_SHOT)
      await page.screenshot({ path: process.env.KLADOS_SHOT + width + ".png" });
  }
  await page.click(
    (await page.locator("h1").innerText()) === "Handoffs" ? "#notes" : "#tasks",
  );
  await page.getByText("Record your first decision").waitFor();
  await page.click("#suggestions button");
  assert.match(await page.inputValue("[name=why]"), /original key/);
  await page.click("#cancel");
  await page.click("#add");
  await page.fill("[name=goal]", "Stable order key");
  await page.fill("[name=why]", "Protect retries");
  await page.fill("[name=paths]", "cart.ts");
  await page.click("form .primary");
  await page
    .locator("#title")
    .filter({ hasText: "Stable order key" })
    .waitFor();
  await page.click(
    (await page.locator("h1").innerText()) === "Handoffs" ? "#notes" : "#tasks",
  );
  await page
    .locator("#title")
    .filter({ hasText: "Prevent duplicate orders" })
    .waitFor();
  await page.keyboard.press("Control+k");
  await page.fill("#all", "Protect retries");
  await page.click("#results button");
  await page.locator("h1").filter({ hasText: "Decisions" }).waitFor();
  await page.click("#theme");
  assert.equal(await page.locator("body").getAttribute("class"), "dark");
  await page.click("#graph");
  await page
    .locator("#network strong")
    .filter({ hasText: "cart.ts" })
    .waitFor();
  await page
    .locator("#links")
    .filter({ hasText: "Stable order key" })
    .waitFor();
  await page.click("#closeMap");
  assert.deepEqual(errors, []);
});
