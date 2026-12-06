import assert from "node:assert/strict"
import { generateKeyPairSync, sign } from "node:crypto"
import { test } from "node:test"
import { createOidcVerifier } from "../src/oidc.js"

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
const jwk = publicKey.export({ format: "jwk" }) as { n: string; e: string; kty: string }
const kid = "test-key"
const config = {
  issuer: "https://issuer.test",
  audience: "https://audience.test",
  jwks: [{ ...jwk, kid, alg: "RS256" }],
}

function jwt(payload: Record<string, unknown>) {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT", kid })).toString("base64url")
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url")
  const signingInput = `${header}.${body}`
  const signature = sign("RSA-SHA256", Buffer.from(signingInput), privateKey).toString("base64url")
  return `${signingInput}.${signature}`
}

test("oidc accepts valid rs256 token", async () => {
  const verify = createOidcVerifier(config)
  const token = jwt({
    iss: config.issuer,
    aud: config.audience,
    exp: Math.floor(Date.now() / 1000) + 600,
  })
  await verify(token)
})

test("oidc rejects bad audience issuer and expiry", async () => {
  const verify = createOidcVerifier(config)
  await assert.rejects(verify(jwt({ iss: config.issuer, aud: "other", exp: Math.floor(Date.now() / 1000) + 600 })))
  await assert.rejects(verify(jwt({ iss: "other", aud: config.audience, exp: Math.floor(Date.now() / 1000) + 600 })))
  await assert.rejects(verify(jwt({ iss: config.issuer, aud: config.audience, exp: Math.floor(Date.now() / 1000) - 10 })))
})