import "server-only";
import { createClient } from "@supabase/supabase-js";
import { supabaseConfig } from "@/lib/env";
import { serverEnv } from "@/lib/env.server";
import type { Database } from "@/types/database";

/**
 * Service-role client. Bypasses RLS. Use only after the caller has been authorized in code,
 * for operations that must not run as the visitor (presigned URLs, job enqueueing on behalf
 * of the system). Never import this from a client component.
 */
export function createSupabaseAdminClient() {
  const config = supabaseConfig();
  const key = serverEnv().SUPABASE_SERVICE_ROLE_KEY;
  if (!config || !key) return null;
  return createClient<Database>(config.url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
