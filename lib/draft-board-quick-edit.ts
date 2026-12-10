/**
 * Validate and apply a single live-board edit (points and availability).
 * The current season is always resolved here. Callers must ignore any season
 * id sent by the browser.
 */

import type { SupabaseClient } from "@supabase/supabase-js"

export const QUICK_EDIT_POINT_MIN = 1
export const QUICK_EDIT_POINT_MAX = 20
export const NOTHING_CHANGED_MESSAGE = "Nothing was changed"

const POINT_ERROR = "Point value must be a whole number from 1 to 20."
const DRAFTED_ERROR =
  "This Pokémon has already been drafted, so its points and availability can't be changed."
const SAVE_FAILED = "We couldn't save that change. Try again."
const NOT_ON_BOARD = "That Pokémon is not on the current draft board."
const NO_SEASON = "No current season is set. Choose the current season in League settings, then try again."
const SEASON_UNCLEAR =
  "We couldn't tell which season is current. Set one current season in League settings, then try again."

export type QuickEditInput = {
  pokemonName: string
  pointValue?: number
  available?: boolean
}

export type QuickEditParseResult =
  | { ok: true; value: QuickEditInput }
  | { ok: false; status: 400; error: string }

export type QuickEditRow = {
  pokemon_name: string
  point_value: number
  status: string
}

export type QuickEditSuccessBody = {
  success: true
  changed: boolean
  message: string
  pokemon_name: string
  point_value: number
  status: string
}

export type QuickEditFailureBody = {
  success: false
  error: string
}

export type QuickEditHttpResult = {
  status: number
  body: QuickEditSuccessBody | QuickEditFailureBody
}

export type QuickEditPlan =
  | { action: "conflict"; status: 409; error: string }
  | { action: "noop"; status: 200; body: QuickEditSuccessBody }
  | {
      action: "update"
      patch: { point_value?: number; status?: "available" | "banned" }
    }

export function parseQuickEditBody(body: unknown): QuickEditParseResult {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, status: 400, error: "We couldn't read that change. Try again." }
  }

  const record = body as Record<string, unknown>
  const nameRaw = record.pokemon_name
  if (typeof nameRaw !== "string" || nameRaw.trim().length === 0) {
    return { ok: false, status: 400, error: "Enter the Pokémon's name." }
  }

  const pokemonName = nameRaw.trim()
  if (pokemonName.length > 100) {
    return { ok: false, status: 400, error: "That name is too long." }
  }

  const hasPoint = Object.prototype.hasOwnProperty.call(record, "point_value")
  const hasAvailable = Object.prototype.hasOwnProperty.call(record, "available")

  let pointValue: number | undefined
  if (hasPoint) {
    const raw = record.point_value
    if (!isPointValue(raw)) {
      return { ok: false, status: 400, error: POINT_ERROR }
    }
    pointValue = raw
  }

  let available: boolean | undefined
  if (hasAvailable) {
    if (typeof record.available !== "boolean") {
      return {
        ok: false,
        status: 400,
        error: "Availability has to be checked or unchecked.",
      }
    }
    available = record.available
  }

  if (pointValue === undefined && available === undefined) {
    return {
      ok: false,
      status: 400,
      error: "Change the points or whether this Pokémon can be drafted, then save.",
    }
  }

  return { ok: true, value: { pokemonName, pointValue, available } }
}

export function quickEditAvailabilityLabel(status: string): string {
  if (status === "available" || status === "banned" || status === "unavailable" || status === "drafted") {
    return status
  }
  return "unavailable"
}

export function savedQuickEditMessage(name: string, pointValue: number, status: string): string {
  return `Saved. ${name} is now ${pointValue} points and ${quickEditAvailabilityLabel(status)}`
}

export function unchangedQuickEditMessage(name: string, pointValue: number, status: string): string {
  return `${name} is already ${pointValue} points and ${quickEditAvailabilityLabel(status)}. Nothing was saved.`
}

export function planQuickEditUpdate(current: QuickEditRow, input: QuickEditInput): QuickEditPlan {
  if (current.status === "drafted") {
    return { action: "conflict", status: 409, error: DRAFTED_ERROR }
  }

  const pointChanges = input.pointValue !== undefined && input.pointValue !== current.point_value
  const nextStatus: "available" | "banned" | string =
    input.available === undefined ? current.status : input.available ? "available" : "banned"
  const statusChanges = input.available !== undefined && nextStatus !== current.status

  if (!pointChanges && !statusChanges) {
    return {
      action: "noop",
      status: 200,
      body: {
        success: true,
        changed: false,
        message: unchangedQuickEditMessage(current.pokemon_name, current.point_value, current.status),
        pokemon_name: current.pokemon_name,
        point_value: current.point_value,
        status: current.status,
      },
    }
  }

  const patch: { point_value?: number; status?: "available" | "banned" } = {}
  if (pointChanges && input.pointValue !== undefined) {
    patch.point_value = input.pointValue
  }
  if (statusChanges && (nextStatus === "available" || nextStatus === "banned")) {
    patch.status = nextStatus
  }

  return { action: "update", patch }
}

export async function applyDraftBoardQuickEdit(
  supabase: SupabaseClient,
  input: QuickEditInput,
): Promise<QuickEditHttpResult> {
  const seasonResult = await supabase.from("seasons").select("id").eq("is_current", true).maybeSingle()

  if (seasonResult.error) {
    console.error("[draft-board/quick-edit] season", seasonResult.error)
    return { status: 404, body: { success: false, error: SEASON_UNCLEAR } }
  }

  const seasonId = readId(seasonResult.data)
  if (!seasonId) {
    return { status: 404, body: { success: false, error: NO_SEASON } }
  }

  const rowResult = await supabase
    .from("draft_pool")
    .select("pokemon_name, point_value, status")
    .eq("season_id", seasonId)
    .eq("pokemon_name", input.pokemonName)
    .maybeSingle()

  if (rowResult.error) {
    console.error("[draft-board/quick-edit] read", rowResult.error)
    return { status: 500, body: { success: false, error: SAVE_FAILED } }
  }

  const current = readRow(rowResult.data)
  if (!current) {
    return { status: 404, body: { success: false, error: NOT_ON_BOARD } }
  }

  const plan = planQuickEditUpdate(current, input)
  if (plan.action === "conflict") {
    return { status: plan.status, body: { success: false, error: plan.error } }
  }
  if (plan.action === "noop") {
    return { status: plan.status, body: plan.body }
  }

  const updateResult = await supabase
    .from("draft_pool")
    .update({
      ...plan.patch,
      updated_at: new Date().toISOString(),
    })
    .eq("season_id", seasonId)
    .eq("pokemon_name", current.pokemon_name)
    .neq("status", "drafted")
    .select("pokemon_name, point_value, status")

  if (updateResult.error) {
    console.error("[draft-board/quick-edit] update", updateResult.error)
    return { status: 500, body: { success: false, error: SAVE_FAILED } }
  }

  const saved = readUpdatedRow(updateResult.data)
  if (!saved) {
    return { status: 404, body: { success: false, error: NOTHING_CHANGED_MESSAGE } }
  }

  return {
    status: 200,
    body: {
      success: true,
      changed: true,
      message: savedQuickEditMessage(saved.pokemon_name, saved.point_value, saved.status),
      pokemon_name: saved.pokemon_name,
      point_value: saved.point_value,
      status: saved.status,
    },
  }
}

function isPointValue(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= QUICK_EDIT_POINT_MIN &&
    value <= QUICK_EDIT_POINT_MAX
  )
}

function coercePoint(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value)) return value
  if (typeof value === "string" && /^-?\d+$/.test(value)) {
    const parsed = Number(value)
    return Number.isInteger(parsed) ? parsed : null
  }
  return null
}

function readId(data: unknown): string | null {
  if (!data || typeof data !== "object") return null
  const id = (data as { id?: unknown }).id
  return typeof id === "string" && id.length > 0 ? id : null
}

function readRow(data: unknown): QuickEditRow | null {
  if (!data || typeof data !== "object") return null
  const row = data as { pokemon_name?: unknown; point_value?: unknown; status?: unknown }
  const pointValue = coercePoint(row.point_value)
  if (typeof row.pokemon_name !== "string" || row.pokemon_name.length === 0) return null
  if (typeof row.status !== "string" || row.status.length === 0) return null
  if (pointValue === null) return null
  return { pokemon_name: row.pokemon_name, point_value: pointValue, status: row.status }
}

function readUpdatedRow(data: unknown): QuickEditRow | null {
  if (!Array.isArray(data) || data.length === 0) return null
  return readRow(data[0])
}
