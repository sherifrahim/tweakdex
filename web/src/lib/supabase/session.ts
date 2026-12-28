import { createServerClient } from "@supabase/ssr";
import { createClient, type User } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { supabaseConfig } from "@/lib/env";
import type { Database } from "@/types/database";

export type RefreshedSession = {
  /** The pass-through response, carrying any refreshed session cookies. */
  response: () => NextResponse;
  user: User | null;
  /** Clears the session cookies on the pass-through response. */
  signOut: () => Promise<void>;
};

/** Refreshes the Supabase session cookie and returns the validated user. Runs in proxy.ts on every request. */
export async function refreshSession(request: NextRequest, requestHeaders: Headers): Promise<RefreshedSession> {
  let response = NextResponse.next({ request: { headers: requestHeaders } });
  const config = supabaseConfig();
  if (!config) return { response: () => response, user: null, signOut: async () => {} };

  const supabase = createServerClient<Database>(config.url, config.anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request: { headers: requestHeaders } });
        for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
      },
    },
  });

  // Validates the JWT with Supabase Auth and refreshes it when expired.
  const { data } = await supabase.auth.getUser();
  return {
    response: () => response,
    user: data.user ?? null,
    signOut: async () => {
      await supabase.auth.signOut({ scope: "local" });
    },
  };
}

/**
 * For API requests from the companion app: validates the bearer token with Supabase Auth.
 * Cookies are not read or changed, so the wall decision rests on the token alone.
 */
export async function bearerSession(requestHeaders: Headers, token: string): Promise<RefreshedSession> {
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  const config = supabaseConfig();
  if (!config) return { response: () => response, user: null, signOut: async () => {} };
  const supabase = createClient<Database>(config.url, config.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data } = await supabase.auth.getUser(token);
  return { response: () => response, user: data.user ?? null, signOut: async () => {} };
}
