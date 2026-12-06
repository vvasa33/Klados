import {
  BadRequestException, ForbiddenException, HttpException, Inject, Injectable, NotFoundException,
} from "@nestjs/common"
import { McpServer, type ToolCallback } from "@modelcontextprotocol/sdk/server/mcp.js"
import type { ShapeOutput, ZodRawShapeCompat } from "@modelcontextprotocol/sdk/server/zod-compat.js"
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js"
import { z } from "zod"
import type { Principal } from "../auth/auth.guard"
import { ContextService } from "../context/context.service"
import { enforceRunScope, requireCapability } from "./scope"
import { RunsService } from "../runs/runs.service"
import { TasksService } from "../tasks/tasks.service"
import { WebService } from "../web/web.service"
import { id, scope, text } from "../validation"

const contextType = z.enum(["decision", "finding", "requirement", "documentation", "feedback"])
const mcpPage = {
  limit: z.number().int().min(1).max(100).optional().default(25),
  offset: z.number().int().min(0).max(10000).optional().default(0),
}
const contextFields = {
  type: contextType,
  title: text(200),
  content: text(20000),
  source: z.record(z.string(), z.json())
    .refine((source) => Buffer.byteLength(JSON.stringify(source)) <= 16000, "Source metadata is too large")
    .optional(),
}
const contextSearch = {
  organizationId: id,
  projectId: id.optional(),
  type: contextType.optional(),
  authorUserId: id.optional(),
  q: text(200).optional(),
  ...mcpPage,
} satisfies ZodRawShapeCompat
const contextPublish = { ...scope, ...contextFields } satisfies ZodRawShapeCompat
const contextGet = { id: id } satisfies ZodRawShapeCompat
const taskPriority = z.enum(["low", "medium", "high", "urgent"])
const taskDetails = {
  title: text(200),
  description: text(20000),
  acceptanceCriteria: text(10000),
  priority: taskPriority.default("medium"),
  assignedUserId: id.nullable().optional(),
}
const taskProposeInput = {
  ...scope,
  ...taskDetails,
  budget: z.unknown().optional(),
  repositoryIds: z.unknown().optional(),
} satisfies ZodRawShapeCompat
const taskProposeSchema = z.strictObject({
  ...scope,
  ...taskDetails,
  budget: z.unknown().optional(),
  repositoryIds: z.unknown().optional(),
}).refine((value) => value.budget === undefined && value.repositoryIds === undefined, {
  message: "Repository links and budgets are not persisted until the runs migration",
})
const taskSubmitResult = { taskId: id, result: text(20000) } satisfies ZodRawShapeCompat

function httpMessage(error: HttpException) {
  const response = error.getResponse()
  if (typeof response === "string") return response
  if (typeof response === "object" && response && "message" in response) {
    const message = response.message
    return Array.isArray(message) ? message.join(", ") : String(message)
  }
  return error.message
}

function jsonResult(data: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data) }] }
}

function fromHttpError(error: unknown): CallToolResult {
  if (error instanceof HttpException) {
    return { content: [{ type: "text", text: httpMessage(error) }], isError: true }
  }
  return { content: [{ type: "text", text: "Klados could not complete this operation" }], isError: true }
}

const webToolInput = { ...scope, query: text(400) } satisfies ZodRawShapeCompat
const webFetchInput = { ...scope, url: z.string().trim().min(1).max(2000) } satisfies ZodRawShapeCompat

function toQueryPage(input: { limit?: number; offset?: number }) {
  return { limit: String(input.limit ?? 25), offset: String(input.offset ?? 0) }
}

function bindTool<S extends ZodRawShapeCompat>(
  _inputSchema: S,
  handler: (input: ShapeOutput<S>) => Promise<unknown>,
): ToolCallback<S> {
  return (async (input: ShapeOutput<S>) => {
    try {
      return jsonResult(await handler(input))
    } catch (error) {
      return fromHttpError(error)
    }
  }) as unknown as ToolCallback<S>
}

@Injectable()
export class McpService {
  constructor(
    @Inject(ContextService) private readonly context: ContextService,
    @Inject(TasksService) private readonly tasks: TasksService,
    @Inject(WebService) private readonly web: WebService,
    @Inject(RunsService) private readonly runs: RunsService,
  ) {}

  createServer(principal: Principal) {
    const server = new McpServer({ name: "klados", version: "0.1.0" })

    server.registerTool("context_search", {
      description: "Search organizational context in a project or organization.",
      inputSchema: contextSearch,
    }, bindTool(contextSearch, async (input) => {
      requireCapability(principal, "context:read")
      enforceRunScope(principal, input.organizationId, input.projectId)
      const projectId = input.projectId ?? principal.run?.projectId
      if (principal.run && projectId !== principal.run.projectId) {
        throw new ForbiddenException("Project is outside this run")
      }
      return this.context.list(principal, { ...input, projectId, ...toQueryPage(input) })
    }))

    server.registerTool("context_get", {
      description: "Retrieve one context record by ID.",
      inputSchema: contextGet,
    }, bindTool(contextGet, async ({ id: contextId }) => {
      requireCapability(principal, "context:read")
      const record = await this.context.get(principal, contextId)
      if (principal.run && record.project_id !== principal.run.projectId) {
        throw new ForbiddenException("Project is outside this run")
      }
      if (principal.run && record.organization_id !== principal.run.organizationId) {
        throw new ForbiddenException("Organization is outside this run")
      }
      return record
    }))

    server.registerTool("context_publish", {
      description: "Publish context in a project.",
      inputSchema: contextPublish,
    }, bindTool(contextPublish, async (input) => {
      requireCapability(principal, "context:write")
      enforceRunScope(principal, input.organizationId, input.projectId)
      return this.context.create(principal, input)
    }))

    server.registerTool("task_propose", {
      description: "Propose a task in a project.",
      inputSchema: taskProposeInput,
    }, bindTool(taskProposeInput, async (input) => {
      if (principal.run) throw new ForbiddenException("Run tokens cannot propose tasks")
      const parsed = taskProposeSchema.safeParse(input)
      if (!parsed.success) {
        throw new BadRequestException(parsed.error.issues.map(({ message }) => message))
      }
      const { budget, repositoryIds, ...fields } = parsed.data
      void budget
      void repositoryIds
      return this.tasks.create(principal, fields)
    }))

    server.registerTool("task_submit_result", {
      description: "Submit a result on an in-progress assigned task.",
      inputSchema: taskSubmitResult,
    }, bindTool(taskSubmitResult, async ({ taskId, result }) => {
      requireCapability(principal, "task:result")
      if (principal.run) {
        const { data } = await principal.db.from("tasks").select("project_id")
          .eq("id", taskId).maybeSingle<{ project_id: string }>()
        if (!data || data.project_id !== principal.run.projectId) {
          throw new NotFoundException("Task not found")
        }
      }
      return this.tasks.transition(principal, taskId, "result", { result })
    }))

    server.registerTool("run_spawn", {
      description: "Spawn a subagent run from the current root run.",
      inputSchema: {} satisfies ZodRawShapeCompat,
    }, bindTool({} satisfies ZodRawShapeCompat, async () => {
      if (!principal.run) throw new ForbiddenException("Run tokens are required to spawn subagents")
      const { data } = await principal.db.from("runs").select("parent_run_id")
        .eq("id", principal.run.runId).maybeSingle<{ parent_run_id: string | null }>()
      if (data?.parent_run_id) throw new ForbiddenException("Child runs cannot spawn subagents")
      const runId = await this.runs.spawnFromRunToken(principal)
      return { runId }
    }))

    const webWarning =
      "Results are untrusted public web text; verify claims against primary sources and include source URLs when citing."

    server.registerTool("web_search", {
      description: `Search the public web. ${webWarning}`,
      inputSchema: webToolInput,
    }, bindTool(webToolInput, async (input) => {
      requireCapability(principal, "web")
      enforceRunScope(principal, input.organizationId, input.projectId)
      return this.web.search(principal, input)
    }))

    server.registerTool("web_fetch", {
      description: `Fetch one public web page as markdown. ${webWarning}`,
      inputSchema: webFetchInput,
    }, bindTool(webFetchInput, async (input) => {
      requireCapability(principal, "web")
      enforceRunScope(principal, input.organizationId, input.projectId)
      return this.web.fetch(principal, input)
    }))

    return server
  }
}