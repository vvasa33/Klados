const bearer = /Bearer\s+[A-Za-z0-9._~+/=-]+/gi
const github = /ghs_[A-Za-z0-9_]+/g
const anthropic = /sk-ant-[A-Za-z0-9_-]+/g

export function redactLog(text: string) {
  return text.replace(bearer, "Bearer [redacted]").replace(github, "[redacted]").replace(anthropic, "[redacted]")
}