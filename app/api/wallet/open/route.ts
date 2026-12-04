import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { createServerClient } from "@/lib/supabase/server"
import { isTrainerWalletEnabled } from "@/lib/wallet/config"

export const dynamic = "force-dynamic"

const openSchema = z.object({
  ball: z.enum(["poke", "great", "ultra", "master"]),
  request_id: z.string().uuid(),
})

function rpcErrorCode(message: string | undefined): string | null {
  if (!message) return null
  const lower = message.toLowerCase()
  if (lower.includes("no_coach")) return "no_coach"
  if (lower.includes("insufficient_funds")) return "insufficient_funds"
  if (lower.includes("pool_empty")) return "pool_empty"
  return null
}

export async function POST(request: NextRequest) {
  try {
    if (!isTrainerWalletEnabled()) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }

    const supabase = await createServerClient()
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
    }

    const parsed = openSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid body", details: parsed.error.flatten() },
        { status: 400 }
      )
    }

    const { ball, request_id } = parsed.data

    const { data, error } = await supabase.rpc("wallet_open_ball", {
      p_ball: ball,
      p_request_id: request_id,
    })

    if (error) {
      const code = rpcErrorCode(error.message)
      if (code === "no_coach") {
        return NextResponse.json({ error: "no_coach" }, { status: 403 })
      }
      if (code === "insufficient_funds") {
        return NextResponse.json({ error: "insufficient_funds" }, { status: 402 })
      }
      if (code === "pool_empty") {
        return NextResponse.json({ error: "pool_empty" }, { status: 409 })
      }
      console.error("[api/wallet/open] rpc error:", error.message)
      return NextResponse.json(
        { error: "Open failed", details: error.message },
        { status: 500 }
      )
    }

    const row = Array.isArray(data) ? data[0] : data
    if (!row) {
      return NextResponse.json({ error: "Empty catch result" }, { status: 500 })
    }

    return NextResponse.json({
      catch_id: row.catch_id,
      species_id: row.species_id,
      name: row.name,
      rarity: row.rarity,
      is_shiny: row.is_shiny,
      ball: row.ball,
      balance: row.balance,
    })
  } catch (err) {
    console.error("[api/wallet/open]", err)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
