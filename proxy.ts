import { updateSession } from "@/lib/supabase/proxy"
import type { NextRequest } from "next/server"

export async function proxy(request: NextRequest) {
  return await updateSession(request)
}

export const config = {
  // Public pages, API routes, and the OAuth callback never start this function.
  matcher: ["/admin", "/admin/:path*", "/dashboard", "/dashboard/:path*"],
}
