import { redirect } from "next/navigation"
import { createServerClient } from "@/lib/supabase/server"
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import {
  TrainerPokedexClient,
  type CatchSummary,
  type LeaderboardRow,
} from "@/components/wallet/trainer-pokedex-client"
import { isTrainerWalletEnabled } from "@/lib/wallet/config"

export const dynamic = "force-dynamic"

type CatchJoinRow = {
  species_id: number
  is_shiny: boolean
  rarity: string
  wallet_species:
    | { name: string; generation: number | null }
    | { name: string; generation: number | null }[]
    | null
}

export default async function TrainerPokedexPage() {
  const supabase = await createServerClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect("/auth/login")
  }

  if (!isTrainerWalletEnabled()) {
    return (
      <div className="p-4 md:p-6">
        <Card>
          <CardHeader>
            <CardTitle>Trainer Pokédex</CardTitle>
            <CardDescription>Coming soon</CardDescription>
          </CardHeader>
        </Card>
      </div>
    )
  }

  const { data: coach } = await supabase
    .from("coaches")
    .select("id")
    .eq("user_id", user.id)
    .maybeSingle()

  if (!coach?.id) {
    return (
      <TrainerPokedexClient linked={false} catches={[]} uniqueCount={0} leaderboard={[]} />
    )
  }

  const [{ data: catchRows }, { data: board }] = await Promise.all([
    supabase
      .from("pokedex_catches")
      .select("species_id, is_shiny, rarity, wallet_species(name, generation)")
      .eq("coach_id", coach.id),
    supabase.rpc("wallet_leaderboard", { p_limit: 25 }),
  ])

  const bySpecies = new Map<number, CatchSummary>()
  for (const row of (catchRows ?? []) as CatchJoinRow[]) {
    const species =
      Array.isArray(row.wallet_species) ? row.wallet_species[0] : row.wallet_species
    const existing = bySpecies.get(row.species_id)
    if (existing) {
      existing.count += 1
      if (row.is_shiny) existing.shiny_count += 1
    } else {
      bySpecies.set(row.species_id, {
        species_id: row.species_id,
        name: species?.name ?? `#${row.species_id}`,
        rarity: row.rarity,
        generation: species?.generation ?? null,
        count: 1,
        shiny_count: row.is_shiny ? 1 : 0,
      })
    }
  }

  const catches = Array.from(bySpecies.values()).sort((a, b) => a.species_id - b.species_id)

  const leaderboard: LeaderboardRow[] = (board ?? []).map(
    (row: {
      coach_id: string
      display_name: string
      balance: number
      catches: number | string
      unique_species: number | string
      shinies: number | string
      legendaries: number | string
    }) => ({
      coach_id: row.coach_id,
      display_name: row.display_name,
      balance: Number(row.balance),
      catches: Number(row.catches),
      unique_species: Number(row.unique_species),
      shinies: Number(row.shinies),
      legendaries: Number(row.legendaries),
    })
  )

  return (
    <TrainerPokedexClient
      linked
      catches={catches}
      uniqueCount={catches.length}
      leaderboard={leaderboard}
    />
  )
}
