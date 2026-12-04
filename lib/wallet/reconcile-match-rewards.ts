import type { MatchRewardEntry } from "@/lib/wallet/match-rewards"

export type ExistingMatchLedgerRow = {
  coach_id: string
  amount: number
  reason: string
  idempotency_key: string
  metadata: Record<string, unknown> | null
}

/** Ledger rows accepted by wallet_post_entries (includes match_reversal). */
export type WalletPostEntry = {
  coach_id: string
  season_id: string
  amount: number
  reason: string
  source_type: "match"
  source_id: string
  idempotency_key: string
  metadata: Record<string, unknown>
}

function netKey(coachId: string, reason: string): string {
  return `${coachId}\0${reason}`
}

function parseRevision(idempotencyKey: string): number {
  const match = /:r(\d+)$/.exec(idempotencyKey)
  if (!match) return 0
  return Number(match[1]) || 0
}

/**
 * Net outstanding award amounts per (coach_id, reward reason) for one match.
 * match_reversal rows apply against metadata.reversed_reason.
 */
export function netMatchAwards(
  existing: ExistingMatchLedgerRow[]
): Map<string, number> {
  const nets = new Map<string, number>()
  for (const row of existing) {
    let reason = row.reason
    if (reason === "match_reversal") {
      const reversed = row.metadata?.reversed_reason
      if (typeof reversed !== "string" || !reversed) continue
      reason = reversed
    }
    const key = netKey(row.coach_id, reason)
    nets.set(key, (nets.get(key) ?? 0) + row.amount)
  }
  return nets
}

function desiredNets(desired: MatchRewardEntry[]): Map<string, number> {
  const nets = new Map<string, number>()
  for (const entry of desired) {
    const key = netKey(entry.coach_id, entry.reason)
    nets.set(key, (nets.get(key) ?? 0) + entry.amount)
  }
  return nets
}

function mapsEqual(a: Map<string, number>, b: Map<string, number>): boolean {
  if (a.size !== b.size) {
    // Treat missing keys as 0
    const keys = new Set([...a.keys(), ...b.keys()])
    for (const key of keys) {
      if ((a.get(key) ?? 0) !== (b.get(key) ?? 0)) return false
    }
    return true
  }
  for (const [key, value] of a) {
    if ((b.get(key) ?? 0) !== value) return false
  }
  return true
}

export type ReconcileMatchRewardsResult = {
  unchanged: boolean
  revision: number
  entries: WalletPostEntry[]
}

/**
 * Build the next ledger batch for a match.
 * - First award (no prior rows): post desired at revision 0.
 * - Same nets as desired: no-op (unchanged).
 * - Corrected result: reverse outstanding nets, then post desired at next revision.
 */
export function reconcileMatchRewards(input: {
  matchId: string
  seasonId: string
  desired: MatchRewardEntry[]
  existing: ExistingMatchLedgerRow[]
  week: number | null
  team1Score: number
  team2Score: number
}): ReconcileMatchRewardsResult {
  const { matchId, seasonId, desired, existing } = input
  const meta = {
    week: input.week,
    team1_score: input.team1Score,
    team2_score: input.team2Score,
  }

  const current = netMatchAwards(existing)
  const target = desiredNets(desired)

  if (existing.length === 0) {
    return {
      unchanged: desired.length === 0,
      revision: 0,
      entries: desired.map((e) => ({
        coach_id: e.coach_id,
        season_id: e.season_id,
        amount: e.amount,
        reason: e.reason,
        source_type: "match" as const,
        source_id: e.source_id,
        idempotency_key: e.idempotency_key,
        metadata: { ...e.metadata },
      })),
    }
  }

  if (mapsEqual(current, target)) {
    return { unchanged: true, revision: 0, entries: [] }
  }

  let maxRevision = 0
  for (const row of existing) {
    maxRevision = Math.max(maxRevision, parseRevision(row.idempotency_key))
  }
  const revision = maxRevision + 1
  const entries: WalletPostEntry[] = []

  for (const [key, net] of current) {
    if (net === 0) continue
    const sep = key.indexOf("\0")
    const coachId = key.slice(0, sep)
    const reversedReason = key.slice(sep + 1)
    entries.push({
      coach_id: coachId,
      season_id: seasonId,
      amount: -net,
      reason: "match_reversal",
      source_type: "match",
      source_id: matchId,
      idempotency_key: `match:${matchId}:${coachId}:match_reversal:${reversedReason}:r${revision}`,
      metadata: {
        ...meta,
        reversed_reason: reversedReason,
        revision,
      },
    })
  }

  for (const entry of desired) {
    entries.push({
      coach_id: entry.coach_id,
      season_id: entry.season_id,
      amount: entry.amount,
      reason: entry.reason,
      source_type: "match",
      source_id: matchId,
      idempotency_key: `match:${matchId}:${entry.coach_id}:${entry.reason}:r${revision}`,
      metadata: {
        ...entry.metadata,
        revision,
      },
    })
  }

  return { unchanged: false, revision, entries }
}
