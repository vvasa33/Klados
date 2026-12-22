import { z } from "zod";
import { shared } from "./team.ts";
import { store } from "./store.ts";
import { setTimeout as pause } from "node:timers/promises";

const scope = z.object({ organizationId: z.uuid(), projectId: z.uuid() });
const record = scope.extend({
  id: z.uuid(),
  content: z.string().max(20000),
  updated_at: z.string(),
  source: z.object({ system: z.literal("klados-share-v1") }),
});
const api = "https://klados.vercel.app/context";

export async function cloud(
  root: string,
  args: string[],
  env = process.env,
  send: typeof fetch = fetch,
) {
  const [action, kind, key, flag] = args;
  const parse = scope.safeParse({
    organizationId: env.KLADOS_ORG_ID,
    projectId: env.KLADOS_PROJECT_ID,
  });
  if (!parse.success)
    throw Error(
      "Set KLADOS_ORG_ID and KLADOS_PROJECT_ID to your project UUIDs.",
    );
  const target = parse.data;
  const token = env.KLADOS_ACCESS_TOKEN;
  async function request(path: string, body?: unknown) {
    if (!token)
      throw Error(
        "Set KLADOS_ACCESS_TOKEN to a short-lived Supabase access token.",
      );
    const response = await send(api + path, {
      redirect: "error",
      method: body ? "POST" : "GET",
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!response.ok)
      throw Error(
        "Klados API returned " +
          response.status +
          ". Check your session and project membership. No automatic retry.",
      );
    return response.json();
  }
  function decode(value: unknown) {
    const raw = z
      .object({ organization_id: z.uuid(), project_id: z.uuid() })
      .parse(value);
    if (
      raw.organization_id !== target.organizationId ||
      raw.project_id !== target.projectId
    )
      throw Error("Unexpected project");
    const row = record.parse({ ...(value as object), ...target });
    return { ...row, item: shared.parse(JSON.parse(row.content)) };
  }
  if (
    action === "push" &&
    ["decision", "handoff"].includes(kind) &&
    /^\d{13}$/.test(key)
  ) {
    const item = shared.parse({
      ...store(root, kind === "decision").read(key),
      kind,
      version: 1,
    });
    const payload = {
      ...target,
      type: kind === "decision" ? "decision" : "finding",
      title: item.goal.slice(0, 200),
      content: JSON.stringify(item),
      source: { system: "klados-share-v1" },
    };
    if (payload.content.length > 20000)
      throw Error("Shared record exceeds the hosted limit.");
    if (flag !== "--confirm")
      return (
        JSON.stringify(payload, null, 2) +
        "\nPreview only. Add --confirm to send this record to " +
        api
      );
    const saved = decode(await request("", payload));
    return "Shared " + saved.id;
  }
  if (action === "check" && z.uuid().safeParse(kind).success) {
    const row = decode(await request("/" + kind));
    if (row.id !== kind) throw Error("Unexpected record");
    const { item } = row,
      db = store(root);
    const refs = item.refs.map(({ file, hash }) => {
      const now = db.git.digest(file);
      return {
        file,
        status: !now ? "unavailable" : hash === now ? "unchanged" : "changed",
      };
    });
    return JSON.stringify({ ...item, refs }, null, 2);
  }
  if (action === "list" || action === "watch") {
    let last = "";
    do {
      const query = new URLSearchParams({ ...target, limit: "100" });
      const page = z
        .object({ items: z.array(z.unknown()).max(100) })
        .parse(await request("?" + query));
      const output = JSON.stringify(
        page.items
          .filter((x) => (x as any)?.source?.system === "klados-share-v1")
          .map((value) => {
            const { id, updated_at, item } = decode(value);
            return { id, updated_at, kind: item.kind, goal: item.goal };
          }),
        null,
        2,
      );
      if (action === "list") return output;
      if (output !== last) {
        console.log(output);
        last = output;
      }
      await pause(15000);
    } while (true);
  }
  throw Error(
    "Usage: cloud list | watch | check UUID | push decision|handoff ID [--confirm]",
  );
}
