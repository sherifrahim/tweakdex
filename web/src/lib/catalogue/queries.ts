import "server-only";
import type { ServerSupabase } from "@/lib/supabase/server";
import { encodeCursor, type CatalogueQuery } from "@/lib/validation/catalogue";
import type {
  AppRow,
  AppVersionRow,
  ArtifactRow,
  CategoryRow,
  RightsStatus,
  ScanVerdict,
  SearchAppsResult,
} from "@/types/database";
import { canOfferDownload } from "@/lib/rights";

export type AppSummary = SearchAppsResult;

export type CataloguePage = { items: AppSummary[]; nextCursor: string | null };

export async function searchApps(supabase: ServerSupabase, query: CatalogueQuery): Promise<CataloguePage> {
  const { data, error } = await supabase.rpc("search_apps", {
    p_query: query.q ?? null,
    p_category: query.category ?? null,
    p_rights: query.rights ?? null,
    // Fetch one extra row to learn whether another page exists.
    p_limit: Math.min(query.limit + 1, 50),
    p_offset_rank: query.cursor?.rank ?? null,
    p_offset_id: query.cursor?.id ?? null,
  });
  if (error) throw error;
  const rows = (data ?? []) as SearchAppsResult[];
  const hasMore = rows.length > query.limit;
  const items = hasMore ? rows.slice(0, query.limit) : rows;
  const last = items.at(-1);
  return { items, nextCursor: hasMore && last ? encodeCursor(last.rank, last.id) : null };
}

export async function listCategories(supabase: ServerSupabase): Promise<CategoryRow[]> {
  const { data, error } = await supabase
    .from("categories")
    .select("id, slug, name, description, sort_order")
    .order("sort_order")
    .order("name");
  if (error) throw error;
  return (data ?? []) as CategoryRow[];
}

export async function featuredApps(supabase: ServerSupabase, limit = 6): Promise<AppSummary[]> {
  const { data, error } = await supabase
    .from("apps")
    .select("id, slug, name, subtitle, developer_name, icon_url, rights_status, is_featured, updated_at")
    .eq("moderation_status", "approved")
    .eq("is_featured", true)
    .order("updated_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return ((data ?? []) as Omit<AppSummary, "rank">[]).map((row) => ({ ...row, rank: 0 }));
}

export async function recentApps(supabase: ServerSupabase, limit = 12): Promise<AppSummary[]> {
  const { data, error } = await supabase
    .from("apps")
    .select("id, slug, name, subtitle, developer_name, icon_url, rights_status, is_featured, updated_at")
    .eq("moderation_status", "approved")
    .order("updated_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return ((data ?? []) as Omit<AppSummary, "rank">[]).map((row) => ({ ...row, rank: 0 }));
}

export type ArtifactSummary = Pick<
  ArtifactRow,
  "id" | "sha256" | "size_bytes" | "origin" | "status" | "rights_status" | "bundle_id" | "version" | "build" |
  "min_os_version" | "team_id" | "signing_identity" | "is_encrypted" | "inspected_at"
> & { scans: { engine: string; verdict: ScanVerdict; scanned_at: string | null }[]; downloadable: boolean };

export type VersionWithArtifacts = Pick<
  AppVersionRow,
  "id" | "version" | "build" | "min_os_version" | "release_notes" | "released_at" | "created_at"
> & { artifacts: ArtifactSummary[] };

export type AppDetail = Pick<
  AppRow,
  "id" | "slug" | "name" | "subtitle" | "description" | "developer_name" | "bundle_id" | "homepage_url" |
  "source_code_url" | "license_spdx" | "icon_url" | "rights_status" | "rights_verified_at" | "is_featured" |
  "updated_at"
> & {
  categories: Pick<CategoryRow, "slug" | "name">[];
  versions: VersionWithArtifacts[];
  repositoryCount: number;
};

type RawDetail = Omit<AppDetail, "categories" | "versions" | "repositoryCount"> & {
  app_categories: { categories: Pick<CategoryRow, "slug" | "name"> | null }[];
  app_versions: (Omit<VersionWithArtifacts, "artifacts"> & {
    artifacts: (Omit<ArtifactSummary, "scans" | "downloadable"> & {
      security_scans: { engine: string; verdict: ScanVerdict; scanned_at: string | null }[];
    })[];
  })[];
  repository_apps: { id: string }[];
};

export async function getAppBySlug(supabase: ServerSupabase, slug: string): Promise<AppDetail | null> {
  const { data, error } = await supabase
    .from("apps")
    .select(
      `id, slug, name, subtitle, description, developer_name, bundle_id, homepage_url, source_code_url,
       license_spdx, icon_url, rights_status, rights_verified_at, is_featured, updated_at,
       app_categories ( categories ( slug, name ) ),
       app_versions ( id, version, build, min_os_version, release_notes, released_at, created_at,
         artifacts ( id, sha256, size_bytes, origin, status, rights_status, bundle_id, version, build,
           min_os_version, team_id, signing_identity, is_encrypted, inspected_at,
           security_scans ( engine, verdict, scanned_at ) ) ),
       repository_apps ( id )`,
    )
    .eq("slug", slug)
    .eq("moderation_status", "approved")
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return toAppDetail(data as unknown as RawDetail);
}

export function toAppDetail(raw: RawDetail): AppDetail {
  const { app_categories, app_versions, repository_apps, ...app } = raw;
  const appRightsVerified = app.rights_verified_at !== null;
  const versions = [...app_versions]
    .sort((a, b) => (b.released_at ?? b.created_at).localeCompare(a.released_at ?? a.created_at))
    .map(({ artifacts, ...version }) => ({
      ...version,
      artifacts: artifacts.map(({ security_scans, ...artifact }) => ({
        ...artifact,
        scans: security_scans,
        downloadable: canOfferDownload({
          appRights: app.rights_status as RightsStatus,
          appRightsVerified,
          artifactRights: artifact.rights_status,
          artifactStatus: artifact.status,
          isEncrypted: artifact.is_encrypted,
          scanVerdicts: security_scans.map((s) => s.verdict),
        }),
      })),
    }));
  return {
    ...app,
    categories: app_categories.flatMap((ac) => (ac.categories ? [ac.categories] : [])),
    versions,
    repositoryCount: repository_apps.length,
  };
}

export async function listFavorites(supabase: ServerSupabase, userId: string): Promise<AppSummary[]> {
  const { data, error } = await supabase
    .from("favorites")
    .select("created_at, apps ( id, slug, name, subtitle, developer_name, icon_url, rights_status, is_featured, updated_at )")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw error;
  type Raw = { apps: Omit<AppSummary, "rank"> | null };
  return ((data ?? []) as unknown as Raw[]).flatMap((row) => (row.apps ? [{ ...row.apps, rank: 0 }] : []));
}
