import assert from "node:assert/strict"
import test from "node:test"
import { GoogleCloudProvider } from "../src/execution/providers/google-cloud.provider"
import { LaunchRejected } from "../src/execution/providers/provider.interface"

test("Cloud Run provider exchanges OIDC, starts once, discovers a lost acknowledgement and cancels", async (t) => {
  const job = "projects/1234/locations/us-central1/jobs/klados-agent-runner"
  const executionId = `${job}/executions/klados-agent-runner-sample`
  const invoker = "klados-vercel@example.iam.gserviceaccount.com"
  const audience = "//iam.googleapis.com/projects/1234/locations/global/workloadIdentityPools/vercel/providers/klados"
  const originalToken = process.env.VERCEL_OIDC_TOKEN
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url")
  const oidc = `${encode({ alg: "RS256" })}.${encode({ exp: Math.floor(Date.now() / 1000) + 3600 })}.test-signature`
  process.env.VERCEL_OIDC_TOKEN = oidc
  t.after(() => {
    if (originalToken === undefined) delete process.env.VERCEL_OIDC_TOKEN
    else process.env.VERCEL_OIDC_TOKEN = originalToken
  })
  let launches = 0
  let cancelled = false
  let rejectLaunch = false
  t.mock.method(globalThis, "fetch", async (input: string | URL, options?: RequestInit) => {
    const url = new URL(input)
    if (url.hostname === "sts.googleapis.com") {
      assert(options?.body instanceof URLSearchParams)
      assert.equal(options.body.get("subject_token"), oidc)
      assert.equal(options.body.get("audience"), audience)
      return Response.json({ access_token: "test-sts-token" })
    }
    if (url.hostname === "iamcredentials.googleapis.com") {
      assert(url.pathname.endsWith(`/serviceAccounts/${invoker}:generateAccessToken`))
      assert.equal(new Headers(options?.headers).get("authorization"), "Bearer test-sts-token")
      return Response.json({ accessToken: "test-google-access" })
    }
    assert.equal(url.hostname, "run.googleapis.com")
    assert.equal(new Headers(options?.headers).get("authorization"), "Bearer test-google-access")
    if (url.pathname === `/v2/${job}:run`) {
      launches++
      const body = JSON.parse(String(options?.body))
      assert.equal(body.overrides.taskCount, 1)
      assert.equal(body.overrides.timeout, "300s")
      assert.equal(body.overrides.containerOverrides[0].name, "runner")
      assert(body.overrides.containerOverrides[0].env.some((entry: { name: string; value: string }) =>
        entry.name === "KLADOS_RUN_ID" && entry.value === "run-test"))
      return rejectLaunch ? new Response(null, { status: 403 }) : Response.json({ name: "operations/test" })
    }
    if (url.pathname === `/v2/${job}/executions`) return Response.json({
      executions: [{
        name: executionId.replace("1234", "example"), runningCount: 1,
        template: { containers: [{ env: [{ name: "KLADOS_RUN_ID", value: "run-test" }] }] },
      }],
    })
    if (url.pathname.endsWith(":cancel")) {
      assert.equal(url.pathname, `/v2/${executionId}:cancel`)
      cancelled = true
      return Response.json({ name: "operations/cancel" })
    }
    assert.equal(url.pathname, `/v2/${executionId}`)
    return Response.json({ name: executionId, cancelledCount: cancelled ? 1 : 0, runningCount: 1 })
  })

  const provider = new GoogleCloudProvider(job, audience, invoker)
  assert.deepEqual(await provider.start({ runId: "run-test", credential: "test-run-credential" }), { executionId: undefined })
  assert.deepEqual(await provider.status("run-test"), { executionId, state: "running" })
  await provider.cancel(executionId)
  assert.deepEqual(await provider.status("run-test", executionId), { executionId, state: "cancelled" })
  assert.equal(launches, 1)
  await assert.rejects(provider.cancel(executionId.replace("1234", "9999")), /outside configured/)
  rejectLaunch = true
  await assert.rejects(provider.start({ runId: "run-test", credential: "test-run-credential" }), LaunchRejected)
})
