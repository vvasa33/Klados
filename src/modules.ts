import { posix } from "node:path";

// Parse common static module declarations without importing project code.
export function moduleEdges(file: string, text: string, known: Set<string>) {
  const targets = new Set<string>();
  let unresolved = 0;
  function resolve(names: string[], required = true) {
    const target = names.find((n) => known.has(n));
    if (target) targets.add(target);
    else if (required) unresolved++;
    return !!target;
  }
  if (file.endsWith(".rs")) {
    const base = /^(lib|main|mod)\.rs$/.test(posix.basename(file))
      ? posix.dirname(file)
      : file.slice(0, -3);
    const source = text.replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of source.matchAll(
      /^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+(\w+)\s*;/gm,
    )) {
      const path = posix.join(base, m[1]);
      resolve([path + ".rs", path + "/mod.rs"]);
    }
  } else {
    const paths = (path: string) => [path + ".py", path + "/__init__.py"];
    function locate(name: string, optional = false) {
      const dots = name.match(/^\.+/)?.[0].length ?? 0;
      const suffix = name.slice(dots).replaceAll(".", "/");
      const base = dots
        ? posix.join(posix.dirname(file), "../".repeat(dots - 1), suffix)
        : suffix;
      const roots = dots ? [base] : [base, "src/" + base];
      return resolve(roots.flatMap(paths), dots > 0 && !optional);
    }
    const source = text
      .replace(/"""[\s\S]*?"""|'''[\s\S]*?'''|#[^\n]*/g, "")
      .replace(/\(([^()]*)\)/g, (_, s: string) => s.replace(/\r?\n/g, " "));
    for (const m of source.matchAll(
      /^[ \t]*(?:from[ \t]+([\w.]+)[ \t]+)?import[ \t]+([^\n;]+)/gm,
    )) {
      const prefix = m[1];
      const baseFound =
        !!prefix && !prefix.endsWith(".") && locate(prefix, true);
      for (const item of m[2].split(",")) {
        const name = item.trim().split(/\s+/)[0];
        if (!name) continue;
        locate(
          prefix ? prefix + (prefix.endsWith(".") ? "" : ".") + name : name,
          baseFound,
        );
      }
    }
  }
  return { targets, unresolved };
}
