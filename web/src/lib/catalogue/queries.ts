import "server-only";
import type { ServerSupabase } from "@/lib/supabase/server";
import { encodeCursor, encodeVersionCursor, type CatalogueQuery } from "@/lib/validation/catalogue";
import type {
  AppRow,
  AppVersionRow,
  ArtifactRow,
  CategoryRow,
  RightsStatus,
  ScanVerdict,
  SearchAppsResult,
  VersionHistoryRow,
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
  /** The newest versions only (DETAIL_VERSION_LIMIT). Older ones come from listVersions with versionsNextCursor. */
  versions: VersionWithArtifacts[];
  versionsNextCursor: string | null;
  repositoryCount: number;
};

/** How many versions the app profile shows before linking to the full, paginated history. */
export const DETAIL_VERSION_LIMIT = 10;

type RawApp = Omit<AppDetail, "categories" | "versions" | "versionsNextCursor" | "repositoryCount"> & {
  app_categories: { categories: Pick<CategoryRow, "slug" | "name"> | null }[];
  repository_apps: { id: string }[];
};

export type RawArtifact = Omit<ArtifactSummary, "scans" | "downloadable"> & {
  app_version_id: string | null;
  security_scans: { engine: string; verdict: ScanVerdict; scanned_at: string | null }[];
};

type AppRights = Pick<AppRow, "rights_status" | "rights_verified_at">;

const ARTIFACT_COLUMNS = `id, app_version_id, sha256, size_bytes, origin, status, rights_status, bundle_id, version, build,
  min_os_version, team_id, signing_identity, is_encrypted, inspected_at,
  security_scans ( engine, verdict, scanned_at )`;

export async function getAppBySlug(supabase: ServerSupabase, slug: string): Promise<AppDetail | null> {
  const { data, error } = await supabase
    .from("apps")
    .select(
      `id, slug, name, subtitle, description, developer_name, bundle_id, homepage_url, source_code_url,
       license_spdx, icon_url, rights_status, rights_verified_at, is_featured, updated_at,
       app_categories ( categories ( slug, name ) ),
       repository_apps ( id )`,
    )
    .eq("slug", slug)
    .eq("moderation_status", "approved")
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const raw = data as unknown as RawApp;
  const page = await listVersions(supabase, raw, { limit: DETAIL_VERSION_LIMIT });
  return toAppDetail(raw, page);
}

export function toAppDetail(raw: RawApp, page: VersionPage): AppDetail {
  const { app_categories, repository_apps, ...app } = raw;
  return {
    ...app,
    categories: app_categories.flatMap((ac) => (ac.categories ? [ac.categories] : [])),
    versions: page.items,
    versionsNextCursor: page.nextCursor,
    repositoryCount: repository_apps.length,
  };
}

export type VersionPage = { items: VersionWithArtifacts[]; nextCursor: string | null };

/** The rights and listing facts of an approved app, or null when the caller cannot see one with that slug. */
export async function getAppRights(supabase: ServerSupabase, slug: string): Promise<(AppRights & { slug: string }) | null> {
  const { data, error } = await supabase
    .from("apps")
    .select("slug, rights_status, rights_verified_at")
    .eq("slug", slug)
    .eq("moderation_status", "approved")
    .maybeSingle();
  if (error) throw error;
  return (data as (AppRights & { slug: string }) | null) ?? null;
}

/**
 * One page of an app's version history, newest first, with each version's artifacts and whether the
 * distribution gate would offer them. Keyset paginated on (released_at or created_at, id).
 */
export async function listVersions(
  supabase: ServerSupabase,
  app: AppRights & { slug: string },
  query: { limit: number; cursor?: { at: string; id: string } },
): Promise<VersionPage> {
  const { data, error } = await supabase.rpc("app_version_history", {
    p_slug: app.slug,
    p_limit: query.limit + 1,
    p_before_at: query.cursor?.at ?? null,
    p_before_id: query.cursor?.id ?? null,
  });
  if (error) throw error;
  const rows = (data ?? []) as VersionHistoryRow[];
  const hasMore = rows.length > query.limit;
  const versions = hasMore ? rows.slice(0, query.limit) : rows;
  let artifacts: RawArtifact[] = [];
  if (versions.length > 0) {
    const result = await supabase.from("artifacts").select(ARTIFACT_COLUMNS).in("app_version_id", versions.map((v) => v.id));
    if (result.error) throw result.error;
    artifacts = (result.data ?? []) as unknown as RawArtifact[];
  }
  const last = versions.at(-1);
  return {
    items: toVersionsWithArtifacts(app, versions, artifacts),
    nextCursor: hasMore && last ? encodeVersionCursor(new Date(last.sort_at).toISOString(), last.id) : null,
  };
}

export function toVersionsWithArtifacts(
  app: AppRights,
  versions: VersionHistoryRow[],
  artifacts: RawArtifact[],
): VersionWithArtifacts[] {
  const appRightsVerified = app.rights_verified_at !== null;
  const byVersion = new Map<string, ArtifactSummary[]>();
  for (const { security_scans, app_version_id, ...artifact } of artifacts) {
    if (!app_version_id) continue;
    const summary: ArtifactSummary = {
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
    };
    byVersion.set(app_version_id, [...(byVersion.get(app_version_id) ?? []), summary]);
  }
  // Keep the database order (newest first). Drop the internal sort key and app id from the public shape.
  return versions.map(({ id, version, build, min_os_version, release_notes, released_at, created_at }) => ({
    id, version, build, min_os_version, release_notes, released_at, created_at,
    artifacts: byVersion.get(id) ?? [],
  }));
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
