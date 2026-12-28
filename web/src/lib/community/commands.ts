import "server-only";
import { fromPostgresError } from "@/lib/api/respond";
import type { ServerSupabase } from "@/lib/supabase/server";
import type { AppSubmission, RepositorySubmission } from "@/lib/validation/moderation";
import type { ReportReason, SubmissionRow } from "@/types/database";

type PgError = { code?: string; hint?: string | null; message?: string } | null;
function check(error: PgError): void {
  if (error) throw fromPostgresError(error);
}

export type OwnSubmission = Pick<
  SubmissionRow,
  "id" | "kind" | "status" | "payload" | "claimed_rights_status" | "review_notes" | "reviewed_at" | "created_at" | "app_id" | "artifact_id"
>;

export async function createAppSubmission(supabase: ServerSupabase, userId: string, input: AppSubmission): Promise<OwnSubmission> {
  const { kind, claimed_rights_status, rights_evidence, ...payload } = input;
  const { data, error } = await supabase
    .from("submissions")
    .insert({
      submitter_id: userId,
      kind,
      status: "submitted",
      payload,
      claimed_rights_status,
      rights_evidence: rights_evidence ?? null,
    })
    .select("id, kind, status, payload, claimed_rights_status, review_notes, reviewed_at, created_at, app_id, artifact_id")
    .single();
  check(error);
  return data as OwnSubmission;
}

export async function createRepositorySubmission(supabase: ServerSupabase, input: RepositorySubmission): Promise<OwnSubmission> {
  const { data, error } = await supabase.rpc("submit_repository", {
    p_name: input.name,
    p_source_url: input.source_url,
    p_description: input.description ?? null,
    p_homepage_url: input.homepage_url ?? null,
    p_notes: input.notes ?? null,
  });
  if (error?.code === "23505") throw fromPostgresError({ code: "23505", hint: "tweakdex", message: "that source is already listed or awaiting review" });
  check(error);
  return data as OwnSubmission;
}

export async function listOwnSubmissions(supabase: ServerSupabase, userId: string, limit = 50): Promise<OwnSubmission[]> {
  const { data, error } = await supabase
    .from("submissions")
    .select("id, kind, status, payload, claimed_rights_status, review_notes, reviewed_at, created_at, app_id, artifact_id")
    .eq("submitter_id", userId)
    .order("created_at", { ascending: false })
    .limit(limit);
  check(error);
  return (data ?? []) as OwnSubmission[];
}

export async function withdrawSubmission(supabase: ServerSupabase, userId: string, id: string): Promise<void> {
  const { data, error } = await supabase
    .from("submissions")
    .update({ status: "withdrawn" })
    .eq("id", id)
    .eq("submitter_id", userId)
    .in("status", ["draft", "submitted"])
    .select("id");
  check(error);
  if (!data?.length) throw fromPostgresError({ code: "55000", hint: "tweakdex", message: "only submissions that are not yet in review can be withdrawn" });
}

export async function createReport(
  supabase: ServerSupabase,
  userId: string,
  input: { app_id: string; reason: ReportReason; details: string },
): Promise<{ id: string }> {
  const { data, error } = await supabase
    .from("reports")
    .insert({ reporter_id: userId, app_id: input.app_id, reason: input.reason, details: input.details })
    .select("id")
    .single();
  if (error?.code === "23503" || error?.code === "42501") {
    throw fromPostgresError({ code: "P0002", hint: "tweakdex", message: "app not found" });
  }
  check(error);
  return data as { id: string };
}
