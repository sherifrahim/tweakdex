import "server-only";
import { fromPostgresError } from "@/lib/api/respond";
import type { ServerSupabase } from "@/lib/supabase/server";

/** Public repository read models. RLS shows active repositories only; download links are never selectable. */

export type PublicRepository = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  homepage_url: string | null;
  source_url: string;
  last_synced_at: string | null;
  app_count: number;
};

export type PublicListing = {
  external_bundle_id: string;
  external_name: string;
  external_version: string | null;
  external_payload: { developer?: string | null; subtitle?: string | null; category?: string | null } | null;
  last_seen_at: string;
  app: { slug: string; name: string; rights_status: "open_source" | "authorized_modified" | "unverified" } | null;
};

export async function listPublicRepositories(supabase: ServerSupabase): Promise<PublicRepository[]> {
  const { data, error } = await supabase
    .from("repositories")
    .select("id, slug, name, description, homepage_url, source_url, last_synced_at, last_sync_stats")
    .eq("status", "active")
    .order("name")
    .limit(200);
  if (error) throw fromPostgresError(error);
  // Clients cannot count listings with an aggregate (column-level grants), so the count comes from the last sync.
  type Raw = Omit<PublicRepository, "app_count"> & { last_sync_stats: { apps?: number } | null };
  return ((data ?? []) as unknown as Raw[]).map(({ last_sync_stats, ...r }) => ({
    ...r,
    app_count: typeof last_sync_stats?.apps === "number" ? last_sync_stats.apps : 0,
  }));
}

export async function getPublicRepository(
  supabase: ServerSupabase,
  slug: string,
): Promise<{ repository: PublicRepository; listings: PublicListing[] } | null> {
  const { data, error } = await supabase
    .from("repositories")
    .select("id, slug, name, description, homepage_url, source_url, last_synced_at, last_sync_stats")
    .eq("slug", slug)
    .eq("status", "active")
    .maybeSingle();
  if (error) throw fromPostgresError(error);
  if (!data) return null;
  const { last_sync_stats: stats, ...repo } = data as Omit<PublicRepository, "app_count"> & {
    last_sync_stats: { listed_at?: string } | null;
  };
  let query = supabase
    .from("repository_apps")
    .select("external_bundle_id, external_name, external_version, external_payload, last_seen_at, app:apps ( slug, name, rights_status )")
    .eq("repository_id", repo.id)
    .order("external_name")
    .limit(2000);
  // Listings the source no longer contains are kept for history but not shown publicly.
  if (stats?.listed_at) query = query.gte("last_seen_at", stats.listed_at);
  const listings = await query;
  if (listings.error) throw fromPostgresError(listings.error);
  const rows = (listings.data ?? []) as unknown as PublicListing[];
  return { repository: { ...repo, app_count: rows.length }, listings: rows };
}
