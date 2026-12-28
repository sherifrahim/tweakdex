import "server-only";
import { bearerToken } from "@/lib/supabase/bearer";
import { createSupabaseServerClient, getRequestUser, type ServerSupabase } from "@/lib/supabase/server";
import type { UserRole } from "@/types/database";
import { allowedEmailsFromEnv, isEmailAllowed } from "@/lib/access";
import { roleAtLeast } from "@/lib/auth";
import { ApiError } from "./respond";

export type AuthContext = { supabase: ServerSupabase; userId: string; role: UserRole };

/**
 * Every API route starts here. Besides the client, it enforces the private-site wall server-side:
 * only a signed-in account in ALLOWED_EMAILS gets through, whatever the proxy did.
 */
export async function requireSupabase(): Promise<ServerSupabase> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) throw new ApiError("not_configured", "The catalogue database is not connected yet.");
  const user = await getRequestUser(supabase);
  if (!user) throw new ApiError("unauthenticated", "Sign in to continue.");
  if (!isEmailAllowed(user.email, allowedEmailsFromEnv())) {
    throw new ApiError("forbidden", "This account does not have access.");
  }
  return supabase;
}

/** Requires a signed-in user. The role is read from the database, never from the client. */
export async function requireUser(minimum: UserRole = "user"): Promise<AuthContext> {
  const supabase = await requireSupabase();
  const user = await getRequestUser(supabase);
  if (!user) throw new ApiError("unauthenticated", "Sign in to continue.");
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  const role = (profile?.role ?? "user") as UserRole;
  if (!roleAtLeast(role, minimum)) throw new ApiError("forbidden", "You do not have permission to do that.");
  return { supabase, userId: user.id, role };
}

/**
 * CSRF defence for cookie-authenticated writes: the Origin header must match the request host.
 * Bearer-token requests (the companion app) are exempt: the server then ignores cookies, and a
 * cross-site page cannot attach an Authorization header without a CORS preflight, which is never allowed.
 */
export function assertSameOrigin(request: Request): void {
  if (bearerToken(request.headers)) return;
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!origin || !host) throw new ApiError("forbidden", "Cross-site request blocked.");
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    throw new ApiError("forbidden", "Cross-site request blocked.");
  }
  if (originHost !== host) throw new ApiError("forbidden", "Cross-site request blocked.");
}

export async function readJson(request: Request, maxBytes = 16_384): Promise<unknown> {
  const type = request.headers.get("content-type") ?? "";
  if (!type.toLowerCase().startsWith("application/json")) {
    throw new ApiError("validation_failed", "Content-Type must be application/json.");
  }
  const text = await request.text();
  if (text.length > maxBytes) throw new ApiError("validation_failed", "Request body is too large.");
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ApiError("validation_failed", "Request body is not valid JSON.");
  }
}
