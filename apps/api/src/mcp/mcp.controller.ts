import { All, Controller, Inject, Req, Res, UseGuards } from "@nestjs/common"
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js"
import type { Request, Response } from "express"
import type { AuthenticatedRequest } from "../auth/auth.guard"
import { McpAuthGuard } from "./mcp-auth.guard"
import { McpService } from "./mcp.service"

@Controller("mcp")
@UseGuards(McpAuthGuard)
export class McpController {
  constructor(@Inject(McpService) private readonly mcp: McpService) {}

  @All()
  async handle(@Req() request: AuthenticatedRequest, @Res() response: Response) {
    const server = this.mcp.createServer(request.principal)
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    try {
      await server.connect(transport)
      await transport.handleRequest(request as Request, response, request.body)
    } finally {
      await server.close()
    }
  }
}