import {
  CanActivate, ExecutionContext, Inject, Injectable, ServiceUnavailableException, UnauthorizedException,
} from "@nestjs/common"

if (typeof globalThis.WebSocket === "undefined") {
  class StubWebSocket {
    static readonly CONNECTING = 0
    static readonly OPEN = 1
    static readonly CLOSING = 2
    static readonly CLOSED = 3
    readonly readyState = StubWebSocket.CLOSED
    readonly url = ""
    readonly protocol = ""
    onopen: ((this: WebSocket, ev: Event) => unknown) | null = null
    onmessage: ((this: WebSocket, ev: MessageEvent) => unknown) | null = null
    onclose: ((this: WebSocket, ev: CloseEvent) => unknown) | null = null
    onerror: ((this: WebSocket, ev: Event) => unknown) | null = null
    constructor(url?: string | URL, protocols?: string | string[]) {
      void url
      void protocols
    }
    close() {}
    send(data?: string | ArrayBufferLike | Blob | ArrayBufferView) {
      void data
    }
    addEventListener() {}
    removeEventListener() {}
  }
  globalThis.WebSocket = StubWebSocket as unknown as typeof WebSocket
}
import { createClient, type SupabaseClient } from "@supabase/supabase-js"
import type { Request } from "express"
import type { RunCapability } from "./run-token"
import { signHs256Jwt } from "./jwt"

export const SUPABASE = Symbol("SUPABASE")

export interface RunClaims {
  runId: string
  organizationId: string
  projectId: string
  capabilities: RunCapability[]
}

export interface Principal {
  userId: string
  db: SupabaseClient
  run?: RunClaims
}

export function supabaseGateway(url: string, key: string) {
  const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }
  const authClient = createClient(url, key, options)
  return {
    verify: (token: string) => authClient.auth.getUser(token),
    database: (token: string) => createClient(url, key, { ...options, accessToken: async () => token }),
    databaseAs(userId: string) {
      const secret = process.env.SUPABASE_JWT_SECRET
      const accessToken = secret
        ? signHs256Jwt({
          sub: userId, role: "authenticated", aud: "authenticated",
          exp: Math.floor(Date.now() / 1000) + 5 * 60,
        }, secret)
        : `as.${userId}`
      return createClient(url, key, { ...options, accessToken: async () => accessToken })
    },
    system() {
      const secretKey = process.env.SUPABASE_SECRET_KEY
      if (!secretKey) throw new ServiceUnavailableException("Privileged data access is not configured")
      return createClient(url, secretKey, { ...options, accessToken: async () => secretKey })
    },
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
    if (!token) throw new UnauthorizedException("A Supabase access token is required")
    const { data, error } = await this.gateway.verify(token)
    if (error && (!error.status || error.status >= 500)) {
      throw new ServiceUnavailableException("Authentication is unavailable")
    }
    if (error || !data.user) throw new UnauthorizedException("Invalid or expired access token")
    request.principal = { userId: data.user.id, db: this.gateway.database(token) }
    return true
  }
}