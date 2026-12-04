import { describe, expect, it } from "vitest"
import {
  computeMatchRewards,
  onTimeDeadlineUtc,
  type ComputeMatchRewardsInput,
  type MatchRewardMatch,
} from "@/lib/wallet/match-rewards"
import { EARN } from "@/lib/wallet/config"

const TEAM1 = "11111111-1111-4111-8111-111111111111"
const TEAM2 = "22222222-2222-4222-8222-222222222222"
const COACH1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
const COACH2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
const MATCH_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
const SEASON_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd"

function baseMatch(overrides: Partial<MatchRewardMatch> = {}): MatchRewardMatch {
  return {
    id: MATCH_ID,
    season_id: SEASON_ID,
    week: 3,
    team1_id: TEAM1,
    team2_id: TEAM2,
    winner_id: TEAM1,
    team1_score: 4,
    team2_score: 2,
    status: "completed",
    outcome_type: "normal",
    source: "app",
    is_playoff: false,
    played_at: "2026-01-15T18:00:00.000Z",
    created_at: "2026-01-15T18:00:00.000Z",
    ...overrides,
  }
}

function baseInput(
  overrides: Partial<ComputeMatchRewardsInput> = {}
): ComputeMatchRewardsInput {
  return {
    match: baseMatch(),
    team1CoachId: COACH1,
    team2CoachId: COACH2,
    matchweekEndDate: "2026-01-14",
    team1WinsBeforeWeek: 1,
    team2WinsBeforeWeek: 1,
    team1WinStreakIncluding: 1,
    team2WinStreakIncluding: 0,
    seasonIsSandbox: false,
    ...overrides,
  }
}

function reasonsFor(coachId: string, input: ComputeMatchRewardsInput = baseInput()) {
  return computeMatchRewards(input)
    .filter((e) => e.coach_id === coachId)
    .map((e) => e.reason)
}

describe("computeMatchRewards", () => {
  it("awards win path entries for the winner and played/kos for both", () => {
    const entries = computeMatchRewards(baseInput())
    expect(reasonsFor(COACH1)).toEqual(
      expect.arrayContaining(["match_played", "match_kos", "match_win"])
    )
    expect(reasonsFor(COACH2)).toEqual(
      expect.arrayContaining(["match_played", "match_kos"])
    )
    expect(reasonsFor(COACH2)).not.toContain("match_win")

    const kos1 = entries.find((e) => e.coach_id === COACH1 && e.reason === "match_kos")
    const kos2 = entries.find((e) => e.coach_id === COACH2 && e.reason === "match_kos")
    expect(kos1?.amount).toBe(EARN.ko_each * 4)
    expect(kos2?.amount).toBe(EARN.ko_each * 2)
  })

  it("awards loss path without win bonuses for the loser", () => {
    const input = baseInput({
      match: baseMatch({ winner_id: TEAM2, team1_score: 2, team2_score: 4 }),
      team1WinStreakIncluding: 0,
      team2WinStreakIncluding: 1,
    })
    expect(reasonsFor(COACH2, input)).toEqual(
      expect.arrayContaining(["match_played", "match_kos", "match_win"])
    )
    expect(reasonsFor(COACH1, input)).not.toContain("match_win")
    expect(reasonsFor(COACH1, input)).not.toContain("match_sweep")
  })

  it("awards match_sweep on a 6-0", () => {
    const input = baseInput({
      match: baseMatch({ team1_score: 6, team2_score: 0 }),
    })
    expect(reasonsFor(COACH1, input)).toContain("match_sweep")
    const sweep = computeMatchRewards(input).find(
      (e) => e.reason === "match_sweep" && e.coach_id === COACH1
    )
    expect(sweep?.amount).toBe(EARN.match_sweep)
    // Loser with 0 KOs gets no match_kos row
    expect(reasonsFor(COACH2, input)).not.toContain("match_kos")
  })

  it("awards match_upset when loser had more prior wins", () => {
    const input = baseInput({
      team1WinsBeforeWeek: 2,
      team2WinsBeforeWeek: 5,
    })
    expect(reasonsFor(COACH1, input)).toContain("match_upset")
  })

  it("awards win_streak when winner streak is >= 3", () => {
    const input = baseInput({ team1WinStreakIncluding: 3 })
    expect(reasonsFor(COACH1, input)).toContain("win_streak")
    const streak = computeMatchRewards(input).find((e) => e.reason === "win_streak")
    expect(streak?.amount).toBe(EARN.win_streak_3plus)
  })

  it("gives no on-time bonus for sheet-synced results", () => {
    const input = baseInput({
      match: baseMatch({ source: "sheet" }),
      matchweekEndDate: "2026-01-20",
    })
    expect(computeMatchRewards(input).some((e) => e.reason === "result_on_time")).toBe(
      false
    )
  })

  it("awards on-time for app submission by the deadline", () => {
    // end_date 2026-01-14 → end of day UTC + 24h → 2026-01-16T00:00:00.000Z exclusive upper? 
    // Our helper: Date.UTC(y, m-1, d+2) = 2026-01-16T00:00:00.000Z
    const deadline = onTimeDeadlineUtc("2026-01-14")
    expect(deadline.toISOString()).toBe("2026-01-16T00:00:00.000Z")

    const onTime = baseInput({
      match: baseMatch({
        source: "app",
        played_at: "2026-01-15T23:00:00.000Z",
      }),
      matchweekEndDate: "2026-01-14",
    })
    expect(computeMatchRewards(onTime).filter((e) => e.reason === "result_on_time")).toHaveLength(
      2
    )

    const late = baseInput({
      match: baseMatch({
        source: "app",
        played_at: "2026-01-16T00:00:00.001Z",
      }),
      matchweekEndDate: "2026-01-14",
    })
    expect(computeMatchRewards(late).some((e) => e.reason === "result_on_time")).toBe(
      false
    )
  })

  it("produces nothing for bye, scheduled, or sandbox", () => {
    expect(
      computeMatchRewards(
        baseInput({ match: baseMatch({ outcome_type: "bye" }) })
      )
    ).toEqual([])
    expect(
      computeMatchRewards(
        baseInput({ match: baseMatch({ status: "scheduled" }) })
      )
    ).toEqual([])
    expect(computeMatchRewards(baseInput({ seasonIsSandbox: true }))).toEqual([])
  })

  it("skips a team without a coach", () => {
    const input = baseInput({ team2CoachId: null })
    const entries = computeMatchRewards(input)
    expect(entries.every((e) => e.coach_id === COACH1)).toBe(true)
    expect(entries.some((e) => e.reason === "match_played")).toBe(true)
  })

  it("builds unique stable idempotency keys and revision suffix", () => {
    const a = computeMatchRewards(baseInput())
    const b = computeMatchRewards(baseInput())
    expect(a.map((e) => e.idempotency_key)).toEqual(b.map((e) => e.idempotency_key))
    expect(new Set(a.map((e) => e.idempotency_key)).size).toBe(a.length)

    const winKey = a.find((e) => e.reason === "match_win")?.idempotency_key
    expect(winKey).toBe(`match:${MATCH_ID}:${COACH1}:match_win`)

    const revised = computeMatchRewards(baseInput({ revision: 2 }))
    const revisedWin = revised.find((e) => e.reason === "match_win")?.idempotency_key
    expect(revisedWin).toBe(`match:${MATCH_ID}:${COACH1}:match_win:r2`)

    const noSuffix = computeMatchRewards(baseInput({ revision: 0 }))
    expect(
      noSuffix.find((e) => e.reason === "match_win")?.idempotency_key
    ).toBe(`match:${MATCH_ID}:${COACH1}:match_win`)
  })
})
