import { callbackRedirectLocation, loginErrorPath, resolveNextPath } from "@/lib/auth/callback-redirect"
import { syncDiscordRoleToApp } from "@/lib/discord-role-sync"
import { createServerClient } from "@/lib/supabase/server"
import { NextResponse, type NextRequest } from "next/server"

function redirectToPath(request: NextRequest, requestUrl: URL, path: string) {
  const location = callbackRedirectLocation({
    path,
    forwardedHost: request.headers.get("x-forwarded-host"),
    forwardedProto: request.headers.get("x-forwarded-proto"),
    requestOrigin: requestUrl.origin,
  })
  return new NextResponse(null, { status: 307, headers: { Location: location } })
}

function loginError(request: NextRequest, requestUrl: URL, error: string, message?: string) {
  return redirectToPath(request, requestUrl, loginErrorPath(error, message))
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
  const next = resolveNextPath(nextParam, nextCookie)

  if (errorParam) {
    return loginError(request, requestUrl, "oauth_failed", errorDescription || errorParam)
  }

  if (!code) {
    return loginError(request, requestUrl, "no_code")
  }

  const supabase = await createServerClient()
  const { error, data } = await supabase.auth.exchangeCodeForSession(code)

  if (error) {
    return loginError(request, requestUrl, "callback_failed", error.message)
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

  const response = redirectToPath(request, requestUrl, next)
  response.cookies.set("oauth_next", "", { path: "/", maxAge: 0 })
  return response
}
