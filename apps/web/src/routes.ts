export const taskStatuses = ["proposed", "approved", "in_progress", "in_review", "completed", "dismissed"] as const
export const activeRuns = ["launching", "queued", "running", "cancelling"]
export function query(path: string, filters: Record<string, string | number | undefined>) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) if (value !== undefined && value !== "") params.set(key, String(value))
  return params.size ? `${path}?${params}` : path
}
export const label = (value: string) => value.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase())
export const date = (value?: string | null) => value ? new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—"
export function safeLink(url: unknown) {
  if (typeof url !== "string") return undefined
  try { return ["http:", "https:"].includes(new URL(url).protocol) ? url : undefined } catch { return undefined }
}

export function invitationCode(input: string) {
  const value = input.trim()
  const url = safeLink(value)
  const link = url ? new URL(url) : undefined
  const code = link?.pathname === "/join" ? link.searchParams.get("invite") ?? "" : value
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(code) ? code : undefined
}
