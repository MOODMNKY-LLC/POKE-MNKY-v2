/**
 * OAuth callback redirect target.
 *
 * Coolify's proxy serves the app on an internal listener, so a redirect to
 * `request.url` leaves the public host. A public `x-forwarded-host` is the
 * browser's host. Prefer `x-forwarded-proto` when it is `https`. When that
 * header is missing or `http`, still use `https` — the proxy speaks plain
 * HTTP to the app while Cloudflare terminates TLS. `localhost` and
 * `127.0.0.1` keep their scheme so local dev is not upgraded. Other internal
 * listeners are ignored. With no usable forwarded host, a public request
 * origin is used as-is, and an internal listener keeps a relative Location.
 */

export interface CallbackRedirectInput {
  path: string
  forwardedHost: string | null
  forwardedProto: string | null
  requestOrigin: string
}

export function loginErrorPath(error: string, message?: string): string {
  const params = new URLSearchParams({ error })
  if (message) params.set("message", message)
  return `/auth/login?${params}`
}

export function resolveNextPath(nextParam: string | null, nextCookie: string | undefined): string {
  let decodedCookie: string | undefined
  if (nextCookie) {
    try {
      decodedCookie = decodeURIComponent(nextCookie)
    } catch {
      decodedCookie = undefined
    }
  }
  const candidate = nextParam || decodedCookie || "/dashboard"
  return sanitizeNextPath(candidate)
}

export function callbackRedirectLocation(input: CallbackRedirectInput): string {
  const forwardedOrigin = originFromForwardedHeaders(input.forwardedHost, input.forwardedProto)
  if (forwardedOrigin) return absoluteUrl(input.path, forwardedOrigin)
  if (isInternalRequestHost(input.requestOrigin)) return input.path
  return absoluteUrl(input.path, input.requestOrigin)
}

function originFromForwardedHeaders(hostHeader: string | null, protoHeader: string | null): string | null {
  const host = normalizeForwardedHost(firstForwardedToken(hostHeader))
  if (!host || !isSafeForwardedHost(host)) return null

  const proto = firstForwardedToken(protoHeader)?.toLowerCase() ?? null
  if (proto && proto !== "http" && proto !== "https") return null

  const hostname = hostnameFromForwardedHost(host)
  if (isLoopbackDevHost(hostname)) {
    // Local dev stays on the scheme the proxy sent. https is honored;
    // missing or http is not upgraded.
    if (proto === "https") return `https://${host}`
    return null
  }

  if (isInternalRequestHost(`http://${host}`)) return null

  // Public host. An explicit https proto is kept. http, or a missing proto,
  // is upgraded so the browser does not take a Cloudflare http→https hop.
  return `https://${host}`
}

function hostnameFromForwardedHost(host: string): string {
  if (host.startsWith("[")) {
    const end = host.indexOf("]")
    return (end === -1 ? host : host.slice(1, end)).toLowerCase()
  }
  const colon = host.lastIndexOf(":")
  if (colon > 0 && /^\d+$/.test(host.slice(colon + 1))) {
    return host.slice(0, colon).toLowerCase()
  }
  return host.toLowerCase()
}

function isLoopbackDevHost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1"
}

function firstForwardedToken(value: string | null): string | null {
  if (!value) return null
  const token = value.split(",")[0]?.trim() ?? ""
  return token.length > 0 ? token : null
}

function normalizeForwardedHost(host: string | null): string | null {
  if (!host) return null
  return host.endsWith(".") ? host.slice(0, -1) : host
}

function isSafeForwardedHost(host: string): boolean {
  if (host.length === 0 || host.length > 253) return false
  const match = /^([a-z0-9.-]+|\[[0-9a-f:]+])(?::([0-9]{1,5}))?$/i.exec(host)
  if (!match) return false
  const port = match[2]
  if (port) {
    const portNumber = Number(port)
    if (portNumber < 1 || portNumber > 65535) return false
  }
  const name = match[1]
  if (!name) return false
  if (name.startsWith("[")) return name.endsWith("]") && name.length > 2
  if (name.startsWith(".") || name.endsWith(".") || name.includes("..")) return false
  return name.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
}

function absoluteUrl(path: string, origin: string): string {
  try {
    return new URL(path, origin).toString()
  } catch {
    return path
  }
}

function isInternalRequestHost(origin: string): boolean {
  let hostname: string
  try {
    hostname = new URL(origin).hostname.toLowerCase()
  } catch {
    return true
  }
  if (hostname.startsWith("[") && hostname.endsWith("]")) {
    hostname = hostname.slice(1, -1)
  }
  if (hostname === "localhost" || hostname === "::1" || hostname === "0.0.0.0") return true
  if (isPrivateOrLoopbackIPv4(hostname)) return true
  return !hostname.includes(".")
}

function isPrivateOrLoopbackIPv4(hostname: string): boolean {
  const parts = hostname.split(".")
  if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part))) return false
  const octets = parts.map((part) => Number(part))
  if (octets.some((octet) => octet > 255)) return false
  const [a, b] = octets
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 192 && b === 168) return true
  if (a === 169 && b === 254) return true
  return a === 172 && b >= 16 && b <= 31
}

function sanitizeNextPath(candidate: string): string {
  const next =
    candidate.startsWith("/") &&
    !candidate.startsWith("//") &&
    !candidate.includes("\\") &&
    !/[\t\r\n]/.test(candidate)
      ? candidate
      : "/dashboard"
  return next.replace(/[^\x21-\x7e]/gu, (character) => encodeURIComponent(character))
}
