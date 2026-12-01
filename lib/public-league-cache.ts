import { unstable_cache } from "next/cache"
import type { SupabaseClient } from "@supabase/supabase-js"
import { listPublicFreeAgency, type PublicFreeAgencyMove } from "@/lib/free-agency-history"
import { listStandingsSeasons, type StandingsSeasonRow } from "@/lib/standings-season"
import { getTeamRosterPicks, type TeamRosterPick } from "@/lib/team-roster-display"
import { getPublicLeagueTeams, type PublicTeamRow } from "@/lib/teams-public"
import { createPublicClient } from "@/lib/supabase/public"

/** Shared lifetime for public standings, teams, schedule, and playoff reads. */
export const PUBLIC_LEAGUE_REVALIDATE_SECONDS = 60

/** Invalidated when the league sheet sync applies. */
export const PUBLIC_LEAGUE_CACHE_TAG = "public-league"

const cacheOptions = {
  revalidate: PUBLIC_LEAGUE_REVALIDATE_SECONDS,
  tags: [PUBLIC_LEAGUE_CACHE_TAG],
} as const

export const listCachedStandingsSeasons = unstable_cache(
  async (): Promise<StandingsSeasonRow[]> => {
    return listStandingsSeasons(createPublicClient())
  },
  ["public-league-seasons"],
  cacheOptions,
)

export type CachedStandingsRow = {
  team_id: string
  team_name: string
  conference: string | null
  division: string | null
  wins: number
  losses: number
  differential: number
  sos: number | null
  league_rank: number | null
  streak_type: string | null
  streak_len: number | null
  coach_name: string | null
}

export type CachedStandingsMeta = {
  id: string
  coach_name: string | null
  playoff_wins: number | null
  playoff_losses: number | null
  streak_type: string | null
  current_streak: number | null
}

export const loadCachedStandings = unstable_cache(
  async (
    seasonId: string,
  ): Promise<{ rows: CachedStandingsRow[]; meta: CachedStandingsMeta[] }> => {
    const supabase = createPublicClient()
    const { data: standingsRows, error } = await supabase
      .from("v_regular_team_rankings")
      .select(
        "team_id, team_name, conference, division, wins, losses, differential, sos, league_rank, streak_type, streak_len, coach_name",
      )
      .eq("season_id", seasonId)
      .order("league_rank", { ascending: true })
    if (error) {
      console.error("[standings] view fetch error:", error)
      return { rows: [], meta: [] }
    }
    const rows = (standingsRows ?? []) as CachedStandingsRow[]
    const teamIds = rows.map((row) => row.team_id)
    if (teamIds.length === 0) return { rows, meta: [] }
    const { data: teamMeta } = await supabase
      .from("teams")
      .select("id, coach_name, playoff_wins, playoff_losses, streak_type, current_streak")
      .in("id", teamIds)
    return { rows, meta: (teamMeta ?? []) as CachedStandingsMeta[] }
  },
  ["public-league-standings"],
  cacheOptions,
)

export type CachedScheduleMatch = {
  id: string
  week: number
  playoff_round?: string | null
  status?: string | null
  winner_id: string | null
  team1_id: string
  team2_id: string
  team1_score: number | null
  team2_score: number | null
  differential: number | null
  team1: { name: string | null; coach_name: string | null; division: string | null } | null
  team2: { name: string | null; coach_name: string | null; division: string | null } | null
}

export const listCachedScheduleMatches = unstable_cache(
  async (seasonId: string): Promise<CachedScheduleMatch[]> => {
    const supabase = createPublicClient()
    const { data } = await supabase
      .from("matches")
      .select(
        `
      *,
      team1:team1_id(name, coach_name, division),
      team2:team2_id(name, coach_name, division),
      winner:winner_id(name)
    `,
      )
      .eq("season_id", seasonId)
      .order("week")
      .order("created_at")
    return (data ?? []) as CachedScheduleMatch[]
  },
  ["public-league-schedule"],
  cacheOptions,
)

export type CachedPlayoffMatchRow = {
  winner_id?: string | null
  differential?: number | null
}

export const loadCachedPlayoffs = unstable_cache(
  async (
    seasonId: string,
  ): Promise<{ matches: CachedPlayoffMatchRow[]; hasRound1Byes: boolean }> => {
    const supabase = createPublicClient()
    const { data: playoffMatches } = await supabase
      .from("matches")
      .select(
        `
      *,
      team1:team1_id(name),
      team2:team2_id(name),
      winner:winner_id(name)
    `,
      )
      .eq("is_playoff", true)
      .eq("season_id", seasonId)
      .order("playoff_round")
    const { data: seedRows } = await supabase
      .from("playoff_seeds")
      .select("round1_bye")
      .eq("season_id", seasonId)
    const hasRound1Byes = (seedRows ?? []).some((seed) => seed.round1_bye)
    return { matches: (playoffMatches ?? []) as CachedPlayoffMatchRow[], hasRound1Byes }
  },
  ["public-league-playoffs"],
  cacheOptions,
)

export const loadCachedPublicTeams = unstable_cache(
  async (
    requestedSeason: string,
  ): Promise<{
    teams: PublicTeamRow[]
    seasonId: string | null
    seasonName: string | null
    seasons: StandingsSeasonRow[]
  }> => {
    return getPublicLeagueTeams(createPublicClient(), {
      requestedSeason: requestedSeason || null,
      scope: "live",
    })
  },
  ["public-league-teams"],
  cacheOptions,
)

export type CachedTeamRecord = {
  id: string
  name: string
  coach_name: string
  division: string
  conference: string
  wins: number
  losses: number
  differential: number
  regular_wins?: number | null
  regular_losses?: number | null
  regular_differential?: number | null
  playoff_wins?: number | null
  playoff_losses?: number | null
  strength_of_schedule?: number | null
  logo_url?: string | null
  season_id: string | null
}

export type CachedTeamMatch = {
  id: string
  week: number
  status?: string | null
  winner_id?: string | null
  team1_id: string
  team2_id: string
  team1_score: number | null
  team2_score: number | null
  team1?: { name?: string | null } | null
  team2?: { name?: string | null } | null
}

export type CachedPublicTeam = {
  team: CachedTeamRecord | null
  seasons: StandingsSeasonRow[]
  roster: TeamRosterPick[]
  moves: PublicFreeAgencyMove[]
  weeks: number[]
  matches: CachedTeamMatch[]
}

async function loadPublicTeam(id: string): Promise<CachedPublicTeam> {
  const supabase: SupabaseClient = createPublicClient()
  const seasons = await listStandingsSeasons(supabase).catch((error: unknown) => {
    console.error("[team] season list error:", error)
    return [] as StandingsSeasonRow[]
  })
  const { data: team, error: teamError } = await supabase.from("teams").select("*").eq("id", id).single()
  if (teamError || !team) {
    return { team: null, seasons, roster: [], moves: [], weeks: [1], matches: [] }
  }
  const rosterSeasonId = (team.season_id as string | null) ?? null
  const roster = rosterSeasonId ? await getTeamRosterPicks(supabase, team.id, rosterSeasonId) : []
  const moves = rosterSeasonId ? await listPublicFreeAgency(supabase, rosterSeasonId, team.id) : []
  const { data: matchweeks } = rosterSeasonId
    ? await supabase
        .from("matchweeks")
        .select("week_number")
        .eq("season_id", rosterSeasonId)
        .order("week_number", { ascending: true })
    : { data: [] }
  const weeks = matchweeks?.map((week) => week.week_number) ?? [1]
  const matchesQuery = supabase
    .from("matches")
    .select(
      `
      *,
      team1:team1_id(name),
      team2:team2_id(name),
      winner:winner_id(name)
    `,
    )
    .or(`team1_id.eq.${team.id},team2_id.eq.${team.id}`)
    .order("week", { ascending: false })
    .limit(5)
  const { data: matches } = rosterSeasonId
    ? await matchesQuery.eq("season_id", rosterSeasonId)
    : await matchesQuery
  return {
    team: team as CachedTeamRecord,
    seasons,
    roster,
    moves,
    weeks,
    matches: (matches ?? []) as CachedTeamMatch[],
  }
}

export const loadCachedPublicTeam = unstable_cache(loadPublicTeam, ["public-league-team"], cacheOptions)

export const findCachedTeamIdByName = unstable_cache(
  async (seasonId: string, name: string): Promise<string | null> => {
    const supabase = createPublicClient()
    const { data } = await supabase
      .from("teams")
      .select("id")
      .eq("season_id", seasonId)
      .eq("name", name)
      .maybeSingle()
    return data?.id ?? null
  },
  ["public-league-team-by-name"],
  cacheOptions,
)
