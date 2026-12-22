// Deterministic vocabulary expansion lets projects with few records work offline.
const concepts = new Map<string, string>();
for (const group of [
  "auth authentication login signin signon",
  "authorization permissions access roles rbac",
  "db database databases sql postgres postgresql",
  "cache caching cached",
  "latency performance slow speed",
  "deploy deploys deployment deployments release rollout",
  "tests testing test specs",
  "bug bugs error errors exception failure",
  "retry retries retrying",
  "duplicate duplicates duplication idempotent idempotency deduplication",
  "credentials secrets tokens token",
  "dependency dependencies imports import",
  "billing payment payments checkout",
  "delete deleted deletion removal remove",
  "migration migrations migrate",
  "configuration config settings",
])
  for (const word of group.split(" ")) concepts.set(word, group.split(" ")[0]);
const words = (s: string): string[] =>
  s
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? [];
const concept = (w: string) => concepts.get(w) ?? w;
type Entry = {
  goal: string;
  why: string;
  next: string;
  branch: string;
  refs: { file: string }[];
};
export function rank<T extends Entry>(items: T[], query: string) {
  const terms = [
    ...new Set(
      words(query).filter(
        (w) =>
          ![
            "what",
            "why",
            "the",
            "our",
            "do",
            "how",
            "is",
            "for",
            "a",
            "we",
            "did",
            "and",
          ].includes(w),
      ),
    ),
  ];
  if (!terms.length)
    return query.trim()
      ? items.filter((i) =>
          [i.goal, i.why, i.next]
            .join(" ")
            .toLowerCase()
            .includes(query.toLowerCase()),
        )
      : items;
  const rows = items.map((item) => {
    const fields = [
      item.goal,
      item.why,
      item.refs.map((x) => x.file).join(" "),
      item.next,
      item.branch,
    ].map(words);
    const weights = terms.map((t) =>
      Math.max(
        ...fields.map(
          (f, i) =>
            [5, 3, 2, 2, 1][i] *
            (f.includes(t)
              ? 1
              : f.some((w) => concept(w) === concept(t))
                ? 0.75
                : f.some((w) => w.includes(t))
                  ? 0.45
                  : 0),
        ),
      ),
    );
    return { item, weights };
  });
  const rarity = terms.map(
    (_, i) =>
      1 +
      Math.log(
        (rows.length + 1) / (1 + rows.filter((r) => r.weights[i]).length),
      ),
  );
  return rows
    .filter((r) => r.weights.every(Boolean))
    .map((r) => ({
      item: r.item,
      score: r.weights.reduce((s, w, i) => s + w * rarity[i], 0),
    }))
    .sort((a, b) => b.score - a.score)
    .map((r) => r.item);
}
export function suggested<T extends Entry & { changed: boolean }>(
  handoffs: T[],
  decisions: Entry[],
) {
  const seen = new Set(decisions.map((x) => x.why.trim().toLowerCase()));
  return handoffs.filter((x) => {
    const key = x.why.trim().toLowerCase();
    if (!key || x.changed || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
