import { NextResponse } from "next/server"
import { createServerClient } from "@/lib/supabase/server"
import { getCoachBalance } from "@/lib/wallet/balance"
import { isTrainerWalletEnabled } from "@/lib/wallet/config"

export const dynamic = "force-dynamic"

export async function GET() {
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

    const { data: coach } = await supabase
      .from("coaches")
      .select("id")
      .eq("user_id", user.id)
      .maybeSingle()

    if (!coach?.id) {
      return NextResponse.json({
        linked: false,
        balance: 0,
        master_balls: 0,
        ledger: [],
      })
    }

    const [{ data: ledgerRows, error: ledgerError }, { data: inventory }] =
      await Promise.all([
        supabase
          .from("wallet_ledger")
          .select("id, amount, reason, source_type, source_id, metadata, created_at")
          .eq("coach_id", coach.id)
          .order("created_at", { ascending: false })
          .limit(50),
        supabase
          .from("wallet_inventory")
          .select("quantity")
          .eq("coach_id", coach.id)
          .eq("item", "master_ball")
          .maybeSingle(),
      ])

    if (ledgerError) {
      return NextResponse.json(
        { error: "Failed to load ledger", details: ledgerError.message },
        { status: 500 }
      )
    }

    let balance: number
    try {
      balance = await getCoachBalance(coach.id)
    } catch (err) {
      const message = err instanceof Error ? err.message : "balance_failed"
      return NextResponse.json(
        { error: "Failed to sum balance", details: message },
        { status: 500 }
      )
    }

    return NextResponse.json({
      linked: true,
      coach_id: coach.id,
      balance,
      master_balls: inventory?.quantity ?? 0,
      ledger: ledgerRows ?? [],
    })
  } catch (err) {
    console.error("[api/wallet/me]", err)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
