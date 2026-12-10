import { describe, expect, it } from "vitest"
import {
  NOTHING_CHANGED_MESSAGE,
  parseQuickEditBody,
  planQuickEditUpdate,
  savedQuickEditMessage,
  unchangedQuickEditMessage,
  type QuickEditRow,
} from "./draft-board-quick-edit"

const ursaluna: QuickEditRow = {
  pokemon_name: "Ursaluna-Bloodmoon",
  point_value: 12,
  status: "available",
}

describe("parseQuickEditBody", () => {
  it("rejects points outside 1-20 and non-integers", () => {
    for (const point_value of [0, 21, -1, 1.5, 20.2, Number.NaN, "20", true, null]) {
      const parsed = parseQuickEditBody({ pokemon_name: "Pikachu", point_value })
      expect(parsed.ok).toBe(false)
      if (!parsed.ok) {
        expect(parsed.status).toBe(400)
        expect(parsed.error).toBe("Point value must be a whole number from 1 to 20.")
        expect(parsed.error).not.toMatch(/constraint|postgres|draft_pool/i)
      }
    }
  })

  it("accepts whole numbers from 1 to 20 and ignores a client season id", () => {
    const parsed = parseQuickEditBody({
      pokemon_name: "  Ursaluna-Bloodmoon  ",
      point_value: 20,
      season_id: "not-the-current-season",
      status: "drafted",
    })
    expect(parsed).toEqual({
      ok: true,
      value: { pokemonName: "Ursaluna-Bloodmoon", pointValue: 20, available: undefined },
    })
  })

  it("requires a name and at least one change", () => {
    expect(parseQuickEditBody({ point_value: 5 }).ok).toBe(false)
    const empty = parseQuickEditBody({ pokemon_name: "Pikachu" })
    expect(empty.ok).toBe(false)
    if (!empty.ok) {
      expect(empty.error).toBe("Change the points or whether this Pokémon can be drafted, then save.")
    }
  })

  it("accepts a checked or unchecked availability and rejects other values", () => {
    expect(parseQuickEditBody({ pokemon_name: "Pikachu", available: false })).toEqual({
      ok: true,
      value: { pokemonName: "Pikachu", pointValue: undefined, available: false },
    })
    const bad = parseQuickEditBody({ pokemon_name: "Pikachu", available: "banned" })
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.status).toBe(400)
  })
})

describe("planQuickEditUpdate", () => {
  it("refuses a drafted Pokémon even when the points already match", () => {
    const plan = planQuickEditUpdate(
      { ...ursaluna, status: "drafted", point_value: 20 },
      { pokemonName: ursaluna.pokemon_name, pointValue: 20 },
    )
    expect(plan).toMatchObject({ action: "conflict", status: 409 })
    if (plan.action === "conflict") {
      expect(plan.error).toMatch(/already been drafted/i)
    }
  })

  it("writes nothing when the requested values already match", () => {
    const plan = planQuickEditUpdate(
      { ...ursaluna, point_value: 20, status: "banned" },
      { pokemonName: ursaluna.pokemon_name, pointValue: 20, available: false },
    )
    expect(plan.action).toBe("noop")
    if (plan.action === "noop") {
      expect(plan.body.changed).toBe(false)
      expect(plan.body.message).toBe(unchangedQuickEditMessage("Ursaluna-Bloodmoon", 20, "banned"))
      expect(plan.body.message).not.toMatch(/^Saved\./)
    }
  })

  it("keeps an unavailable Pokémon unavailable when only the points change", () => {
    const plan = planQuickEditUpdate(
      { ...ursaluna, status: "unavailable" },
      { pokemonName: ursaluna.pokemon_name, pointValue: 20 },
    )
    expect(plan).toEqual({ action: "update", patch: { point_value: 20 } })
  })

  it("maps an uncheck to banned and a check to available, and sends only the changed field", () => {
    expect(
      planQuickEditUpdate(ursaluna, { pokemonName: ursaluna.pokemon_name, available: false }),
    ).toEqual({ action: "update", patch: { status: "banned" } })

    expect(
      planQuickEditUpdate(
        { ...ursaluna, status: "banned" },
        { pokemonName: ursaluna.pokemon_name, available: true },
      ),
    ).toEqual({ action: "update", patch: { status: "available" } })

    expect(
      planQuickEditUpdate(
        { ...ursaluna, status: "unavailable" },
        { pokemonName: ursaluna.pokemon_name, available: false },
      ),
    ).toEqual({ action: "update", patch: { status: "banned" } })
  })
})

describe("quick edit messages", () => {
  it("describes a real save in plain language", () => {
    expect(savedQuickEditMessage("Ursaluna-Bloodmoon", 20, "available")).toBe(
      "Saved. Ursaluna-Bloodmoon is now 20 points and available",
    )
    expect(savedQuickEditMessage("Ursaluna-Bloodmoon", 20, "banned")).toBe(
      "Saved. Ursaluna-Bloodmoon is now 20 points and banned",
    )
    expect(NOTHING_CHANGED_MESSAGE).toBe("Nothing was changed")
  })
})
