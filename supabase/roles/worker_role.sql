-- Login role for the Python worker. Run once per environment as the postgres user:
--   psql "$DATABASE_URL" -v worker_password="'choose-a-long-random-password'" -f supabase/roles/worker_role.sql
-- The worker connects directly to Postgres (not through PostgREST) with least-privilege grants.

set client_min_messages = warning;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'ios_worker') then
    create role ios_worker login noinherit;
  end if;
end;
$$;

alter role ios_worker with password :worker_password;

grant usage on schema public, extensions to ios_worker;

grant select, update on public.ingestion_jobs to ios_worker;
grant insert on public.ingestion_jobs to ios_worker;
grant select (id, name, slug, source_url, format, status, etag, sync_interval_minutes, last_synced_at,
  last_attempt_at, last_sync_stats, consecutive_failures) on public.repositories to ios_worker;
grant update (etag, last_synced_at, last_attempt_at, last_sync_status, last_error, last_sync_stats,
  consecutive_failures, status) on public.repositories to ios_worker;
revoke insert, update on public.repository_apps from ios_worker;
grant select on public.repository_apps to ios_worker;
-- Column lists leave out version_source: only staff decide which listing feeds an app's versions.
grant insert (repository_id, app_id, external_bundle_id, external_name, external_version, external_download_url,
  external_payload, last_seen_at) on public.repository_apps to ios_worker;
grant update (app_id, external_name, external_version, external_download_url, external_payload, last_seen_at)
  on public.repository_apps to ios_worker;
grant select (id, bundle_id, rights_status, rights_verified_at, moderation_status) on public.apps to ios_worker;
-- Version metadata from listings that staff marked as an app's version source (see the policy below).
grant select (id, app_id, version, build, source_repository_id) on public.app_versions to ios_worker;
grant insert (app_id, version, build, min_os_version, release_notes, released_at, source_repository_id)
  on public.app_versions to ios_worker;
grant select on public.artifacts to ios_worker;
grant update (status, storage_bucket, storage_key, purged_at, bundle_id, version, build,
  min_os_version, team_id, signing_identity, is_encrypted, entitlements, provisioning,
  inspection, inspected_at) on public.artifacts to ios_worker;
grant select, insert on public.security_scans to ios_worker;
grant insert on public.audit_logs to ios_worker;

drop policy if exists ingestion_jobs_worker on public.ingestion_jobs;
create policy ingestion_jobs_worker on public.ingestion_jobs
  for all to ios_worker using (true) with check (true);
drop policy if exists repositories_worker on public.repositories;
create policy repositories_worker on public.repositories
  for all to ios_worker using (status in ('active', 'failing')) with check (status in ('active', 'failing'));
drop policy if exists repository_apps_worker on public.repository_apps;
create policy repository_apps_worker on public.repository_apps
  for all to ios_worker using (true) with check (true);
drop policy if exists apps_worker on public.apps;
create policy apps_worker on public.apps for select to ios_worker using (true);
drop policy if exists app_versions_worker_select on public.app_versions;
create policy app_versions_worker_select on public.app_versions for select to ios_worker using (true);
drop policy if exists app_versions_worker_insert on public.app_versions;
create policy app_versions_worker_insert on public.app_versions
  for insert to ios_worker
  with check (exists (
    select 1 from public.repository_apps ra
    where ra.app_id = app_versions.app_id
      and ra.repository_id = app_versions.source_repository_id
      and ra.version_source
  ));
drop policy if exists artifacts_worker on public.artifacts;
create policy artifacts_worker on public.artifacts
  for all to ios_worker using (true) with check (status <> 'published');
drop policy if exists security_scans_worker on public.security_scans;
create policy security_scans_worker on public.security_scans
  for all to ios_worker using (true) with check (true);
drop policy if exists audit_logs_worker on public.audit_logs;
create policy audit_logs_worker on public.audit_logs
  for insert to ios_worker with check (actor_id is null);

-- Milestone 7: the worker finishes promotions and runs the distribution maintenance sweep.
grant execute on function public.complete_promotion(uuid, text) to ios_worker;
grant execute on function public.enqueue_distribution_maintenance() to ios_worker;

-- Milestone 8: email digests.
grant execute on function public.due_email_digests(integer) to ios_worker;
grant execute on function public.record_email_digest(uuid, uuid[]) to ios_worker;

-- Milestone 8: web push.
grant execute on function public.due_push_notifications(integer) to ios_worker;
grant execute on function public.record_push_result(uuid, boolean, boolean) to ios_worker;
grant execute on function public.mark_notifications_pushed(uuid[]) to ios_worker;
