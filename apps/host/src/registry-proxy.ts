import { createServer } from "node:http"
import { readFile } from "node:fs/promises"
import { join } from "node:path"

export interface PackageAllowlistEntry {
  ecosystem: "npm" | "pypi"
  name: string
  versionRange: string
}

export function npmPackageAllowed(name: string, allowlist: PackageAllowlistEntry[]) {
  return allowlist.some((entry) => entry.ecosystem === "npm" && entry.name === name)
}

export async function assertLockfileOnly(workdir: string, allowlist: PackageAllowlistEntry[]) {
  const path = join(workdir, "package.json")
  let raw: string
  try {
    raw = await readFile(path, "utf8")
  } catch {
    return
  }
  const manifest = JSON.parse(raw) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> }
  const names = [
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.devDependencies ?? {}),
  ]
  const missing = names.filter((name) => !npmPackageAllowed(name, allowlist))
  if (missing.length) {
    throw new Error(`package.json references packages outside the allowlist: ${missing.join(", ")}`)
  }
}

export function createRegistryProxy(input: {
  allowlist: PackageAllowlistEntry[]
  upstream?: string
}) {
  const upstream = (input.upstream ?? process.env.NPM_UPSTREAM ?? "https://registry.npmjs.org").replace(/\/$/, "")
  const server = createServer(async (request, response) => {
    if (request.method !== "GET") {
      response.writeHead(405).end()
      return
    }
    const url = new URL(request.url ?? "/", "http://localhost")
    const parts = url.pathname.split("/").filter(Boolean)
    let packageName = parts[0] ?? ""
    if (packageName.startsWith("@") && parts[1]) {
      packageName = `${packageName}/${parts[1]}`
    }
    if (!packageName || !npmPackageAllowed(packageName, input.allowlist)) {
      response.writeHead(403).end()
      return
    }
    const target = `${upstream}${url.pathname}${url.search}`
    const proxied = await fetch(target, { signal: AbortSignal.timeout(30000) })
    response.writeHead(proxied.status, { "Content-Type": proxied.headers.get("content-type") ?? "application/json" })
    response.end(Buffer.from(await proxied.arrayBuffer()))
  })
  return server
}