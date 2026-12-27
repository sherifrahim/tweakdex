-- Helper functions, triggers, audit logging, the distribution gate and job enqueueing.

-- ---------------------------------------------------------------------------
-- Role helpers (app_private, not exposed over PostgREST)
-- ---------------------------------------------------------------------------
create or replace function app_private.current_user_role()
returns public.user_role
language sql stable security definer
set search_path = ''
as $$
  select p.role from public.profiles p where p.id = (select auth.uid());
$$;

create or replace function app_private.is_staff()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select coalesce(app_private.current_user_role() in ('moderator', 'admin'), false);
$$;

create or replace function app_private.is_admin()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select coalesce(app_private.current_user_role() = 'admin', false);
$$;

-- The role claimed by the request JWT ('anon', 'authenticated', 'service_role'), or null outside PostgREST.
create or replace function app_private.request_role()
returns text
language sql stable
set search_path = ''
as $$
  select nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role';
$$;

-- True for trusted server-side callers: the service role, or a direct owner session (migrations, SQL editor).
-- Uses the SET ROLE value and session_user, which security definer functions do not change,
-- rather than current_user, which inside a definer function is always the owner.
create or replace function app_private.is_trusted_backend()
returns boolean
language sql stable
set search_path = ''
as $$
  select coalesce(app_private.request_role() = 'service_role', false)
      or current_setting('role') = 'service_role'
      or (current_setting('role') = 'none' and session_user in ('postgres', 'supabase_admin'));
$$;

revoke all on function app_private.current_user_role() from public;
revoke all on function app_private.is_staff() from public;
revoke all on function app_private.is_admin() from public;
revoke all on function app_private.request_role() from public;
revoke all on function app_private.is_trusted_backend() from public;
grant execute on function app_private.current_user_role() to anon, authenticated, service_role;
grant execute on function app_private.is_staff() to anon, authenticated, service_role;
grant execute on function app_private.is_admin() to anon, authenticated, service_role;
grant execute on function app_private.request_role() to anon, authenticated, service_role;
grant execute on function app_private.is_trusted_backend() to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- updated_at maintenance
-- ---------------------------------------------------------------------------
create or replace function app_private.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array[
    'profiles', 'categories', 'apps', 'app_versions', 'artifacts', 'repositories',
    'repository_apps', 'submissions', 'reports', 'ingestion_jobs'
  ] loop
    execute format(
      'create trigger %I before update on public.%I for each row execute function app_private.touch_updated_at()',
      t || '_touch_updated_at', t
    );
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Profile creation on signup
-- ---------------------------------------------------------------------------
create or replace function app_private.handle_new_user()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_name text;
begin
  v_name := left(nullif(trim(coalesce(
    new.raw_user_meta_data ->> 'full_name',
    new.raw_user_meta_data ->> 'name',
    new.raw_user_meta_data ->> 'user_name'
  )), ''), 64);
  insert into public.profiles (id, display_name) values (new.id, v_name)
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function app_private.handle_new_user();

-- ---------------------------------------------------------------------------
-- Role changes: only admins or trusted backends
-- ---------------------------------------------------------------------------
create or replace function app_private.guard_profile_role()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.role is distinct from old.role
     and not (app_private.is_admin() or app_private.is_trusted_backend()) then
    raise exception 'only administrators can change roles' using errcode = '42501';
  end if;
  if new.id is distinct from old.id then
    raise exception 'profile id is immutable' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger profiles_guard_role
  before update on public.profiles
  for each row execute function app_private.guard_profile_role();

-- ---------------------------------------------------------------------------
-- Submissions: non-staff may only draft, submit and withdraw their own
-- ---------------------------------------------------------------------------
create or replace function app_private.guard_submission()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_recent integer;
begin
  if app_private.is_staff() or app_private.is_trusted_backend() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.status not in ('draft', 'submitted') then
      raise exception 'new submissions must be draft or submitted' using errcode = '42501';
    end if;
    if new.reviewer_id is not null or new.review_notes is not null or new.reviewed_at is not null then
      raise exception 'review fields are staff only' using errcode = '42501';
    end if;
    select count(*) into v_recent from public.submissions s
      where s.submitter_id = new.submitter_id and s.created_at > now() - interval '1 hour';
    if v_recent >= 20 then
      raise exception 'submission rate limit reached' using errcode = 'P0001', hint = 'rate_limited';
    end if;
    return new;
  end if;

  -- UPDATE
  if old.status not in ('draft', 'submitted') then
    raise exception 'submission is locked for review' using errcode = '42501';
  end if;
  if not (
    new.status = old.status
    or (old.status = 'draft' and new.status in ('submitted', 'withdrawn'))
    or (old.status = 'submitted' and new.status in ('draft', 'withdrawn'))
  ) then
    raise exception 'invalid status transition % -> %', old.status, new.status using errcode = '42501';
  end if;
  if new.reviewer_id is distinct from old.reviewer_id
     or new.review_notes is distinct from old.review_notes
     or new.reviewed_at is distinct from old.reviewed_at
     or new.submitter_id is distinct from old.submitter_id then
    raise exception 'review and ownership fields are staff only' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger submissions_guard
  before insert or update on public.submissions
  for each row execute function app_private.guard_submission();

-- ---------------------------------------------------------------------------
-- Reports: per-user rate limit
-- ---------------------------------------------------------------------------
create or replace function app_private.guard_report()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_recent integer;
begin
  if app_private.is_staff() or app_private.is_trusted_backend() then
    return new;
  end if;
  select count(*) into v_recent from public.reports r
    where r.reporter_id = new.reporter_id and r.created_at > now() - interval '1 hour';
  if v_recent >= 10 then
    raise exception 'report rate limit reached' using errcode = 'P0001', hint = 'rate_limited';
  end if;
  return new;
end;
$$;

create trigger reports_guard
  before insert on public.reports
  for each row execute function app_private.guard_report();

-- ---------------------------------------------------------------------------
-- Security scans: a malicious verdict flags the artifact immediately
-- ---------------------------------------------------------------------------
create or replace function app_private.flag_artifact_on_malicious_scan()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if new.verdict = 'malicious' then
    update public.artifacts a
      set status = 'flagged'
      where a.id = new.artifact_id and a.status not in ('rejected', 'flagged');
  end if;
  return new;
end;
$$;

create trigger security_scans_flag_malicious
  after insert or update of verdict on public.security_scans
  for each row execute function app_private.flag_artifact_on_malicious_scan();

-- ---------------------------------------------------------------------------
-- Audit logging
-- ---------------------------------------------------------------------------
create or replace function app_private.audit_row()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_before jsonb;
  v_after jsonb;
  v_id uuid;
begin
  if tg_op in ('UPDATE', 'DELETE') then
    v_before := to_jsonb(old) - 'search_vector';
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    v_after := to_jsonb(new) - 'search_vector';
  end if;
  if tg_op = 'UPDATE' and v_before = v_after then
    return null;
  end if;
  v_id := coalesce((v_after ->> 'id')::uuid, (v_before ->> 'id')::uuid);
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, before, after)
  values (
    (select auth.uid()),
    tg_table_name || '.' || lower(tg_op),
    tg_table_name,
    v_id,
    v_before,
    v_after
  );
  return null;
end;
$$;

create trigger apps_audit after insert or update or delete on public.apps
  for each row execute function app_private.audit_row();
create trigger artifacts_audit after insert or update or delete on public.artifacts
  for each row execute function app_private.audit_row();
create trigger repositories_audit after insert or update or delete on public.repositories
  for each row execute function app_private.audit_row();
create trigger submissions_audit after update or delete on public.submissions
  for each row execute function app_private.audit_row();
create trigger reports_audit after update on public.reports
  for each row execute function app_private.audit_row();
create trigger profiles_role_audit after update of role on public.profiles
  for each row when (old.role is distinct from new.role)
  execute function app_private.audit_row();

-- audit_logs is append-only for every role, owner included.
create or replace function app_private.block_audit_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'audit_logs is append-only' using errcode = '42501';
end;
$$;

create trigger audit_logs_no_update before update or delete on public.audit_logs
  for each row execute function app_private.block_audit_mutation();
create trigger audit_logs_no_truncate before truncate on public.audit_logs
  for each statement execute function app_private.block_audit_mutation();

-- Server code records events that are not row changes (for example a download URL issued).
create or replace function public.log_audit_event(
  p_action text,
  p_entity_type text,
  p_entity_id uuid,
  p_details jsonb default null
)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if not (app_private.is_trusted_backend() or app_private.is_staff()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, after)
  values ((select auth.uid()), p_action, p_entity_type, p_entity_id, p_details);
end;
$$;

revoke all on function public.log_audit_event(text, text, uuid, jsonb) from public, anon;
grant execute on function public.log_audit_event(text, text, uuid, jsonb) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Distribution gate
-- ---------------------------------------------------------------------------
create or replace function public.artifact_is_distributable(p_artifact_id uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.artifacts ar
    join public.app_versions v on v.id = ar.app_version_id
    join public.apps a on a.id = v.app_id
    where ar.id = p_artifact_id
      and ar.status = 'published'
      and ar.storage_key is not null
      and ar.storage_bucket = 'artifacts'
      and ar.purged_at is null
      and ar.is_encrypted = false
      and ar.rights_status in ('open_source', 'authorized_modified')
      and a.rights_status in ('open_source', 'authorized_modified')
      and a.rights_verified_at is not null
      and a.moderation_status = 'approved'
      and exists (
        select 1 from public.security_scans s
        where s.artifact_id = ar.id and s.verdict = 'clean'
      )
      and not exists (
        select 1 from public.security_scans s
        where s.artifact_id = ar.id and s.verdict in ('malicious', 'suspicious')
      )
  );
$$;

revoke all on function public.artifact_is_distributable(uuid) from public;
grant execute on function public.artifact_is_distributable(uuid) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Job enqueueing (staff and trusted backends only), deduplicated per target
-- ---------------------------------------------------------------------------
create or replace function public.enqueue_job(
  p_type public.job_type,
  p_repository_id uuid default null,
  p_artifact_id uuid default null,
  p_payload jsonb default '{}'::jsonb,
  p_priority smallint default 0
)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not (app_private.is_staff() or app_private.is_trusted_backend()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  select j.id into v_id from public.ingestion_jobs j
  where j.type = p_type
    and j.status in ('queued', 'running')
    and j.repository_id is not distinct from p_repository_id
    and j.artifact_id is not distinct from p_artifact_id
  limit 1;
  if v_id is not null then
    return v_id;
  end if;

  begin
    insert into public.ingestion_jobs (type, repository_id, artifact_id, payload, priority)
    values (p_type, p_repository_id, p_artifact_id, coalesce(p_payload, '{}'::jsonb), p_priority)
    returning id into v_id;
  exception when unique_violation then
    select j.id into v_id from public.ingestion_jobs j
    where j.type = p_type and j.status in ('queued', 'running')
      and j.repository_id is not distinct from p_repository_id
      and j.artifact_id is not distinct from p_artifact_id
    limit 1;
  end;

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, after)
  values ((select auth.uid()), 'job.enqueued', 'ingestion_jobs', v_id,
          jsonb_build_object('type', p_type, 'repository_id', p_repository_id, 'artifact_id', p_artifact_id));
  return v_id;
end;
$$;

revoke all on function public.enqueue_job(public.job_type, uuid, uuid, jsonb, smallint) from public, anon;
grant execute on function public.enqueue_job(public.job_type, uuid, uuid, jsonb, smallint)
  to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Catalogue search (RLS still applies: security invoker)
-- ---------------------------------------------------------------------------
create or replace function public.search_apps(
  p_query text default null,
  p_category text default null,
  p_rights public.rights_status default null,
  p_limit integer default 24,
  p_offset_rank real default null,
  p_offset_id uuid default null
)
returns table (
  id uuid,
  slug text,
  name text,
  subtitle text,
  developer_name text,
  icon_url text,
  rights_status public.rights_status,
  is_featured boolean,
  updated_at timestamptz,
  rank real
)
language sql stable security invoker
set search_path = ''
as $$
  with q as (
    select
      nullif(trim(p_query), '') as raw,
      case when nullif(trim(p_query), '') is null then null
           else websearch_to_tsquery('simple'::regconfig, trim(p_query)) end as ts
  ),
  scored as (
    select
      a.id, a.slug::text as slug, a.name, a.subtitle, a.developer_name, a.icon_url,
      a.rights_status, a.is_featured, a.updated_at,
      case when (select raw from q) is null then 0::real
           else (ts_rank(a.search_vector, (select ts from q)) * 2
                 + extensions.similarity(a.name, (select raw from q)))::real end as rank
    from public.apps a
    where a.moderation_status = 'approved'
      and (p_rights is null or a.rights_status = p_rights)
      and (p_category is null or exists (
        select 1 from public.app_categories ac
        join public.categories c on c.id = ac.category_id
        where ac.app_id = a.id and c.slug = p_category::extensions.citext
      ))
      and (
        (select raw from q) is null
        or a.search_vector @@ (select ts from q)
        or extensions.similarity(a.name, (select raw from q)) > 0.3
      )
  )
  select s.* from scored s
  where p_offset_id is null
     or (s.rank, s.id) < (p_offset_rank, p_offset_id)
  order by s.rank desc, s.id desc
  limit least(greatest(coalesce(p_limit, 24), 1), 50);
$$;

grant execute on function public.search_apps(text, text, public.rights_status, integer, real, uuid)
  to anon, authenticated, service_role;
