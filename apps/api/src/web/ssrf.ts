import { BadRequestException } from "@nestjs/common"

const blockedHostnames = new Set(["localhost", "metadata.google.internal", "metadata.google.com"])

function parseIpv4(host: string): number[] | null {
  const parts = host.split(".")
  if (parts.length !== 4) return null
  const octets = parts.map((part) => Number(part))
  if (octets.some((value) => !Number.isInteger(value) || value < 0 || value > 255)) return null
  return octets
}

function ipv4InRange(octets: number[], base: number[], maskBits: number) {
  const ip = (octets[0]! << 24) | (octets[1]! << 16) | (octets[2]! << 8) | octets[3]!
  const mask = maskBits === 0 ? 0 : (~0 << (32 - maskBits)) >>> 0
  const network = ((base[0]! << 24) | (base[1]! << 16) | (base[2]! << 8) | base[3]!) >>> 0
  return (ip & mask) === (network & mask)
}

function isBlockedIpv4(octets: number[]) {
  if (octets[0] === 127) return true
  if (octets[0] === 10) return true
  if (octets[0] === 0 && octets[1] === 0 && octets[2] === 0 && octets[3] === 0) return true
  if (octets[0] === 169 && octets[1] === 254) return true
  if (ipv4InRange(octets, [172, 16, 0, 0], 12)) return true
  if (ipv4InRange(octets, [192, 168, 0, 0], 16)) return true
  return false
}

function parseIpv6(host: string): bigint | null {
  const normalized = host.toLowerCase()
  if (!normalized.includes(":")) return null
  try {
    const sections = normalized.split("::")
    if (sections.length > 2) return null
    const head = sections[0] ? sections[0].split(":").filter(Boolean) : []
    const tail = sections[1] ? sections[1].split(":").filter(Boolean) : []
    const all = [...head, ...tail]
    if (sections.length === 1 && all.length !== 8) return null
    if (sections.length === 2 && head.length + tail.length >= 8) return null
    const padded = [...head, ...Array(8 - head.length - tail.length).fill("0"), ...tail]
    if (padded.length !== 8) return null
    let value = 0n
    for (const piece of padded) {
      if (!/^[0-9a-f]{1,4}$/.test(piece)) return null
      value = (value << 16n) + BigInt(`0x${piece}`)
    }
    return value
  } catch {
    return null
  }
}

function isBlockedIpv6(value: bigint) {
  const fc00 = 0xfc00n << 112n
  const fe80 = 0xfe80n << 112n
  const loopback = 1n
  if (value === loopback) return true
  if ((value & (0xfe00n << 112n)) === fc00) return true
  if ((value & (0xffc0n << 112n)) === fe80) return true
  return false
}

function isBlockedHost(hostname: string) {
  const host = hostname.toLowerCase().replace(/\.$/, "")
  if (blockedHostnames.has(host)) return true
  const ipv4 = parseIpv4(host)
  if (ipv4) return isBlockedIpv4(ipv4)
  const ipv6 = parseIpv6(host.startsWith("[") ? host.slice(1, -1) : host)
  if (ipv6 !== null) return isBlockedIpv6(ipv6)
  return false
}

export function assertPublicHttpUrl(raw: string) {
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    throw new BadRequestException("URL is not valid")
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new BadRequestException("Only http and https URLs are allowed")
  }
  if (parsed.username || parsed.password) {
    throw new BadRequestException("URLs with embedded credentials are not allowed")
  }
  if (!parsed.hostname || isBlockedHost(parsed.hostname)) {
    throw new BadRequestException("URL targets a non-public host")
  }
  return parsed.toString()
}