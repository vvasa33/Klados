import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, lstatSync } from "node:fs";
import { join, relative, resolve, isAbsolute } from "node:path";
export function repo(cwd = process.cwd()) {
  cwd = realpathSync.native(cwd);
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 32 * 1024 * 1024,
    }).trimEnd();
  const root = realpathSync.native(git("rev-parse", "--show-toplevel"));
  const dir = join(git("rev-parse", "--absolute-git-dir"), "klados");
  const files = new Set(
    git("ls-files", "--full-name", "-z", "--", ":/")
      .split("\0")
      .filter(Boolean),
  );
  function digest(file: string) {
    if (
      !files.has(file) ||
      /^(\.\.\/|\/)|[\x00-\x1f]|(^|\/)\.env|\.(pem|key)$/i.test(file)
    )
      return null;
    const path = resolve(root, file);
    if (
      isAbsolute(relative(root, path)) ||
      /^\.\.(?:[\\/]|$)/.test(relative(root, path))
    )
      return null;
    try {
      const stat = lstatSync(path);
      if (
        !stat.isFile() ||
        stat.size > 8 * 1024 * 1024 ||
        relative(path, realpathSync.native(path)) !== ""
      )
        return null;
      return createHash("sha256").update(readFileSync(path)).digest("hex");
    } catch {
      return null;
    }
  }
  function capture(input: string) {
    const file = relative(root, resolve(cwd, input)).replaceAll("\\", "/");
    const hash = digest(file);
    if (!hash)
      throw Error(
        "Choose a tracked regular file under 8 MiB, excluding keys and .env files: " +
          input,
      );
    return { file, hash };
  }
  return {
    root,
    dir,
    files: [...files].filter(
      (file) => !/(^|\/)\.env|\.(pem|key)$|[\x00-\x1f]/i.test(file),
    ),
    diff(head: string, file: string) {
      if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(head) || !digest(file))
        throw Error("Cannot compare this reference.");
      const patch = git(
        "-C",
        root,
        "--literal-pathspecs",
        "diff",
        "--no-color",
        "--no-ext-diff",
        "--no-textconv",
        "--no-renames",
        head,
        "--",
        file,
      );
      return patch.length > 16000
        ? patch.slice(0, 16000) + "\n… truncated"
        : patch ||
            "No Git diff against the saved commit. The checkpoint may have included uncommitted edits or different line endings.";
    },
    capture,
    digest,
    head: git("rev-parse", "--verify", "HEAD"),
    branch: git("branch", "--show-current") || "Detached HEAD",
  };
}
