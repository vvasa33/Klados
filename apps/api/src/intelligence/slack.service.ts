import { createHash, randomBytes } from "node:crypto"
import { ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common"
import { z } from "zod"
import type { Principal } from "../auth/auth.guard"
import { webOrigins } from "../auth/web-origins"
import { checkData, isManager } from "../data-errors"
import { EXECUTION_RUNTIME, type ExecutionRuntime } from "../execution/execution.service"
import { setting } from "../github/github.client"
import { OrganizationsService } from "../organizations/organizations.service"
import { ProjectsService } from "../projects/projects.service"
import { id, parse, scope, text } from "../validation"
import { IntelligenceService } from "./intelligence.service"
import { scopes, seal, SlackClient, unseal, verifySlack } from "./slack.client"

const workspace = z.string().regex(/^T[A-Z0-9]{2,31}$/)
const channel = z.string().regex(/^C[A-Z0-9]{2,31}$/)
const user = z.string().regex(/^[UW][A-Z0-9]{2,31}$/)
const slackTime = z.string().regex(/^\d{10}\.\d{6}$/)
const orgInput = z.strictObject({ organizationId: id })
const connectInput = z.strictObject({ ...scope, channel })
const envelope = z.object({
  type: z.string(), challenge: z.string().max(250).optional(),
  api_app_id: z.string().optional(), team_id: workspace.optional(),
  event_id: z.string().regex(/^Ev[A-Za-z0-9]{2,100}$/).optional(),
  is_ext_shared_channel: z.boolean().optional(),
  event: z.object({ type: z.string(), channel: z.string().optional(), user: z.string().optional(),
    tokens: z.object({ bot: z.array(user).max(100).optional() }).optional() }).loose().optional(),
})
const message = z.object({ channel, user, ts: slackTime, thread_ts: slackTime.optional(), text: z.string().max(40000),
  channel_type: z.literal("channel"), subtype: z.undefined().optional(), bot_id: z.undefined().optional(),
  team: workspace.optional() })
type Installation = { workspace: string; organization_id: string; bot_token: string | null; bot_user: string }

@Injectable()
export class SlackService {
  constructor(
    @Inject(EXECUTION_RUNTIME) private readonly runtime: ExecutionRuntime,
    @Inject(ProjectsService) private readonly projects: ProjectsService,
    @Inject(OrganizationsService) private readonly organizations: OrganizationsService,
    @Inject(SlackClient) private readonly slack: SlackClient,
    @Inject(IntelligenceService) private readonly intelligence: IntelligenceService,
  ) {}

  async status(principal: Principal, input: string) {
    const organizationId = parse(id, input)
    await this.organizations.requireMembership(principal, organizationId)
    const db = this.runtime.database()
    const installation = await db.from("slack_installations").select("workspace,bot_token,task_notifications")
      .eq("organization_id", organizationId).maybeSingle()
    checkData(installation.error)
    const channels = await db.from("slack_channels").select("channel,project_id,active")
      .eq("organization_id", organizationId).eq("active", true).order("channel").limit(100)
    checkData(channels.error)
    return { workspace: installation.data?.workspace ?? null, taskNotifications: Boolean(installation.data?.task_notifications), connected: Boolean(installation.data?.bot_token), channels: channels.data ?? [] }
  }

  async configureNotifications(principal: Principal, input: unknown) {
    const { organizationId, enabled } = parse(orgInput.extend({ enabled: z.boolean() }), input)
    await this.manager(principal, organizationId)
    const { data, error } = await this.runtime.database().from("slack_installations")
      .update({ task_notifications: enabled }).eq("organization_id", organizationId)
      .select("workspace").maybeSingle()
    checkData(error)
    if (!data) throw new NotFoundException("Connect a Slack workspace first")
    return { enabled }
  }

  async deliverTaskNotifications() {
    const db = this.runtime.database()
    const pending = await db.from("slack_task_notifications")
      .select("task_id,workspace,channel,thread_ts").eq("status", "pending").order("created_at").limit(4)
    checkData(pending.error)
    const origins = webOrigins()
    const origin = origins.find((candidate) => candidate.startsWith("https://")) ?? origins[0]
    for (const item of pending.data ?? []) {
      const claim = await db.from("slack_task_notifications").update({ status: "sending" })
        .eq("task_id", item.task_id).eq("status", "pending").select("task_id").maybeSingle()
      checkData(claim.error)
      if (!claim.data) continue

      let status = "cancelled"
      try {
        const [installation, mapping, task] = await Promise.all([
          db.from("slack_installations").select("organization_id,bot_token,task_notifications").eq("workspace", item.workspace).maybeSingle(),
          db.from("slack_channels").select("organization_id,project_id").eq("workspace", item.workspace).eq("channel", item.channel).eq("active", true).maybeSingle(),
          db.from("tasks").select("organization_id,project_id,status,title,description").eq("id", item.task_id).maybeSingle(),
        ])
        checkData(installation.error)
        checkData(mapping.error)
        checkData(task.error)
        if (installation.data?.task_notifications && installation.data.bot_token && mapping.data && task.data?.status === "proposed" &&
          task.data.project_id === mapping.data.project_id && task.data.organization_id === mapping.data.organization_id &&
          installation.data.organization_id === mapping.data.organization_id) {
          const link = new URL(`/tasks/${item.task_id}`, origin)
          const text = `Proposed task: ${task.data.title}\n${task.data.description.slice(0, 280)}`
          await this.slack.notifyTask(item.channel, item.thread_ts, text, link.href, unseal(installation.data.bot_token, item.workspace))
          status = "sent"
        }
      } catch {
        // An ambiguous post must never be sent twice.
        status = "failed"
      }
      const saved = await db.from("slack_task_notifications").update({ status }).eq("task_id", item.task_id).eq("status", "sending")
      checkData(saved.error)
    }
  }

  async authorize(principal: Principal, input: unknown) {
    const { organizationId } = parse(orgInput, input)
    await this.manager(principal, organizationId)
    const url = new URL("https://slack.com/oauth/v2/authorize")
    const state = randomBytes(32).toString("base64url")
    url.search = new URLSearchParams({ client_id: setting("SLACK_CLIENT_ID"), scope: scopes,
      redirect_uri: setting("SLACK_REDIRECT_URI"), state }).toString()
    const { error } = await this.runtime.database().from("slack_oauth_states").insert({
      digest: this.digest(state), actor: principal.userId, organization_id: organizationId,
    })
    checkData(error)
    return { url: url.href }
  }

  async callback(input: unknown) {
    const { state, code } = parse(z.object({ state: z.string().regex(/^[A-Za-z0-9_-]{43}$/), code: text(250) }), input)
    const db = this.runtime.database()
    const { data: claim, error } = await db.from("slack_oauth_states").delete().eq("digest", this.digest(state))
      .gt("expires_at", new Date().toISOString()).select("organization_id,actor").maybeSingle()
    checkData(error)
    if (!claim) throw new ForbiddenException("Slack OAuth state is invalid or expired")
    await this.manager({ userId: claim.actor, db }, claim.organization_id)
    const remote = await this.slack.exchange(code)
    if (remote.is_enterprise_install || remote.token_type !== "bot" || !remote.access_token) {
      throw new ForbiddenException("A Slack workspace bot installation is required")
    }
    const team = parse(workspace, remote.team.id)
    const entry = { organization_id: claim.organization_id, workspace: team, bot_user: parse(user, remote.bot_user_id),
      bot_token: seal(remote.access_token, team) }
    const saved = await db.from("slack_installations").insert(entry)
    if (saved.error?.code === "23505") {
      const { data, error } = await db.from("slack_installations").update({ bot_token: entry.bot_token, bot_user: entry.bot_user })
        .eq("workspace", team).eq("organization_id", claim.organization_id).select("workspace").maybeSingle()
      checkData(error)
      if (!data) throw new ForbiddenException("Workspace or organization is already linked")
    } else checkData(saved.error)
    return { connected: true, workspace: team }
  }

  async connect(principal: Principal, input: unknown) {
    const request = parse(connectInput, input)
    await this.manager(principal, request.organizationId, request.projectId)
    const installation = await this.installation(request.organizationId)
    const remote = (await this.slack.channel(request.channel, unseal(installation.bot_token!, installation.workspace))).channel
    if (!remote.is_channel || !remote.is_member || remote.is_private || remote.is_archived || remote.is_shared || remote.is_ext_shared) {
      throw new ForbiddenException("Connect an internal public channel after adding the app")
    }
    const db = this.runtime.database()
    const row = { workspace: installation.workspace, channel: request.channel, organization_id: request.organizationId,
      project_id: request.projectId, connected_by: principal.userId }
    const saved = await db.from("slack_channels").insert(row)
    if (saved.error?.code === "23505") {
      const current = await db.from("slack_channels").update({ active: true, connected_by: principal.userId })
        .eq("workspace", row.workspace).eq("channel", row.channel).eq("project_id", row.project_id)
        .select("channel").maybeSingle()
      checkData(current.error)
      if (!current.data) throw new ForbiddenException("Slack channel is bound to a different project")
    } else checkData(saved.error)
    return { connected: true }
  }

  async mapUser(principal: Principal, input: unknown) {
    const { organizationId, slackUserId, userId } = parse(orgInput.extend({ slackUserId: user, userId: id }), input)
    await this.manager(principal, organizationId)
    const installation = await this.installation(organizationId)
    const { error } = await this.runtime.database().from("slack_users").upsert({
      workspace: installation.workspace, external_user: slackUserId, organization_id: organizationId, user_id: userId,
    })
    checkData(error)
    return { mapped: true }
  }

  async disconnect(principal: Principal, input: unknown) {
    const request = parse(connectInput, input)
    await this.manager(principal, request.organizationId, request.projectId)
    const installation = await this.installation(request.organizationId)
    const { data, error } = await this.runtime.database().from("slack_channels").select("channel")
      .eq("workspace", installation.workspace).eq("channel", request.channel).eq("project_id", request.projectId).maybeSingle()
    checkData(error)
    if (!data) throw new NotFoundException("Slack channel is not connected to this project")
    await this.clear(installation.workspace, request.channel)
    return { disconnected: true }
  }

  async revoke(principal: Principal, input: unknown) {
    const { organizationId } = parse(orgInput, input)
    await this.manager(principal, organizationId)
    const installation = await this.installation(organizationId)
    await this.slack.revoke(unseal(installation.bot_token!, installation.workspace))
    await this.clear(installation.workspace, null)
    return { revoked: true }
  }

  async retry(principal: Principal, input: unknown) {
    const request = parse(z.strictObject(scope), input)
    await this.manager(principal, request.organizationId, request.projectId)
    await this.intelligence.dispatch(request.projectId)
    return { accepted: true }
  }

  async event(raw: Buffer | undefined, timestamp: string | undefined, signature: string | undefined, input: unknown) {
    verifySlack(raw, timestamp, signature)
    const body = parse(envelope, input)
    if (body.type === "url_verification") return { challenge: body.challenge }
    if (body.type !== "event_callback" || body.api_app_id !== setting("SLACK_APP_ID") || !body.team_id ||
      !body.event) return { accepted: true }
    const event = body.event
    if (!body.event_id) return { accepted: true }
    if (event.type === "app_uninstalled" || event.type === "tokens_revoked" || event.type === "member_left_channel") {
      const { data, error } = await this.runtime.database().from("slack_installations").select("bot_user")
        .eq("workspace", body.team_id).maybeSingle()
      checkData(error)
      if (data && (event.type === "app_uninstalled" || event.tokens?.bot?.includes(data.bot_user))) await this.clear(body.team_id, null, body.event_id)
      if (data && event.type === "member_left_channel" && data.bot_user === event.user && channel.safeParse(event.channel).success) {
        await this.clear(body.team_id, event.channel!, body.event_id)
      }
    } else if (["channel_archive", "channel_shared", "channel_deleted"].includes(event.type)) {
      const archived = channel.safeParse(event.channel)
      if (archived.success) await this.clear(body.team_id, archived.data, body.event_id)
    } else if (event.type === "message" && !body.is_ext_shared_channel) {
      const parsed = message.safeParse(event)
      if (!parsed.success || (parsed.data.team && parsed.data.team !== body.team_id)) return { accepted: true }
      const { data: msg } = parsed
      const content = msg.text.trim().replaceAll("\0", "").slice(0, 1500)
      if (content.length < 12 || /^(?:thanks|thank you|good morning|hi everyone)[! .]*$/i.test(content)) return { accepted: true }
      const { data, error } = await this.runtime.database().rpc("ingest_slack_message", {
        workspace_id: body.team_id, channel_id: msg.channel, event_id: body.event_id, thread_id: msg.thread_ts ?? "channel",
        author_id: msg.user, occurred: new Date(Number(msg.ts) * 1000).toISOString(),
        url: `https://app.slack.com/archives/${msg.channel}/p${msg.ts.replace(".", "")}`, message: content,
      })
      checkData(error)
      if (data) await this.intelligence.schedule(data, 20000)
    }
    return { accepted: true }
  }

  private async clear(workspaceId: string, channelId: string | null, controlId: string | null = null) {
    const { error } = await this.runtime.database().rpc("disconnect_slack", { workspace_id: workspaceId, channel_id: channelId, control_id: controlId })
    checkData(error)
  }

  private async installation(organizationId: string) {
    const { data, error } = await this.runtime.database().from("slack_installations").select("*")
      .eq("organization_id", organizationId).maybeSingle<Installation>()
    checkData(error)
    if (!data?.bot_token) throw new NotFoundException("Slack workspace is not installed")
    return data
  }

  private async manager(principal: Principal, organizationId: string, projectId?: string) {
    const role = projectId ? await this.projects.requireProject(principal, organizationId, projectId) :
      await this.organizations.requireMembership(principal, organizationId)
    if (!isManager(role)) throw new ForbiddenException("Slack setup requires an organization manager")
  }

  private digest(state: string) { return createHash("sha256").update(state).digest("hex") }
}
