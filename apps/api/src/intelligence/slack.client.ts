import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import { HttpException, ServiceUnavailableException, UnauthorizedException } from "@nestjs/common"
import { setting } from "../github/github.client"

export const scopes = "channels:read,channels:history,chat:write"
export function verifySlack(raw: Buffer | undefined, timestamp: string | undefined, signature: string | undefined) {
  if (!raw || !timestamp || !/^\d{10}$/.test(timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300 ||
    !signature || !/^v0=[a-f0-9]{64}$/.test(signature)) throw new UnauthorizedException("Invalid or expired Slack request")
  const expected = createHmac("sha256", setting("SLACK_SIGNING_SECRET")).update(`v0:${timestamp}:`).update(raw).digest()
  if (!timingSafeEqual(expected, Buffer.from(signature.slice(3), "hex"))) throw new UnauthorizedException("Invalid Slack signature")
}

function encryptionKey() {
  const key = Buffer.from(setting("SLACK_TOKEN_KEY"), "base64")
  if (key.length !== 32) throw new ServiceUnavailableException("Invalid Slack encryption key")
  return key
}

export function seal(token: string, workspace: string) {
  const nonce = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), nonce)
  cipher.setAAD(Buffer.from(workspace))
  return Buffer.concat([nonce, cipher.update(token, "utf8"), cipher.final(), cipher.getAuthTag()]).toString("base64")
}

export function unseal(value: string, workspace: string) {
  const encrypted = Buffer.from(value, "base64")
  const cipher = createDecipheriv("aes-256-gcm", encryptionKey(), encrypted.subarray(0, 12))
  cipher.setAAD(Buffer.from(workspace))
  cipher.setAuthTag(encrypted.subarray(-16))
  return Buffer.concat([cipher.update(encrypted.subarray(12, -16)), cipher.final()]).toString("utf8")
}

export class SlackClient {
  async exchange(code: string) {
    return this.request<{ team: { id: string }; is_enterprise_install?: boolean; token_type: string; access_token: string; bot_user_id: string }>(
      "oauth.v2.access", { code, client_id: setting("SLACK_CLIENT_ID"), client_secret: setting("SLACK_CLIENT_SECRET"),
        redirect_uri: setting("SLACK_REDIRECT_URI") })
  }

  async channel(channel: string, token: string) {
    return this.request<{ channel: { is_channel?: boolean; is_private?: boolean; is_member?: boolean; is_archived?: boolean;
      is_shared?: boolean; is_ext_shared?: boolean } }>("conversations.info", { channel }, token)
  }

  async notifyTask(channel: string, thread: string, text: string, reviewUrl: string, token: string) {
    const blocks = JSON.stringify([
      { type: "section", text: { type: "plain_text", text } },
      { type: "section", text: { type: "mrkdwn", text: `<${reviewUrl}|Review task in Klados>` } },
    ])
    await this.request("chat.postMessage", { channel, thread_ts: thread, text: text + "\n" + reviewUrl, blocks,
      mrkdwn: "false", parse: "none",
      unfurl_links: "false", unfurl_media: "false" }, token)
  }

  async revoke(token: string) {
    await this.request("auth.revoke", {}, token)
  }

  private async request<T>(method: string, params: Record<string, string>, token?: string): Promise<T> {
    const response = await fetch(`https://slack.com/api/${method}`, {
      method: "POST", headers: { ...(token && { Authorization: `Bearer ${token}` }) },
      body: new URLSearchParams(params), signal: AbortSignal.timeout(5000), redirect: "error",
    })
    if (response.status === 429) {
      throw new HttpException({ message: "Slack rate limited the request",
        retryAfter: Number(response.headers.get("retry-after")) || 30 }, 429)
    }
    const data = response.ok ? await response.json() : null
    if (!data?.ok) throw new ServiceUnavailableException("Slack rejected the request")
    return data
  }
}
