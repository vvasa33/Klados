import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, basename } from "node:path";
import { store } from "./store.ts";
export function serve(root: string) {
  const key = randomUUID();
  const assets = new Map([
    ["/", "index.html"],
    ["/app.js", "app.js"],
    ["/style.css", "style.css"],
  ]);
  let host = "";
  const server = createServer(async (req, res) => {
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    const [route, mode] = (req.url ?? "").split("?");
    if (
      req.headers.host !== host ||
      (req.headers.origin && req.headers.origin !== "http://" + host)
    ) {
      res.writeHead(403).end();
      return;
    }
    try {
      const asset = assets.get(route);
      if (asset && req.method === "GET") {
        res.setHeader(
          "Content-Type",
          {
            "/": "text/html",
            "/app.js": "text/javascript",
            "/style.css": "text/css",
          }[route] + "; charset=utf-8",
        );
        res.end(readFileSync(join(import.meta.dirname, "web", asset)));
        return;
      }
      if (
        (route !== "/state" &&
          !(route === "/graph" && req.method === "GET") &&
          !(
            route === "/semantic" &&
            req.method === "POST" &&
            process.env.KLADOS_EMBED_MODEL
          ) &&
          !(route === "/diff" && req.method === "POST")) ||
        req.headers.authorization !== "Bearer " + key ||
        !["GET", "POST"].includes(req.method ?? "")
      ) {
        res.writeHead(403).end();
        return;
      }
      if (route === "/graph") {
        const { graph } = await import("./graph.ts");
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify(graph(root)));
        return;
      }
      const db = store(root, mode === "memory");
      if (req.method === "POST") {
        let data = "";
        req.setEncoding("utf8");
        for await (const part of req) {
          data += part;
          if (data.length > 64000) throw Error("Brief too long");
        }
        if (route === "/semantic") {
          const { semantic } = await import("./semantic.ts");
          const matches = await semantic(root, JSON.parse(data).query);
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify(matches));
          return;
        }
        if (route === "/diff") {
          const { id, file } = JSON.parse(data);
          const item = db.read(id);
          if (!item.refs.some((ref) => ref.file === file))
            throw Error("Unknown reference");
          res.setHeader("Content-Type", "text/plain; charset=utf-8");
          res.end(db.git.diff(item.head, file));
          return;
        }
        const { goal, next, why, paths } = JSON.parse(data);
        db.save(goal, next, why, paths);
      }
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          suggestions: mode === "memory" ? db.suggestions() : [],
          semantic: Boolean(process.env.KLADOS_EMBED_MODEL),
          project: basename(root),
          files: db.git.files,
          branch: db.git.branch,
          head: db.git.head,
          items: db.ids().map((id) => db.inspect(id, true)),
        }),
      );
    } catch (e) {
      res
        .writeHead(400)
        .end(e instanceof Error ? e.message : "Could not load handoffs");
    }
  });
  server.listen(0, "127.0.0.1", () => {
    const addr = server.address();
    if (addr && typeof addr !== "string") {
      host = "127.0.0.1:" + addr.port;
      console.log("http://" + host + "/#" + key);
    }
  });
  return server;
}
