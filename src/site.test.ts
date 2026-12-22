import { readFileSync, existsSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { playground } from "../apps/api/src/playground.ts";
test("public demo changes context, remains offline and fits mobile", async (t) => {
  const output = new URL("../apps/web/dist/index.html", import.meta.url);
  if (existsSync(output))
    assert.equal(readFileSync(output, "utf8"), playground);
  const browser = await chromium.launch({ channel: "msedge" });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const requests: string[] = [];
  page.on("request", (r) => requests.push(r.url()));
  await page.setContent(playground);
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 850 });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      width,
    );
    for (const index of [0, 1, 2]) {
      await page.selectOption("#revision", { index });
      assert.match(
        await page.innerText("#status"),
        index === 0 ? /Recheck/ : /Match/,
      );
      assert.match((await page.textContent("#brief")) ?? "", /Next:/);
    }
  }
  assert.deepEqual(requests, []);
});
