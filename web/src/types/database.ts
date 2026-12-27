// Hand-written types for the tables the web app reads. They mirror supabase/migrations.
// Replace with `supabase gen types typescript --linked > src/types/database.ts` once the
// Supabase project exists; the shape of Database below matches what that command emits.

export type UserRole = "user" | "moderator" | "admin";
export type RightsStatus = "open_source" | "authorized_modified" | "unverified";
export type ModerationStatus = "pending" | "approved" | "rejected" | "removed";
export type ArtifactStatus =
  | "quarantined" | "inspecting" | "scanning" | "ready" | "flagged" | "rejected" | "published" | "withdrawn";
export type ScanVerdict = "pending" | "clean" | "suspicious" | "malicious" | "error";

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
  rights_verified_at: string | null;
  moderation_status: ModerationStatus;
  is_featured: boolean;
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
  created_at: string;
};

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
      artifact_is_distributable: { Args: { p_artifact_id: string }; Returns: boolean };
    };
    Enums: {
      user_role: UserRole;
      rights_status: RightsStatus;
      moderation_status: ModerationStatus;
      artifact_status: ArtifactStatus;
      scan_verdict: ScanVerdict;
    };
    CompositeTypes: Record<string, never>;
  };
};
