import {
  existsSync,
  realpathSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  unlinkSync,
  lstatSync,
} from "node:fs";
import { join, dirname } from "node:path";
import { spawnSync } from "node:child_process";
const clients = new Map([
  ["codex", ".codex/config.toml"],
  ["claude", ".mcp.json"],
  ["cursor", ".cursor/mcp.json"],
]);
export function setup(root: string, args: string[]) {
  if (!args.length) {
    console.log("Project:", root);
    for (const [name, file] of clients) {
      const found =
        spawnSync(
          process.platform === "win32" ? "where.exe" : "which",
          [name],
          { stdio: "ignore" },
        ).status === 0;
      console.log(
        name,
        found ? "on PATH" : "not on PATH",
        existsSync(join(root, file)) ? "· existing config" : "",
      );
    }
    console.log(
      "Preview: klados init codex | claude | cursor\nApply: add --write. Remove unchanged setup: add --remove.\nOpen the workspace: klados ui",
    );
    return;
  }
  const [client, mode] = args,
    file = clients.get(client);
  if (
    !file ||
    args.length > 2 ||
    (mode && !["--write", "--remove"].includes(mode))
  )
    throw Error("Run klados init for usage");
  const path = join(root, file),
    folder = dirname(path);
  const config = {
    command: process.execPath,
    args: [realpathSync(process.argv[1]), "mcp", root],
  };
  const body =
    client === "codex"
      ? "[mcp_servers.klados]\ncommand = " +
        JSON.stringify(config.command) +
        "\nargs = " +
        JSON.stringify(config.args) +
        "\n"
      : JSON.stringify({ mcpServers: { klados: config } }, null, 2) + "\n";
  if (!mode) {
    console.log(
      file + " (preview only, keep machine-specific paths private)\n" + body,
    );
    return;
  }
  if (mode === "--write" && !existsSync(folder)) mkdirSync(folder);
  if (realpathSync(folder) !== folder)
    throw Error("Refusing redirected configuration directory");
  if (mode === "--remove") {
    if (!lstatSync(path).isFile() || readFileSync(path, "utf8") !== body)
      throw Error(
        "Configuration differs. Remove only the Klados entry manually.",
      );
    unlinkSync(path);
    console.log("Removed", file);
    return;
  }
  if (existsSync(path))
    throw Error(
      "Existing config preserved. Run klados init " +
        client +
        " to preview and merge manually.",
    );
  writeFileSync(path, body, { flag: "wx", mode: 0o600 });
  console.log(
    "Created",
    file,
    "Keep this local. Restart your trusted client and ask it to list handoffs.",
  );
}
