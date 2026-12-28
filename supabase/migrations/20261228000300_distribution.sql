-- Milestone 7: secure package distribution.
--
-- Flow: a user with a draft or submitted app submission requests an upload (request_upload) and gets a
-- quarantine key; the web server presigns a PUT for it; complete_upload queues static inspection; the
-- worker inspects and scans; staff publish (publish_artifact), which queues promotion; the worker copies
-- the file into the artifacts bucket, verifies it and calls complete_promotion; downloads go through
-- authorize_download and a short-lived presigned GET. Takedowns withdraw and purge. A maintenance sweep
-- purges abandoned, rejected and never-verified binaries.
--
-- The distribution gate is enforced by a trigger on artifacts, so no path (staff SQL, worker, service
-- role) can publish a stored binary that fails it.

-- ---------------------------------------------------------------------------
-- Columns and tables
-- ---------------------------------------------------------------------------
alter table public.artifacts
  add column upload_expires_at timestamptz,
  add column upload_completed_at timestamptz,
  add column published_at timestamptz,
  add column withdrawn_reason text check (withdrawn_reason is null or char_length(withdrawn_reason) <= 500);

grant select (upload_expires_at, upload_completed_at, published_at) on public.artifacts to anon, authenticated;

alter table public.ingestion_jobs drop constraint ingestion_jobs_target;
alter table public.ingestion_jobs add constraint ingestion_jobs_target check (
  (type = 'repository_sync' and repository_id is not null and artifact_id is null)
  or (type in ('artifact_inspect', 'artifact_scan', 'artifact_purge', 'artifact_promote')
      and artifact_id is not null and repository_id is null)
);

-- One row per authorised download: the per-user rate limit and download counts.
create table public.artifact_downloads (
  id bigint generated always as identity primary key,
  artifact_id uuid not null references public.artifacts (id) on delete cascade,
  user_id uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index artifact_downloads_user_idx on public.artifact_downloads (user_id, created_at desc);
create index artifact_downloads_artifact_idx on public.artifact_downloads (artifact_id);
alter table public.artifact_downloads enable row level security;
grant select on public.artifact_downloads to authenticated;
create policy artifact_downloads_select_staff on public.artifact_downloads
  for select to authenticated using ((select app_private.is_staff()));

create index artifacts_upload_pending_idx on public.artifacts (upload_expires_at)
  where upload_completed_at is null and upload_expires_at is not null;

-- ---------------------------------------------------------------------------
-- The gate
-- ---------------------------------------------------------------------------
-- Why a stored artifact may not be distributed, or null when it may. Ignores status, so it can check a
-- row before it is published. Reads scans and the app as the function owner.
create or replace function app_private.gate_violation(p_artifact public.artifacts)
returns text
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_app public.apps;
begin
  if p_artifact.app_version_id is null then return 'the package is not linked to a version'; end if;
  select a.* into v_app from public.app_versions v join public.apps a on a.id = v.app_id
    where v.id = p_artifact.app_version_id;
  if not found then return 'the version does not exist'; end if;
  if v_app.moderation_status <> 'approved' then return 'the app is not approved'; end if;
  if v_app.rights_status not in ('open_source', 'authorized_modified') or v_app.rights_verified_at is null then
    return 'the app''s redistribution rights are not verified';
  end if;
  if p_artifact.rights_status not in ('open_source', 'authorized_modified') then
    return 'the package''s rights are unverified';
  end if;
  if p_artifact.storage_bucket is distinct from 'artifacts' or p_artifact.storage_key is null then
    return 'the package is not in the artifacts bucket';
  end if;
  if p_artifact.purged_at is not null then return 'the package was purged'; end if;
  if p_artifact.inspected_at is null then return 'the package has not been inspected'; end if;
  if p_artifact.is_encrypted is distinct from false then return 'the package is encrypted or its encryption is unknown'; end if;
  if p_artifact.bundle_id is distinct from v_app.bundle_id then
    return 'the package bundle ID does not match the app';
  end if;
  if not exists (select 1 from public.security_scans s where s.artifact_id = p_artifact.id and s.verdict = 'clean') then
    return 'the package has no clean malware scan';
  end if;
  if exists (select 1 from public.security_scans s
             where s.artifact_id = p_artifact.id and s.verdict in ('malicious', 'suspicious')) then
    return 'a malware scan flagged the package';
  end if;
  return null;
end;
$$;
revoke all on function app_private.gate_violation(public.artifacts) from public;

-- Runs after the row's own constraints, so a row that breaks a constraint reports that constraint first.
create or replace function app_private.enforce_distribution_gate()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_reason text;
begin
  -- Published metadata-only rows (no stored file) are allowed: the catalogue lists them, nobody downloads them.
  if new.status = 'published' and new.storage_key is not null then
    v_reason := app_private.gate_violation(new);
    if v_reason is not null then
      raise exception 'distribution gate: %', v_reason using errcode = '42501', hint = 'tweakdex';
    end if;
  end if;
  return null;
end;
$$;

create or replace function app_private.stamp_published_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'published' and (tg_op = 'INSERT' or old.status is distinct from 'published') then
    new.published_at := now();
  end if;
  return new;
end;
$$;

create trigger artifacts_stamp_published_at
  before insert or update on public.artifacts
  for each row execute function app_private.stamp_published_at();

create trigger artifacts_distribution_gate
  after insert or update on public.artifacts
  for each row execute function app_private.enforce_distribution_gate();

-- The public gate used by the catalogue and the download endpoint.
create or replace function public.artifact_is_distributable(p_artifact_id uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.artifacts ar
    where ar.id = p_artifact_id
      and ar.status = 'published'
      and app_private.gate_violation(ar) is null
  );
$$;

-- ---------------------------------------------------------------------------
-- Uploads
-- ---------------------------------------------------------------------------
create or replace function public.request_upload(p_submission_id uuid, p_sha256 text, p_size_bytes bigint)
returns table (artifact_id uuid, storage_key text, expires_at timestamptz)
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_sub public.submissions;
  v_existing public.artifacts;
  v_id uuid := gen_random_uuid();
  v_key text;
  v_expires timestamptz := now() + interval '15 minutes';
  v_recent integer;
begin
  if v_uid is null then
    raise exception 'sign in to upload' using errcode = '42501', hint = 'tweakdex';
  end if;
  if p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'sha256 must be 64 lowercase hex characters' using errcode = '22023', hint = 'tweakdex';
  end if;
  if p_size_bytes is null or p_size_bytes < 1 or p_size_bytes > 4294967296 then
    raise exception 'size must be between 1 byte and 4 GiB' using errcode = '22023', hint = 'tweakdex';
  end if;

  select * into v_sub from public.submissions where id = p_submission_id for update;
  if not found or v_sub.submitter_id <> v_uid then
    raise exception 'submission not found' using errcode = 'P0002', hint = 'tweakdex';
  end if;
  if v_sub.kind not in ('new_app', 'new_version') then
    raise exception 'packages can only be attached to app or version submissions' using errcode = '22023', hint = 'tweakdex';
  end if;
  if v_sub.status not in ('draft', 'submitted') then
    raise exception 'submission is locked for review' using errcode = '55000', hint = 'tweakdex';
  end if;
  if v_sub.artifact_id is not null then
    raise exception 'this submission already has a package' using errcode = '23505', hint = 'tweakdex';
  end if;

  select count(*) into v_recent from public.artifacts a
    where a.uploaded_by = v_uid and a.created_at > now() - interval '1 hour';
  if v_recent >= 10 then
    raise exception 'upload rate limit reached' using errcode = 'P0001', hint = 'rate_limited';
  end if;

  -- The same file can be uploaded again only after an earlier attempt of the caller's own was purged.
  select * into v_existing from public.artifacts a where a.sha256 = p_sha256;
  if found then
    if v_existing.uploaded_by = v_uid and v_existing.status = 'rejected' and v_existing.storage_key is null then
      delete from public.artifacts a where a.id = v_existing.id;
    else
      raise exception 'this package is already known' using errcode = '23505', hint = 'tweakdex';
    end if;
  end if;

  v_key := 'uploads/' || v_uid::text || '/' || v_id::text || '.ipa';
  insert into public.artifacts (id, sha256, size_bytes, origin, uploaded_by, status, rights_status,
                                storage_bucket, storage_key, upload_expires_at)
  values (v_id, p_sha256, p_size_bytes, 'upload', v_uid, 'quarantined', 'unverified',
          'quarantine', v_key, v_expires);
  update public.submissions set artifact_id = v_id where id = v_sub.id;

  perform app_private.log_event('distribution.upload_requested', 'artifacts', v_id,
    jsonb_build_object('submission_id', v_sub.id, 'sha256', p_sha256, 'size_bytes', p_size_bytes));
  return query select v_id, v_key, v_expires;
end;
$$;

create or replace function public.complete_upload(p_artifact_id uuid)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_art public.artifacts;
  v_job uuid;
begin
  select * into v_art from public.artifacts where id = p_artifact_id for update;
  if not found or v_uid is null or v_art.uploaded_by is distinct from v_uid then
    raise exception 'upload not found' using errcode = 'P0002', hint = 'tweakdex';
  end if;
  if v_art.upload_completed_at is not null then
    raise exception 'upload is already complete' using errcode = '55000', hint = 'tweakdex';
  end if;
  if v_art.status <> 'quarantined' or v_art.storage_key is null
     or v_art.upload_expires_at is null or v_art.upload_expires_at < now() - interval '1 hour' then
    raise exception 'upload has expired; request a new one' using errcode = '55000', hint = 'tweakdex';
  end if;

  update public.artifacts set upload_completed_at = now() where id = v_art.id;
  insert into public.ingestion_jobs (type, artifact_id, priority) values ('artifact_inspect', v_art.id, 2)
    on conflict do nothing returning id into v_job;
  if v_job is null then
    select j.id into v_job from public.ingestion_jobs j
      where j.type = 'artifact_inspect' and j.artifact_id = v_art.id and j.status in ('queued', 'running');
  end if;
  perform app_private.log_event('distribution.upload_completed', 'artifacts', v_art.id, jsonb_build_object('job_id', v_job));
  return v_job;
end;
$$;

-- ---------------------------------------------------------------------------
-- Publishing (staff), then promotion (worker)
-- ---------------------------------------------------------------------------
create or replace function public.publish_artifact(
  p_artifact_id uuid,
  p_app_version_id uuid,
  p_rights public.rights_status,
  p_notes text default null
)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_actor uuid := app_private.require_staff();
  v_art public.artifacts;
  v_check public.artifacts;
  v_reason text;
  v_job uuid;
begin
  select * into v_art from public.artifacts where id = p_artifact_id for update;
  if not found then
    raise exception 'artifact not found' using errcode = 'P0002', hint = 'tweakdex';
  end if;
  if v_art.status <> 'ready' then
    raise exception 'only packages that passed inspection and scanning can be published (this one is %)', v_art.status
      using errcode = '55000', hint = 'tweakdex';
  end if;
  if v_art.storage_bucket is distinct from 'quarantine' then
    raise exception 'the package is not in quarantine' using errcode = '55000', hint = 'tweakdex';
  end if;
  if p_rights not in ('open_source', 'authorized_modified') then
    raise exception 'unverified packages are never distributed' using errcode = '22023', hint = 'tweakdex';
  end if;
  if v_art.uploaded_by = v_actor and not app_private.is_admin() then
    raise exception 'moderators cannot publish their own uploads' using errcode = '42501', hint = 'tweakdex';
  end if;

  -- Check the gate as it will stand once the file is in the artifacts bucket, so staff get the reason now.
  v_check := v_art;
  v_check.app_version_id := p_app_version_id;
  v_check.rights_status := p_rights;
  v_check.storage_bucket := 'artifacts';
  v_reason := app_private.gate_violation(v_check);
  if v_reason is not null then
    raise exception 'cannot publish: %', v_reason using errcode = '55000', hint = 'tweakdex';
  end if;

  update public.artifacts set app_version_id = p_app_version_id, rights_status = p_rights where id = v_art.id;
  insert into public.ingestion_jobs (type, artifact_id, priority, payload)
  values ('artifact_promote', v_art.id, 5, jsonb_build_object('requested_by', v_actor))
  on conflict do nothing returning id into v_job;
  if v_job is null then
    select j.id into v_job from public.ingestion_jobs j
      where j.type = 'artifact_promote' and j.artifact_id = v_art.id and j.status in ('queued', 'running');
  end if;
  perform app_private.log_event('distribution.publish_requested', 'artifacts', v_art.id, jsonb_build_object(
    'app_version_id', p_app_version_id, 'rights', p_rights, 'notes', nullif(trim(coalesce(p_notes, '')), ''),
    'job_id', v_job));
  return v_job;
end;
$$;

-- Called by the worker once the verified copy is in the artifacts bucket. The gate trigger re-checks
-- everything at this moment, so a takedown or rights change after publish_artifact still wins.
create or replace function public.complete_promotion(p_artifact_id uuid, p_storage_key text)
returns public.artifacts
language plpgsql security definer
set search_path = ''
as $$
declare
  v_art public.artifacts;
begin
  if p_storage_key is null or p_storage_key !~ '^packages/[0-9a-f]{2}/[0-9a-f]{64}\.ipa$' then
    raise exception 'invalid artifacts storage key' using errcode = '22023', hint = 'tweakdex';
  end if;
  select * into v_art from public.artifacts where id = p_artifact_id for update;
  if not found then
    raise exception 'artifact not found' using errcode = 'P0002', hint = 'tweakdex';
  end if;
  if v_art.status <> 'ready' or v_art.storage_bucket is distinct from 'quarantine' then
    raise exception 'artifact is % and cannot be promoted', v_art.status using errcode = '55000', hint = 'tweakdex';
  end if;
  if p_storage_key <> 'packages/' || left(v_art.sha256, 2) || '/' || v_art.sha256 || '.ipa' then
    raise exception 'storage key does not match the package hash' using errcode = '22023', hint = 'tweakdex';
  end if;
  update public.artifacts
    set status = 'published', storage_bucket = 'artifacts', storage_key = p_storage_key
    where id = v_art.id
    returning * into v_art;
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, after)
  values (null, 'distribution.published', 'artifacts', v_art.id,
          jsonb_build_object('storage_key', p_storage_key, 'sha256', v_art.sha256));
  return v_art;
end;
$$;

-- ---------------------------------------------------------------------------
-- Downloads
-- ---------------------------------------------------------------------------
create or replace function public.authorize_download(p_artifact_id uuid)
returns table (storage_key text, sha256 text, size_bytes bigint, file_name text)
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_recent integer;
begin
  if v_uid is null and not app_private.is_trusted_backend() then
    raise exception 'sign in to download' using errcode = '42501', hint = 'tweakdex';
  end if;
  if not public.artifact_is_distributable(p_artifact_id) then
    -- Same answer whether the artifact is missing, hidden or blocked by the gate.
    raise exception 'this package is not available for download' using errcode = 'P0002', hint = 'tweakdex';
  end if;
  if v_uid is not null then
    select count(*) into v_recent from public.artifact_downloads d
      where d.user_id = v_uid and d.created_at > now() - interval '1 hour';
    if v_recent >= 60 then
      raise exception 'download rate limit reached' using errcode = 'P0001', hint = 'rate_limited';
    end if;
  end if;
  insert into public.artifact_downloads (artifact_id, user_id) values (p_artifact_id, v_uid);
  return query
    select ar.storage_key, ar.sha256::text, ar.size_bytes,
           (a.slug::text || '-' || regexp_replace(v.version, '[^0-9A-Za-z.\-]', '', 'g') || '.ipa')
    from public.artifacts ar
    join public.app_versions v on v.id = ar.app_version_id
    join public.apps a on a.id = v.app_id
    where ar.id = p_artifact_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Takedowns (staff)
-- ---------------------------------------------------------------------------
create or replace function app_private.withdraw_artifact(p_artifact_id uuid, p_reason text, p_purge_reason text)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  v_art public.artifacts;
begin
  select * into v_art from public.artifacts where id = p_artifact_id for update;
  if not found then return false; end if;
  update public.artifacts
    set status = case when status in ('published', 'ready', 'scanning', 'inspecting', 'quarantined')
                      then 'withdrawn'::public.artifact_status else status end,
        withdrawn_reason = left(p_reason, 500)
    where id = v_art.id;
  if v_art.storage_key is not null then
    insert into public.ingestion_jobs (type, artifact_id, priority, payload)
    values ('artifact_purge', v_art.id, 10, jsonb_build_object('reason', p_purge_reason))
    on conflict do nothing;
  end if;
  return true;
end;
$$;
revoke all on function app_private.withdraw_artifact(uuid, text, text) from public;

create or replace function public.take_down_artifact(p_artifact_id uuid, p_reason text)
returns public.artifacts
language plpgsql security definer
set search_path = ''
as $$
declare
  v_actor uuid := app_private.require_staff();
  v_reason text := app_private.require_text(p_reason, 'A reason for the takedown', 5);
  v_art public.artifacts;
begin
  if not app_private.withdraw_artifact(p_artifact_id, v_reason, 'takedown') then
    raise exception 'artifact not found' using errcode = 'P0002', hint = 'tweakdex';
  end if;
  select * into v_art from public.artifacts where id = p_artifact_id;
  perform app_private.log_event('distribution.takedown', 'artifacts', p_artifact_id,
    jsonb_build_object('reason', v_reason, 'actor', v_actor));
  return v_art;
end;
$$;

-- Removes an app from the catalogue and withdraws and purges every stored package of it.
-- With a report id, that report is resolved with the reason as its notes.
create or replace function public.take_down_app(p_app_id uuid, p_reason text, p_report_id uuid default null)
returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  v_actor uuid := app_private.require_staff();
  v_reason text := app_private.require_text(p_reason, 'A reason for the takedown', 5);
  v_artifact uuid;
  v_count integer := 0;
begin
  update public.apps set moderation_status = 'removed', is_featured = false where id = p_app_id;
  if not found then
    raise exception 'app not found' using errcode = 'P0002', hint = 'tweakdex';
  end if;
  for v_artifact in
    select ar.id from public.artifacts ar join public.app_versions v on v.id = ar.app_version_id
    where v.app_id = p_app_id and (ar.storage_key is not null or ar.status = 'published')
  loop
    perform app_private.withdraw_artifact(v_artifact, v_reason, 'takedown');
    v_count := v_count + 1;
  end loop;
  if p_report_id is not null then
    update public.reports set status = 'resolved', handled_by = v_actor, handled_at = now(),
      resolution_notes = v_reason
      where id = p_report_id and status in ('open', 'triaged')
        and (app_id = p_app_id or artifact_id in (
          select ar.id from public.artifacts ar join public.app_versions v on v.id = ar.app_version_id
          where v.app_id = p_app_id));
  end if;
  perform app_private.log_event('distribution.app_takedown', 'apps', p_app_id,
    jsonb_build_object('reason', v_reason, 'artifacts_withdrawn', v_count, 'report_id', p_report_id));
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- Maintenance sweep (worker or service role): purge binaries that must not stay in storage.
-- ---------------------------------------------------------------------------
create or replace function public.enqueue_distribution_maintenance()
returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  v_count integer := 0;
  v_n integer;
begin
  -- Uploads that were requested and never completed.
  update public.artifacts
    set status = 'rejected',
        inspection = jsonb_build_object('error', jsonb_build_object('code', 'upload_abandoned',
                     'message', 'the upload was never completed'))
    where origin = 'upload' and upload_completed_at is null and upload_expires_at < now() - interval '1 hour'
      and status = 'quarantined' and storage_key is not null;

  with due as (
    select ar.id,
      case
        when ar.status = 'rejected' and ar.inspection #>> '{error,code}' = 'upload_abandoned' then 'upload_abandoned'
        when ar.status in ('rejected', 'flagged') and ar.updated_at < now() - interval '7 days' then 'rejected_retention'
        when ar.status = 'withdrawn' then 'withdrawn'
        when ar.status <> 'published' and exists (
          select 1 from public.submissions s where s.artifact_id = ar.id
            and s.status in ('rejected', 'withdrawn') and s.updated_at < now() - interval '1 day') then 'submission_closed'
        when ar.status <> 'published' and ar.rights_status = 'unverified'
             and ar.created_at < now() - interval '30 days' then 'rights_unverified_timeout'
      end as reason
    from public.artifacts ar
    where ar.storage_key is not null and ar.purged_at is null
  ), inserted as (
    insert into public.ingestion_jobs (type, artifact_id, priority, payload)
    select 'artifact_purge', d.id, 3, jsonb_build_object('reason', d.reason) from due d where d.reason is not null
    on conflict do nothing
    returning 1
  )
  select count(*) into v_n from inserted;
  v_count := v_count + v_n;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants. complete_promotion and enqueue_distribution_maintenance are also granted to ios_worker in
-- supabase/roles/worker_role.sql, because that role is created after the migrations.
-- ---------------------------------------------------------------------------
revoke all on function public.request_upload(uuid, text, bigint) from public, anon;
revoke all on function public.complete_upload(uuid) from public, anon;
revoke all on function public.publish_artifact(uuid, uuid, public.rights_status, text) from public, anon;
revoke all on function public.complete_promotion(uuid, text) from public, anon, authenticated;
revoke all on function public.authorize_download(uuid) from public, anon;
revoke all on function public.take_down_artifact(uuid, text) from public, anon;
revoke all on function public.take_down_app(uuid, text, uuid) from public, anon;
revoke all on function public.enqueue_distribution_maintenance() from public, anon, authenticated;

grant execute on function public.request_upload(uuid, text, bigint) to authenticated, service_role;
grant execute on function public.complete_upload(uuid) to authenticated, service_role;
grant execute on function public.publish_artifact(uuid, uuid, public.rights_status, text) to authenticated, service_role;
grant execute on function public.complete_promotion(uuid, text) to service_role;
grant execute on function public.authorize_download(uuid) to authenticated, service_role;
grant execute on function public.take_down_artifact(uuid, text) to authenticated, service_role;
grant execute on function public.take_down_app(uuid, text, uuid) to authenticated, service_role;
grant execute on function public.enqueue_distribution_maintenance() to service_role;
