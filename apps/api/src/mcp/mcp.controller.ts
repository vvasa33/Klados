import {
  All, Controller, ForbiddenException, Inject, Injectable, Req, Res, UseGuards,
  type CanActivate, type ExecutionContext,
} from "@nestjs/common"
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js"
import type { Request, Response } from "express"
import { AuthGuard, type Principal } from "../auth/auth.guard"
import { Caller } from "../auth/principal.decorator"
import { webOrigins } from "../auth/web-origins"
import { bearer } from "../execution/run-credentials"
import { ExecutionService } from "../execution/execution.service"
import { McpService } from "./mcp.service"

class McpOriginGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const http = context.switchToHttp()
    http.getResponse<Response>().setHeader("Cache-Control", "no-store")
    const origin = http.getRequest<Request>().headers.origin
    if (origin !== undefined && !webOrigins().includes(origin)) {
      throw new ForbiddenException("Origin is not allowed")
    }
    return true
  }
}

type RunnerAccess = Awaited<ReturnType<ExecutionService["runnerAccess"]>>
type McpRequest = Request & { runner?: { token: string; access: RunnerAccess } }

@Injectable()
class McpAuthGuard implements CanActivate {
  constructor(
    @Inject(AuthGuard) private readonly employee: AuthGuard,
    @Inject(ExecutionService) private readonly execution: ExecutionService,
  ) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<McpRequest>()
    const token = bearer(request.headers.authorization)
    if (!token?.startsWith("km1.")) return this.employee.canActivate(context)
    request.runner = { token, access: await this.execution.runnerAccess(token) }
    return true
  }
}

@Controller("mcp")
@UseGuards(McpOriginGuard, McpAuthGuard)
export class McpController {
  constructor(@Inject(McpService) private readonly mcp: McpService) {}

  @All()
  async handle(@Caller() principal: Principal, @Req() request: McpRequest, @Res() response: Response) {
    if (request.method !== "POST") {
      response.setHeader("Allow", "POST")
      this.reject(response, 405, "Use POST for stateless MCP")
      return
    }
    if (!request.is("application/json")) {
      this.reject(response, 415, "Content-Type must be application/json")
      return
    }
    if (Array.isArray(request.body)) {
      this.reject(response, 400, "Send one JSON-RPC message per request")
      return
    }

    const server = request.runner ? this.mcp.createRunnerServer(request.runner.token, request.runner.access) : this.mcp.createServer(principal)
    const transport = new StreamableHTTPServerTransport({ enableJsonResponse: true })
    try {
      await server.connect(transport)
      await transport.handleRequest(request, response, request.body)
    } finally {
      await server.close()
    }
  }

  private reject(response: Response, status: number, message: string) {
    response.status(status).json({ jsonrpc: "2.0", id: null, error: { code: -32000, message } })
  }
}
