import { createServiceRoleClient } from "@/lib/supabase/service"

/**
 * Full PokéCoin balance via SQL aggregate (service role).
 * Avoids PostgREST max_rows truncation on ledger selects.
 * Caller must already have verified the coach belongs to the signed-in user.
 */
export async function getCoachBalance(coachId: string): Promise<number> {
  const admin = createServiceRoleClient()
  const { data, error } = await admin.rpc("wallet_balance", {
    p_coach_id: coachId,
  })
  if (error) {
    throw new Error(error.message)
  }
  return typeof data === "number" ? data : Number(data ?? 0)
}
