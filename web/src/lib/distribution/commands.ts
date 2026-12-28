import "server-only";
import { ApiError, fromPostgresError } from "@/lib/api/respond";
import {
  createS3Client,
  presignDownload,
  presignUpload,
  quarantineObjectSize,
  storageConfig,
  type PresignedUpload,
  type StorageConfig,
} from "@/lib/storage/s3";
import type { ServerSupabase } from "@/lib/supabase/server";
import type { PublishInput, TakedownInput, UploadRequest } from "@/lib/validation/distribution";

type PgError = { code?: string; hint?: string | null; message?: string } | null;
function check(error: PgError): void {
  if (error) throw fromPostgresError(error);
}

/** Package storage must be configured before uploads or downloads can work. */
export function requireStorage(): StorageConfig {
  const config = storageConfig();
  if (!config) throw new ApiError("not_configured", "Package storage is not set up yet.");
  return config;
}

export type UploadTicket = { artifact_id: string; expires_at: string; upload: PresignedUpload };

/**
 * Records the declared package in quarantine (the database checks ownership, limits and duplicates),
 * then returns a presigned PUT that only accepts a file with exactly that size and SHA-256.
 */
export async function requestUpload(supabase: ServerSupabase, input: UploadRequest): Promise<UploadTicket> {
  const config = requireStorage();
  const { data, error } = await supabase.rpc("request_upload", {
    p_submission_id: input.submission_id,
    p_sha256: input.sha256,
    p_size_bytes: input.size_bytes,
  });
  check(error);
  const row = (data as { artifact_id: string; storage_key: string; expires_at: string }[] | null)?.[0];
  if (!row) throw new ApiError("internal", "Something went wrong.");
  const upload = await presignUpload(createS3Client(config), config, {
    key: row.storage_key,
    sha256Hex: input.sha256,
    sizeBytes: input.size_bytes,
  });
  return { artifact_id: row.artifact_id, expires_at: row.expires_at, upload };
}

/** Confirms the file is in quarantine with the declared size, then queues static inspection. */
export async function completeUpload(supabase: ServerSupabase, artifactId: string): Promise<{ job_id: string }> {
  const config = requireStorage();
  const { data: artifact, error } = await supabase
    .from("artifacts")
    .select("id, size_bytes, upload_completed_at, status")
    .eq("id", artifactId)
    .maybeSingle();
  check(error);
  if (!artifact) throw new ApiError("not_found", "Upload not found.");
  // The storage key is not readable by users; it is derived the same way the database builds it.
  const { data: user } = await supabase.auth.getUser();
  if (!user.user) throw new ApiError("unauthenticated", "Sign in to continue.");
  const key = `uploads/${user.user.id}/${artifactId}.ipa`;
  const size = await quarantineObjectSize(createS3Client(config), config, key);
  if (size === null) throw new ApiError("conflict", "The file has not arrived yet. Upload it, then try again.");
  if (size !== artifact.size_bytes) throw new ApiError("conflict", "The uploaded file does not have the declared size.");
  const result = await supabase.rpc("complete_upload", { p_artifact_id: artifactId });
  check(result.error);
  return { job_id: result.data as string };
}

/** Gate check in the database, then a five-minute presigned GET. */
export async function authorizeDownload(supabase: ServerSupabase, artifactId: string): Promise<string> {
  const config = requireStorage();
  const { data, error } = await supabase.rpc("authorize_download", { p_artifact_id: artifactId });
  check(error);
  const row = (data as { storage_key: string; file_name: string }[] | null)?.[0];
  if (!row) throw new ApiError("not_found", "This package is not available for download.");
  return presignDownload(createS3Client(config), config, { key: row.storage_key, fileName: row.file_name });
}

export async function publishArtifact(supabase: ServerSupabase, artifactId: string, input: PublishInput) {
  const { data, error } = await supabase.rpc("publish_artifact", {
    p_artifact_id: artifactId,
    p_app_version_id: input.app_version_id,
    p_rights: input.rights_status,
    p_notes: input.notes ?? null,
  });
  check(error);
  return { job_id: data as string };
}

export async function takeDownArtifact(supabase: ServerSupabase, artifactId: string, input: TakedownInput) {
  const { data, error } = await supabase.rpc("take_down_artifact", { p_artifact_id: artifactId, p_reason: input.reason });
  check(error);
  return data;
}

export async function takeDownApp(supabase: ServerSupabase, appId: string, input: TakedownInput) {
  const { data, error } = await supabase.rpc("take_down_app", {
    p_app_id: appId,
    p_reason: input.reason,
    p_report_id: input.report_id ?? null,
  });
  check(error);
  return { artifacts_withdrawn: data as number };
}
