/**
 * PATCH /api/admin/draft-board/quick-edit
 * Change one live-board Pokémon's points or availability.
 * Season is resolved on the server. Browser updates to draft_pool are not used.
 */

import { NextRequest, NextResponse } from "next/server"
import { getDraftStaffProfile } from "@/lib/admin-draft-auth"
import { applyDraftBoardQuickEdit, parseQuickEditBody } from "@/lib/draft-board-quick-edit"
import { createServiceRoleClient } from "@/lib/supabase/service"

export async function PATCH(request: NextRequest) {
  try {
    const staff = await getDraftStaffProfile()
    if (!staff.ok) {
      const error = staff.status === 401 ? "Sign in to continue." : "This action is for league admins."
      return NextResponse.json({ success: false, error }, { status: staff.status })
    }

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json(
        { success: false, error: "We couldn't read that change. Try again." },
        { status: 400 },
      )
    }

    const parsed = parseQuickEditBody(body)
    if (!parsed.ok) {
      return NextResponse.json({ success: false, error: parsed.error }, { status: parsed.status })
    }

    const supabase = createServiceRoleClient()
    const result = await applyDraftBoardQuickEdit(supabase, parsed.value)
    return NextResponse.json(result.body, { status: result.status })
  } catch (err) {
    console.error("[draft-board/quick-edit]", err)
    return NextResponse.json(
      { success: false, error: "We couldn't save that change. Try again." },
      { status: 500 },
    )
  }
}
