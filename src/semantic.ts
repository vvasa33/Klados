import { store } from "./store.ts";

export function cosine(a: number[], b: number[]) {
  if (
    !Array.isArray(a) ||
    !Array.isArray(b) ||
    !a.length ||
    a.length !== b.length ||
    !a.every(Number.isFinite) ||
    !b.every(Number.isFinite)
  )
    throw Error("Invalid embedding dimensions");
  const dot = (x: number[], y: number[]) =>
    x.reduce((sum, v, i) => sum + v * y[i], 0);
  const score = dot(a, b) / Math.sqrt(dot(a, a) * dot(b, b));
  if (!Number.isFinite(score)) throw Error("Invalid embedding magnitude");
  return score;
}

export async function semantic(
  root: string,
  query: string,
  limit = 5,
  model = process.env.KLADOS_EMBED_MODEL,
  send: typeof fetch = fetch,
) {
  if (
    !model ||
    !/^[a-zA-Z0-9_./:-]+$/.test(model) ||
    model.toLowerCase().includes("cloud")
  )
    throw Error(
      "Set KLADOS_EMBED_MODEL to a trusted installed local Ollama embedding model.",
    );
  if (!query.trim() || query.length > 512)
    throw Error("Provide a search phrase of up to 512 characters.");
  const db = store(root, true);
  const notes = db.ids().slice(0, 100).map(db.read);
  if (!notes.length) return [];
  const matches: { id: string; score: number }[] = [];
  for (let start = 0; start < notes.length; start += 16) {
    const batch = notes.slice(start, start + 16);
    const input = [
      query,
      ...batch.map((x) => x.goal.slice(0, 160) + "\n" + x.why.slice(0, 1200)),
    ];
    const response = await send("http://127.0.0.1:11434/api/embed", {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model, input }),
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok)
      throw Error(
        "Local embeddings unavailable. Check Ollama or use memory search.",
      );
    const { embeddings } = await response.json();
    if (!Array.isArray(embeddings) || embeddings.length !== input.length)
      throw Error("Incomplete embedding batch");
    batch.forEach((note, i) =>
      matches.push({
        id: note.id,
        score: cosine(embeddings[0], embeddings[i + 1]),
      }),
    );
  }
  return matches
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ id, score }) => {
      const { goal, why, changed } = db.check(id);
      return {
        id,
        score: Number(score.toFixed(4)),
        title: goal,
        decision: why.slice(0, 600),
        changed,
      };
    });
}
