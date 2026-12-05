import assert from "node:assert/strict"
import { createClient } from "@supabase/supabase-js"
import { setTimeout } from "node:timers/promises"
import { apiClient, type Actor } from "./support/coordination"
import { connectMcp, invoke } from "./support/mcp"

function env(name: string) {
  const value = process.env[name]
  if (!value) throw new Error(`Missing ${name}`)
  return value
}

async function employee(label: "A" | "B"): Promise<Actor> {
  const db = createClient(env("SUPABASE_URL"), env("SUPABASE_PUBLISHABLE_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data, error } = await db.auth.signInWithPassword({
    email: env(`M2_${label}_EMAIL`), password: env(`M2_${label}_PASSWORD`),
  })
  assert(!error && data.session, `Smoke employee ${label} could not sign in`)
  return { id: data.user.id, token: data.session.access_token }
}

async function smoke() {
  assert.equal(process.env.M4_AUTHORIZE_SMOKE, "yes", "Explicit approval is required for this billable smoke run")
  const api = new URL(env("M4_API_URL")).origin
  const model = env("M4_OPENAI_MODEL")
  const scope = { organizationId: env("M2_ORGANIZATION_ID"), projectId: env("M2_PROJECT_ID") }
  const a = await employee("A")
  const b = await employee("B")
  const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET
  const headers = bypass ? { "x-vercel-protection-bypass": bypass } : undefined
  const rest = apiClient(api, headers)
  const marker = `cloud${crypto.randomUUID().replaceAll("-", "")}`
  const first = await connectMcp(api, a, headers)
  let runId: string
  try {
    const requirement = await invoke<{ id: string }>(first, "publish_context", {
      ...scope, type: "requirement", title: `${marker} sign-in requirement`,
      content: "Admin sign-in requires a phishing-resistant authenticator.",
    })
    assert.equal((await invoke<{ items: unknown[] }>(first, "search_context", { ...scope, q: marker })).items.length, 1)
    const agent = await invoke<{ id: string }>(first, "create_agent", {
      ...scope, name: `Authentication reviewer ${marker}`, description: "Development smoke fixture",
      modelProvider: "openai", model, instructions: "Assess authentication controls using Klados context.",
      allowedCapabilities: ["context:read", "context:write"],
    })
    const input = {
      requestId: crypto.randomUUID(), agentId: agent.id,
      prompt: `Retrieve the existing requirement with get_context and contextId ${requirement.id}. Explain why passkeys match the requirement. Publish a finding with ${marker} in the title, then return a concise conclusion.`,
    }
    const { grant } = await rest<{ grant: string }>(a, "POST", "/agent-runs/authorize", 200, { ...input, authorize: true })
    const launched = await invoke<{ runId: string }>(first, "run_agent", { ...input, grant })
    runId = launched.runId
    assert.equal((await invoke<{ runId: string }>(first, "run_agent", { ...input, grant })).runId, runId)
    assert.equal((await invoke<{ provider: string }>(first, "get_run_status", { runId })).provider, "google-cloud")
    console.log(`Cloud smoke run ${runId}`)
  } finally {
    await first.close()
  }

  await setTimeout(3000)
  const reconnected = await connectMcp(api, a, headers)
  const deadline = Date.now() + 390000
  try {
    for (;;) {
      const result = await invoke<{ status: string; result: string | null; error: string | null }>(
        reconnected, "get_run_result", { runId },
      )
      if (result.status === "completed") {
        assert(result.result)
        break
      }
      assert(!["failed", "cancelled"].includes(result.status), result.error ?? result.status)
      assert(Date.now() < deadline, "Timed out waiting for Cloud Run")
      await setTimeout(4000)
    }
  } finally {
    await reconnected.close()
  }

  const colleague = await connectMcp(api, b, headers)
  try {
    const { items } = await invoke<{ items: { source: { run_id?: string }; content: string }[] }>(
      colleague, "search_context", { ...scope, type: "finding", q: marker },
    )
    assert(items.some(({ source, content }) => source.run_id === runId && content.length > 0))
  } finally {
    await colleague.close()
  }
  console.log("Cloud result and colleague finding verified after reconnect")
}

void smoke()
