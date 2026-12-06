import { CanActivate, ExecutionContext, Inject, Injectable, UnauthorizedException } from "@nestjs/common"
import { SUPABASE, type AuthGateway, type AuthenticatedRequest } from "../auth/auth.guard"
import { resolvePrincipal } from "../auth/run-token"

@Injectable()
export class McpAuthGuard implements CanActivate {
  constructor(@Inject(SUPABASE) private readonly gateway: AuthGateway) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>()
    const token = /^Bearer ([^\s,]+)$/i.exec(request.headers.authorization ?? "")?.[1]
    if (!token) throw new UnauthorizedException("A bearer token is required")
    request.principal = await resolvePrincipal(this.gateway, token)
    return true
  }
}