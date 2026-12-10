import Link from "next/link"
import { redirect } from "next/navigation"
import { getDraftStaffProfile } from "@/lib/admin-draft-auth"
import { NotionIntegrationPanel } from "@/components/admin/draft-board/notion-integration-panel"
import { SyncStatus } from "@/components/admin/draft-board/sync-status"
import { DraftBoardAnalysisCard } from "@/components/admin/draft-board/draft-board-analysis-card"
import { AnalyticsDashboard } from "@/components/admin/draft-board/analytics-dashboard"
import { QuickEditPanel } from "@/components/admin/draft-board/quick-edit-panel"
import { WebhookStatus } from "@/components/admin/draft-board/webhook-status"
import { N8nStatus } from "@/components/admin/draft-board/n8n-status"
import { RealtimeStatus } from "@/components/admin/draft-board/realtime-status"

export default async function DraftBoardManagementPage() {
  const staff = await getDraftStaffProfile()

  if (!staff.ok) {
    if (staff.status === 401) {
      redirect("/auth/login")
    }

    return (
      <div className="container mx-auto p-6">
        <h1 className="text-3xl font-bold tracking-tight">Draft Board Management</h1>
        <p className="text-muted-foreground mt-2">This page is for league admins.</p>
      </div>
    )
  }

  return (
    <div className="container mx-auto p-6 space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Draft Board Management</h1>
        <p className="text-muted-foreground mt-2">Check the live board and change one Pokémon when you need to.</p>
      </div>

      <div className="rounded-lg border bg-muted/50 p-4 text-sm">
        <h2 className="font-semibold mb-2">How the live board is set up</h2>
        <ol className="list-decimal list-inside space-y-1.5 text-muted-foreground">
          <li>
            <Link href="/admin/draft-pool" className="font-medium text-foreground underline">
              Draft Pool Editor
            </Link>{" "}
            — change one Pokémon.
          </li>
          <li>
            <Link href="/admin/draft-pool-rules" className="font-medium text-foreground underline">
              Draft Pool Rules
            </Link>{" "}
            — rebuild the whole pool.
          </li>
          <li>
            <Link href="/admin/draft/sessions" className="font-medium text-foreground underline">
              Create a draft session
            </Link>{" "}
            — open the draft when the pool is ready.
          </li>
          <li>
            <Link href="/dashboard/draft/board" className="font-medium text-foreground underline">
              Coaches draft
            </Link>{" "}
            — coaches pick from the live board.
          </li>
        </ol>
        <p className="mt-2 text-muted-foreground">Notion is read-only. Changes there do not update the draft.</p>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-6">
          <NotionIntegrationPanel />
          <SyncStatus />
          <DraftBoardAnalysisCard />
          <WebhookStatus />
        </div>

        <div className="space-y-6">
          <AnalyticsDashboard />
          <QuickEditPanel />
          <N8nStatus />
          <RealtimeStatus />
        </div>
      </div>
    </div>
  )
}
