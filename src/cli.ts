#!/usr/bin/env node
import { setup } from "./setup.ts";
import { context, memoryCommand } from "./context.ts";
import { demo } from "./demo.ts";
import { store } from "./store.ts";
import { serve } from "./server.ts";
import { parseArgs } from "node:util";
const [command, ...args] = process.argv.slice(2);
async function main() {
  if (!command || ["help", "--help", "-h"].includes(command)) {
    console.log(
      'klados cloud list/watch/check/push | team list/share/check | impact FILE | context [paths...] | memory list/search/semantic/suggest/import/forget | init [client] [--write|--remove] | mcp [project] | demo | ui | save "Goal" --next "Next action" [--why "Decision"] file...\nklados list | check [id] | brief [id]',
    );
    return;
  }
  if (command === "demo") return demo();
  if (command === "mcp") {
    if (args.length > 1)
      throw Error(
        "Usage: klados cloud list/watch/check/push | team list/share/check | impact FILE | context [paths...] | memory list/search/semantic/suggest/import/forget | init [client] [--write|--remove] | mcp [project]",
      );
    const { startMcp } = await import("./mcp.ts");
    return startMcp(args[0] ?? process.cwd());
  }
  const db = store();
  if (command === "init") return setup(db.git.root, args);
  if (command === "memory" && args[0] === "semantic") {
    const { semantic } = await import("./semantic.ts");
    return console.log(
      JSON.stringify(
        await semantic(db.git.root, args.slice(1).join(" ")),
        null,
        2,
      ),
    );
  }
  if (command === "memory")
    return console.log(memoryCommand(db.git.root, args));
  if (command === "context") return console.log(context(db.git.root, args));
  if (command === "impact") {
    const { impact } = await import("./graph.ts");
    return console.log(JSON.stringify(impact(db.git.root, args[0]), null, 2));
  }
  if (command === "cloud") {
    const { cloud } = await import("./cloud.ts");
    return console.log(await cloud(db.git.root, args));
  }
  if (command === "team") {
    const { team } = await import("./team.ts");
    return console.log(team(db.git.root, args));
  }
  if (command === "ui") return serve(db.git.root);
  if (command === "save") {
    const {
      values,
      positionals: [goal, ...paths],
    } = parseArgs({
      args,
      allowPositionals: true,
      options: { next: { type: "string" }, why: { type: "string" } },
    });
    console.log(
      "Saved " + db.save(goal, values.next ?? "", values.why ?? "", paths).id,
    );
    return;
  }
  if (command === "list") {
    for (const id of db.ids()) {
      const item = db.read(id);
      console.log(id, item.branch, item.goal);
    }
    return;
  }
  if (!["check", "brief"].includes(command) || args.length > 1)
    throw Error("Run klados help for usage");
  const item = db.check(args[0] ?? db.ids()[0]);
  console.log(item.brief);
  if (item.changed && command === "check") process.exitCode = 2;
}
try {
  await main();
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
}
