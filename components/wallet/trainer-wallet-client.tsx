"use client"

import * as React from "react"
import Image from "next/image"
import Link from "next/link"
import { Coins, Sparkles } from "lucide-react"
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
  BALL_ODDS_BP,
  BALL_PRICES,
  EARN,
  LEDGER_REASON_LABELS,
  SHINY_ODDS,
  type PurchasableBall,
  type WalletBall,
  type WalletRarity,
} from "@/lib/wallet/config"
import { cn } from "@/lib/utils"

export type LedgerRow = {
  id: number
  amount: number
  reason: string
  source_type: string
  source_id: string | null
  metadata: Record<string, unknown> | null
  created_at: string
}

export type CatchReveal = {
  catch_id: string
  species_id: number
  name: string
  rarity: WalletRarity | string
  is_shiny: boolean
  ball: WalletBall | string
  balance: number
}

const RARITY_COLORS: Record<string, string> = {
  common: "bg-zinc-500/15 text-zinc-700 dark:text-zinc-300 border-zinc-500/30",
  uncommon: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
  rare: "bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30",
  epic: "bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/30",
  legendary: "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/40",
}

const BALL_LABELS: Record<WalletBall, string> = {
  poke: "Poké Ball",
  great: "Great Ball",
  ultra: "Ultra Ball",
  master: "Master Ball",
}

function spriteUrl(speciesId: number, shiny: boolean): string {
  if (shiny) {
    return `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/shiny/${speciesId}.png`
  }
  return `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/${speciesId}.png`
}

function formatOdds(bp: number): string {
  return `${(bp / 100).toFixed(bp % 100 === 0 ? 0 : 2)}%`
}

const EARN_ROWS: { key: keyof typeof EARN; label: string }[] = [
  { key: "match_played", label: "Match played" },
  { key: "match_win", label: "Match win" },
  { key: "match_sweep", label: "Sweep (opponent 0 KOs)" },
  { key: "match_upset", label: "Upset win" },
  { key: "ko_each", label: "Per KO dealt" },
  { key: "result_on_time", label: "On-time app result" },
  { key: "win_streak_3plus", label: "Win streak (3+)" },
  { key: "pickem_correct", label: "Pick'em correct (phase 2)" },
  { key: "daily_checkin", label: "Daily check-in (phase 2)" },
  { key: "playoff_berth", label: "Playoff berth" },
  { key: "playoff_finals", label: "Playoff finals" },
  { key: "playoff_champion", label: "Playoff champion" },
]

type Props = {
  linked: boolean
  balance: number
  masterBalls: number
  ledger: LedgerRow[]
}

export function TrainerWalletClient({ linked, balance, masterBalls, ledger }: Props) {
  const [coins, setCoins] = React.useState(balance)
  const [masters, setMasters] = React.useState(masterBalls)
  const [busy, setBusy] = React.useState<WalletBall | null>(null)
  const [phase, setPhase] = React.useState<"idle" | "shake" | "reveal">("idle")
  const [reveal, setReveal] = React.useState<CatchReveal | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [history, setHistory] = React.useState(ledger)

  React.useEffect(() => {
    setCoins(balance)
    setMasters(masterBalls)
    setHistory(ledger)
  }, [balance, masterBalls, ledger])

  const balls: { id: WalletBall; price: number | null }[] = [
    { id: "poke", price: BALL_PRICES.poke },
    { id: "great", price: BALL_PRICES.great },
    { id: "ultra", price: BALL_PRICES.ultra },
    ...(masters > 0 ? [{ id: "master" as const, price: null }] : []),
  ]

  async function throwBall(ball: WalletBall) {
    setError(null)
    setBusy(ball)
    setPhase("shake")
    setReveal(null)

    const requestId = crypto.randomUUID()
    try {
      const res = await fetch("/api/wallet/open", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ball, request_id: requestId }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg =
          data.error === "insufficient_funds"
            ? "Not enough PokéCoins (or Master Balls)."
            : data.error === "no_coach"
              ? "Link your coach profile to start earning."
              : data.error === "pool_empty"
                ? "The catch pool is empty. Try again later."
                : data.error || "Throw failed."
        setError(msg)
        setPhase("idle")
        return
      }

      // Short shake, then reveal
      await new Promise((r) => setTimeout(r, 700))
      const catchRow = data as CatchReveal
      setReveal(catchRow)
      setPhase("reveal")
      setCoins(catchRow.balance)
      if (ball === "master") setMasters((m) => Math.max(0, m - 1))
      setHistory((prev) => [
        {
          id: Date.now(),
          amount: ball === "master" ? 0 : -(BALL_PRICES[ball as PurchasableBall] ?? 0),
          reason: "ball_purchase",
          source_type: "ball",
          source_id: requestId,
          metadata: { ball },
          created_at: new Date().toISOString(),
        },
        ...prev,
      ].filter((row) => row.amount !== 0).slice(0, 50))
    } catch {
      setError("Network error while throwing.")
      setPhase("idle")
    } finally {
      setBusy(null)
    }
  }

  if (!linked) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Link your coach profile</CardTitle>
          <CardDescription>
            Link your coach profile to start earning PokéCoins and building your Trainer Pokédex.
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
        <h1 className="text-2xl font-semibold tracking-tight">Trainer Wallet</h1>
        <p className="text-sm text-muted-foreground max-w-2xl">
          Earn PokéCoins from verified league results and spend them on Poké Balls for your
          personal collection. Rewards are cosmetic and never affect draft points, rosters or
          match rules.
        </p>
        <div className="flex flex-wrap gap-2 text-sm">
          <Link href="/dashboard/trainer/pokedex" className="text-primary underline-offset-4 hover:underline">
            Open Trainer Pokédex
          </Link>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Balance</CardDescription>
            <CardTitle className="flex items-center gap-2 text-3xl">
              <Coins className="size-7 text-amber-500" aria-hidden />
              {coins.toLocaleString()}
              <span className="text-base font-normal text-muted-foreground">PokéCoins</span>
            </CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Master Balls</CardDescription>
            <CardTitle className="text-3xl">{masters}</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            Award-only. Throws guarantee a legendary catch.
          </CardContent>
        </Card>
      </div>

      {(phase === "shake" || phase === "reveal") && (
        <Card className="overflow-hidden border-dashed">
          <CardContent className="flex flex-col items-center justify-center gap-3 py-10">
            {phase === "shake" && (
              <>
                <div
                  className="size-16 rounded-full bg-red-500 shadow-md animate-bounce"
                  aria-hidden
                />
                <p className="text-sm text-muted-foreground">Throwing…</p>
              </>
            )}
            {phase === "reveal" && reveal && (
              <>
                <div className="relative size-28 animate-in zoom-in-50 duration-500">
                  <Image
                    src={spriteUrl(reveal.species_id, reveal.is_shiny)}
                    alt={reveal.name}
                    width={112}
                    height={112}
                    unoptimized
                    className="pixelated size-28 object-contain"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <span className="text-lg font-semibold capitalize">{reveal.name}</span>
                  <Badge
                    variant="outline"
                    className={cn(RARITY_COLORS[reveal.rarity] ?? "")}
                  >
                    {reveal.rarity}
                  </Badge>
                  {reveal.is_shiny && (
                    <Badge className="bg-yellow-400 text-yellow-950 hover:bg-yellow-400">
                      <Sparkles className="size-3" />
                      Shiny!
                    </Badge>
                  )}
                </div>
                <Button variant="secondary" size="sm" onClick={() => setPhase("idle")}>
                  Nice catch
                </Button>
              </>
            )}
          </CardContent>
        </Card>
      )}

      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Poké Mart</h2>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {balls.map(({ id, price }) => {
            const odds = BALL_ODDS_BP[id]
            const canAfford = price == null ? masters > 0 : coins >= price
            const rarities = Object.keys(odds) as WalletRarity[]
            return (
              <Card key={id}>
                <CardHeader>
                  <CardTitle className="text-base">{BALL_LABELS[id]}</CardTitle>
                  <CardDescription>
                    {price == null
                      ? "Uses 1 Master Ball"
                      : `${price} PokéCoins · shiny 1/${SHINY_ODDS[id]}`}
                    {price != null ? null : ` · shiny 1/${SHINY_ODDS[id]}`}
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col gap-3">
                  <table className="w-full text-xs">
                    <tbody>
                      {rarities
                        .filter((r) => odds[r] > 0)
                        .map((r) => (
                          <tr key={r} className="border-b border-border/50 last:border-0">
                            <td className="py-1 capitalize">{r}</td>
                            <td className="py-1 text-right tabular-nums">
                              {formatOdds(odds[r])}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                  <Button
                    disabled={!canAfford || busy !== null}
                    onClick={() => void throwBall(id)}
                    aria-label={`Throw ${BALL_LABELS[id]}`}
                  >
                    {busy === id ? "Throwing…" : "Throw"}
                  </Button>
                </CardContent>
              </Card>
            )
          })}
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">How you earn</h2>
        <Card>
          <CardContent className="p-0">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <th className="px-4 py-3 font-medium">Action</th>
                  <th className="px-4 py-3 font-medium text-right">PokéCoins</th>
                </tr>
              </thead>
              <tbody>
                {EARN_ROWS.map((row) => (
                  <tr key={row.key} className="border-b last:border-0">
                    <td className="px-4 py-2">{row.label}</td>
                    <td className="px-4 py-2 text-right tabular-nums">
                      {row.key === "ko_each"
                        ? `+${EARN[row.key]} each`
                        : `+${EARN[row.key]}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Recent ledger</h2>
        <Card>
          <CardContent className="p-0">
            {history.length === 0 ? (
              <p className="p-4 text-sm text-muted-foreground">
                No ledger entries yet. Complete a league match to start earning.
              </p>
            ) : (
              <ul className="divide-y">
                {history.map((row) => (
                  <li
                    key={`${row.id}-${row.created_at}`}
                    className="flex items-center justify-between gap-3 px-4 py-3 text-sm"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium">
                        {LEDGER_REASON_LABELS[row.reason] ?? row.reason}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {new Date(row.created_at).toLocaleString()}
                      </p>
                    </div>
                    <span
                      className={cn(
                        "tabular-nums font-medium",
                        row.amount > 0 ? "text-emerald-600 dark:text-emerald-400" : "text-destructive"
                      )}
                    >
                      {row.amount > 0 ? "+" : ""}
                      {row.amount}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </section>
    </div>
  )
}
