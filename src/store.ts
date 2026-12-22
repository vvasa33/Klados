import { rank, suggested } from "./relevance.ts";
import { repo } from "./git.ts";
import { mkdirSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
export function store(cwd = process.cwd(), memory = false) {
  const git = repo(cwd);
  if (memory) git.dir = join(git.dir, "decisions");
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
    if (memory && !why.trim())
      throw Error("Provide the decision and its rationale");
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
    return inspect(id, false);
  }
  function inspect(id: string, includeCurrent = false) {
    const item = read(id);
    const refs = item.refs.map(({ file, hash }) => {
      const now = git.digest(file);
      return {
        file,
        ...(includeCurrent ? { current: now } : {}),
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
  function search(query: string, limit = 5) {
    const results = [];
    for (const item of rank(ids().map(read), query)) {
      const id = item.id;
      const { changed, refs } = check(id);
      results.push({
        id,
        title: item.goal,
        decision: item.why.slice(0, 600),
        branch: item.branch,
        head: item.head,
        changed,
        refs: refs.slice(0, 5),
      });
      if (results.length >= limit) break;
    }
    return results;
  }
  function suggestions() {
    const tasks = store(git.root);
    return suggested(
      tasks.ids().slice(0, 30).map(tasks.check),
      ids().map(read),
    ).slice(0, 5);
  }
  return { save, ids, read, check, git, search, suggestions, inspect };
}
