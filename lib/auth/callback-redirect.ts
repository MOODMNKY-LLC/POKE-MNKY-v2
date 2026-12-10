/**
 * OAuth callback redirect target.
 *
 * Coolify's proxy serves the app on an internal listener, so a redirect to
 * `request.url` leaves the public host. `x-forwarded-host` and
 * `x-forwarded-proto` are applied only when both are present and valid.
 * When either is missing, a public request origin (Vercel, custom domain,
 * local dev on a real hostname) is used as-is. An internal listener with no
 * forwarded headers keeps a relative Location, so the browser stays on the
 * host it already requested.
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
  const proto = firstForwardedToken(protoHeader)?.toLowerCase() ?? null
  if (!host || !proto) return null
  if (proto !== "http" && proto !== "https") return null
  if (!isSafeForwardedHost(host)) return null
  const origin = `${proto}://${host}`
  // An internal or spoofed listener is not the public host. Ignore it and
  // fall through to the request origin or a relative Location.
  if (isInternalRequestHost(origin)) return null
  return origin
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
