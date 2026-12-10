import { createServerClient } from "@/lib/supabase/server"
import { NextResponse, type NextRequest } from "next/server"
import { syncDiscordRoleToApp } from "@/lib/discord-role-sync"

function redirectToPath(path: string) {
  // A relative Location keeps the browser on the public origin behind a proxy.
  return new NextResponse(null, { status: 307, headers: { Location: path } })
}

function loginError(error: string, message?: string) {
  const params = new URLSearchParams({ error })
  if (message) params.set("message", message)
  return redirectToPath(`/auth/login?${params}`)
}

/**
 * OAuth callback route handler (Server-side)
 * Exchanges PKCE code for session. Discord role sync runs in background.
 */
export async function GET(request: NextRequest) {
  const requestUrl = new URL(request.url)
  const code = requestUrl.searchParams.get("code")
  const errorParam = requestUrl.searchParams.get("error")
  const errorDescription = requestUrl.searchParams.get("error_description")
  const nextParam = requestUrl.searchParams.get("next")
  const nextCookie = request.cookies.get("oauth_next")?.value
  let decodedCookie: string | undefined
  try {
    if (nextCookie) decodedCookie = decodeURIComponent(nextCookie)
  } catch {
    // Ignore malformed cookies and use the normal fallback.
  }
  const nextCandidate = nextParam || decodedCookie || "/dashboard"
  const next =
    nextCandidate.startsWith("/") &&
    !nextCandidate.startsWith("//") &&
    !nextCandidate.includes("\\") &&
    !/[\t\r\n]/.test(nextCandidate)
      ? nextCandidate
      : "/dashboard"

  if (errorParam) {
    return loginError("oauth_failed", errorDescription || errorParam)
  }

  if (!code) {
    return loginError("no_code")
  }

  const supabase = await createServerClient()
  const { error, data } = await supabase.auth.exchangeCodeForSession(code)

  if (error) {
    return loginError("callback_failed", error.message)
  }

  if (data.user?.app_metadata?.provider === "discord" && data.user.id) {
    await new Promise((resolve) => setTimeout(resolve, 500))

    try {
      const { data: profile } = await supabase
        .from("profiles")
        .select("discord_id")
        .eq("id", data.user.id)
        .single()

      const discordId =
        profile?.discord_id ||
        data.user.user_metadata?.provider_id ||
        data.user.user_metadata?.sub ||
        data.user.app_metadata?.provider_id

      if (discordId) {
        syncDiscordRoleToApp(discordId, data.user.id).catch((err) => {
          console.error("[OAuth Callback] Role sync failed:", err)
        })
      }
    } catch (err) {
      console.error("[OAuth Callback] Auto-sync setup error:", err)
    }
  }

  const response = redirectToPath(next.replace(/[^\x21-\x7e]/gu, (character) => encodeURIComponent(character)))
  response.cookies.set("oauth_next", "", { path: "/", maxAge: 0 })
  return response
}
