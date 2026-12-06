import { execute, type Claim } from "./execute.js"

import { runIntelligence } from "./intelligence.js"
import { runGraphify } from "./github.js"
import { runProfiles } from "./profiles.js"

function required(name: string) {
  const value = process.env[name]
  if (!value) throw new Error(`Missing ${name}`)
  return value
}

function callback(base: URL, runId: string, credential: string, previewHeaders: Record<string, string>) {
  const route = credential.startsWith("kp1.") ? "developer-profiles"
    : credential.startsWith("ki1.") ? "intelligence"
    : credential.startsWith("gg1.") ? "github-refresh" : "agent-runs"
  return async (action: "claim" | "finish", body: object) => {
    const response = await fetch(new URL(`/internal/${route}/${runId}/${action}`, base), {
      method: "POST",
      headers: { ...previewHeaders, Authorization: `Bearer ${credential}`, "Content-Type": "application/json" },
      body: JSON.stringify(body), signal: AbortSignal.timeout(5000), redirect: "error",
    })
    if (!response.ok) throw new Error(`${action} rejected (${response.status})`)
    return response.json()
  }
}

async function main() {
  const base = new URL(required("KLADOS_API_URL"))
  if (base.protocol !== "https:" && !(base.protocol === "http:" && base.hostname === "127.0.0.1")) {
    throw new Error("Klados API must use HTTPS")
  }
  const runId = required("KLADOS_RUN_ID")
  const credential = required("KLADOS_RUN_CREDENTIAL")
  delete process.env.KLADOS_RUN_CREDENTIAL
  const bypass = process.env.KLADOS_VERCEL_BYPASS_SECRET
  delete process.env.KLADOS_VERCEL_BYPASS_SECRET
  const previewHeaders: Record<string, string> = bypass ? { "x-vercel-protection-bypass": bypass } : {}
  const send = callback(base, runId, credential, previewHeaders)
  if (credential.startsWith("kp1.")) return runProfiles(send)
  if (credential.startsWith("ki1.")) return runIntelligence(send)
  if (credential.startsWith("gg1.")) return runGraphify(send)
  const executionId = `${required("KLADOS_JOB_RESOURCE")}/executions/${required("CLOUD_RUN_EXECUTION")}`
  const claim: Claim = await send("claim", { executionId })
  const outcome = await execute(base, claim, previewHeaders)
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await send("finish", outcome)
      return
    } catch (error) {
      if (attempt === 2) throw error
    }
  }
}

void main().catch(() => {
  console.error("Klados runner could not claim the run or deliver its outcome")
  process.exitCode = 1
})
