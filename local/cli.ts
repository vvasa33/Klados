#!/usr/bin/env node
import { repo } from "./git.ts";
import { mkdirSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
const [command, ...args] = process.argv.slice(2);
function main() {
  if (!command || ["help", "--help", "-h"].includes(command)) {
    console.log(
      'klados save "Goal" --next "Next action" [--why "Decision"] file...\nklados list | check [id] | brief [id]',
    );
    return;
  }
  const git = repo();
  if (command === "save") {
    const {
      values,
      positionals: [goal, ...paths],
    } = parseArgs({
      args,
      allowPositionals: true,
      options: { next: { type: "string" }, why: { type: "string" } },
    });
    if (!goal?.trim() || !values.next?.trim() || !paths.length)
      throw Error("Expected a goal, --next and at least one file");
    const id = Date.now().toString();
    const entry = {
      id,
      goal,
      next: values.next,
      why: values.why || "",
      head: git.head,
      branch: git.branch,
      refs: paths.map(git.capture),
    };
    mkdirSync(git.dir, { recursive: true, mode: 0o700 });
    writeFileSync(join(git.dir, id + ".json"), JSON.stringify(entry), {
      flag: "wx",
      mode: 0o600,
    });
    console.log("Saved " + id);
    return;
  }
  if (
    !["list", "check", "brief"].includes(command) ||
    args.length > 1 ||
    (args[0] && !/^\d+$/.test(args[0]))
  )
    throw Error("Run klados help for usage");
  let ids: string[] = [];
  try {
    ids = readdirSync(git.dir)
      .filter((x) => /^\d+\.json$/.test(x))
      .sort()
      .reverse();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  if (args[0]) ids = ids.filter((x) => x === args[0] + ".json");
  if (!ids.length) throw Error("No matching handoff. Run klados save first.");
  for (const name of command === "list" ? ids : ids.slice(0, 1)) {
    const item = JSON.parse(readFileSync(join(git.dir, name), "utf8"));
    if (command === "list") {
      console.log(item.id, item.branch, item.goal);
      continue;
    }
    console.log(
      "# " +
        item.goal +
        "\nCheckpoint: " +
        item.branch +
        " @ " +
        item.head.slice(0, 10) +
        " → " +
        git.branch +
        " @ " +
        git.head.slice(0, 10),
    );
    if (item.why) console.log("Decision:", item.why);
    let changed = false;
    for (const ref of item.refs) {
      const hash = git.digest(ref.file);
      const ok = !!hash && hash === ref.hash;
      if (!ok) changed = true;
      console.log(
        "-",
        ref.file,
        ok ? "[unchanged]" : hash ? "[changed]" : "[unavailable]",
      );
    }
    console.log(
      changed
        ? "Recheck the evidence before continuing."
        : "Referenced files match. Verify the plan independently.",
      "\nNext:",
      item.next,
    );
    if (changed && command === "check") process.exitCode = 2;
  }
}
try {
  main();
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
}
