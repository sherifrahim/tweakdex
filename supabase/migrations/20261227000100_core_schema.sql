-- Core schema: extensions, enums, tables, constraints and indexes.
-- Applies on Supabase (Postgres 15+) and on plain Postgres 16 with supabase/tests/shim.sql.

create extension if not exists citext with schema extensions;
create extension if not exists pg_trgm with schema extensions;

-- Private schema for helpers. Not exposed through PostgREST.
create schema if not exists app_private;
revoke all on schema app_private from public;
grant usage on schema app_private to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Enumerated types
-- ---------------------------------------------------------------------------
create type public.user_role as enum ('user', 'moderator', 'admin');
create type public.rights_status as enum ('open_source', 'authorized_modified', 'unverified');
create type public.moderation_status as enum ('pending', 'approved', 'rejected', 'removed');
create type public.artifact_status as enum (
  'quarantined', 'inspecting', 'scanning', 'ready', 'flagged', 'rejected', 'published', 'withdrawn'
);
create type public.artifact_origin as enum ('upload', 'repository');
create type public.scan_verdict as enum ('pending', 'clean', 'suspicious', 'malicious', 'error');
create type public.repository_status as enum ('pending', 'active', 'paused', 'failing', 'rejected');
create type public.repository_format as enum ('altstore');
create type public.submission_kind as enum ('new_app', 'new_version', 'repository');
create type public.submission_status as enum (
  'draft', 'submitted', 'in_review', 'approved', 'rejected', 'withdrawn'
);
create type public.report_reason as enum ('copyright', 'malware', 'broken', 'misleading', 'other');
create type public.report_status as enum ('open', 'triaged', 'resolved', 'dismissed');
create type public.job_type as enum (
  'repository_sync', 'artifact_inspect', 'artifact_scan', 'artifact_purge'
);
create type public.job_status as enum ('queued', 'running', 'succeeded', 'failed', 'cancelled');

-- ---------------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username extensions.citext unique
    check (username is null or username::text ~ '^[a-z0-9_]{3,32}$'),
  display_name text check (display_name is null or char_length(display_name) between 1 and 64),
  avatar_url text check (avatar_url is null or avatar_url ~ '^https://'),
  role public.user_role not null default 'user',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index profiles_role_idx on public.profiles (role) where role <> 'user';

-- ---------------------------------------------------------------------------
-- categories
-- ---------------------------------------------------------------------------
create table public.categories (
  id uuid primary key default gen_random_uuid(),
  slug extensions.citext not null unique check (slug::text ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text not null check (char_length(name) between 1 and 64),
  description text check (description is null or char_length(description) <= 500),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- apps
-- ---------------------------------------------------------------------------
create table public.apps (
  id uuid primary key default gen_random_uuid(),
  slug extensions.citext not null unique check (slug::text ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text not null check (char_length(name) between 1 and 120),
  subtitle text check (subtitle is null or char_length(subtitle) <= 160),
  description text check (description is null or char_length(description) <= 20000),
  developer_name text check (developer_name is null or char_length(developer_name) <= 120),
  bundle_id text not null
    check (bundle_id ~ '^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$' and char_length(bundle_id) <= 255),
  homepage_url text check (homepage_url is null or homepage_url ~ '^https://'),
  source_code_url text check (source_code_url is null or source_code_url ~ '^https://'),
  license_spdx text check (license_spdx is null or license_spdx ~ '^[A-Za-z0-9.+()\- ]{1,64}$'),
  icon_url text check (icon_url is null or icon_url ~ '^https://'),
  rights_status public.rights_status not null default 'unverified',
  rights_evidence text check (rights_evidence is null or char_length(rights_evidence) <= 4000),
  rights_verified_by uuid references public.profiles (id) on delete set null,
  rights_verified_at timestamptz,
  moderation_status public.moderation_status not null default 'pending',
  is_featured boolean not null default false,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  search_vector tsvector generated always as (
    setweight(to_tsvector('simple'::regconfig, coalesce(name, '')), 'A') ||
    setweight(to_tsvector('simple'::regconfig, coalesce(subtitle, '')), 'B') ||
    setweight(to_tsvector('simple'::regconfig, coalesce(developer_name, '')), 'B') ||
    setweight(to_tsvector('simple'::regconfig, coalesce(bundle_id, '')), 'C') ||
    setweight(to_tsvector('english'::regconfig, coalesce(description, '')), 'D')
  ) stored,

  constraint apps_open_source_requires_license
    check (rights_status <> 'open_source' or (license_spdx is not null and source_code_url is not null)),
  constraint apps_verification_pair
    check (rights_verified_by is null or rights_verified_at is not null),
  constraint apps_verification_requires_rights
    check (rights_verified_at is null or rights_status <> 'unverified'),
  constraint apps_featured_requires_approval
    check (not is_featured or moderation_status = 'approved')
);

create index apps_search_idx on public.apps using gin (search_vector);
create index apps_name_trgm_idx on public.apps using gin (name extensions.gin_trgm_ops);
create index apps_bundle_id_idx on public.apps (bundle_id);
create index apps_public_recent_idx on public.apps (updated_at desc, id desc)
  where moderation_status = 'approved';
create index apps_featured_idx on public.apps (updated_at desc) where is_featured;
create index apps_created_by_idx on public.apps (created_by);

-- ---------------------------------------------------------------------------
-- app_versions
-- ---------------------------------------------------------------------------
create table public.app_versions (
  id uuid primary key default gen_random_uuid(),
  app_id uuid not null references public.apps (id) on delete cascade,
  version text not null check (version ~ '^[0-9A-Za-z.\-+]{1,64}$'),
  build text not null default '' check (build ~ '^[0-9A-Za-z.\-+]{0,64}$'),
  min_os_version text check (min_os_version is null or min_os_version ~ '^[0-9]+(\.[0-9]+){0,2}$'),
  release_notes text check (release_notes is null or char_length(release_notes) <= 20000),
  released_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (app_id, version, build)
);

create index app_versions_app_released_idx
  on public.app_versions (app_id, released_at desc nulls last, created_at desc);

-- ---------------------------------------------------------------------------
-- artifacts
-- ---------------------------------------------------------------------------
create table public.artifacts (
  id uuid primary key default gen_random_uuid(),
  app_version_id uuid references public.app_versions (id) on delete set null,
  sha256 char(64) not null unique check (sha256 ~ '^[0-9a-f]{64}$'),
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 4294967296),
  origin public.artifact_origin not null,
  source_url text check (source_url is null or source_url ~ '^https://'),
  uploaded_by uuid references public.profiles (id) on delete set null,
  status public.artifact_status not null default 'quarantined',
  rights_status public.rights_status not null default 'unverified',
  storage_bucket text check (storage_bucket in ('quarantine', 'artifacts')),
  storage_key text check (storage_key is null
    or (storage_key ~ '^[A-Za-z0-9/_.\-]+$' and char_length(storage_key) <= 512)),
  purged_at timestamptz,
  -- Extracted by the IPA intelligence engine. Never trusted from the submitter.
  bundle_id text check (bundle_id is null or char_length(bundle_id) <= 255),
  version text check (version is null or char_length(version) <= 64),
  build text check (build is null or char_length(build) <= 64),
  min_os_version text check (min_os_version is null or char_length(min_os_version) <= 16),
  team_id text check (team_id is null or team_id ~ '^[A-Z0-9]{10}$'),
  signing_identity text check (signing_identity is null or char_length(signing_identity) <= 255),
  is_encrypted boolean,
  entitlements jsonb,
  provisioning jsonb,
  inspection jsonb,
  inspected_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint artifacts_storage_pair
    check ((storage_bucket is null) = (storage_key is null)),
  constraint artifacts_published_requires_version
    check (status <> 'published' or app_version_id is not null),
  constraint artifacts_unverified_never_stored_when_published
    check (not (status = 'published' and rights_status = 'unverified' and storage_key is not null)),
  constraint artifacts_encrypted_never_stored_when_published
    check (not (status = 'published' and coalesce(is_encrypted, true) and storage_key is not null)),
  constraint artifacts_published_storage_bucket
    check (not (status = 'published' and storage_bucket = 'quarantine'))
);

create index artifacts_version_idx on public.artifacts (app_version_id);
create index artifacts_status_idx on public.artifacts (status) where status <> 'published';
create index artifacts_uploaded_by_idx on public.artifacts (uploaded_by);
create index artifacts_bundle_id_idx on public.artifacts (bundle_id);

-- ---------------------------------------------------------------------------
-- security_scans
-- ---------------------------------------------------------------------------
create table public.security_scans (
  id uuid primary key default gen_random_uuid(),
  artifact_id uuid not null references public.artifacts (id) on delete cascade,
  engine text not null check (engine ~ '^[a-z0-9_\-]{2,32}$'),
  engine_version text check (engine_version is null or char_length(engine_version) <= 64),
  verdict public.scan_verdict not null default 'pending',
  detections integer not null default 0 check (detections >= 0),
  report jsonb,
  scanned_at timestamptz,
  created_at timestamptz not null default now(),
  constraint security_scans_scanned_when_final
    check (verdict in ('pending') or scanned_at is not null)
);

create index security_scans_artifact_idx on public.security_scans (artifact_id, created_at desc);

-- ---------------------------------------------------------------------------
-- repositories
-- ---------------------------------------------------------------------------
create table public.repositories (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 120),
  slug extensions.citext not null unique check (slug::text ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  source_url text not null unique
    check (source_url ~ '^https://[^\s]+$' and char_length(source_url) between 12 and 2000),
  format public.repository_format not null default 'altstore',
  description text check (description is null or char_length(description) <= 4000),
  homepage_url text check (homepage_url is null or homepage_url ~ '^https://'),
  status public.repository_status not null default 'pending',
  owner_id uuid references public.profiles (id) on delete set null,
  sync_interval_minutes integer not null default 360 check (sync_interval_minutes between 15 and 10080),
  etag text check (etag is null or char_length(etag) <= 512),
  last_synced_at timestamptz,
  last_sync_status text check (last_sync_status is null or last_sync_status in ('ok', 'not_modified', 'error')),
  last_error text check (last_error is null or char_length(last_error) <= 2000),
  consecutive_failures integer not null default 0 check (consecutive_failures >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index repositories_status_idx on public.repositories (status, last_synced_at);
create index repositories_owner_idx on public.repositories (owner_id);

-- ---------------------------------------------------------------------------
-- repository_apps
-- ---------------------------------------------------------------------------
create table public.repository_apps (
  id uuid primary key default gen_random_uuid(),
  repository_id uuid not null references public.repositories (id) on delete cascade,
  app_id uuid references public.apps (id) on delete set null,
  external_bundle_id text not null check (char_length(external_bundle_id) between 1 and 255),
  external_name text not null check (char_length(external_name) between 1 and 200),
  external_version text check (external_version is null or char_length(external_version) <= 64),
  external_download_url text check (external_download_url is null or char_length(external_download_url) <= 2048),
  external_payload jsonb,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (repository_id, external_bundle_id)
);

create index repository_apps_app_idx on public.repository_apps (app_id);
create index repository_apps_unmatched_idx on public.repository_apps (external_bundle_id) where app_id is null;

-- ---------------------------------------------------------------------------
-- submissions
-- ---------------------------------------------------------------------------
create table public.submissions (
  id uuid primary key default gen_random_uuid(),
  submitter_id uuid not null references public.profiles (id) on delete cascade,
  kind public.submission_kind not null,
  status public.submission_status not null default 'draft',
  app_id uuid references public.apps (id) on delete set null,
  artifact_id uuid references public.artifacts (id) on delete set null,
  repository_id uuid references public.repositories (id) on delete set null,
  payload jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object'),
  claimed_rights_status public.rights_status not null default 'unverified',
  rights_evidence text check (rights_evidence is null or char_length(rights_evidence) <= 4000),
  reviewer_id uuid references public.profiles (id) on delete set null,
  review_notes text check (review_notes is null or char_length(review_notes) <= 4000),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint submissions_new_version_needs_app
    check (kind <> 'new_version' or app_id is not null),
  constraint submissions_repository_needs_target
    check (kind <> 'repository' or repository_id is not null or payload ? 'source_url'),
  constraint submissions_review_fields
    check ((status in ('approved', 'rejected')) = (reviewed_at is not null)),
  constraint submissions_claim_needs_evidence
    check (claimed_rights_status = 'unverified' or rights_evidence is not null)
);

create index submissions_submitter_idx on public.submissions (submitter_id, created_at desc);
create index submissions_queue_idx on public.submissions (status, created_at)
  where status in ('submitted', 'in_review');

-- ---------------------------------------------------------------------------
-- app_categories
-- ---------------------------------------------------------------------------
create table public.app_categories (
  app_id uuid not null references public.apps (id) on delete cascade,
  category_id uuid not null references public.categories (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (app_id, category_id)
);

create index app_categories_category_idx on public.app_categories (category_id, app_id);

-- ---------------------------------------------------------------------------
-- favorites
-- ---------------------------------------------------------------------------
create table public.favorites (
  user_id uuid not null references public.profiles (id) on delete cascade,
  app_id uuid not null references public.apps (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, app_id)
);

create index favorites_app_idx on public.favorites (app_id);
create index favorites_user_recent_idx on public.favorites (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- reports
-- ---------------------------------------------------------------------------
create table public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid references public.profiles (id) on delete set null,
  app_id uuid references public.apps (id) on delete cascade,
  artifact_id uuid references public.artifacts (id) on delete cascade,
  reason public.report_reason not null,
  details text not null check (char_length(details) between 10 and 4000),
  status public.report_status not null default 'open',
  handled_by uuid references public.profiles (id) on delete set null,
  handled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint reports_target check (app_id is not null or artifact_id is not null),
  constraint reports_handled_fields
    check ((status in ('resolved', 'dismissed')) = (handled_at is not null))
);

create index reports_queue_idx on public.reports (status, created_at) where status in ('open', 'triaged');
create index reports_app_idx on public.reports (app_id);
create index reports_artifact_idx on public.reports (artifact_id);
create index reports_reporter_idx on public.reports (reporter_id, created_at desc);

-- ---------------------------------------------------------------------------
-- ingestion_jobs
-- ---------------------------------------------------------------------------
create table public.ingestion_jobs (
  id uuid primary key default gen_random_uuid(),
  type public.job_type not null,
  status public.job_status not null default 'queued',
  repository_id uuid references public.repositories (id) on delete cascade,
  artifact_id uuid references public.artifacts (id) on delete cascade,
  payload jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object'),
  priority smallint not null default 0 check (priority between -10 and 10),
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 5 check (max_attempts between 1 and 20),
  run_after timestamptz not null default now(),
  locked_at timestamptz,
  locked_by text check (locked_by is null or char_length(locked_by) <= 128),
  last_error text check (last_error is null or char_length(last_error) <= 4000),
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ingestion_jobs_target check (
    (type = 'repository_sync' and repository_id is not null and artifact_id is null)
    or (type in ('artifact_inspect', 'artifact_scan', 'artifact_purge')
        and artifact_id is not null and repository_id is null)
  ),
  constraint ingestion_jobs_lock_fields check ((status = 'running') = (locked_at is not null)),
  constraint ingestion_jobs_attempts check (attempts <= max_attempts)
);

create index ingestion_jobs_claim_idx on public.ingestion_jobs (priority desc, run_after)
  where status = 'queued';
create unique index ingestion_jobs_active_repository_uidx on public.ingestion_jobs (type, repository_id)
  where status in ('queued', 'running') and repository_id is not null;
create unique index ingestion_jobs_active_artifact_uidx on public.ingestion_jobs (type, artifact_id)
  where status in ('queued', 'running') and artifact_id is not null;
create index ingestion_jobs_repository_idx on public.ingestion_jobs (repository_id);
create index ingestion_jobs_artifact_idx on public.ingestion_jobs (artifact_id);

-- ---------------------------------------------------------------------------
-- audit_logs
-- ---------------------------------------------------------------------------
create table public.audit_logs (
  id bigint generated always as identity primary key,
  actor_id uuid references public.profiles (id) on delete set null,
  action text not null check (action ~ '^[a-z_.]{2,64}$'),
  entity_type text not null check (entity_type ~ '^[a-z_]{2,64}$'),
  entity_id uuid,
  before jsonb,
  after jsonb,
  created_at timestamptz not null default now()
);

create index audit_logs_entity_idx on public.audit_logs (entity_type, entity_id, created_at desc);
create index audit_logs_actor_idx on public.audit_logs (actor_id, created_at desc);
create index audit_logs_created_idx on public.audit_logs (created_at desc);
