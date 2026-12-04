import { redirect } from "next/navigation"
import { createServerClient } from "@/lib/supabase/server"
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import {
  TrainerWalletClient,
  type LedgerRow,
} from "@/components/wallet/trainer-wallet-client"
import { isTrainerWalletEnabled } from "@/lib/wallet/config"

export const dynamic = "force-dynamic"

export default async function TrainerWalletPage() {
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
            <CardTitle>Trainer Wallet</CardTitle>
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
    return <TrainerWalletClient linked={false} balance={0} masterBalls={0} ledger={[]} />
  }

  const [{ data: amounts }, { data: ledgerRows }, { data: inventory }] = await Promise.all([
    supabase.from("wallet_ledger").select("amount").eq("coach_id", coach.id),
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

  const balance = (amounts ?? []).reduce((sum, row) => sum + (row.amount ?? 0), 0)
  const ledger = (ledgerRows ?? []) as LedgerRow[]

  return (
    <TrainerWalletClient
      linked
      balance={balance}
      masterBalls={inventory?.quantity ?? 0}
      ledger={ledger}
    />
  )
}
