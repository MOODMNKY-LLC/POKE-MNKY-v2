import { describe, expect, it } from "vitest"
import { callbackRedirectLocation, loginErrorPath, resolveNextPath } from "./callback-redirect"

const internalOrigin = "http://0.0.0.0:3000"
const vercelOrigin = "https://poke-mnky.vercel.app"

describe("callbackRedirectLocation", () => {
  it("uses forwarded host and proto when both are present", () => {
    expect(
      callbackRedirectLocation({
        path: "/dashboard",
        forwardedHost: "draft.moodmnky.com",
        forwardedProto: "https",
        requestOrigin: internalOrigin,
      }),
    ).toBe("https://draft.moodmnky.com/dashboard")
  })

  it("uses the first forwarded hop and a lowercase proto", () => {
    expect(
      callbackRedirectLocation({
        path: "/dashboard",
        forwardedHost: "draft.moodmnky.com, app.internal",
        forwardedProto: "HTTPS, http",
        requestOrigin: vercelOrigin,
      }),
    ).toBe("https://draft.moodmnky.com/dashboard")
  })

  it("keeps an explicit port and strips one trailing dot from the forwarded host", () => {
    expect(
      callbackRedirectLocation({
        path: "/dashboard",
        forwardedHost: "draft.moodmnky.com:8443",
        forwardedProto: "https",
        requestOrigin: internalOrigin,
      }),
    ).toBe("https://draft.moodmnky.com:8443/dashboard")

    expect(
      callbackRedirectLocation({
        path: "/dashboard",
        forwardedHost: "draft.moodmnky.com.",
        forwardedProto: "https",
        requestOrigin: internalOrigin,
      }),
    ).toBe("https://draft.moodmnky.com/dashboard")
  })

  it("keeps a query string on the public origin", () => {
    expect(
      callbackRedirectLocation({
        path: "/auth/login?error=no_code",
        forwardedHost: "draft.moodmnky.com",
        forwardedProto: "https",
        requestOrigin: internalOrigin,
      }),
    ).toBe("https://draft.moodmnky.com/auth/login?error=no_code")
  })

  it("uses the request origin on Vercel-style hosts when forwarded headers are absent", () => {
    expect(
      callbackRedirectLocation({
        path: "/dashboard",
        forwardedHost: null,
        forwardedProto: null,
        requestOrigin: vercelOrigin,
      }),
    ).toBe("https://poke-mnky.vercel.app/dashboard")
  })

  it("uses https for a public forwarded host when proto is missing", () => {
    expect(
      callbackRedirectLocation({
        path: "/dashboard",
        forwardedHost: "draft.moodmnky.com",
        forwardedProto: null,
        requestOrigin: vercelOrigin,
      }),
    ).toBe("https://draft.moodmnky.com/dashboard")
  })

  it("upgrades a public forwarded host from http to https", () => {
    expect(
      callbackRedirectLocation({
        path: "/auth/login?error=no_code",
        forwardedHost: "poke-mnky.moodmnky.com",
        forwardedProto: "http",
        requestOrigin: internalOrigin,
      }),
    ).toBe("https://poke-mnky.moodmnky.com/auth/login?error=no_code")

    expect(
      callbackRedirectLocation({
        path: "/dashboard",
        forwardedHost: "poke-mnky.moodmnky.com",
        forwardedProto: "HTTP",
        requestOrigin: internalOrigin,
      }),
    ).toBe("https://poke-mnky.moodmnky.com/dashboard")
  })

  it("does not force https for localhost or 127.0.0.1", () => {
    expect(
      callbackRedirectLocation({
        path: "/dashboard",
        forwardedHost: "localhost",
        forwardedProto: "http",
        requestOrigin: "http://localhost:3000",
      }),
    ).toBe("/dashboard")

    expect(
      callbackRedirectLocation({
        path: "/dashboard",
        forwardedHost: "localhost:3000",
        forwardedProto: null,
        requestOrigin: "http://localhost:3000",
      }),
    ).toBe("/dashboard")

    expect(
      callbackRedirectLocation({
        path: "/auth/login?error=no_code",
        forwardedHost: "127.0.0.1",
        forwardedProto: "http",
        requestOrigin: "http://127.0.0.1:3000",
      }),
    ).toBe("/auth/login?error=no_code")

    expect(
      callbackRedirectLocation({
        path: "/dashboard",
        forwardedHost: "127.0.0.1:3000",
        forwardedProto: "http",
        requestOrigin: "http://127.0.0.1:3000",
      }),
    ).toBe("/dashboard")
  })

  it("keeps https when the forwarded proto for loopback is https", () => {
    expect(
      callbackRedirectLocation({
        path: "/dashboard",
        forwardedHost: "localhost:3000",
        forwardedProto: "https",
        requestOrigin: "http://localhost:3000",
      }),
    ).toBe("https://localhost:3000/dashboard")

    expect(
      callbackRedirectLocation({
        path: "/dashboard",
        forwardedHost: "127.0.0.1",
        forwardedProto: "https",
        requestOrigin: "http://127.0.0.1:3000",
      }),
    ).toBe("https://127.0.0.1/dashboard")
  })

  it("does not apply a forwarded proto when host is missing", () => {
    expect(
      callbackRedirectLocation({
        path: "/dashboard",
        forwardedHost: null,
        forwardedProto: "https",
        requestOrigin: vercelOrigin,
      }),
    ).toBe("https://poke-mnky.vercel.app/dashboard")
  })

  it("ignores a forwarded host that is an internal listener", () => {
    expect(
      callbackRedirectLocation({
        path: "/dashboard",
        forwardedHost: "10.1.2.3",
        forwardedProto: "http",
        requestOrigin: vercelOrigin,
      }),
    ).toBe("https://poke-mnky.vercel.app/dashboard")

    expect(
      callbackRedirectLocation({
        path: "/dashboard",
        forwardedHost: "127.0.0.1",
        forwardedProto: "http",
        requestOrigin: internalOrigin,
      }),
    ).toBe("/dashboard")
  })

  it("ignores an unsafe forwarded host or proto", () => {
    expect(
      callbackRedirectLocation({
        path: "/dashboard",
        forwardedHost: "draft.moodmnky.com/evil",
        forwardedProto: "https",
        requestOrigin: vercelOrigin,
      }),
    ).toBe("https://poke-mnky.vercel.app/dashboard")

    expect(
      callbackRedirectLocation({
        path: "/dashboard",
        forwardedHost: "draft.moodmnky.com\r\nX-Injected: 1",
        forwardedProto: "https",
        requestOrigin: vercelOrigin,
      }),
    ).toBe("https://poke-mnky.vercel.app/dashboard")

    expect(
      callbackRedirectLocation({
        path: "/dashboard",
        forwardedHost: "draft.moodmnky.com",
        forwardedProto: "javascript",
        requestOrigin: vercelOrigin,
      }),
    ).toBe("https://poke-mnky.vercel.app/dashboard")
  })

  it("stays relative when a proxy leaves an internal origin and no forwarded headers", () => {
    for (const requestOrigin of [
      "http://0.0.0.0:3000",
      "http://127.0.0.1:3000",
      "http://localhost:3000",
      "http://10.1.2.3:3000",
      "http://192.168.1.12:3000",
      "http://poke-mnky:3000",
    ]) {
      expect(
        callbackRedirectLocation({
          path: "/dashboard",
          forwardedHost: null,
          forwardedProto: null,
          requestOrigin,
        }),
      ).toBe("/dashboard")
    }
  })
})

describe("resolveNextPath", () => {
  it("falls back to the dashboard for missing or off-site targets", () => {
    expect(resolveNextPath(null, undefined)).toBe("/dashboard")
    expect(resolveNextPath("//evil.example", undefined)).toBe("/dashboard")
    expect(resolveNextPath("/\\evil", undefined)).toBe("/dashboard")
    expect(resolveNextPath("/ok\nSet-Cookie: a=b", undefined)).toBe("/dashboard")
  })

  it("prefers the query param, then a decodable cookie", () => {
    expect(resolveNextPath("/teams", "%2Fdashboard")).toBe("/teams")
    expect(resolveNextPath(null, "%2Fteams")).toBe("/teams")
    expect(resolveNextPath(null, "%")).toBe("/dashboard")
  })

  it("encodes characters that are not safe in a Location header", () => {
    expect(resolveNextPath("/café", undefined)).toBe("/caf%C3%A9")
  })
})

describe("loginErrorPath", () => {
  it("encodes the error message so the Location header stays on one line", () => {
    const path = loginErrorPath("oauth_failed", "bad\r\nSet-Cookie: a=b")
    expect(path.startsWith("/auth/login?")).toBe(true)
    expect(path).not.toMatch(/[\r\n]/)
    expect(path).toContain("error=oauth_failed")
  })
})
