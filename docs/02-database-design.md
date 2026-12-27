# 2. Database entity relationship design

Source of truth: `supabase/migrations/*.sql`. This file explains the model. Tests in `supabase/tests/` exercise the constraints and RLS policies against a real Postgres 16.

## 2.1 Core separation

An application, its versions and its binaries are separate entities:

- `apps` is the logical product (name, description, developer, rights classification).
- `app_versions` is one released version and build of that product.
- `artifacts` is one concrete binary file, identified by SHA-256. The same file can be referenced by several repositories, but it is stored and scanned once.

Multiple repositories reference the same app through `repository_apps`, which records what each repository claims, separately from what we have verified.

## 2.2 Diagram

```mermaid
erDiagram
  auth_users ||--|| profiles : "1:1"
  profiles ||--o{ apps : "created_by"
  profiles ||--o{ submissions : "submitter_id"
  profiles ||--o{ favorites : "user_id"
  profiles ||--o{ reports : "reporter_id"
  profiles ||--o{ repositories : "owner_id"
  profiles ||--o{ audit_logs : "actor_id"

  apps ||--o{ app_versions : "app_id"
  apps ||--o{ app_categories : "app_id"
  categories ||--o{ app_categories : "category_id"
  apps ||--o{ favorites : "app_id"
  apps ||--o{ repository_apps : "app_id (nullable until matched)"
  apps ||--o{ reports : "app_id"

  app_versions ||--o{ artifacts : "app_version_id (nullable while quarantined)"
  artifacts ||--o{ security_scans : "artifact_id"
  artifacts ||--o{ reports : "artifact_id"

  repositories ||--o{ repository_apps : "repository_id"
  repositories ||--o{ ingestion_jobs : "repository_id"
  artifacts ||--o{ ingestion_jobs : "artifact_id"

  submissions }o--|| apps : "app_id (optional)"
  submissions }o--|| artifacts : "artifact_id (optional)"
  submissions }o--|| repositories : "repository_id (optional)"
```

## 2.3 Enumerated types

| Type | Values |
| --- | --- |
| `user_role` | user, moderator, admin |
| `rights_status` | open_source, authorized_modified, unverified |
| `moderation_status` | pending, approved, rejected, removed |
| `artifact_status` | quarantined, inspecting, scanning, ready, flagged, rejected, published, withdrawn |
| `artifact_origin` | upload, repository |
| `scan_verdict` | pending, clean, suspicious, malicious, error |
| `repository_status` | pending, active, paused, failing, rejected |
| `repository_format` | altstore |
| `submission_kind` | new_app, new_version, repository |
| `submission_status` | draft, submitted, in_review, approved, rejected, withdrawn |
| `report_reason` | copyright, malware, broken, misleading, other |
| `report_status` | open, triaged, resolved, dismissed |
| `job_type` | repository_sync, artifact_inspect, artifact_scan, artifact_purge |
| `job_status` | queued, running, succeeded, failed, cancelled |

## 2.4 Tables

Every table has `id uuid primary key default gen_random_uuid()` unless noted, `created_at timestamptz not null default now()`, and `updated_at` maintained by trigger where rows change.

### profiles
`id` = `auth.users.id` (cascade delete). `username citext unique` (3 to 32 chars, `[a-z0-9_]`), `display_name`, `avatar_url`, `role user_role default 'user'`. Created by trigger on signup. Only admins can change `role` (trigger).

### categories
`slug citext unique`, `name`, `description`, `sort_order int`.

### apps
`slug citext unique`, `name`, `subtitle`, `description`, `developer_name`, `bundle_id` (not unique: an original and an authorised modification can share one), `homepage_url`, `source_code_url`, `license_spdx`, `icon_url`, `rights_status`, `rights_evidence`, `rights_verified_by`, `rights_verified_at`, `moderation_status`, `is_featured`, `created_by`, `search_vector tsvector` (generated, weighted name > subtitle and developer > description).

Constraints

- `open_source` requires `license_spdx` and `source_code_url`.
- `rights_verified_at` and `rights_verified_by` are set together or not at all, and only allowed when rights are not `unverified`.
- `bundle_id` matches the reverse-DNS pattern.

Indexes: GIN on `search_vector`, trigram GIN on `name`, b-tree on `bundle_id`, partial index on approved featured apps.

### app_versions
`app_id` (cascade), `version`, `build`, `min_os_version`, `release_notes`, `released_at`. Unique `(app_id, version, build)`. Index `(app_id, released_at desc)`.

### artifacts
`app_version_id` (nullable while quarantined, set null on version delete), `sha256 char(64) unique` (lowercase hex check), `size_bytes`, `origin`, `source_url`, `uploaded_by`, `status`, `rights_status`, `storage_bucket`, `storage_key`, `purged_at`, and extracted metadata: `bundle_id`, `version`, `build`, `min_os_version`, `team_id`, `signing_identity`, `is_encrypted`, `entitlements jsonb`, `provisioning jsonb`, `inspection jsonb`, `inspected_at`.

Constraints

- `published` requires `app_version_id`.
- A `published` artifact with `rights_status = 'unverified'` cannot keep a stored binary (`storage_key` must be null). This makes "metadata only" a database guarantee, not only an API rule.
- An encrypted (FairPlay) artifact can never be `published` with a stored binary.
- `storage_bucket` and `storage_key` are set together.

Column privileges: `storage_bucket`, `storage_key` and `source_url` are not readable by `anon` or `authenticated`.

### security_scans
`artifact_id` (cascade), `engine`, `engine_version`, `verdict`, `detections`, `report jsonb`, `scanned_at`. A trigger moves the artifact to `flagged` on a `malicious` verdict.

### repositories
`name`, `slug citext unique`, `source_url unique` (https only), `format`, `description`, `homepage_url`, `status`, `owner_id`, `sync_interval_minutes` (15 to 10080), `etag`, `last_synced_at`, `last_attempt_at`, `last_sync_status`, `last_sync_stats jsonb` (counts and `listed_at`), `last_error`, `consecutive_failures`. Five final failures in a row set `failing`; the scheduler doubles the interval per failure (capped at 7 days).

### repository_apps
`repository_id` (cascade), `app_id` (nullable, set null), `external_bundle_id`, `external_name`, `external_version`, `external_download_url`, `external_payload jsonb`, `first_seen_at`, `last_seen_at`. Unique `(repository_id, external_bundle_id)`. `external_download_url` (https only) is not readable by clients and is never fetched. `external_payload` holds sanitized metadata without links and is public. `version_source` (staff only, at most one per app) lets the crawler import that app's versions into `app_versions`, which records `source_repository_id` as provenance. A listing can only be linked to an app with the same bundle ID.

### submissions
`submitter_id`, `kind`, `status`, `app_id`, `artifact_id`, `repository_id`, `payload jsonb`, `claimed_rights_status`, `rights_evidence`, `reviewer_id`, `review_notes`, `reviewed_at`. Check: `repository` kind needs `repository_id` or a source URL in payload. Non-staff can only move their own submission between `draft`, `submitted` and `withdrawn` (trigger).

### app_categories
Composite PK `(app_id, category_id)`, both cascade.

### favorites
Composite PK `(user_id, app_id)`, both cascade. The basis of the personal library.

### reports
`reporter_id`, `app_id`, `artifact_id`, `reason`, `details` (10 to 4000 chars), `status`, `handled_by`, `handled_at`, `resolution_notes`. Must reference an app or an artifact.

### ingestion_jobs
`type`, `status`, `repository_id`, `artifact_id`, `payload jsonb`, `priority`, `attempts`, `max_attempts`, `run_after`, `locked_at`, `locked_by`, `last_error`, `finished_at`. Check: repository jobs need `repository_id`, artifact jobs need `artifact_id`. Partial unique index prevents two active jobs of the same type for the same target. Index `(status, run_after, priority)` for the claim query.

### audit_logs
`id bigint identity`, `actor_id`, `action`, `entity_type`, `entity_id`, `before jsonb`, `after jsonb`, `created_at`. Written by triggers on sensitive tables and by server code via a security-definer function. Updates and deletes are blocked for every role by trigger.

### notifications (milestone 8)
`user_id`, `kind` (`new_version`), `app_id`, `app_version_id`, `read_at`, `emailed_at`, `created_at`. Unique `(user_id, app_version_id)`. Written only by a trigger on `app_versions`: the newest version of an approved app notifies everyone who saved it, and replaces their unread notice about an older version.

### notification_settings (milestone 8)
`user_id` PK, `in_app`, `email_digest` (`off`, `daily`, `weekly`), `last_digest_at`. Owner-only.

### Moderation functions (milestone 4)
`review_submission`, `set_app_rights`, `set_app_listing`, `resolve_report`, `review_repository`, `request_repository_sync`, `set_user_role` (admin), `link_repository_app`, `set_version_source`, `admin_queue_counts`, plus `submit_repository` and `mark_notifications_read` for users. Each checks the role in the database and writes a `moderation.*` audit entry with the notes. Approval never grants rights; setting rights to unverified queues a purge of stored binaries.

## 2.5 RLS summary

Helper functions live in the non-exposed `app_private` schema: `current_user_role()`, `is_staff()`, `is_admin()`.

| Table | anon select | authenticated select | insert | update | delete |
| --- | --- | --- | --- | --- | --- |
| profiles | all | all | trigger only | self (no role change), admin | none |
| categories | all | all | staff | staff | admin |
| apps | approved | approved, own, staff all | staff | staff | admin |
| app_versions | of visible apps | same | staff | staff | staff |
| artifacts | published of visible apps | same, own uploads, staff all | none (API via service role) | staff | admin |
| security_scans | of visible artifacts | same, staff all | worker | none | none |
| repositories | active | active, own, staff all | authenticated (as pending, own) | staff | admin |
| repository_apps | of active repos (no download links) | same, staff all | worker | worker (not version_source); staff via functions | staff |
| submissions | none | own, staff all | own | own (limited), staff | none |
| app_categories | of visible apps | same | staff | staff | staff |
| favorites | none | own | own | none | own |
| reports | none | own, staff all | own | staff | none |
| ingestion_jobs | none | staff | via `enqueue_job` (staff) | worker | none |
| audit_logs | none | admin | definer functions | blocked | blocked |
| notifications | none | own | trigger only | own `read_at` | own |
| notification_settings | none | own | own | own | none |

## 2.6 Distribution gate

`public.artifact_is_distributable(artifact_id uuid) returns boolean` is true only when all hold:

1. Artifact status is `published` and it still has a stored binary.
2. Artifact and app rights are `open_source` or `authorized_modified`, and the app's rights are verified by a moderator.
3. The app is `approved`.
4. The artifact is not FairPlay-encrypted.
5. There is at least one `clean` scan and no `malicious` or `suspicious` scan.
