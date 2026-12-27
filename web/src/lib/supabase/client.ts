"use client";

import { createBrowserClient } from "@supabase/ssr";
import { supabaseConfig } from "@/lib/env";
import type { Database } from "@/types/database";

export function createSupabaseBrowserClient() {
  const config = supabaseConfig();
  if (!config) return null;
  return createBrowserClient<Database>(config.url, config.anonKey);
}
