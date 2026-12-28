// Hand-written types for the tables the web app reads. They mirror supabase/migrations.
// Replace with `supabase gen types typescript --linked > src/types/database.ts` once the
// Supabase project exists; the shape of Database below matches what that command emits.

export type UserRole = "user" | "moderator" | "admin";
export type RightsStatus = "open_source" | "authorized_modified" | "unverified";
export type ModerationStatus = "pending" | "approved" | "rejected" | "removed";
export type ArtifactStatus =
  | "quarantined" | "inspecting" | "scanning" | "ready" | "flagged" | "rejected" | "published" | "withdrawn";
export type ScanVerdict = "pending" | "clean" | "suspicious" | "malicious" | "error";
export type RepositoryStatus = "pending" | "active" | "paused" | "failing" | "rejected";
export type SubmissionKind = "new_app" | "new_version" | "repository";
export type SubmissionStatus = "draft" | "submitted" | "in_review" | "approved" | "rejected" | "withdrawn";
export type ReportReason = "copyright" | "malware" | "broken" | "misleading" | "other";
export type ReportStatus = "open" | "triaged" | "resolved" | "dismissed";
export type JobType = "repository_sync" | "artifact_inspect" | "artifact_scan" | "artifact_purge";
export type JobStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";

type Row<T> = { Row: T; Insert: Partial<T>; Update: Partial<T>; Relationships: [] };

export type ProfileRow = {
  id: string;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
  role: UserRole;
  created_at: string;
};

export type CategoryRow = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  sort_order: number;
};

export type AppRow = {
  id: string;
  slug: string;
  name: string;
  subtitle: string | null;
  description: string | null;
  developer_name: string | null;
  bundle_id: string;
  homepage_url: string | null;
  source_code_url: string | null;
  license_spdx: string | null;
  icon_url: string | null;
  rights_status: RightsStatus;
  rights_evidence: string | null;
  rights_verified_by: string | null;
  rights_verified_at: string | null;
  moderation_status: ModerationStatus;
  is_featured: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type AppVersionRow = {
  id: string;
  app_id: string;
  version: string;
  build: string;
  min_os_version: string | null;
  release_notes: string | null;
  released_at: string | null;
  source_repository_id: string | null;
  created_at: string;
};

export type VersionHistoryRow = Omit<AppVersionRow, "source_repository_id"> & { sort_at: string };

export type ArtifactRow = {
  id: string;
  app_version_id: string | null;
  sha256: string;
  size_bytes: number;
  origin: "upload" | "repository";
  status: ArtifactStatus;
  rights_status: RightsStatus;
  bundle_id: string | null;
  version: string | null;
  build: string | null;
  min_os_version: string | null;
  team_id: string | null;
  signing_identity: string | null;
  is_encrypted: boolean | null;
  entitlements: Record<string, unknown> | null;
  inspected_at: string | null;
  upload_expires_at: string | null;
  upload_completed_at: string | null;
  published_at: string | null;
  created_at: string;
};

export type SecurityScanRow = {
  id: string;
  artifact_id: string;
  engine: string;
  verdict: ScanVerdict;
  detections: number;
  scanned_at: string | null;
};

export type RepositoryRow = {
  id: string;
  name: string;
  slug: string;
  source_url: string;
  format: "altstore";
  description: string | null;
  homepage_url: string | null;
  status: RepositoryStatus;
  owner_id: string | null;
  sync_interval_minutes: number;
  etag: string | null;
  last_synced_at: string | null;
  last_sync_status: "ok" | "not_modified" | "error" | null;
  last_error: string | null;
  last_sync_stats: Record<string, unknown> | null;
  consecutive_failures: number;
  created_at: string;
  updated_at: string;
};

export type RepositoryAppRow = {
  id: string;
  repository_id: string;
  app_id: string | null;
  external_bundle_id: string;
  external_name: string;
  external_version: string | null;
  external_payload: Record<string, unknown> | null;
  version_source: boolean;
  first_seen_at: string;
  last_seen_at: string;
  created_at: string;
  updated_at: string;
};

export type SubmissionRow = {
  id: string;
  submitter_id: string;
  kind: SubmissionKind;
  status: SubmissionStatus;
  app_id: string | null;
  artifact_id: string | null;
  repository_id: string | null;
  payload: Record<string, unknown>;
  claimed_rights_status: RightsStatus;
  rights_evidence: string | null;
  reviewer_id: string | null;
  review_notes: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
};

export type ReportRow = {
  id: string;
  reporter_id: string | null;
  app_id: string | null;
  artifact_id: string | null;
  reason: ReportReason;
  details: string;
  status: ReportStatus;
  handled_by: string | null;
  handled_at: string | null;
  resolution_notes: string | null;
  created_at: string;
  updated_at: string;
};

export type IngestionJobRow = {
  id: string;
  type: JobType;
  status: JobStatus;
  repository_id: string | null;
  artifact_id: string | null;
  payload: Record<string, unknown>;
  priority: number;
  attempts: number;
  max_attempts: number;
  run_after: string;
  locked_at: string | null;
  locked_by: string | null;
  last_error: string | null;
  finished_at: string | null;
  created_at: string;
  updated_at: string;
};

export type AuditLogRow = {
  id: number;
  actor_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  created_at: string;
};

export type NotificationRow = {
  id: string;
  user_id: string;
  kind: "new_version";
  app_id: string;
  app_version_id: string | null;
  read_at: string | null;
  created_at: string;
};

export type PushSubscriptionRow = {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  user_agent: string | null;
  failure_count: number;
  last_success_at: string | null;
  created_at: string;
};

export type NotificationSettingsRow = {
  user_id: string;
  in_app: boolean;
  email_digest: "off" | "daily" | "weekly";
  last_digest_at?: string | null;
  updated_at: string;
};

export type QueueCounts = {
  submissions: number;
  reports: number;
  repositories_pending: number;
  repositories_failing: number;
  artifacts_flagged: number;
  apps_pending: number;
  apps_unverified: number;
  jobs_failed: number;
};

export type FavoriteRow = { user_id: string; app_id: string; created_at: string };
export type AppCategoryRow = { app_id: string; category_id: string };

export type SearchAppsResult = {
  id: string;
  slug: string;
  name: string;
  subtitle: string | null;
  developer_name: string | null;
  icon_url: string | null;
  rights_status: RightsStatus;
  is_featured: boolean;
  updated_at: string;
  rank: number;
};

export type Database = {
  public: {
    Tables: {
      profiles: Row<ProfileRow>;
      categories: Row<CategoryRow>;
      apps: Row<AppRow>;
      app_versions: Row<AppVersionRow>;
      artifacts: Row<ArtifactRow>;
      security_scans: Row<SecurityScanRow>;
      favorites: Row<FavoriteRow>;
      app_categories: Row<AppCategoryRow>;
      repositories: Row<RepositoryRow>;
      repository_apps: Row<RepositoryAppRow>;
      submissions: Row<SubmissionRow>;
      reports: Row<ReportRow>;
      ingestion_jobs: Row<IngestionJobRow>;
      audit_logs: Row<AuditLogRow>;
      notifications: Row<NotificationRow>;
      notification_settings: Row<NotificationSettingsRow>;
      push_subscriptions: Row<PushSubscriptionRow>;
    };
    Views: Record<string, never>;
    Functions: {
      search_apps: {
        Args: {
          p_query?: string | null;
          p_category?: string | null;
          p_rights?: RightsStatus | null;
          p_limit?: number;
          p_offset_rank?: number | null;
          p_offset_id?: string | null;
        };
        Returns: SearchAppsResult[];
      };
      app_version_history: {
        Args: { p_slug: string; p_limit?: number; p_before_at?: string | null; p_before_id?: string | null };
        Returns: VersionHistoryRow[];
      };
      artifact_is_distributable: { Args: { p_artifact_id: string }; Returns: boolean };
      request_upload: {
        Args: { p_submission_id: string; p_sha256: string; p_size_bytes: number };
        Returns: { artifact_id: string; storage_key: string; expires_at: string }[];
      };
      complete_upload: { Args: { p_artifact_id: string }; Returns: string };
      authorize_download: {
        Args: { p_artifact_id: string };
        Returns: { storage_key: string; sha256: string; size_bytes: number; file_name: string }[];
      };
      publish_artifact: {
        Args: { p_artifact_id: string; p_app_version_id: string; p_rights: RightsStatus; p_notes?: string | null };
        Returns: string;
      };
      take_down_artifact: { Args: { p_artifact_id: string; p_reason: string }; Returns: ArtifactRow };
      take_down_app: { Args: { p_app_id: string; p_reason: string; p_report_id?: string | null }; Returns: number };
      review_submission: {
        Args: { p_submission_id: string; p_decision: "start_review" | "approve" | "reject"; p_notes?: string | null };
        Returns: SubmissionRow;
      };
      set_app_rights: {
        Args: {
          p_app_id: string;
          p_rights: RightsStatus;
          p_evidence: string;
          p_license_spdx?: string | null;
          p_source_code_url?: string | null;
        };
        Returns: AppRow;
      };
      set_app_listing: {
        Args: { p_app_id: string; p_status: ModerationStatus; p_featured?: boolean | null; p_reason?: string | null };
        Returns: AppRow;
      };
      resolve_report: {
        Args: { p_report_id: string; p_status: ReportStatus; p_notes?: string | null };
        Returns: ReportRow;
      };
      review_repository: {
        Args: { p_repository_id: string; p_status: RepositoryStatus; p_reason?: string | null };
        Returns: RepositoryRow;
      };
      request_repository_sync: { Args: { p_repository_id: string }; Returns: string };
      set_user_role: { Args: { p_user_id: string; p_role: UserRole }; Returns: ProfileRow };
      admin_queue_counts: { Args: Record<string, never>; Returns: QueueCounts };
      submit_repository: {
        Args: {
          p_name: string;
          p_source_url: string;
          p_description?: string | null;
          p_homepage_url?: string | null;
          p_notes?: string | null;
        };
        Returns: SubmissionRow;
      };
      enqueue_job: {
        Args: {
          p_type: JobType;
          p_repository_id?: string | null;
          p_artifact_id?: string | null;
          p_payload?: Record<string, unknown>;
          p_priority?: number;
        };
        Returns: string;
      };
      set_version_source: { Args: { p_repository_app_id: string; p_enabled: boolean }; Returns: RepositoryAppRow };
      link_repository_app: { Args: { p_repository_app_id: string; p_app_id: string | null }; Returns: RepositoryAppRow };
      log_audit_event: {
        Args: { p_action: string; p_entity_type: string; p_entity_id: string; p_details?: Record<string, unknown> | null };
        Returns: undefined;
      };
      mark_notifications_read: { Args: { p_ids?: string[] | null }; Returns: number };
      save_push_subscription: {
        Args: { p_endpoint: string; p_p256dh: string; p_auth: string; p_user_agent?: string | null };
        Returns: string;
      };
    };
    Enums: {
      user_role: UserRole;
      rights_status: RightsStatus;
      moderation_status: ModerationStatus;
      artifact_status: ArtifactStatus;
      scan_verdict: ScanVerdict;
      repository_status: RepositoryStatus;
      submission_kind: SubmissionKind;
      submission_status: SubmissionStatus;
      report_reason: ReportReason;
      report_status: ReportStatus;
      job_type: JobType;
      job_status: JobStatus;
    };
    CompositeTypes: Record<string, never>;
  };
};
