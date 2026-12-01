import { readFileSync } from "node:fs"
import { NextRequest } from "next/server"
import { describe, expect, it } from "vitest"
import { config } from "../../proxy"
import { PUBLIC_LEAGUE_REVALIDATE_SECONDS } from "../public-league-cache"
import { isSessionGatedPath, updateSession } from "./proxy"

describe("isSessionGatedPath", () => {
  it("gates the signed-in app", () => {
    expect(isSessionGatedPath("/admin")).toBe(true)
    expect(isSessionGatedPath("/admin/league")).toBe(true)
    expect(isSessionGatedPath("/dashboard")).toBe(true)
    expect(isSessionGatedPath("/dashboard/teams")).toBe(true)
  })

  it("leaves public pages and API routes ungated", () => {
    expect(isSessionGatedPath("/")).toBe(false)
    expect(isSessionGatedPath("/standings")).toBe(false)
    expect(isSessionGatedPath("/teams/abc")).toBe(false)
    expect(isSessionGatedPath("/matches")).toBe(false)
    expect(isSessionGatedPath("/schedule")).toBe(false)
    expect(isSessionGatedPath("/playoffs")).toBe(false)
    expect(isSessionGatedPath("/auth/login")).toBe(false)
    expect(isSessionGatedPath("/api/homepage/live-data")).toBe(false)
    expect(isSessionGatedPath("/administrator")).toBe(false)
    expect(isSessionGatedPath("/dashboarding")).toBe(false)
  })
})

describe("updateSession", () => {
  it("passes public pages through without a login redirect", async () => {
    const response = await updateSession(new NextRequest("https://league.test/standings"))
    expect(response.status).toBe(200)
    expect(response.headers.get("location")).toBeNull()
  })
})

describe("session proxy matcher", () => {
  it("starts the function only for admin and dashboard", () => {
    expect(config.matcher).toEqual([
      "/admin",
      "/admin/:path*",
      "/dashboard",
      "/dashboard/:path*",
    ])
  })
})

describe("public league pages", () => {
  const pages = [
    "app/standings/page.tsx",
    "app/schedule/page.tsx",
    "app/playoffs/page.tsx",
    "app/teams/page.tsx",
    "app/teams/[id]/page.tsx",
    "app/matches/page.tsx",
  ]

  it("cache for a short window and do not force a dynamic render", () => {
    for (const page of pages) {
      const source = readFileSync(page, "utf8")
      expect(source, page).toContain(`export const revalidate = ${PUBLIC_LEAGUE_REVALIDATE_SECONDS === 60 ? "PUBLIC_LEAGUE_REVALIDATE_SECONDS" : PUBLIC_LEAGUE_REVALIDATE_SECONDS}`)
      expect(source, page).not.toContain("force-dynamic")
      expect(source, page).not.toContain("@/lib/supabase/server")
    }
    expect(PUBLIC_LEAGUE_REVALIDATE_SECONDS).toBe(60)
  })
})
