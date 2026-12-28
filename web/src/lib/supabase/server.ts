import "server-only";
import { createServerClient } from "@supabase/ssr";
import { createClient, type User } from "@supabase/supabase-js";
import { cookies, headers } from "next/headers";
import { supabaseConfig } from "@/lib/env";
import type { Database } from "@/types/database";
import { bearerToken } from "./bearer";

export type ServerSupabase = ReturnType<typeof createServerClient<Database>>;

/** Clients created from a bearer token, and that token, so getRequestUser can validate it. */
const bearerClients = new WeakMap<object, string>();

/**
 * Supabase client bound to the caller. Every query runs under Postgres RLS as that caller.
 * Companion-app requests carry `Authorization: Bearer <token>`: the client then sends that token and
 * ignores cookies. Browser requests use the session cookie. Returns null until Supabase is configured.
 */
export async function createSupabaseServerClient(): Promise<ServerSupabase | null> {
  const config = supabaseConfig();
  if (!config) return null;
  const token = bearerToken(await headers());
  if (token) {
    const client = createClient<Database>(config.url, config.anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    }) as unknown as ServerSupabase;
    bearerClients.set(client, token);
    return client;
  }
  const cookieStore = await cookies();
  return createServerClient<Database>(config.url, config.anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) cookieStore.set(name, value, options);
        } catch {
          // Called from a Server Component, where cookies are read-only. proxy.ts refreshes them.
        }
      },
    },
  });
}

/** The caller's user, validated with Supabase Auth (bearer token or session cookie), or null. */
export async function getRequestUser(supabase: ServerSupabase): Promise<User | null> {
  const token = bearerClients.get(supabase);
  const { data } = token ? await supabase.auth.getUser(token) : await supabase.auth.getUser();
  return data.user ?? null;
}

/** True when the request is authenticated by a bearer token rather than a cookie. */
export function isBearerClient(supabase: ServerSupabase): boolean {
  return bearerClients.has(supabase);
}
