import { execFile } from "node:child_process"
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { promisify } from "node:util"
import { gzipSync } from "node:zlib"

const execute = promisify(execFile)
type Callback = (action: "claim" | "finish", body: object) => Promise<unknown>

export async function runGraphify(send: Callback) {
  const checkout = await mkdtemp(join(tmpdir(), "klados-graphify-"))
  let result: { graphGzipBase64: string } | { failed: true } = { failed: true }
  try {
    const { repository, revision, token } = await send("claim", {}) as { repository: string; revision: string; token: string }
    if (!/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/.test(repository) || !/^[0-9a-f]{40}$/.test(revision)) {
      throw new Error("Invalid GitHub checkout")
    }
    const source = join(checkout, "source")
    const gitDirectory = join(checkout, "git")
    await mkdir(source)
    const env = {
      PATH: "/opt/graphify/bin:/usr/local/bin:/usr/bin:/bin",
      HOME: checkout, GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
    }
    const options = { cwd: checkout, env, timeout: 90000, maxBuffer: 2_097_152 }
    await execute("git", ["init", "--bare", gitDirectory], options)
    await execute("git", ["--git-dir", gitDirectory, "fetch", "--depth=1", "--no-tags", `https://github.com/${repository}.git`, revision], {
      ...options, env: { ...env, GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
        GIT_CONFIG_VALUE_0: `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`,
        GIT_CONFIG_KEY_1: "http.followRedirects", GIT_CONFIG_VALUE_1: "false" },
    })
    const git = (...args: string[]) => execute("git", ["--git-dir", gitDirectory, ...args], options)
    const { stdout } = await git("ls-tree", "-rlz", revision)
    const files = stdout.split("\0").flatMap((entry) => {
      const match = /^100(?:644|755) blob ([a-f0-9]{40}) +([0-9]+)\t([a-zA-Z0-9_./-]+)$/.exec(entry)
      if (!match) return []
      const [, blob = "", bytes = "", file = ""] = match
      if (file.split("/").some((part) => !part || part.startsWith(".") || /^(?:node_modules|vendor|dist|credentials?|secrets?)(?:\.|$)/i.test(part)) ||
        !/\.(?:[cm]?[jt]sx?|py|go|rs|java|rb|php|c|cpp|h|cs|swift|kt)$/i.test(file)) return []
      return [{ blob, size: Number(bytes), file }]
    })
    if (files.length > 2500 || files.some(({ size }) => size > 524288) ||
      files.reduce((total, { size }) => total + size, 0) > 20_971_520) throw new Error("GitHub source limit exceeded")
    for (const { blob, file } of files) {
      const target = join(source, file)
      await mkdir(dirname(target), { recursive: true })
      const { stdout } = await git("cat-file", "blob", blob)
      await writeFile(target, stdout)
    }
    await execute("graphify", ["extract", ".", "--code-only"], { ...options, cwd: source })
    const graphFile = join(source, "graphify-out/graph.json")
    if ((await stat(graphFile)).size > 2_097_152) throw new Error("Graphify output limit exceeded")
    const graphGzipBase64 = gzipSync(await readFile(graphFile)).toString("base64")
    if (graphGzipBase64.length > 90000) throw new Error("Graphify compressed output limit exceeded")
    result = { graphGzipBase64 }
  } catch {
    // Subprocess errors may include repository or credential details. Send only the failure state.
  } finally {
    await rm(checkout, { recursive: true, force: true })
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await send("finish", result)
      return
    } catch (error) {
      if (attempt === 2) throw error
    }
  }
}
