import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { createServerClient } from "@/lib/supabase/server"
import { createServiceRoleClient } from "@/lib/supabase/service"
import { hasAnyRole, UserRole } from "@/lib/rbac"
import { isWalletPayoutsEnabled } from "@/lib/wallet/config"
import { awardMatch } from "@/lib/wallet/payouts"

export const dynamic = "force-dynamic"

const bodySchema = z.object({
  season_id: z.string().uuid(),
})

export async function POST(request: NextRequest) {
  try {
    if (!isWalletPayoutsEnabled()) {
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

    const allowed = await hasAnyRole(supabase, user.id, [
      UserRole.ADMIN,
      UserRole.COMMISSIONER,
    ])
    if (!allowed) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 })
    }

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
    }

    const parsed = bodySchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid body", details: parsed.error.flatten() },
        { status: 400 }
      )
    }

    const { season_id } = parsed.data
    const admin = createServiceRoleClient()

    const { data: matches, error } = await admin
      .from("matches")
      .select("id")
      .eq("season_id", season_id)
      .eq("status", "completed")
      .order("week", { ascending: true })

    if (error) {
      return NextResponse.json(
        { error: "Failed to load matches", details: error.message },
        { status: 500 }
      )
    }

    let awarded = 0
    let inserted = 0
    let failed = 0
    const errors: { match_id: string; error: string }[] = []

    for (const row of matches ?? []) {
      const result = await awardMatch(row.id)
      if (!result.ok) {
        failed += 1
        errors.push({ match_id: row.id, error: result.error ?? "unknown" })
        continue
      }
      awarded += 1
      inserted += result.inserted ?? 0
    }

    return NextResponse.json({
      season_id,
      matches: (matches ?? []).length,
      awarded,
      inserted,
      failed,
      errors: errors.slice(0, 20),
    })
  } catch (err) {
    console.error("[api/wallet/award-season]", err)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
