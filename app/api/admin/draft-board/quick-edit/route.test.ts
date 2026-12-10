import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const { getDraftStaffProfile, createServiceRoleClient } = vi.hoisted(() => ({
  getDraftStaffProfile: vi.fn(),
  createServiceRoleClient: vi.fn(),
}))

vi.mock("@/lib/admin-draft-auth", () => ({ getDraftStaffProfile }))
vi.mock("@/lib/supabase/service", () => ({ createServiceRoleClient }))

import { PATCH } from "./route"
import { NOTHING_CHANGED_MESSAGE } from "@/lib/draft-board-quick-edit"

const RAW_DB_ERROR = "raw-db-error-sentinel: duplicate key value violates draft_pool_point_value_check"

type Row = {
  pokemon_name: string
  point_value: number | string
  status: string
}

function patchRequest(body: unknown, raw = false) {
  return new NextRequest("http://localhost/api/admin/draft-board/quick-edit", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: raw ? String(body) : JSON.stringify(body),
  })
}

function mockDb(options: {
  season?: { data: { id: string } | null; error: { message: string } | null }
  row?: { data: Row | null; error: { message: string } | null }
  updated?: { data: Row[] | null; error: { message: string } | null }
}) {
  const updatePayloads: Array<Record<string, unknown>> = []
  const rowFilters: unknown[][] = []
  const updateFilters: { op: string; args: unknown[] }[] = []
  const season = options.season ?? { data: { id: "season-current" }, error: null }
  const row = options.row ?? {
    data: { pokemon_name: "Ursaluna-Bloodmoon", point_value: 12, status: "available" },
    error: null,
  }
  const updated = options.updated ?? {
    data: [{ pokemon_name: "Ursaluna-Bloodmoon", point_value: 20, status: "available" }],
    error: null,
  }

  createServiceRoleClient.mockReturnValue({
    from(table: string) {
      if (table === "seasons") {
        return {
          select() {
            return {
              eq(column: string, value: unknown) {
                expect(column).toBe("is_current")
                expect(value).toBe(true)
                return { maybeSingle: () => Promise.resolve(season) }
              },
            }
          },
        }
      }

      return {
        select() {
          return {
            eq(...args: unknown[]) {
              rowFilters.push(args)
              return {
                eq(...inner: unknown[]) {
                  rowFilters.push(inner)
                  return { maybeSingle: () => Promise.resolve(row) }
                },
              }
            },
          }
        },
        update(payload: Record<string, unknown>) {
          updatePayloads.push(payload)
          const chain = {
            eq(...args: unknown[]) {
              updateFilters.push({ op: "eq", args })
              return chain
            },
            neq(...args: unknown[]) {
              updateFilters.push({ op: "neq", args })
              return chain
            },
            select() {
              return Promise.resolve(updated)
            },
          }
          return chain
        },
      }
    },
  })

  return { updatePayloads, rowFilters, updateFilters }
}

describe("PATCH /api/admin/draft-board/quick-edit", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, "error").mockImplementation(() => {})
    getDraftStaffProfile.mockResolvedValue({ ok: true, userId: "admin-1", role: "admin" })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("denies signed-out and non-admin callers before touching the board", async () => {
    getDraftStaffProfile.mockResolvedValue({ ok: false, status: 401, error: "Unauthorized" })
    const signedOut = await PATCH(patchRequest({ pokemon_name: "Ursaluna-Bloodmoon", point_value: 20 }))
    expect(signedOut.status).toBe(401)
    expect(await signedOut.json()).toEqual({ success: false, error: "Sign in to continue." })

    getDraftStaffProfile.mockResolvedValue({ ok: false, status: 403, error: "Forbidden" })
    const coach = await PATCH(patchRequest({ pokemon_name: "Ursaluna-Bloodmoon", point_value: 20 }))
    expect(coach.status).toBe(403)
    expect(await coach.json()).toEqual({ success: false, error: "This action is for league admins." })
    expect(createServiceRoleClient).not.toHaveBeenCalled()
  })

  it("rejects out-of-range points before writing", async () => {
    const res = await PATCH(
      patchRequest({ pokemon_name: "Ursaluna-Bloodmoon", point_value: 21, season_id: "client-season" }),
    )
    const body = await res.json()
    expect(res.status).toBe(400)
    expect(body.error).toBe("Point value must be a whole number from 1 to 20.")
    expect(createServiceRoleClient).not.toHaveBeenCalled()
  })

  it("returns 409 and does not write when the Pokémon is already drafted", async () => {
    const db = mockDb({
      row: {
        data: { pokemon_name: "Ursaluna-Bloodmoon", point_value: 12, status: "drafted" },
        error: null,
      },
    })

    const res = await PATCH(patchRequest({ pokemon_name: "Ursaluna-Bloodmoon", point_value: 20 }))
    const body = await res.json()

    expect(res.status).toBe(409)
    expect(body.success).toBe(false)
    expect(body.error).toMatch(/already been drafted/i)
    expect(JSON.stringify(body)).not.toContain(RAW_DB_ERROR)
    expect(db.updatePayloads).toEqual([])
  })

  it("returns 404 Nothing was changed when the update matches zero rows", async () => {
    mockDb({ updated: { data: [], error: null } })

    const res = await PATCH(patchRequest({ pokemon_name: "Ursaluna-Bloodmoon", point_value: 20 }))
    const text = await res.text()

    expect(res.status).toBe(404)
    expect(JSON.parse(text)).toEqual({ success: false, error: NOTHING_CHANGED_MESSAGE })
    expect(text).not.toContain("PGRST")
    expect(text).not.toContain(RAW_DB_ERROR)
  })

  it("does not write when the Pokémon already has the requested values", async () => {
    const db = mockDb({
      row: {
        data: { pokemon_name: "Ursaluna-Bloodmoon", point_value: "20", status: "available" },
        error: null,
      },
    })

    const res = await PATCH(
      patchRequest({
        pokemon_name: "Ursaluna-Bloodmoon",
        point_value: 20,
        season_id: "client-season",
      }),
    )
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.changed).toBe(false)
    expect(body.message).toBe("Ursaluna-Bloodmoon is already 20 points and available. Nothing was saved.")
    expect(body.message).not.toMatch(/^Saved\./)
    expect(db.updatePayloads).toEqual([])
    expect(db.rowFilters).toEqual([
      ["season_id", "season-current"],
      ["pokemon_name", "Ursaluna-Bloodmoon"],
    ])
  })

  it("saves a real point change on the current season and confirms it", async () => {
    const db = mockDb({
      updated: {
        data: [{ pokemon_name: "Ursaluna-Bloodmoon", point_value: 20, status: "available" }],
        error: null,
      },
    })

    const res = await PATCH(
      patchRequest({
        pokemon_name: "Ursaluna-Bloodmoon",
        point_value: 20,
        season_id: "client-season",
      }),
    )
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body).toEqual({
      success: true,
      changed: true,
      message: "Saved. Ursaluna-Bloodmoon is now 20 points and available",
      pokemon_name: "Ursaluna-Bloodmoon",
      point_value: 20,
      status: "available",
    })
    expect(db.updatePayloads).toHaveLength(1)
    expect(db.updatePayloads[0]).toMatchObject({ point_value: 20 })
    expect(db.updatePayloads[0]).not.toHaveProperty("status")
    expect(db.updateFilters).toEqual([
      { op: "eq", args: ["season_id", "season-current"] },
      { op: "eq", args: ["pokemon_name", "Ursaluna-Bloodmoon"] },
      { op: "neq", args: ["status", "drafted"] },
    ])
    expect(JSON.stringify(db.updateFilters)).not.toContain("client-season")
  })

  it("saves an uncheck as banned", async () => {
    const db = mockDb({
      updated: {
        data: [{ pokemon_name: "Ursaluna-Bloodmoon", point_value: 12, status: "banned" }],
        error: null,
      },
    })

    const res = await PATCH(patchRequest({ pokemon_name: "Ursaluna-Bloodmoon", available: false }))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.changed).toBe(true)
    expect(body.message).toBe("Saved. Ursaluna-Bloodmoon is now 12 points and banned")
    expect(db.updatePayloads[0]).toMatchObject({ status: "banned" })
    expect(db.updatePayloads[0]).not.toHaveProperty("point_value")
  })

  it("hides a raw database error", async () => {
    mockDb({ updated: { data: null, error: { message: RAW_DB_ERROR } } })

    const res = await PATCH(patchRequest({ pokemon_name: "Ursaluna-Bloodmoon", point_value: 20 }))
    const text = await res.text()

    expect(res.status).toBe(500)
    expect(JSON.parse(text).error).toBe("We couldn't save that change. Try again.")
    expect(text).not.toContain(RAW_DB_ERROR)
    expect(text).not.toContain("draft_pool_point_value_check")
  })

  it("hides a thrown configuration error", async () => {
    createServiceRoleClient.mockImplementation(() => {
      throw new Error("Missing Supabase configuration. SUPABASE_SERVICE_ROLE_KEY must be set.")
    })

    const res = await PATCH(patchRequest({ pokemon_name: "Ursaluna-Bloodmoon", point_value: 8 }))
    const text = await res.text()

    expect(res.status).toBe(500)
    expect(JSON.parse(text).error).toBe("We couldn't save that change. Try again.")
    expect(text).not.toContain("SUPABASE_SERVICE_ROLE_KEY")
  })

  it("rejects a body that is not JSON", async () => {
    const res = await PATCH(patchRequest("not-json", true))
    expect(res.status).toBe(400)
    expect(createServiceRoleClient).not.toHaveBeenCalled()
  })
})
