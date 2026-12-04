import { describe, expect, it } from "vitest"
import {
  netMatchAwards,
  reconcileMatchRewards,
} from "@/lib/wallet/reconcile-match-rewards"
import type { MatchRewardEntry } from "@/lib/wallet/match-rewards"

const MATCH = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
const SEASON = "dddddddd-dddd-4ddd-8ddd-dddddddddddd"
const COACH1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
const COACH2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"

function award(
  coachId: string,
  reason: MatchRewardEntry["reason"],
  amount: number
): MatchRewardEntry {
  return {
    coach_id: coachId,
    season_id: SEASON,
    amount,
    reason,
    source_type: "match",
    source_id: MATCH,
    idempotency_key: `match:${MATCH}:${coachId}:${reason}`,
    metadata: { week: 3, team1_score: 4, team2_score: 2 },
  }
}

describe("reconcileMatchRewards", () => {
  it("posts revision-0 awards when the ledger is empty", () => {
    const desired = [
      award(COACH1, "match_played", 100),
      award(COACH1, "match_win", 100),
    ]
    const result = reconcileMatchRewards({
      matchId: MATCH,
      seasonId: SEASON,
      desired,
      existing: [],
      week: 3,
      team1Score: 4,
      team2Score: 2,
    })
    expect(result.unchanged).toBe(false)
    expect(result.revision).toBe(0)
    expect(result.entries.map((e) => e.idempotency_key)).toEqual(
      desired.map((e) => e.idempotency_key)
    )
  })

  it("is a no-op when nets already match the desired awards", () => {
    const desired = [
      award(COACH1, "match_played", 100),
      award(COACH1, "match_win", 100),
    ]
    const existing = desired.map((e) => ({
      coach_id: e.coach_id,
      amount: e.amount,
      reason: e.reason,
      idempotency_key: e.idempotency_key,
      metadata: e.metadata,
    }))
    const result = reconcileMatchRewards({
      matchId: MATCH,
      seasonId: SEASON,
      desired,
      existing,
      week: 3,
      team1Score: 4,
      team2Score: 2,
    })
    expect(result.unchanged).toBe(true)
    expect(result.entries).toEqual([])
  })

  it("reverses the prior winner and awards the corrected winner", () => {
    const prior = [
      award(COACH1, "match_played", 100),
      award(COACH2, "match_played", 100),
      award(COACH1, "match_win", 100),
      award(COACH1, "match_kos", 40),
      award(COACH2, "match_kos", 20),
    ]
    const corrected = [
      award(COACH1, "match_played", 100),
      award(COACH2, "match_played", 100),
      award(COACH2, "match_win", 100),
      award(COACH1, "match_kos", 20),
      award(COACH2, "match_kos", 40),
    ]
    const result = reconcileMatchRewards({
      matchId: MATCH,
      seasonId: SEASON,
      desired: corrected,
      existing: prior.map((e) => ({
        coach_id: e.coach_id,
        amount: e.amount,
        reason: e.reason,
        idempotency_key: e.idempotency_key,
        metadata: e.metadata,
      })),
      week: 3,
      team1Score: 2,
      team2Score: 4,
    })

    expect(result.unchanged).toBe(false)
    expect(result.revision).toBe(1)
    const reversals = result.entries.filter((e) => e.reason === "match_reversal")
    expect(reversals.length).toBeGreaterThan(0)
    expect(
      reversals.some(
        (e) =>
          e.coach_id === COACH1 &&
          e.metadata.reversed_reason === "match_win" &&
          e.amount === -100
      )
    ).toBe(true)
    expect(
      result.entries.some(
        (e) =>
          e.coach_id === COACH2 &&
          e.reason === "match_win" &&
          e.idempotency_key.endsWith(":r1")
      )
    ).toBe(true)

    // After applying the batch, nets should equal corrected.
    const after = [
      ...prior.map((e) => ({
        coach_id: e.coach_id,
        amount: e.amount,
        reason: e.reason,
        idempotency_key: e.idempotency_key,
        metadata: e.metadata as Record<string, unknown>,
      })),
      ...result.entries.map((e) => ({
        coach_id: e.coach_id,
        amount: e.amount,
        reason: e.reason,
        idempotency_key: e.idempotency_key,
        metadata: e.metadata,
      })),
    ]
    const nets = netMatchAwards(after)
    expect(nets.get(`${COACH1}\0match_win`) ?? 0).toBe(0)
    expect(nets.get(`${COACH2}\0match_win`) ?? 0).toBe(100)
    expect(nets.get(`${COACH1}\0match_kos`) ?? 0).toBe(20)
    expect(nets.get(`${COACH2}\0match_kos`) ?? 0).toBe(40)
  })
})
