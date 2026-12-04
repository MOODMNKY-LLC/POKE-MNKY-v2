import { EARN } from "@/lib/wallet/config"

export type MatchRewardReason =
  | "match_played"
  | "match_win"
  | "match_sweep"
  | "match_upset"
  | "match_kos"
  | "result_on_time"
  | "win_streak"

export interface MatchRewardEntry {
  coach_id: string
  season_id: string
  amount: number
  reason: MatchRewardReason
  source_type: "match"
  source_id: string
  idempotency_key: string
  metadata: {
    week: number | null
    team1_score: number
    team2_score: number
  }
}

export interface MatchRewardMatch {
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
}

export interface ComputeMatchRewardsInput {
  match: MatchRewardMatch
  /** Coach id for team1; null/undefined skips that team. */
  team1CoachId: string | null | undefined
  /** Coach id for team2; null/undefined skips that team. */
  team2CoachId: string | null | undefined
  /** Matchweek end_date (date or ISO); null when unknown. */
  matchweekEndDate: string | null | undefined
  /** Wins for each team BEFORE this match's week. */
  team1WinsBeforeWeek: number
  team2WinsBeforeWeek: number
  /** Consecutive-win streak INCLUDING this match. */
  team1WinStreakIncluding: number
  team2WinStreakIncluding: number
  seasonIsSandbox: boolean
  /** When > 0, append `:r{revision}` to idempotency keys. */
  revision?: number
}

function clampKos(score: number | null | undefined): number {
  const n = typeof score === "number" && Number.isFinite(score) ? Math.trunc(score) : 0
  return Math.max(0, Math.min(6, n))
}

/**
 * End of matchweek end_date (UTC) + 24h deadline for result_on_time.
 * end_date "YYYY-MM-DD" → end of that day UTC, then + 24 hours.
 */
export function onTimeDeadlineUtc(matchweekEndDate: string): Date {
  const datePart = matchweekEndDate.slice(0, 10)
  const [y, m, d] = datePart.split("-").map((x) => Number(x))
  // End of end_date UTC = start of next calendar day UTC, then +24h = start of end_date+2.
  return new Date(Date.UTC(y, m - 1, d + 2, 0, 0, 0, 0))
}

function idempotencyKey(
  matchId: string,
  coachId: string,
  reason: MatchRewardReason,
  revision: number
): string {
  const base = `match:${matchId}:${coachId}:${reason}`
  return revision > 0 ? `${base}:r${revision}` : base
}

function pushEntry(
  out: MatchRewardEntry[],
  input: ComputeMatchRewardsInput,
  coachId: string,
  reason: MatchRewardReason,
  amount: number
): void {
  const { match, revision = 0 } = input
  out.push({
    coach_id: coachId,
    season_id: match.season_id,
    amount,
    reason,
    source_type: "match",
    source_id: match.id,
    idempotency_key: idempotencyKey(match.id, coachId, reason, revision),
    metadata: {
      week: match.week,
      team1_score: clampKos(match.team1_score),
      team2_score: clampKos(match.team2_score),
    },
  })
}

/**
 * Pure match → ledger entries. No I/O.
 * Skips sandbox, non-completed, bye, and unresolved teams.
 */
export function computeMatchRewards(input: ComputeMatchRewardsInput): MatchRewardEntry[] {
  const { match } = input
  const out: MatchRewardEntry[] = []

  if (input.seasonIsSandbox) return out
  if (match.status !== "completed") return out
  if (match.outcome_type === "bye") return out
  if (!match.team1_id || !match.team2_id) return out
  if (!match.season_id || !match.id) return out

  const team1Coach = input.team1CoachId ?? null
  const team2Coach = input.team2CoachId ?? null

  const team1Score = clampKos(match.team1_score)
  const team2Score = clampKos(match.team2_score)

  // Both coaches: match_played + match_kos
  if (team1Coach) {
    pushEntry(out, input, team1Coach, "match_played", EARN.match_played)
    if (team1Score > 0) {
      pushEntry(out, input, team1Coach, "match_kos", EARN.ko_each * team1Score)
    }
  }
  if (team2Coach) {
    pushEntry(out, input, team2Coach, "match_played", EARN.match_played)
    if (team2Score > 0) {
      pushEntry(out, input, team2Coach, "match_kos", EARN.ko_each * team2Score)
    }
  }

  const winnerId = match.winner_id
  if (!winnerId) return out

  const winnerIsTeam1 = winnerId === match.team1_id
  const winnerIsTeam2 = winnerId === match.team2_id
  if (!winnerIsTeam1 && !winnerIsTeam2) return out

  const winnerCoach = winnerIsTeam1 ? team1Coach : team2Coach
  if (!winnerCoach) return out

  const loserScore = winnerIsTeam1 ? team2Score : team1Score
  const winnerWinsBefore = winnerIsTeam1
    ? input.team1WinsBeforeWeek
    : input.team2WinsBeforeWeek
  const loserWinsBefore = winnerIsTeam1
    ? input.team2WinsBeforeWeek
    : input.team1WinsBeforeWeek
  const winnerStreak = winnerIsTeam1
    ? input.team1WinStreakIncluding
    : input.team2WinStreakIncluding

  pushEntry(out, input, winnerCoach, "match_win", EARN.match_win)

  if (loserScore === 0) {
    pushEntry(out, input, winnerCoach, "match_sweep", EARN.match_sweep)
  }

  if (loserWinsBefore > winnerWinsBefore) {
    pushEntry(out, input, winnerCoach, "match_upset", EARN.match_upset)
  }

  if (winnerStreak >= 3) {
    pushEntry(out, input, winnerCoach, "win_streak", EARN.win_streak_3plus)
  }

  // On-time bonus: app-sourced results only, when matchweek end_date is known.
  // Both participating coaches earn it when the completed result lands by the deadline.
  if (
    match.source === "app" &&
    input.matchweekEndDate &&
    match.played_at
  ) {
    const deadline = onTimeDeadlineUtc(input.matchweekEndDate)
    const playedAt = new Date(match.played_at)
    if (!Number.isNaN(playedAt.getTime()) && playedAt.getTime() <= deadline.getTime()) {
      if (team1Coach) {
        pushEntry(out, input, team1Coach, "result_on_time", EARN.result_on_time)
      }
      if (team2Coach) {
        pushEntry(out, input, team2Coach, "result_on_time", EARN.result_on_time)
      }
    }
  }

  return out
}
