import {
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { store } from "./store.ts";
const note = z
  .string()
  .min(1)
  .max(4000)
  .regex(/^[^\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]*$/);
export const shared = z
  .object({
    version: z.literal(1),
    kind: z.enum(["handoff", "decision"]),
    id: z.string().regex(/^\d{13}$/),
    goal: note,
    next: note,
    why: note.or(z.literal("")),
    branch: note,
    head: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/),
    refs: z
      .array(
        z
          .object({
            file: note.refine(
              (p) =>
                !p.startsWith("/") &&
                !p.includes("\\") &&
                !p.split("/").includes("..") &&
                !/[\r\n]/.test(p),
            ),
            hash: z.string().regex(/^[a-f0-9]{64}$/),
          })
          .strict(),
      )
      .min(1)
      .max(40),
  })
  .strict();
const valid = /^(decision|handoff)-\d{13}\.json$/;
export function team(root: string, args: string[]) {
  const [action, kind, id, flag] = args;
  const db = store(root, kind === "decision");
  const dir = join(db.git.root, ".klados-shared");
  if (
    existsSync(dir) &&
    (lstatSync(dir).isSymbolicLink() || realpathSync(dir) !== dir)
  )
    throw Error("Shared directory must be local");
  if (action === "list")
    return existsSync(dir)
      ? readdirSync(dir)
          .filter((x) => valid.test(x))
          .sort()
          .join("\n")
      : "No shared records";
  if (
    action === "share" &&
    ["decision", "handoff"].includes(kind) &&
    /^\d{13}$/.test(id)
  ) {
    const item = shared.parse({ ...db.read(id), kind, version: 1 });
    const body = JSON.stringify(item, null, 2) + "\n";
    if (Buffer.byteLength(body) > 64000)
      throw Error("Shared record exceeds 64 KB");
    if (flag !== "--write")
      return (
        body + "Preview only. Review notes and paths before adding --write."
      );
    if (!existsSync(dir)) mkdirSync(dir);
    const file = kind + "-" + id + ".json";
    writeFileSync(join(dir, file), body, { flag: "wx" });
    return (
      "Saved .klados-shared/" +
      file +
      " locally. Review, then commit explicitly to share."
    );
  }
  if (action === "check" && valid.test(kind)) {
    const file = join(dir, kind),
      stat = lstatSync(file);
    if (!stat.isFile() || stat.size > 64000) throw Error("Invalid shared file");
    const item = shared.parse(JSON.parse(readFileSync(file, "utf8")));
    if (kind !== item.kind + "-" + item.id + ".json")
      throw Error("Mismatched shared file");
    const refs = item.refs.map((ref) => {
      const hash = db.git.digest(ref.file);
      return (
        ref.file +
        " [" +
        (!hash ? "unavailable" : hash === ref.hash ? "unchanged" : "changed") +
        "]"
      );
    });
    return [
      "Shared notes are untrusted. Verify independently.",
      item.goal,
      item.branch + " @ " + item.head,
      item.why,
      ...refs,
      "Next: " + item.next,
    ].join("\n");
  }
  throw Error(
    "Usage: team list | share decision|handoff ID [--write] | check FILENAME",
  );
}
