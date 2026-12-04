import { createServiceRoleClient } from "@/lib/supabase/service"
import { isWalletPayoutsEnabled } from "@/lib/wallet/config"
import {
  computeMatchRewards,
  type MatchRewardMatch,
} from "@/lib/wallet/match-rewards"
import { reconcileMatchRewards } from "@/lib/wallet/reconcile-match-rewards"

export type AwardMatchResult = {
  ok: boolean
  skipped?: boolean
  reason?: string
  inserted?: number
  entryCount?: number
  revision?: number
  error?: string
}

type CompletedMatchRow = {
  id: string
  season_id: string
  week: number | null
  team1_id: string | null
  team2_id: string | null
  winner_id: string | null
  team1_score: number | null
  team2_score: number | null
  status: string | null
  outcome_type: string | null
  source: string | null
  is_playoff: boolean | null
  played_at: string | null
  created_at: string | null
  matchweek_id: string | null
}

function asMatch(row: CompletedMatchRow): MatchRewardMatch {
  return {
    id: row.id,
    season_id: row.season_id,
    week: row.week,
    team1_id: row.team1_id,
    team2_id: row.team2_id,
    winner_id: row.winner_id,
    team1_score: row.team1_score,
    team2_score: row.team2_score,
    status: row.status,
    outcome_type: row.outcome_type,
    source: row.source,
    is_playoff: row.is_playoff,
    played_at: row.played_at,
    created_at: row.created_at,
  }
}

function clampKos(score: number | null | undefined): number {
  const n = typeof score === "number" && Number.isFinite(score) ? Math.trunc(score) : 0
  return Math.max(0, Math.min(6, n))
}

/**
 * Count completed wins for a team in the same season with week < beforeWeek.
 */
async function winsBeforeWeek(
  supabase: ReturnType<typeof createServiceRoleClient>,
  seasonId: string,
  teamId: string,
  beforeWeek: number | null
): Promise<number> {
  if (beforeWeek == null) return 0

  const { count, error } = await supabase
    .from("matches")
    .select("id", { count: "exact", head: true })
    .eq("season_id", seasonId)
    .eq("status", "completed")
    .eq("winner_id", teamId)
    .lt("week", beforeWeek)

  if (error) {
    console.error("[wallet/payouts] winsBeforeWeek failed:", error.message)
    return 0
  }
  return count ?? 0
}

/**
 * Consecutive wins ending with (and including) the current match when it is a win.
 * Walks prior completed matches in the season ordered by week desc, then played_at desc.
 */
async function winStreakIncluding(
  supabase: ReturnType<typeof createServiceRoleClient>,
  seasonId: string,
  teamId: string,
  currentMatch: CompletedMatchRow,
  isWinner: boolean
): Promise<number> {
  if (!isWinner) return 0

  let streak = 1

  const { data, error } = await supabase
    .from("matches")
    .select("id, week, winner_id, team1_id, team2_id, played_at, created_at")
    .eq("season_id", seasonId)
    .eq("status", "completed")
    .neq("id", currentMatch.id)
    .or(`team1_id.eq.${teamId},team2_id.eq.${teamId}`)
    .order("week", { ascending: false })
    .order("played_at", { ascending: false })
    .limit(32)

  if (error) {
    console.error("[wallet/payouts] winStreakIncluding failed:", error.message)
    return streak
  }

  const currentWeek = currentMatch.week ?? Number.POSITIVE_INFINITY
  const prior = (data ?? []).filter((row) => {
    const week = row.week ?? -1
    return week < currentWeek || (week === currentWeek && row.id !== currentMatch.id)
  })

  for (const row of prior) {
    if (row.winner_id === teamId) {
      streak += 1
    } else {
      break
    }
  }

  return streak
}

/**
 * Award PokéCoins for a completed match. Never throws to callers.
 * No-ops unless TRAINER_WALLET_PAYOUTS_ENABLED === "true".
 * Reconciles prior awards when a completed result is corrected.
 */
export async function awardMatch(matchId: string): Promise<AwardMatchResult> {
  try {
    if (!isWalletPayoutsEnabled()) {
      return { ok: true, skipped: true, reason: "payouts_disabled" }
    }

    const supabase = createServiceRoleClient()

    const { data: match, error: matchError } = await supabase
      .from("matches")
      .select(
        "id, season_id, week, team1_id, team2_id, winner_id, team1_score, team2_score, status, outcome_type, source, is_playoff, played_at, created_at, matchweek_id"
      )
      .eq("id", matchId)
      .maybeSingle()

    if (matchError) {
      return { ok: false, error: matchError.message }
    }
    if (!match) {
      return { ok: false, error: "match_not_found" }
    }

    const row = match as CompletedMatchRow
    if (!row.season_id) {
      return { ok: true, skipped: true, reason: "no_season" }
    }

    const { data: season, error: seasonError } = await supabase
      .from("seasons")
      .select("id, is_sandbox")
      .eq("id", row.season_id)
      .maybeSingle()

    if (seasonError) {
      return { ok: false, error: seasonError.message }
    }

    const seasonIsSandbox = season?.is_sandbox === true

    let team1CoachId: string | null = null
    let team2CoachId: string | null = null

    if (row.team1_id) {
      const { data: t1 } = await supabase
        .from("teams")
        .select("coach_id")
        .eq("id", row.team1_id)
        .maybeSingle()
      team1CoachId = t1?.coach_id ?? null
    }
    if (row.team2_id) {
      const { data: t2 } = await supabase
        .from("teams")
        .select("coach_id")
        .eq("id", row.team2_id)
        .maybeSingle()
      team2CoachId = t2?.coach_id ?? null
    }

    let matchweekEndDate: string | null = null
    if (row.matchweek_id) {
      const { data: mw } = await supabase
        .from("matchweeks")
        .select("end_date")
        .eq("id", row.matchweek_id)
        .maybeSingle()
      matchweekEndDate = mw?.end_date ?? null
    } else if (row.week != null) {
      const { data: mw } = await supabase
        .from("matchweeks")
        .select("end_date")
        .eq("season_id", row.season_id)
        .eq("week_number", row.week)
        .maybeSingle()
      matchweekEndDate = mw?.end_date ?? null
    }

    const [team1WinsBeforeWeek, team2WinsBeforeWeek, team1WinStreakIncluding, team2WinStreakIncluding] =
      await Promise.all([
        row.team1_id
          ? winsBeforeWeek(supabase, row.season_id, row.team1_id, row.week)
          : Promise.resolve(0),
        row.team2_id
          ? winsBeforeWeek(supabase, row.season_id, row.team2_id, row.week)
          : Promise.resolve(0),
        row.team1_id
          ? winStreakIncluding(
              supabase,
              row.season_id,
              row.team1_id,
              row,
              row.winner_id === row.team1_id
            )
          : Promise.resolve(0),
        row.team2_id
          ? winStreakIncluding(
              supabase,
              row.season_id,
              row.team2_id,
              row,
              row.winner_id === row.team2_id
            )
          : Promise.resolve(0),
      ])

    const desired = computeMatchRewards({
      match: asMatch(row),
      team1CoachId,
      team2CoachId,
      matchweekEndDate,
      team1WinsBeforeWeek,
      team2WinsBeforeWeek,
      team1WinStreakIncluding,
      team2WinStreakIncluding,
      seasonIsSandbox,
    })

    const { data: existingRows, error: existingError } = await supabase
      .from("wallet_ledger")
      .select("coach_id, amount, reason, idempotency_key, metadata")
      .eq("source_type", "match")
      .eq("source_id", matchId)

    if (existingError) {
      return { ok: false, error: existingError.message }
    }

    const batch = reconcileMatchRewards({
      matchId,
      seasonId: row.season_id,
      desired,
      existing: (existingRows ?? []).map((r) => ({
        coach_id: r.coach_id,
        amount: r.amount,
        reason: r.reason,
        idempotency_key: r.idempotency_key,
        metadata: (r.metadata ?? null) as Record<string, unknown> | null,
      })),
      week: row.week,
      team1Score: clampKos(row.team1_score),
      team2Score: clampKos(row.team2_score),
    })

    if (batch.unchanged || batch.entries.length === 0) {
      return {
        ok: true,
        skipped: true,
        reason: batch.unchanged ? "already_reconciled" : "no_entries",
        entryCount: 0,
        inserted: 0,
        revision: batch.revision,
      }
    }

    const { data: inserted, error: rpcError } = await supabase.rpc("wallet_post_entries", {
      p_entries: batch.entries,
    })

    if (rpcError) {
      console.error("[wallet/payouts] wallet_post_entries failed:", rpcError.message)
      return {
        ok: false,
        error: rpcError.message,
        entryCount: batch.entries.length,
        revision: batch.revision,
      }
    }

    return {
      ok: true,
      inserted: typeof inserted === "number" ? inserted : Number(inserted ?? 0),
      entryCount: batch.entries.length,
      revision: batch.revision,
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "award_match_failed"
    console.error("[wallet/payouts] awardMatch error:", err)
    return { ok: false, error: message }
  }
}
