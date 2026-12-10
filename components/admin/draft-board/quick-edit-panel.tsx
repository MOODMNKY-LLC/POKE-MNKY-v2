"use client"

import { useState, useEffect } from "react"
import Link from "next/link"
import { createBrowserClient } from "@/lib/supabase/client"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Edit, Save, Loader2, AlertCircle } from "lucide-react"

type BoardStatus = "available" | "banned" | "unavailable" | "drafted"

type LoadedPokemon = {
  pokemon_name: string
  point_value: number
  status: string
  available: boolean
  original_point_value: number
  original_available: boolean
}

type Feedback = {
  kind: "error" | "info" | "success"
  text: string
}

type PoolSearchRow = {
  pokemon_name: string
  point_value: number
  status: string
}

function isBoardStatus(status: string): status is BoardStatus {
  return status === "available" || status === "banned" || status === "unavailable" || status === "drafted"
}

function statusLabel(status: string): string {
  if (status === "available") return "Available"
  if (status === "banned") return "Banned"
  if (status === "unavailable") return "Unavailable"
  if (status === "drafted") return "Drafted"
  return "Unknown"
}

function statusVariant(status: string): "default" | "secondary" | "destructive" | "outline" {
  if (status === "available") return "default"
  if (status === "banned") return "destructive"
  if (status === "drafted") return "secondary"
  return "outline"
}

function availabilityWord(status: string): string {
  if (isBoardStatus(status)) return status
  return "available"
}

export function QuickEditPanel() {
  const [searchQuery, setSearchQuery] = useState("")
  const [pokemon, setPokemon] = useState<LoadedPokemon | null>(null)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [seasonId, setSeasonId] = useState<string | null>(null)
  const [seasonReady, setSeasonReady] = useState(false)
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const [matchNote, setMatchNote] = useState<string | null>(null)
  const [supabase, setSupabase] = useState<ReturnType<typeof createBrowserClient> | null>(null)

  useEffect(() => {
    if (typeof window === "undefined") return
    setSupabase(createBrowserClient())
  }, [])

  useEffect(() => {
    if (!supabase) return
    let cancelled = false
    supabase
      .from("seasons")
      .select("id")
      .eq("is_current", true)
      .maybeSingle()
      .then(({ data, error }: { data: { id: string } | null; error: { message: string } | null }) => {
        if (cancelled) return
        if (error) {
          setSeasonId(null)
          setFeedback({
            kind: "error",
            text: "We couldn't tell which season is current. Refresh the page and try again.",
          })
        } else {
          setSeasonId(data?.id ?? null)
        }
        setSeasonReady(true)
      })
    return () => {
      cancelled = true
    }
  }, [supabase])

  async function searchPokemon() {
    if (!searchQuery.trim() || !seasonId || !supabase) return

    const trimmed = searchQuery.trim()
    setLoading(true)
    setFeedback(null)
    setMatchNote(null)
    setPokemon(null)
    try {
      const { data, error } = await supabase
        .from("draft_pool")
        .select("pokemon_name, point_value, status")
        .eq("season_id", seasonId)
        .ilike("pokemon_name", `%${trimmed}%`)
        .order("pokemon_name", { ascending: true })
        .limit(20)

      if (error) {
        setFeedback({ kind: "error", text: "We couldn't search the board. Try again." })
        return
      }

      const rows = (data ?? []) as PoolSearchRow[]
      if (rows.length === 0) {
        setFeedback({
          kind: "info",
          text: `No Pokémon named "${trimmed}" is on the live board. Use the Draft Pool Editor for a single edit, or Draft Pool Rules to rebuild the whole pool.`,
        })
        return
      }

      const exact = rows.find((row) => row.pokemon_name.toLowerCase() === trimmed.toLowerCase())
      const row = exact ?? rows[0]
      if (!row) return

      const available = row.status === "available"
      setPokemon({
        pokemon_name: row.pokemon_name,
        point_value: row.point_value,
        status: row.status,
        available,
        original_point_value: row.point_value,
        original_available: available,
      })

      if (!exact && rows.length > 1) {
        setMatchNote(`Several names match. Showing ${row.pokemon_name}. Type the full name if you meant a different one.`)
      }

      if (row.status === "drafted") {
        setFeedback({
          kind: "info",
          text: "This Pokémon has already been drafted, so its points can't be changed here.",
        })
      }
    } catch {
      setFeedback({ kind: "error", text: "We couldn't search the board. Try again." })
    } finally {
      setLoading(false)
    }
  }

  async function saveChanges() {
    if (!pokemon || pokemon.status === "drafted") return

    const body: { pokemon_name: string; point_value?: number; available?: boolean } = {
      pokemon_name: pokemon.pokemon_name,
    }
    if (pokemon.point_value !== pokemon.original_point_value) {
      body.point_value = pokemon.point_value
    }
    if (pokemon.available !== pokemon.original_available) {
      body.available = pokemon.available
    }

    if (body.point_value === undefined && body.available === undefined) {
      setFeedback({
        kind: "info",
        text: "Nothing to save. Change the points or whether this Pokémon can be drafted.",
      })
      return
    }

    setSaving(true)
    setFeedback(null)
    try {
      const response = await fetch("/api/admin/draft-board/quick-edit", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      const data = (await response.json().catch(() => null)) as {
        success?: boolean
        changed?: boolean
        message?: string
        error?: string
        point_value?: number
        status?: string
      } | null

      if (!response.ok || !data?.success) {
        setFeedback({
          kind: "error",
          text: data?.error || "We couldn't save that change. Try again.",
        })
        return
      }

      if (data.changed === true) {
        const point = typeof data.point_value === "number" ? data.point_value : pokemon.point_value
        const status = typeof data.status === "string" ? data.status : pokemon.status
        const word = availabilityWord(status)
        setPokemon({
          pokemon_name: pokemon.pokemon_name,
          point_value: point,
          status,
          available: status === "available",
          original_point_value: point,
          original_available: status === "available",
        })
        setFeedback({
          kind: "success",
          text: data.message || `Saved. ${pokemon.pokemon_name} is now ${point} points and ${word}`,
        })
        return
      }

      setFeedback({
        kind: "info",
        text: data.message || "Nothing was saved.",
      })
    } catch {
      setFeedback({ kind: "error", text: "We couldn't save that change. Try again." })
    } finally {
      setSaving(false)
    }
  }

  const drafted = pokemon?.status === "drafted"

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Edit className="h-5 w-5" />
          Quick Edit
        </CardTitle>
        <CardDescription>Change points or availability for one Pokémon on the live board.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {seasonReady && !seasonId && (
          <Alert>
            <AlertCircle className="h-4 w-4" />
            <AlertDescription className="text-xs">
              No current season is set, so the board can&apos;t be edited yet.
            </AlertDescription>
          </Alert>
        )}

        <div className="space-y-2">
          <Label htmlFor="pokemon-search">Search Pokémon</Label>
          <div className="flex gap-2">
            <Input
              id="pokemon-search"
              placeholder="Enter Pokémon name..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  void searchPokemon()
                }
              }}
              disabled={loading || !seasonId}
            />
            <Button
              onClick={() => {
                void searchPokemon()
              }}
              disabled={loading || !searchQuery.trim() || !seasonId}
              variant="outline"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : "Search"}
            </Button>
          </div>
        </div>

        {feedback && (
          <Alert
            variant={feedback.kind === "error" ? "destructive" : "default"}
            className={feedback.kind === "success" ? "border-green-500/30 bg-green-500/5" : undefined}
          >
            <AlertDescription className="text-xs">{feedback.text}</AlertDescription>
          </Alert>
        )}

        {pokemon && (
          <div className="space-y-4 pt-4 border-t">
            <div className="space-y-2">
              <Label>Pokémon Name</Label>
              <div className="flex items-center gap-2">
                <div className="text-sm font-medium">{pokemon.pokemon_name}</div>
                <Badge variant={statusVariant(pokemon.status)}>{statusLabel(pokemon.status)}</Badge>
              </div>
              {matchNote && <p className="text-xs text-muted-foreground">{matchNote}</p>}
            </div>

            <div className="space-y-2">
              <Label htmlFor="point-value">Point Value (1-20)</Label>
              <Input
                id="point-value"
                type="number"
                min="1"
                max="20"
                value={pokemon.point_value}
                disabled={drafted}
                onChange={(e) => {
                  const value = Number.parseInt(e.target.value, 10)
                  if (Number.isNaN(value) || value < 1 || value > 20) return
                  setPokemon({ ...pokemon, point_value: value })
                }}
              />
            </div>

            <div className="flex items-center space-x-2">
              <input
                type="checkbox"
                id="available"
                checked={pokemon.available}
                disabled={drafted}
                onChange={(e) => {
                  setPokemon({ ...pokemon, available: e.target.checked })
                }}
                className="h-4 w-4 rounded border-gray-300"
              />
              <Label htmlFor="available" className="text-sm font-normal">
                Available for draft
              </Label>
            </div>

            {pokemon.status === "unavailable" && (
              <p className="text-xs text-muted-foreground">
                This Pokémon is unavailable, which is not the same as banned. Check the box and save to make it
                available. Leave it unchecked to keep it unavailable.
              </p>
            )}
            {pokemon.status === "banned" && (
              <p className="text-xs text-muted-foreground">
                This Pokémon is banned. Check the box and save to make it available.
              </p>
            )}

            <Button onClick={() => { void saveChanges() }} disabled={saving || drafted} className="w-full" variant="default">
              {saving ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Saving...
                </>
              ) : (
                <>
                  <Save className="mr-2 h-4 w-4" />
                  Save Changes
                </>
              )}
            </Button>
          </div>
        )}

        <div className="text-xs text-muted-foreground">
          <strong>Note:</strong> Quick Edit changes the live board immediately. For another way to edit one Pokémon,
          use the{" "}
          <Link href="/admin/draft-pool" className="underline font-medium text-foreground">
            Draft Pool Editor
          </Link>
          . To rebuild the whole pool, use{" "}
          <Link href="/admin/draft-pool-rules" className="underline font-medium text-foreground">
            Draft Pool Rules
          </Link>
          . Once a season version is published in the Draft Pool Editor, that published list&apos;s points are used for
          picks.
        </div>
      </CardContent>
    </Card>
  )
}
