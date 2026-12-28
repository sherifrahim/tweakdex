import type { NextRequest } from "next/server";
import { allowedEmailsFromEnv, decideWall, isApiPath, WALL_PATH_HEADER } from "@/lib/access";
import { buildCsp } from "@/lib/csp";
import { publicEnv } from "@/lib/env";
import { bearerToken } from "@/lib/supabase/bearer";
import { bearerSession, refreshSession } from "@/lib/supabase/session";
import { wallResponse } from "@/lib/wall";

export async function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const csp = buildCsp({
    nonce,
    supabaseUrl: publicEnv.NEXT_PUBLIC_SUPABASE_URL,
    mediaOrigin: publicEnv.NEXT_PUBLIC_MEDIA_ORIGIN,
    storageEndpoint: process.env.S3_ENDPOINT_URL || undefined,
    dev: process.env.NODE_ENV === "development",
  });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  // Only the proxy may say which path is being served; the root layout reads this for its own check.
  requestHeaders.delete(WALL_PATH_HEADER);
  requestHeaders.set(WALL_PATH_HEADER, request.nextUrl.pathname);

  // The companion app sends a bearer token to /api; browsers use the session cookie.
  const token = isApiPath(request.nextUrl.pathname) ? bearerToken(request.headers) : null;
  const session = token ? await bearerSession(requestHeaders, token) : await refreshSession(request, requestHeaders);

  // Private-site wall: every page and API route needs an allowlisted, signed-in account.
  const decision = decideWall({ pathname: request.nextUrl.pathname, user: session.user, allowed: allowedEmailsFromEnv() });
  if (decision === "deny") await session.signOut();
  const blocked = wallResponse(request, decision);
  if (blocked) {
    // Carry over cookie changes (a refreshed or cleared session) onto the redirect.
    for (const cookie of session.response().cookies.getAll()) blocked.cookies.set(cookie);
    blocked.headers.set("Content-Security-Policy", csp);
    return blocked;
  }

  const response = session.response();
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  // Everything except build assets, the push service worker and the web app manifest (both hold no
  // data, and browsers fetch them without the session). API routes and prefetches go through the wall.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|robots.txt|sw.js|manifest.webmanifest).*)"],
};
