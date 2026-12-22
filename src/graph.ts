import { moduleEdges } from "./modules.ts";
import ts from "typescript";
import { join, posix } from "node:path";
import { readFileSync, statSync } from "node:fs";
import { store } from "./store.ts";
export function graph(root: string) {
  const db = store(root, true);
  const candidates = db.git.files.filter((x) =>
    /\.(?:[cm]?[tj]sx?|py|rs)$/.test(x),
  );
  const known = new Set(candidates);
  const nodes = new Map<
    string,
    { path: string; imports: string[]; usedBy: string[]; decisions: string[] }
  >();
  let unresolved = 0,
    bytes = 0;
  const edges: [string, string][] = [];
  for (const file of candidates.slice(0, 1000)) {
    const path = join(root, file);
    if (!db.git.digest(file)) continue;
    const size = statSync(path).size;
    if (size > 512000 || bytes + size > 16000000) continue;
    bytes += size;
    if (/\.(py|rs)$/.test(file)) {
      const result = moduleEdges(file, readFileSync(path, "utf8"), known);
      nodes.set(file, { path: file, imports: [], usedBy: [], decisions: [] });
      unresolved += result.unresolved;
      for (const target of result.targets) edges.push([file, target]);
      continue;
    }
    const source = ts.createSourceFile(
      file,
      readFileSync(path, "utf8"),
      ts.ScriptTarget.Latest,
    );
    const refs = new Set<string>();
    function visit(node: ts.Node) {
      const spec =
        ts.isImportDeclaration(node) || ts.isExportDeclaration(node)
          ? node.moduleSpecifier
          : ts.isCallExpression(node) &&
              (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
                (ts.isIdentifier(node.expression) &&
                  node.expression.text === "require"))
            ? node.arguments[0]
            : undefined;
      if (spec && ts.isStringLiteral(spec) && spec.text.startsWith("."))
        refs.add(spec.text);
      ts.forEachChild(node, visit);
    }
    visit(source);
    nodes.set(file, { path: file, imports: [], usedBy: [], decisions: [] });
    for (const spec of refs)
      edges.push([file, posix.join(posix.dirname(file), spec)]);
  }
  for (const [from, path] of edges) {
    const base = path.replace(/\.js$/, "");
    const to = /\.(py|rs)$/.test(from)
      ? nodes.has(path)
        ? path
        : undefined
      : [
          path,
          ...[
            ".ts",
            ".tsx",
            ".js",
            ".jsx",
            ".mts",
            ".cts",
            ".mjs",
            ".cjs",
          ].flatMap((ext) => [base + ext, base + "/index" + ext]),
        ].find((x) => nodes.has(x));
    if (!to) {
      unresolved++;
      continue;
    }
    if (!nodes.get(from)!.imports.includes(to)) {
      nodes.get(from)!.imports.push(to);
      nodes.get(to)!.usedBy.push(from);
    }
  }
  for (const id of db.ids()) {
    const item = db.read(id);
    for (const ref of item.refs)
      nodes.get(ref.file)?.decisions.push(item.goal.slice(0, 160));
  }
  return {
    nodes: [...nodes.values()],
    skipped: candidates.length - nodes.size,
    unresolved,
  };
}
export function impact(root: string, file: string) {
  const { nodes, skipped, unresolved } = graph(root);
  const index = new Map(nodes.map((x) => [x.path, x]));
  const node = index.get(file);
  if (!node)
    throw Error(
      "File not indexed. Supply a tracked project-relative JS, TS, Python or Rust path.",
    );
  const seen = new Set([file]);
  for (const name of seen)
    for (const next of index.get(name)!.usedBy) seen.add(next);
  seen.delete(file);
  return {
    ...node,
    affected: [...seen].slice(0, 100),
    total: seen.size,
    skipped,
    unresolved,
    coverage:
      "Static relative JS/TS imports, Python imports and Rust mod declarations. Confirm manually.",
  };
}
