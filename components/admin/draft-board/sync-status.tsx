"use client"

import { useState, useEffect, useCallback, useRef } from "react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { useToast } from "@/hooks/use-toast"
import { RefreshCw, CheckCircle2, XCircle, Loader2 } from "lucide-react"
import Link from "next/link"
import { usePullSyncState } from "./use-pull-sync-enabled"

interface SyncJob {
  job_id: string
  job_type: string
  status: string
  triggered_by: string
  started_at: string
  created_at?: string // Legacy support
  completed_at: string | null
  pokemon_synced: number | null
  pokemon_failed: number | null
  error_log: any | null
}

function formatSyncTimestamp(startedAt: string, createdAt?: string): string {
  const value = startedAt || createdAt
  return value ? new Date(value).toLocaleString() : "Unknown"
}

function isNoCurrentSeasonError(errorLog: SyncJob["error_log"]): boolean {
  if (!errorLog || typeof errorLog !== "object") return false
  const msg = (errorLog.error ?? "").toString().toLowerCase()
  return msg.includes("current season") || msg.includes("is_current")
}

/** Extract human-readable error message from error_log (various shapes from different sync sources) */
function getErrorMessage(errorLog: SyncJob["error_log"]): string | null {
  if (!errorLog || typeof errorLog !== "object") return null
  const err = errorLog.error ?? errorLog.global_error ?? errorLog.message
  if (err && typeof err === "string" && err.trim()) return err.trim()
  const details = errorLog.details
  if (Array.isArray(details) && details.length > 0) {
    const first = details[0]
    const msg = typeof first === "string" ? first : first?.error ?? first?.message
    if (msg) return String(msg)
  }
  return null
}

/** Whether we should show the error alert (only for failed jobs) */
function shouldShowErrorAlert(job: SyncJob): boolean {
  return job.status === "failed"
}

export function SyncStatus() {
  const [syncJobs, setSyncJobs] = useState<SyncJob[]>([])
  const [loading, setLoading] = useState(true)
  const [syncing, setSyncing] = useState(false)
  const syncJobsRef = useRef<SyncJob[]>([])
  const { toast } = useToast()
  const { enabled: pullSyncEnabled, known: pullSyncKnown } = usePullSyncState()
  const pullSyncOff = pullSyncKnown && !pullSyncEnabled

  syncJobsRef.current = syncJobs

  const loadSyncJobs = useCallback(async () => {
    try {
      // sync_jobs is not readable from the browser; the status route reads it server-side
      // and omits actor_user_id / request_ip / notion_event_id.
      const response = await fetch("/api/sync/notion/status?limit=50", { cache: "no-store" })
      const body = (await response.json()) as { jobs?: SyncJob[]; error?: string }
      if (!response.ok) {
        throw new Error(body.error || "Failed to load sync status")
      }

      // Filter to only draft_board syncs (check config.scope array)
      const draftBoardJobs = (body.jobs || []).filter((job: any) => {
        if (!["notion_webhook", "manual"].includes(job.triggered_by)) return false
        const config = job.config || {}
        const scope = config.scope || []
        return Array.isArray(scope) && scope.includes("draft_board")
      })

      setSyncJobs(draftBoardJobs.slice(0, 10))
    } catch (error: any) {
      console.error("Error loading sync jobs:", {
        message: error?.message || "Unknown error",
        details: error?.details || error,
        hint: error?.hint,
        code: error?.code,
      })
      toast({
        title: "Error",
        description: error?.message || "Failed to load sync status",
        variant: "destructive",
      })
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => {
    loadSyncJobs()
    const interval = setInterval(() => {
      if (syncJobsRef.current.some((job) => job.status === "running")) {
        loadSyncJobs()
      }
    }, 5000)
    return () => clearInterval(interval)
  }, [loadSyncJobs])

  async function triggerSync(incremental = true) {
    setSyncing(true)
    try {
      const response = await fetch("/api/admin/trigger-notion-sync", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          scope: ["draft_board"],
          incremental,
        }),
      })

      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error || "Failed to trigger sync")
      }

      toast({
        title: "Sync Started",
        description: incremental
          ? `Incremental sync job ${data.job_id} started`
          : `Full sync job ${data.job_id} started (removes Pokémon unchecked in Notion)`,
      })

      setTimeout(() => {
        loadSyncJobs()
      }, 1000)
    } catch (error: any) {
      toast({
        title: "Error",
        description: error.message || "Failed to trigger sync",
        variant: "destructive",
      })
    } finally {
      setSyncing(false)
    }
  }

  const latestJob = syncJobs[0]
  const STALE_THRESHOLD_MINUTES = 10
  const isStale =
    latestJob?.status === "running" &&
    latestJob.started_at &&
    (Date.now() - new Date(latestJob.started_at).getTime()) / (1000 * 60) > STALE_THRESHOLD_MINUTES
  const isRunning = latestJob?.status === "running" && !isStale

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <RefreshCw className="h-5 w-5" />
          Sync Status
        </CardTitle>
        <CardDescription>
          {pullSyncOff
            ? "Notion changes are not copied onto the draft."
            : "The Notion page does not change the draft unless sync is turned on."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {loading ? (
          <div className="flex items-center justify-center py-4">
            <Loader2 className="h-4 w-4 animate-spin" />
          </div>
        ) : (
          <>
            {/* Current Status */}
            {latestJob && (
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <span className="text-sm font-medium">
                    {pullSyncOff ? "Last Notion sync (from before it was turned off)" : "Last Sync"}
                  </span>
                  <Badge
                    variant={
                      isStale
                        ? "destructive"
                        : latestJob.status === "completed"
                          ? "default"
                          : latestJob.status === "failed"
                            ? "destructive"
                            : "secondary"
                    }
                  >
                    {latestJob.status === "completed" && !isStale && (
                      <CheckCircle2 className="mr-1 h-3 w-3" />
                    )}
                    {latestJob.status === "failed" && (
                      <XCircle className="mr-1 h-3 w-3" />
                    )}
                    {latestJob.status === "running" && !isStale && (
                      <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                    )}
                    {isStale ? "stuck" : latestJob.status}
                  </Badge>
                </div>
                {isStale && (
                  <p className="text-xs text-amber-600 dark:text-amber-500">
                    Sync appears stuck (running for {Math.round((Date.now() - new Date(latestJob.started_at).getTime()) / 60000)} min). You can trigger a new sync.
                  </p>
                )}
                <div className="text-xs text-muted-foreground">
                  {formatSyncTimestamp(latestJob.started_at, latestJob.created_at)}
                  {latestJob.completed_at && (
                    <> • Completed: {new Date(latestJob.completed_at).toLocaleString()}</>
                  )}
                  {latestJob.triggered_by && (
                    <> • Triggered by: {latestJob.triggered_by}</>
                  )}
                </div>
                {latestJob.pokemon_synced !== null && latestJob.status !== "running" && (
                  <div className="text-xs text-muted-foreground">
                    Synced: {latestJob.pokemon_synced} Pokémon
                    {latestJob.pokemon_failed !== null && latestJob.pokemon_failed > 0 && (
                      <> • Failed: {latestJob.pokemon_failed}</>
                    )}
                  </div>
                )}
                {isRunning && pullSyncEnabled && (
                  <Alert className="border-primary/50 bg-primary/5">
                    <AlertDescription className="text-xs">
                      Sync in progress. Changes from Notion are being applied to the draft pool.
                    </AlertDescription>
                  </Alert>
                )}
                {pullSyncEnabled && latestJob.status === "completed" && (
                  <Alert className="border-green-500/30 bg-green-500/5">
                    <AlertDescription className="text-xs flex items-center gap-2">
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-green-600" />
                      Sync completed successfully
                      {latestJob.pokemon_synced != null && (
                        <> — {latestJob.pokemon_synced} Pokémon synced</>
                      )}
                    </AlertDescription>
                  </Alert>
                )}
                {shouldShowErrorAlert(latestJob) && (
                  <Alert variant="destructive">
                    <AlertDescription className="text-xs space-y-2">
                      <span className="block">
                        {getErrorMessage(latestJob.error_log) ?? "Sync failed"}
                      </span>
                      {isNoCurrentSeasonError(latestJob.error_log) && (
                        <span className="block mt-2">
                          Set a current season in{" "}
                          <Link
                            href="/admin/league"
                            className="underline font-medium text-primary-foreground hover:no-underline"
                          >
                            Admin → League
                          </Link>
                          {" "}(one row in <code className="text-[10px] bg-muted px-1 rounded">seasons</code> must have <code className="text-[10px] bg-muted px-1 rounded">is_current = true</code>).
                        </span>
                      )}
                      {(latestJob.pokemon_synced ?? 0) > 0 &&
                        (latestJob.pokemon_failed ?? 0) === 0 && (
                          <span className="block mt-2 text-muted-foreground">
                            Data was synced successfully; the job was marked failed due to a non-blocking issue. Trigger sync again to get a clean run.
                          </span>
                        )}
                    </AlertDescription>
                  </Alert>
                )}
              </div>
            )}

            {/* Sync Buttons: fail closed, only shown once the server confirms pull sync is on */}
            {pullSyncOff ? (
              <p className="text-xs text-muted-foreground">
                Notion → app sync is off by design
              </p>
            ) : pullSyncEnabled ? (
            <div className="flex flex-col gap-2">
              <div className="flex gap-2">
                <Button
                  onClick={() => triggerSync(true)}
                  disabled={syncing || isRunning}
                  className="flex-1"
                  variant="outline"
                >
                  {syncing || isRunning ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Syncing...
                    </>
                  ) : (
                    <>
                      <RefreshCw className="mr-2 h-4 w-4" />
                      Incremental Sync
                    </>
                  )}
                </Button>
                <Button
                  onClick={() => triggerSync(false)}
                  disabled={syncing || isRunning}
                  className="flex-1"
                  variant="secondary"
                  title="Full sync: removes Pokémon unchecked in Notion from draft pool"
                >
                  Full Sync
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                Incremental: quick updates. Full: also removes Pokémon unchecked in Notion.
              </p>
            </div>
            ) : null}

            {/* Recent Jobs */}
            {syncJobs.length > 1 && (
              <div className="space-y-2">
                <div className="text-xs font-medium text-muted-foreground">
                  Recent Sync Jobs
                </div>
                <div className="space-y-1">
                  {syncJobs.slice(1, 6).map((job) => (
                    <div
                      key={job.job_id}
                      className="flex items-center justify-between text-xs"
                    >
                      <span className="text-muted-foreground">
                        {formatSyncTimestamp(job.started_at, job.created_at)}
                      </span>
                      <Badge variant={job.status === "completed" ? "outline" : "destructive"}>
                        {job.status}
                      </Badge>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  )
}
