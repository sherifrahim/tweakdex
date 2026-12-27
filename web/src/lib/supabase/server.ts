import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { supabaseConfig } from "@/lib/env";
import type { Database } from "@/types/database";

export type ServerSupabase = ReturnType<typeof createServerClient<Database>>;

/**
 * Supabase client bound to the visitor's session cookie. Every query runs under Postgres RLS
 * as that visitor. Returns null until the Supabase project is configured.
 */
export async function createSupabaseServerClient(): Promise<ServerSupabase | null> {
  const config = supabaseConfig();
  if (!config) return null;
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
