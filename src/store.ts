import { repo } from "./git.ts";
import { mkdirSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
export function store(cwd = process.cwd()) {
  const git = repo(cwd);
  function save(goal: string, next: string, why: string, paths: string[]) {
    if (
      ![goal, next, why].every((x) => typeof x === "string") ||
      !goal.trim() ||
      !next.trim() ||
      !Array.isArray(paths) ||
      !paths.length ||
      paths.length > 40
    )
      throw Error("Expected a goal, next action and 1–40 tracked files");
    const id = Math.max(Date.now(), Number(ids()[0] ?? 0) + 1).toString();
    const entry = {
      id,
      goal,
      next,
      why,
      head: git.head,
      branch: git.branch,
      refs: paths.map(git.capture),
    };
    mkdirSync(git.dir, { recursive: true, mode: 0o700 });
    writeFileSync(join(git.dir, id + ".json"), JSON.stringify(entry), {
      flag: "wx",
      mode: 0o600,
    });
    return entry;
  }
  function ids() {
    try {
      return readdirSync(git.dir)
        .filter((x) => /^\d+\.json$/.test(x))
        .map((x) => x.slice(0, -5))
        .sort()
        .reverse();
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      return [];
    }
  }
  function read(id: string) {
    if (!/^\d+$/.test(id))
      throw Error("No matching handoff. Run klados save first.");
    const item: ReturnType<typeof save> = JSON.parse(
      readFileSync(join(git.dir, id + ".json"), "utf8"),
    );
    return item;
  }
  function check(id: string) {
    const item = read(id);
    const refs = item.refs.map(({ file, hash }) => {
      const now = git.digest(file);
      return {
        file,
        status: !now ? "unavailable" : now === hash ? "unchanged" : "changed",
      };
    });
    const changed = refs.some((x) => x.status !== "unchanged");
    const brief = [
      "# " + item.goal,
      "Checkpoint: " +
        item.branch +
        " @ " +
        item.head.slice(0, 10) +
        " → " +
        git.branch +
        " @ " +
        git.head.slice(0, 10),
      item.why && "Decision: " + item.why,
      ...refs.map((x) => "- " + x.file + " [" + x.status + "]"),
      changed
        ? "Recheck the evidence before continuing."
        : "Referenced files match. Verify the plan independently.",
      "Next: " + item.next,
    ]
      .filter(Boolean)
      .join("\n");
    return { ...item, refs, changed, brief };
  }
  return { save, ids, read, check, git };
}
