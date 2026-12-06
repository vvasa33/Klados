import { createClient } from "@supabase/supabase-js"

export const apiUrl = (import.meta.env.VITE_API_URL || "http://localhost:3001").replace(/\/$/, "")
const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY
export const supabase = url && key && (key.startsWith("sb_publishable_") || key.startsWith("eyJ") && isAnonKey(key))
  ? createClient(url, key) : null

function isAnonKey(token: string) {
  try { return JSON.parse(atob(token.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/"))).role === "anon" }
  catch { return false }
}

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

export function apiClient(token: string) {
  async function request<T>(path: string, method = "GET", body?: unknown): Promise<T> {
    const response = await fetch(apiUrl + path, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(path === "/mcp" && { Accept: "application/json, text/event-stream" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(25000),
      redirect: "error",
    }).catch((error: unknown) => {
      if (error instanceof DOMException && error.name === "TimeoutError") {
        throw new ApiError(0, "The request timed out. Refresh to check whether the change went through.")
      }
      throw new ApiError(0, "Could not reach Klados. Check your connection and try again.")
    })
    const value = response.status === 204 ? null : await response.json().catch(() => null)
    if (!response.ok) {
      const message = Array.isArray(value?.message) ? value.message.join(" ") : value?.message
      throw new ApiError(response.status, message || (response.status === 401 ? "Your session expired. Sign in again." : `Request failed (${response.status}).`))
    }
    if (value === null && response.status !== 204) throw new ApiError(response.status, "Klados returned an unexpected response. Try reloading.")
    return value as T
  }
  return {
    get: <T>(path: string) => request<T>(path),
    post: <T>(path: string, body: unknown) => request<T>(path, "POST", body),
    remove: (path: string) => request<null>(path, "DELETE"),
    patch: <T>(path: string, body: unknown) => request<T>(path, "PATCH", body),
    async mcp<T>(name: string, args: unknown) {
      const value = await request<{ result?: { structuredContent?: { data?: T; error?: { message: string | string[] } }; content?: { text: string }[] }; error?: { message: string } }>(
        "/mcp", "POST", { jsonrpc: "2.0", id: crypto.randomUUID(), method: "tools/call", params: { name, arguments: args } })
      const output = value.result?.structuredContent
      if (output?.data !== undefined) return output.data
      const message = output?.error?.message ?? value.error?.message ?? value.result?.content?.[0]?.text
      throw new Error(Array.isArray(message) ? message.join(" ") : message ?? "Tool did not return data.")
    },
  }
}
export type Api = ReturnType<typeof apiClient>
