import {
  CanActivate, ExecutionContext, Inject, Injectable, ServiceUnavailableException, UnauthorizedException,
} from "@nestjs/common"
import { createClient, type SupabaseClient } from "@supabase/supabase-js"
import type { Request, Response } from "express"

export const SUPABASE = Symbol("SUPABASE")

export interface Principal {
  userId: string
  db: SupabaseClient
}

export function supabaseGateway(url: string, key: string) {
  const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }
  const authClient = createClient(url, key, options)
  return {
    verify: (token: string) => authClient.auth.getUser(token),
    database: (token: string) => createClient(url, key, { ...options, accessToken: async () => token }),
  }
}

export type AuthGateway = ReturnType<typeof supabaseGateway>
export type AuthenticatedRequest = Request & { principal: Principal }

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(@Inject(SUPABASE) private readonly gateway: AuthGateway) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>()
    const token = /^Bearer ([^\s,]+)$/i.exec(request.headers.authorization ?? "")?.[1]
    if (!token) this.unauthorized(context, "A Supabase access token is required")
    const { data, error } = await this.gateway.verify(token)
    if (error && (!error.status || error.status >= 500)) {
      throw new ServiceUnavailableException("Authentication is unavailable")
    }
    if (error || !data.user) this.unauthorized(context, "Invalid or expired access token", true)
    request.principal = { userId: data.user.id, db: this.gateway.database(token) }
    return true
  }

  private unauthorized(context: ExecutionContext, message: string, invalid = false): never {
    const response = context.switchToHttp().getResponse<Response>()
    response.setHeader("WWW-Authenticate", invalid ? 'Bearer realm="Klados", error="invalid_token"' : 'Bearer realm="Klados"')
    throw new UnauthorizedException(message)
  }
}
