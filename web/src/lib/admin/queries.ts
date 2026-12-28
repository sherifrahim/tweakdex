import "server-only";
import { fromPostgresError } from "@/lib/api/respond";
import type { ServerSupabase } from "@/lib/supabase/server";
import type {
  AppRow,
  ArtifactRow,
  AuditLogRow,
  IngestionJobRow,
  ProfileRow,
  QueueCounts,
  ReportRow,
  RepositoryAppRow,
  RepositoryRow,
  SubmissionRow,
  SubmissionStatus,
  UserRole,
} from "@/types/database";

/** Read models for the staff area. Everything runs under RLS as the signed-in staff member. */

type PgError = { code?: string; hint?: string | null; message?: string } | null;
function check(error: PgError): void {
  if (error) throw fromPostgresError(error);
}

export type PersonRef = Pick<ProfileRow, "id" | "username" | "display_name"> | null;

export function personLabel(person: PersonRef): string {
  if (!person) return "Unknown";
  return person.display_name ?? (person.username ? `@${person.username}` : person.id.slice(0, 8));
}

export async function queueCounts(supabase: ServerSupabase): Promise<QueueCounts> {
  const { data, error } = await supabase.rpc("admin_queue_counts");
  check(error);
  return data as QueueCounts;
}

export type SubmissionListItem = Pick<
  SubmissionRow,
  "id" | "kind" | "status" | "payload" | "claimed_rights_status" | "created_at" | "app_id" | "repository_id"
> & { submitter: PersonRef };

export async function listSubmissions(
  supabase: ServerSupabase,
  statuses: SubmissionStatus[] = ["submitted", "in_review"],
  limit = 100,
): Promise<SubmissionListItem[]> {
  const { data, error } = await supabase
    .from("submissions")
    .select(
      "id, kind, status, payload, claimed_rights_status, created_at, app_id, repository_id, submitter:profiles!submissions_submitter_id_fkey ( id, username, display_name )",
    )
    .in("status", statuses)
    .order("created_at", { ascending: true })
    .limit(limit);
  check(error);
  return (data ?? []) as unknown as SubmissionListItem[];
}

export type SubmissionDetail = SubmissionRow & {
  submitter: PersonRef;
  reviewer: PersonRef;
  app: Pick<AppRow, "id" | "slug" | "name" | "bundle_id" | "moderation_status" | "rights_status"> | null;
  repository: Pick<RepositoryRow, "id" | "slug" | "name" | "source_url" | "status"> | null;
};

export async function getSubmission(supabase: ServerSupabase, id: string): Promise<SubmissionDetail | null> {
  const { data, error } = await supabase
    .from("submissions")
    .select(
      `*, submitter:profiles!submissions_submitter_id_fkey ( id, username, display_name ),
       reviewer:profiles!submissions_reviewer_id_fkey ( id, username, display_name ),
       app:apps ( id, slug, name, bundle_id, moderation_status, rights_status ),
       repository:repositories ( id, slug, name, source_url, status )`,
    )
    .eq("id", id)
    .maybeSingle();
  check(error);
  return (data as unknown as SubmissionDetail | null) ?? null;
}

/** Existing apps with the same bundle ID, so reviewers can spot duplicates and impersonation. */
export async function appsWithBundleId(supabase: ServerSupabase, bundleId: string) {
  const { data, error } = await supabase
    .from("apps")
    .select("id, slug, name, moderation_status, rights_status")
    .eq("bundle_id", bundleId)
    .limit(10);
  check(error);
  return data ?? [];
}

export type ReportListItem = ReportRow & {
  reporter: PersonRef;
  app: Pick<AppRow, "id" | "slug" | "name" | "moderation_status" | "rights_status"> | null;
};

export async function listReports(supabase: ServerSupabase, open = true, limit = 100): Promise<ReportListItem[]> {
  const { data, error } = await supabase
    .from("reports")
    .select(
      "*, reporter:profiles!reports_reporter_id_fkey ( id, username, display_name ), app:apps ( id, slug, name, moderation_status, rights_status )",
    )
    .in("status", open ? ["open", "triaged"] : ["resolved", "dismissed"])
    .order("created_at", { ascending: open })
    .limit(limit);
  check(error);
  return (data ?? []) as unknown as ReportListItem[];
}

export type AdminAppListItem = Pick<
  AppRow,
  "id" | "slug" | "name" | "bundle_id" | "developer_name" | "rights_status" | "moderation_status" | "is_featured" | "updated_at" | "icon_url"
>;

export async function listAdminApps(
  supabase: ServerSupabase,
  filter: { q?: string; moderation?: AppRow["moderation_status"]; rights?: AppRow["rights_status"] },
  limit = 100,
): Promise<AdminAppListItem[]> {
  let query = supabase
    .from("apps")
    .select("id, slug, name, bundle_id, developer_name, rights_status, moderation_status, is_featured, updated_at, icon_url")
    .order("updated_at", { ascending: false })
    .limit(limit);
  if (filter.moderation) query = query.eq("moderation_status", filter.moderation);
  if (filter.rights) query = query.eq("rights_status", filter.rights);
  if (filter.q) {
    const term = filter.q.replace(/[%_,()]/g, " ").trim();
    if (term) query = query.or(`name.ilike.%${term}%,bundle_id.ilike.%${term}%`);
  }
  const { data, error } = await query;
  check(error);
  return (data ?? []) as AdminAppListItem[];
}

export type AdminAppDetail = AppRow & {
  categories: string[];
  verifier: PersonRef;
  versions: { id: string; version: string; build: string; released_at: string | null; source_repository_id: string | null; created_at: string }[];
  artifacts: Pick<ArtifactRow, "id" | "sha256" | "status" | "rights_status" | "is_encrypted" | "origin" | "created_at" | "app_version_id">[];
  listings: (Pick<RepositoryAppRow, "id" | "external_version" | "version_source" | "last_seen_at"> & {
    repository: Pick<RepositoryRow, "id" | "slug" | "name" | "status"> | null;
  })[];
};

export async function getAdminApp(supabase: ServerSupabase, id: string): Promise<AdminAppDetail | null> {
  const { data, error } = await supabase
    .from("apps")
    .select(
      `*, verifier:profiles!apps_rights_verified_by_fkey ( id, username, display_name ),
       app_categories ( categories ( slug ) ),
       app_versions ( id, version, build, released_at, source_repository_id, created_at,
         artifacts ( id, sha256, status, rights_status, is_encrypted, origin, created_at, app_version_id ) ),
       repository_apps ( id, external_version, version_source, last_seen_at, repository:repositories ( id, slug, name, status ) )`,
    )
    .eq("id", id)
    .maybeSingle();
  check(error);
  if (!data) return null;
  type Raw = Omit<AdminAppDetail, "categories" | "versions" | "artifacts" | "listings"> & {
    app_categories: { categories: { slug: string } | null }[];
    app_versions: (AdminAppDetail["versions"][number] & { artifacts: AdminAppDetail["artifacts"] })[];
    repository_apps: AdminAppDetail["listings"];
  };
  const raw = data as unknown as Raw;
  const { app_categories, app_versions, repository_apps, ...app } = raw;
  const versions = [...app_versions].sort((a, b) => (b.released_at ?? b.created_at).localeCompare(a.released_at ?? a.created_at));
  return {
    ...app,
    categories: app_categories.flatMap((c) => (c.categories ? [c.categories.slug] : [])),
    versions: versions.map((v) => ({
      id: v.id, version: v.version, build: v.build, released_at: v.released_at,
      source_repository_id: v.source_repository_id, created_at: v.created_at,
    })),
    artifacts: versions.flatMap((v) => v.artifacts),
    listings: repository_apps,
  };
}

export type AdminRepositoryItem = RepositoryRow & { owner: PersonRef; app_count: number };

export async function listRepositories(supabase: ServerSupabase, limit = 200): Promise<AdminRepositoryItem[]> {
  const { data, error } = await supabase
    .from("repositories")
    .select("*, owner:profiles!repositories_owner_id_fkey ( id, username, display_name )")
    .order("status", { ascending: true })
    .order("updated_at", { ascending: false })
    .limit(limit);
  check(error);
  // Listings are counted at sync time; clients cannot aggregate repository_apps under column-level grants.
  type Raw = RepositoryRow & { owner: PersonRef };
  return ((data ?? []) as unknown as Raw[]).map((row) => ({
    ...row,
    app_count: typeof row.last_sync_stats?.apps === "number" ? row.last_sync_stats.apps : 0,
  }));
}

export type RepositoryListing = RepositoryAppRow & {
  app: Pick<AppRow, "id" | "slug" | "name" | "bundle_id" | "moderation_status"> | null;
};

export async function getRepository(
  supabase: ServerSupabase,
  id: string,
): Promise<{ repository: AdminRepositoryItem; listings: RepositoryListing[]; jobs: IngestionJobRow[] } | null> {
  const { data, error } = await supabase
    .from("repositories")
    .select("*, owner:profiles!repositories_owner_id_fkey ( id, username, display_name )")
    .eq("id", id)
    .maybeSingle();
  check(error);
  if (!data) return null;
  const [listings, jobs] = await Promise.all([
    supabase
      .from("repository_apps")
      .select(
        "id, repository_id, app_id, external_bundle_id, external_name, external_version, external_payload, version_source, first_seen_at, last_seen_at, created_at, updated_at, app:apps ( id, slug, name, bundle_id, moderation_status )",
      )
      .eq("repository_id", id)
      .order("external_name")
      .limit(1000),
    supabase.from("ingestion_jobs").select("*").eq("repository_id", id).order("created_at", { ascending: false }).limit(20),
  ]);
  check(listings.error);
  check(jobs.error);
  const listingRows = (listings.data ?? []) as unknown as RepositoryListing[];
  return {
    repository: { ...(data as unknown as AdminRepositoryItem), app_count: listingRows.length },
    listings: listingRows,
    jobs: (jobs.data ?? []) as IngestionJobRow[],
  };
}

export async function listJobs(
  supabase: ServerSupabase,
  status: IngestionJobRow["status"] | undefined,
  limit = 100,
): Promise<IngestionJobRow[]> {
  let query = supabase.from("ingestion_jobs").select("*").order("created_at", { ascending: false }).limit(limit);
  if (status) query = query.eq("status", status);
  const { data, error } = await query;
  check(error);
  return (data ?? []) as IngestionJobRow[];
}

export type ArtifactQueueItem = Pick<
  ArtifactRow,
  "id" | "sha256" | "size_bytes" | "status" | "origin" | "rights_status" | "bundle_id" | "version" | "is_encrypted" | "inspected_at" | "created_at"
> & { inspection: Record<string, unknown> | null };

export async function listArtifactsNeedingAttention(supabase: ServerSupabase, limit = 100): Promise<ArtifactQueueItem[]> {
  const { data, error } = await supabase
    .from("artifacts")
    .select("id, sha256, size_bytes, status, origin, rights_status, bundle_id, version, is_encrypted, inspected_at, created_at, inspection")
    .in("status", ["flagged", "ready", "quarantined", "inspecting", "scanning", "published"])
    .order("created_at", { ascending: true })
    .limit(limit);
  check(error);
  return (data ?? []) as unknown as ArtifactQueueItem[];
}

/** Versions of approved apps with these bundle IDs, newest first, for the publish form. */
export async function versionsForBundles(
  supabase: ServerSupabase,
  bundleIds: string[],
): Promise<Record<string, { id: string; label: string }[]>> {
  if (bundleIds.length === 0) return {};
  const { data, error } = await supabase
    .from("apps")
    .select("bundle_id, name, app_versions ( id, version, build, created_at )")
    .in("bundle_id", bundleIds)
    .eq("moderation_status", "approved");
  check(error);
  type Row = { bundle_id: string; name: string; app_versions: { id: string; version: string; build: string; created_at: string }[] };
  const out: Record<string, { id: string; label: string }[]> = {};
  for (const app of (data ?? []) as unknown as Row[]) {
    out[app.bundle_id] = [...app.app_versions]
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((v) => ({ id: v.id, label: `${app.name} ${v.version}${v.build ? ` (${v.build})` : ""}` }));
  }
  return out;
}

export async function listUsers(
  supabase: ServerSupabase,
  filter: { q?: string; role?: UserRole },
  limit = 100,
): Promise<ProfileRow[]> {
  let query = supabase
    .from("profiles")
    .select("id, username, display_name, avatar_url, role, created_at")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (filter.role) query = query.eq("role", filter.role);
  if (filter.q) {
    const term = filter.q.replace(/[%_,()]/g, " ").trim();
    if (term) query = query.or(`username.ilike.%${term}%,display_name.ilike.%${term}%`);
  }
  const { data, error } = await query;
  check(error);
  return (data ?? []) as ProfileRow[];
}

export type AuditEntry = AuditLogRow & { actor: PersonRef };

export async function listAudit(
  supabase: ServerSupabase,
  filter: { before?: number; entity_type?: string; entity_id?: string; actor_id?: string; limit: number },
): Promise<{ entries: AuditEntry[]; nextBefore: number | null }> {
  let query = supabase
    .from("audit_logs")
    .select("*, actor:profiles!audit_logs_actor_id_fkey ( id, username, display_name )")
    .order("id", { ascending: false })
    .limit(filter.limit + 1);
  if (filter.before) query = query.lt("id", filter.before);
  if (filter.entity_type) query = query.eq("entity_type", filter.entity_type);
  if (filter.entity_id) query = query.eq("entity_id", filter.entity_id);
  if (filter.actor_id) query = query.eq("actor_id", filter.actor_id);
  const { data, error } = await query;
  check(error);
  const rows = (data ?? []) as unknown as AuditEntry[];
  const hasMore = rows.length > filter.limit;
  const entries = hasMore ? rows.slice(0, filter.limit) : rows;
  return { entries, nextBefore: hasMore ? (entries.at(-1)?.id ?? null) : null };
}
