import "server-only";
import { fromPostgresError } from "@/lib/api/respond";
import type { ServerSupabase } from "@/lib/supabase/server";
import type {
  AppEdit,
  ListingDecision,
  ReportDecision,
  RepositoryDecision,
  RightsDecision,
  SubmissionDecision,
} from "@/lib/validation/moderation";
import type { UserRole } from "@/types/database";

/**
 * Staff commands. Each runs as the signed-in staff member, so Postgres checks the role again and the
 * audit trail records who acted. Callers validate input with the schemas in validation/moderation.
 */

type PgError = { code?: string; hint?: string | null; message?: string } | null;

function check(error: PgError): void {
  if (error) throw fromPostgresError(error);
}

export async function decideSubmission(supabase: ServerSupabase, id: string, input: SubmissionDecision) {
  const { data, error } = await supabase.rpc("review_submission", {
    p_submission_id: id,
    p_decision: input.decision,
    p_notes: input.notes ?? null,
  });
  check(error);
  return data;
}

export async function setAppRights(supabase: ServerSupabase, appId: string, input: RightsDecision) {
  const { data, error } = await supabase.rpc("set_app_rights", {
    p_app_id: appId,
    p_rights: input.rights_status,
    p_evidence: input.evidence,
    p_license_spdx: input.license_spdx ?? null,
    p_source_code_url: input.source_code_url ?? null,
  });
  check(error);
  return data;
}

export async function setAppListing(supabase: ServerSupabase, appId: string, input: ListingDecision) {
  const { data, error } = await supabase.rpc("set_app_listing", {
    p_app_id: appId,
    p_status: input.moderation_status,
    p_featured: input.is_featured ?? null,
    p_reason: input.reason ?? null,
  });
  check(error);
  return data;
}

export async function resolveReport(supabase: ServerSupabase, id: string, input: ReportDecision) {
  const { data, error } = await supabase.rpc("resolve_report", {
    p_report_id: id,
    p_status: input.status,
    p_notes: input.notes ?? null,
  });
  check(error);
  return data;
}

export async function reviewRepository(supabase: ServerSupabase, id: string, input: RepositoryDecision) {
  const { data, error } = await supabase.rpc("review_repository", {
    p_repository_id: id,
    p_status: input.status,
    p_reason: input.reason ?? null,
  });
  check(error);
  return data;
}

export async function requestRepositorySync(supabase: ServerSupabase, id: string): Promise<string> {
  const { data, error } = await supabase.rpc("request_repository_sync", { p_repository_id: id });
  check(error);
  return data as string;
}

export async function setUserRole(supabase: ServerSupabase, userId: string, role: UserRole) {
  const { data, error } = await supabase.rpc("set_user_role", { p_user_id: userId, p_role: role });
  check(error);
  return data;
}

export async function cancelJob(supabase: ServerSupabase, jobId: string): Promise<void> {
  const { data, error } = await supabase
    .from("ingestion_jobs")
    .update({ status: "cancelled" })
    .eq("id", jobId)
    .eq("status", "queued")
    .select("id");
  check(error);
  if (!data || data.length === 0) throw fromPostgresError({ code: "55000", hint: "tweakdex", message: "only queued jobs can be cancelled" });
}

export async function retryJob(supabase: ServerSupabase, jobId: string): Promise<string> {
  const { data: job, error } = await supabase
    .from("ingestion_jobs")
    .select("type, repository_id, artifact_id, status")
    .eq("id", jobId)
    .maybeSingle();
  check(error);
  if (!job) throw fromPostgresError({ code: "P0002", hint: "tweakdex", message: "job not found" });
  if (job.status !== "failed" && job.status !== "cancelled") {
    throw fromPostgresError({ code: "55000", hint: "tweakdex", message: "only failed or cancelled jobs can be retried" });
  }
  const { data, error: enqueueError } = await supabase.rpc("enqueue_job", {
    p_type: job.type,
    p_repository_id: job.repository_id,
    p_artifact_id: job.artifact_id,
    p_payload: { retry_of: jobId },
  });
  check(enqueueError);
  return data as string;
}

export async function rejectArtifact(supabase: ServerSupabase, artifactId: string, reason: string): Promise<void> {
  const { data, error } = await supabase
    .from("artifacts")
    .update({ status: "rejected" })
    .eq("id", artifactId)
    .neq("status", "published")
    .select("id");
  check(error);
  if (!data || data.length === 0) {
    throw fromPostgresError({ code: "55000", hint: "tweakdex", message: "published packages are withdrawn in milestone 7" });
  }
  const { error: logError } = await supabase.rpc("log_audit_event", {
    p_action: "moderation.artifact_rejected",
    p_entity_type: "artifacts",
    p_entity_id: artifactId,
    p_details: { reason },
  });
  check(logError);
}

export async function updateApp(supabase: ServerSupabase, appId: string, input: AppEdit): Promise<void> {
  const { categories, ...fields } = input;
  const { error } = await supabase
    .from("apps")
    .update({
      name: fields.name,
      subtitle: fields.subtitle ?? null,
      description: fields.description ?? null,
      developer_name: fields.developer_name ?? null,
      homepage_url: fields.homepage_url ?? null,
      source_code_url: fields.source_code_url ?? null,
      icon_url: fields.icon_url ?? null,
    })
    .eq("id", appId);
  check(error);

  const { data: wanted, error: catError } = await supabase.from("categories").select("id, slug").in("slug", categories);
  check(catError);
  const wantedIds = new Set((wanted ?? []).map((c) => c.id));
  const { data: current, error: curError } = await supabase.from("app_categories").select("category_id").eq("app_id", appId);
  check(curError);
  const currentIds = new Set((current ?? []).map((c) => c.category_id));
  const remove = [...currentIds].filter((id) => !wantedIds.has(id));
  const add = [...wantedIds].filter((id) => !currentIds.has(id));
  if (remove.length) {
    const { error: delError } = await supabase.from("app_categories").delete().eq("app_id", appId).in("category_id", remove);
    check(delError);
  }
  if (add.length) {
    const { error: addError } = await supabase.from("app_categories").insert(add.map((category_id) => ({ app_id: appId, category_id })));
    check(addError);
  }
}

export async function setVersionSource(supabase: ServerSupabase, repositoryAppId: string, enabled: boolean): Promise<void> {
  const { error } = await supabase.rpc("set_version_source", { p_repository_app_id: repositoryAppId, p_enabled: enabled });
  check(error);
}

export async function linkRepositoryApp(supabase: ServerSupabase, repositoryAppId: string, appId: string | null): Promise<void> {
  const { error } = await supabase.rpc("link_repository_app", { p_repository_app_id: repositoryAppId, p_app_id: appId });
  check(error);
}
