"use client"

import * as React from "react"
import Image from "next/image"
import Link from "next/link"
import { Sparkles } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import type { WalletRarity } from "@/lib/wallet/config"
import { cn } from "@/lib/utils"

export type CatchSummary = {
  species_id: number
  name: string
  rarity: string
  generation: number | null
  count: number
  shiny_count: number
}

export type LeaderboardRow = {
  coach_id: string
  display_name: string
  balance: number
  catches: number
  unique_species: number
  shinies: number
  legendaries: number
}

const RARITY_COLORS: Record<string, string> = {
  common: "bg-zinc-500/15 text-zinc-700 dark:text-zinc-300 border-zinc-500/30",
  uncommon: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
  rare: "bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30",
  epic: "bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/30",
  legendary: "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/40",
}

function spriteUrl(speciesId: number, shiny: boolean): string {
  if (shiny) {
    return `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/shiny/${speciesId}.png`
  }
  return `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/${speciesId}.png`
}

type Props = {
  linked: boolean
  catches: CatchSummary[]
  uniqueCount: number
  leaderboard: LeaderboardRow[]
}

export function TrainerPokedexClient({
  linked,
  catches,
  uniqueCount,
  leaderboard,
}: Props) {
  const [rarity, setRarity] = React.useState<string>("all")
  const [generation, setGeneration] = React.useState<string>("all")

  const generations = React.useMemo(() => {
    const set = new Set<number>()
    for (const c of catches) {
      if (c.generation != null) set.add(c.generation)
    }
    return Array.from(set).sort((a, b) => a - b)
  }, [catches])

  const filtered = catches.filter((c) => {
    if (rarity !== "all" && c.rarity !== rarity) return false
    if (generation !== "all" && String(c.generation) !== generation) return false
    return true
  })

  if (!linked) {
    return (
      <Card className="m-4 md:m-6">
        <CardHeader>
          <CardTitle>Link your coach profile</CardTitle>
          <CardDescription>
            Link your coach profile to start earning and filling your Trainer Pokédex.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild>
            <Link href="/dashboard/claim-team">Claim or link a team</Link>
          </Button>
        </CardContent>
      </Card>
    )
  }

  return (
    <div className="flex flex-col gap-6 p-4 md:p-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Trainer Pokédex</h1>
        <p className="text-sm text-muted-foreground max-w-2xl">
          Your personal catch collection. Rewards are cosmetic and never affect draft points,
          rosters or match rules.
        </p>
        <p className="text-sm font-medium tabular-nums">
          Progress: {uniqueCount} / 1025
        </p>
        <Link
          href="/dashboard/trainer"
          className="text-sm text-primary underline-offset-4 hover:underline w-fit"
        >
          Back to Trainer Wallet
        </Link>
      </div>

      <div className="flex flex-wrap gap-3">
        <Select value={rarity} onValueChange={setRarity}>
          <SelectTrigger className="w-[160px]" aria-label="Filter by rarity">
            <SelectValue placeholder="Rarity" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All rarities</SelectItem>
            {(["common", "uncommon", "rare", "epic", "legendary"] as WalletRarity[]).map(
              (r) => (
                <SelectItem key={r} value={r} className="capitalize">
                  {r}
                </SelectItem>
              )
            )}
          </SelectContent>
        </Select>
        <Select value={generation} onValueChange={setGeneration}>
          <SelectTrigger className="w-[160px]" aria-label="Filter by generation">
            <SelectValue placeholder="Generation" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All gens</SelectItem>
            {generations.map((g) => (
              <SelectItem key={g} value={String(g)}>
                Gen {g}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {filtered.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-sm text-muted-foreground">
            No catches yet. Visit the Poké Mart to throw a ball.
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {filtered.map((c) => (
            <Card key={c.species_id} className="overflow-hidden">
              <CardContent className="flex flex-col items-center gap-2 p-3">
                <Image
                  src={spriteUrl(c.species_id, c.shiny_count > 0)}
                  alt={c.name}
                  width={80}
                  height={80}
                  unoptimized
                  className="size-20 object-contain"
                />
                <p className="text-sm font-medium capitalize text-center truncate w-full">
                  {c.name}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-1">
                  <Badge variant="outline" className={cn("capitalize", RARITY_COLORS[c.rarity])}>
                    {c.rarity}
                  </Badge>
                  <Badge variant="secondary">×{c.count}</Badge>
                  {c.shiny_count > 0 && (
                    <Badge className="bg-yellow-400 text-yellow-950 hover:bg-yellow-400">
                      <Sparkles className="size-3" />
                      {c.shiny_count}
                    </Badge>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">League leaderboard</h2>
        <Card>
          <CardContent className="p-0 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <th className="px-4 py-3 font-medium">Coach</th>
                  <th className="px-4 py-3 font-medium text-right">Coins</th>
                  <th className="px-4 py-3 font-medium text-right">Catches</th>
                  <th className="px-4 py-3 font-medium text-right">Unique</th>
                  <th className="px-4 py-3 font-medium text-right">Shinies</th>
                  <th className="px-4 py-3 font-medium text-right">Legendaries</th>
                </tr>
              </thead>
              <tbody>
                {leaderboard.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-6 text-muted-foreground">
                      No wallet activity yet.
                    </td>
                  </tr>
                ) : (
                  leaderboard.map((row) => (
                    <tr key={row.coach_id} className="border-b last:border-0">
                      <td className="px-4 py-2 font-medium">{row.display_name}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{row.balance}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{row.catches}</td>
                      <td className="px-4 py-2 text-right tabular-nums">
                        {row.unique_species}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">{row.shinies}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{row.legendaries}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </CardContent>
        </Card>
      </section>
    </div>
  )
}
