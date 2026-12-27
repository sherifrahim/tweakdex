-- Row Level Security and privileges.
-- Every table in public has RLS enabled. Sensitive columns are hidden with column-level grants.

do $$
declare
  t text;
begin
  foreach t in array array[
    'profiles', 'categories', 'apps', 'app_versions', 'artifacts', 'security_scans',
    'repositories', 'repository_apps', 'submissions', 'app_categories', 'favorites',
    'reports', 'ingestion_jobs', 'audit_logs'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
  end loop;
end;
$$;

grant usage on schema public to anon, authenticated;

-- ---------------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------------
grant select (id, username, display_name, avatar_url, role, created_at)
  on public.profiles to anon, authenticated;
grant update (username, display_name, avatar_url, role) on public.profiles to authenticated;

create policy profiles_select_all on public.profiles
  for select to anon, authenticated using (true);

create policy profiles_update_self on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

create policy profiles_update_admin on public.profiles
  for update to authenticated
  using ((select app_private.is_admin()))
  with check ((select app_private.is_admin()));

-- ---------------------------------------------------------------------------
-- categories
-- ---------------------------------------------------------------------------
grant select on public.categories to anon, authenticated;
grant insert, update, delete on public.categories to authenticated;

create policy categories_select_all on public.categories
  for select to anon, authenticated using (true);
create policy categories_insert_staff on public.categories
  for insert to authenticated with check ((select app_private.is_staff()));
create policy categories_update_staff on public.categories
  for update to authenticated
  using ((select app_private.is_staff())) with check ((select app_private.is_staff()));
create policy categories_delete_admin on public.categories
  for delete to authenticated using ((select app_private.is_admin()));

-- ---------------------------------------------------------------------------
-- apps
-- ---------------------------------------------------------------------------
grant select on public.apps to anon, authenticated;
grant insert, update, delete on public.apps to authenticated;

create policy apps_select_public on public.apps
  for select to anon, authenticated using (moderation_status = 'approved');
create policy apps_select_own on public.apps
  for select to authenticated using (created_by = (select auth.uid()));
create policy apps_select_staff on public.apps
  for select to authenticated using ((select app_private.is_staff()));
create policy apps_insert_staff on public.apps
  for insert to authenticated with check ((select app_private.is_staff()));
create policy apps_update_staff on public.apps
  for update to authenticated
  using ((select app_private.is_staff())) with check ((select app_private.is_staff()));
create policy apps_delete_admin on public.apps
  for delete to authenticated using ((select app_private.is_admin()));

-- ---------------------------------------------------------------------------
-- app_versions
-- ---------------------------------------------------------------------------
grant select on public.app_versions to anon, authenticated;
grant insert, update, delete on public.app_versions to authenticated;

create policy app_versions_select_visible on public.app_versions
  for select to anon, authenticated
  using (exists (select 1 from public.apps a where a.id = app_versions.app_id));
create policy app_versions_write_staff on public.app_versions
  for all to authenticated
  using ((select app_private.is_staff())) with check ((select app_private.is_staff()));

-- ---------------------------------------------------------------------------
-- artifacts (storage location and source URL are never readable by clients)
-- ---------------------------------------------------------------------------
grant select (
  id, app_version_id, sha256, size_bytes, origin, uploaded_by, status, rights_status, purged_at,
  bundle_id, version, build, min_os_version, team_id, signing_identity, is_encrypted,
  entitlements, provisioning, inspection, inspected_at, created_at, updated_at
) on public.artifacts to anon, authenticated;
grant update (status, rights_status, app_version_id) on public.artifacts to authenticated;
grant delete on public.artifacts to authenticated;

create policy artifacts_select_published on public.artifacts
  for select to anon, authenticated
  using (
    status = 'published'
    and exists (
      select 1 from public.app_versions v
      join public.apps a on a.id = v.app_id
      where v.id = artifacts.app_version_id and a.moderation_status = 'approved'
    )
  );
create policy artifacts_select_own on public.artifacts
  for select to authenticated using (uploaded_by = (select auth.uid()));
create policy artifacts_select_staff on public.artifacts
  for select to authenticated using ((select app_private.is_staff()));
create policy artifacts_update_staff on public.artifacts
  for update to authenticated
  using ((select app_private.is_staff())) with check ((select app_private.is_staff()));
create policy artifacts_delete_admin on public.artifacts
  for delete to authenticated using ((select app_private.is_admin()));

-- ---------------------------------------------------------------------------
-- security_scans (written by the worker role only)
-- ---------------------------------------------------------------------------
grant select on public.security_scans to anon, authenticated;

create policy security_scans_select_visible on public.security_scans
  for select to anon, authenticated
  using (exists (select 1 from public.artifacts ar where ar.id = security_scans.artifact_id));

-- ---------------------------------------------------------------------------
-- repositories
-- ---------------------------------------------------------------------------
grant select (
  id, name, slug, source_url, format, description, homepage_url, status, owner_id,
  sync_interval_minutes, last_synced_at, last_sync_status, created_at, updated_at
) on public.repositories to anon, authenticated;
grant select (last_error, consecutive_failures, etag) on public.repositories to authenticated;
grant insert (name, slug, source_url, format, description, homepage_url, owner_id, status)
  on public.repositories to authenticated;
grant update (name, description, homepage_url, status, sync_interval_minutes)
  on public.repositories to authenticated;
grant delete on public.repositories to authenticated;

create policy repositories_select_active on public.repositories
  for select to anon, authenticated using (status = 'active');
create policy repositories_select_own on public.repositories
  for select to authenticated using (owner_id = (select auth.uid()));
create policy repositories_select_staff on public.repositories
  for select to authenticated using ((select app_private.is_staff()));
create policy repositories_insert_own_pending on public.repositories
  for insert to authenticated
  with check (owner_id = (select auth.uid()) and status = 'pending');
create policy repositories_update_staff on public.repositories
  for update to authenticated
  using ((select app_private.is_staff())) with check ((select app_private.is_staff()));
create policy repositories_delete_admin on public.repositories
  for delete to authenticated using ((select app_private.is_admin()));

-- ---------------------------------------------------------------------------
-- repository_apps (external download URLs are never readable by clients)
-- ---------------------------------------------------------------------------
grant select (
  id, repository_id, app_id, external_bundle_id, external_name, external_version,
  first_seen_at, last_seen_at, created_at, updated_at
) on public.repository_apps to anon, authenticated;
grant update (app_id) on public.repository_apps to authenticated;
grant delete on public.repository_apps to authenticated;

create policy repository_apps_select_visible on public.repository_apps
  for select to anon, authenticated
  using (exists (select 1 from public.repositories r where r.id = repository_apps.repository_id));
create policy repository_apps_update_staff on public.repository_apps
  for update to authenticated
  using ((select app_private.is_staff())) with check ((select app_private.is_staff()));
create policy repository_apps_delete_staff on public.repository_apps
  for delete to authenticated using ((select app_private.is_staff()));

-- ---------------------------------------------------------------------------
-- submissions
-- ---------------------------------------------------------------------------
grant select on public.submissions to authenticated;
grant insert (kind, status, app_id, artifact_id, repository_id, payload, claimed_rights_status,
  rights_evidence, submitter_id) on public.submissions to authenticated;
grant update (status, payload, claimed_rights_status, rights_evidence, app_id, artifact_id,
  repository_id, reviewer_id, review_notes, reviewed_at) on public.submissions to authenticated;

create policy submissions_select_own on public.submissions
  for select to authenticated using (submitter_id = (select auth.uid()));
create policy submissions_select_staff on public.submissions
  for select to authenticated using ((select app_private.is_staff()));
create policy submissions_insert_own on public.submissions
  for insert to authenticated with check (submitter_id = (select auth.uid()));
create policy submissions_update_own on public.submissions
  for update to authenticated
  using (submitter_id = (select auth.uid()))
  with check (submitter_id = (select auth.uid()));
create policy submissions_update_staff on public.submissions
  for update to authenticated
  using ((select app_private.is_staff())) with check ((select app_private.is_staff()));

-- ---------------------------------------------------------------------------
-- app_categories
-- ---------------------------------------------------------------------------
grant select on public.app_categories to anon, authenticated;
grant insert, delete on public.app_categories to authenticated;

create policy app_categories_select_visible on public.app_categories
  for select to anon, authenticated
  using (exists (select 1 from public.apps a where a.id = app_categories.app_id));
create policy app_categories_insert_staff on public.app_categories
  for insert to authenticated with check ((select app_private.is_staff()));
create policy app_categories_delete_staff on public.app_categories
  for delete to authenticated using ((select app_private.is_staff()));

-- ---------------------------------------------------------------------------
-- favorites
-- ---------------------------------------------------------------------------
grant select, insert, delete on public.favorites to authenticated;

create policy favorites_select_own on public.favorites
  for select to authenticated using (user_id = (select auth.uid()));
create policy favorites_insert_own on public.favorites
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.apps a where a.id = favorites.app_id)
  );
create policy favorites_delete_own on public.favorites
  for delete to authenticated using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- reports
-- ---------------------------------------------------------------------------
grant select on public.reports to authenticated;
grant insert (reporter_id, app_id, artifact_id, reason, details) on public.reports to authenticated;
grant update (status, handled_by, handled_at) on public.reports to authenticated;

create policy reports_select_own on public.reports
  for select to authenticated using (reporter_id = (select auth.uid()));
create policy reports_select_staff on public.reports
  for select to authenticated using ((select app_private.is_staff()));
create policy reports_insert_own on public.reports
  for insert to authenticated
  with check (reporter_id = (select auth.uid()) and status = 'open');
create policy reports_update_staff on public.reports
  for update to authenticated
  using ((select app_private.is_staff())) with check ((select app_private.is_staff()));

-- ---------------------------------------------------------------------------
-- ingestion_jobs (clients enqueue through public.enqueue_job only)
-- ---------------------------------------------------------------------------
grant select on public.ingestion_jobs to authenticated;
grant update (status) on public.ingestion_jobs to authenticated;

create policy ingestion_jobs_select_staff on public.ingestion_jobs
  for select to authenticated using ((select app_private.is_staff()));
create policy ingestion_jobs_cancel_staff on public.ingestion_jobs
  for update to authenticated
  using ((select app_private.is_staff()) and status = 'queued')
  with check ((select app_private.is_staff()) and status = 'cancelled');

-- ---------------------------------------------------------------------------
-- audit_logs (read by admins, written only by definer functions)
-- ---------------------------------------------------------------------------
grant select on public.audit_logs to authenticated;

create policy audit_logs_select_admin on public.audit_logs
  for select to authenticated using ((select app_private.is_admin()));

-- ---------------------------------------------------------------------------
-- New tables must opt in explicitly.
-- ---------------------------------------------------------------------------
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke execute on functions from anon, authenticated;
