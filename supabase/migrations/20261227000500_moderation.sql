-- Milestone 4: moderation.
-- Staff actions run through security-definer functions so each one is atomic, validated in one place
-- and recorded twice in audit_logs: the row-change entries written by the audit triggers, plus one
-- semantic entry ("moderation.*") that carries the reviewer's notes.
--
-- Errors raised here use hint 'tweakdex'. Their messages are written for staff and are safe to show.
--   22023 invalid input, 55000 wrong state, P0002 not found, 42501 not allowed.

-- ---------------------------------------------------------------------------
-- Schema additions
-- ---------------------------------------------------------------------------
alter table public.reports
  add column resolution_notes text
    check (resolution_notes is null or char_length(resolution_notes) <= 4000);

-- Categories and versions were not audited yet. Every staff write should be.
create trigger categories_audit after insert or update or delete on public.categories
  for each row execute function app_private.audit_row();
create trigger app_categories_audit after insert or delete on public.app_categories
  for each row execute function app_private.audit_row();
create trigger app_versions_audit after insert or update or delete on public.app_versions
  for each row execute function app_private.audit_row();

-- ---------------------------------------------------------------------------
-- Internal helpers
-- ---------------------------------------------------------------------------
create or replace function app_private.require_staff()
returns uuid
language plpgsql stable
set search_path = ''
as $$
begin
  if not app_private.is_staff() then
    raise exception 'staff only' using errcode = '42501', hint = 'tweakdex';
  end if;
  return (select auth.uid());
end;
$$;

create or replace function app_private.require_admin()
returns uuid
language plpgsql stable
set search_path = ''
as $$
begin
  if not app_private.is_admin() then
    raise exception 'administrators only' using errcode = '42501', hint = 'tweakdex';
  end if;
  return (select auth.uid());
end;
$$;

create or replace function app_private.log_event(
  p_action text, p_entity_type text, p_entity_id uuid, p_details jsonb
)
returns void
language sql security definer
set search_path = ''
as $$
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, after)
  values ((select auth.uid()), p_action, p_entity_type, p_entity_id, p_details);
$$;

create or replace function app_private.require_text(p_value text, p_label text, p_min integer default 3)
returns text
language plpgsql immutable
set search_path = ''
as $$
begin
  if p_value is null or char_length(trim(p_value)) < p_min then
    raise exception '% is required (at least % characters)', p_label, p_min using errcode = '22023', hint = 'tweakdex';
  end if;
  if char_length(p_value) > 4000 then
    raise exception '% is too long', p_label using errcode = '22023', hint = 'tweakdex';
  end if;
  return trim(p_value);
end;
$$;

-- Builds a URL slug from free text and makes it unique within apps or repositories.
-- Security definer so it sees every slug, including rows the caller cannot read.
create or replace function app_private.unique_slug(p_base text, p_table text)
returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  v_base text;
  v_candidate text;
  v_n integer := 1;
  v_taken boolean;
begin
  if p_table not in ('apps', 'repositories') then
    raise exception 'unsupported table %', p_table using errcode = '22023';
  end if;
  v_base := lower(coalesce(p_base, ''));
  v_base := regexp_replace(v_base, '[^a-z0-9]+', '-', 'g');
  v_base := regexp_replace(v_base, '(^-+|-+$)', '', 'g');
  v_base := left(v_base, 60);
  v_base := regexp_replace(v_base, '-+$', '');
  if v_base = '' then
    v_base := case when p_table = 'apps' then 'app' else 'repository' end;
  end if;
  v_candidate := v_base;
  loop
    execute format('select exists (select 1 from public.%I where slug = $1::extensions.citext)', p_table)
      into v_taken using v_candidate;
    exit when not v_taken;
    v_n := v_n + 1;
    v_candidate := v_base || '-' || v_n;
  end loop;
  return v_candidate;
end;
$$;

revoke all on function app_private.require_staff() from public;
revoke all on function app_private.require_admin() from public;
revoke all on function app_private.log_event(text, text, uuid, jsonb) from public;
revoke all on function app_private.require_text(text, text, integer) from public;
revoke all on function app_private.unique_slug(text, text) from public;
grant execute on function app_private.require_staff() to authenticated, service_role;
grant execute on function app_private.require_admin() to authenticated, service_role;
grant execute on function app_private.require_text(text, text, integer) to authenticated, service_role;
grant execute on function app_private.unique_slug(text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Submissions: start review, approve or reject
-- ---------------------------------------------------------------------------
create or replace function public.review_submission(
  p_submission_id uuid,
  p_decision text,
  p_notes text default null
)
returns public.submissions
language plpgsql security definer
set search_path = ''
as $$
declare
  v_actor uuid := app_private.require_staff();
  v_sub public.submissions;
  v_payload jsonb;
  v_app_id uuid;
  v_version_id uuid;
  v_notes text;
begin
  if p_decision not in ('start_review', 'approve', 'reject') then
    raise exception 'decision must be start_review, approve or reject' using errcode = '22023', hint = 'tweakdex';
  end if;

  select * into v_sub from public.submissions where id = p_submission_id for update;
  if not found then
    raise exception 'submission not found' using errcode = 'P0002', hint = 'tweakdex';
  end if;
  if v_sub.status not in ('submitted', 'in_review') then
    raise exception 'submission is % and cannot be reviewed', v_sub.status using errcode = '55000', hint = 'tweakdex';
  end if;
  if v_sub.submitter_id = v_actor and not app_private.is_admin() then
    raise exception 'moderators cannot review their own submissions' using errcode = '42501', hint = 'tweakdex';
  end if;

  v_payload := v_sub.payload;
  v_notes := nullif(trim(coalesce(p_notes, '')), '');

  if p_decision = 'start_review' then
    if v_sub.status = 'in_review' then
      raise exception 'submission is already in review' using errcode = '55000', hint = 'tweakdex';
    end if;
    update public.submissions set status = 'in_review', reviewer_id = v_actor
      where id = v_sub.id returning * into v_sub;

  elsif p_decision = 'reject' then
    v_notes := app_private.require_text(p_notes, 'A reason for rejection');
    if v_sub.kind = 'repository' and v_sub.repository_id is not null then
      update public.repositories set status = 'rejected'
        where id = v_sub.repository_id and status = 'pending';
    end if;
    update public.submissions
      set status = 'rejected', reviewer_id = v_actor, reviewed_at = now(), review_notes = v_notes
      where id = v_sub.id returning * into v_sub;

  else -- approve
    if v_sub.kind = 'new_app' then
      if v_sub.app_id is not null then
        update public.apps set moderation_status = 'approved' where id = v_sub.app_id;
        v_app_id := v_sub.app_id;
      else
        if nullif(trim(v_payload ->> 'name'), '') is null or nullif(trim(v_payload ->> 'bundle_id'), '') is null then
          raise exception 'the submission needs a name and bundle ID before it can be approved'
            using errcode = '22023', hint = 'tweakdex';
        end if;
        insert into public.apps (
          slug, name, subtitle, description, developer_name, bundle_id, homepage_url, source_code_url,
          license_spdx, icon_url, rights_status, moderation_status, created_by
        ) values (
          app_private.unique_slug(v_payload ->> 'name', 'apps'),
          left(trim(v_payload ->> 'name'), 120),
          nullif(left(trim(v_payload ->> 'subtitle'), 160), ''),
          nullif(trim(v_payload ->> 'description'), ''),
          nullif(left(trim(v_payload ->> 'developer_name'), 120), ''),
          trim(v_payload ->> 'bundle_id'),
          nullif(trim(v_payload ->> 'homepage_url'), ''),
          nullif(trim(v_payload ->> 'source_code_url'), ''),
          nullif(trim(v_payload ->> 'license_spdx'), ''),
          nullif(trim(v_payload ->> 'icon_url'), ''),
          -- Rights are never taken from the submitter. Staff verify them separately with evidence.
          'unverified',
          'approved',
          v_sub.submitter_id
        ) returning id into v_app_id;

        if jsonb_typeof(v_payload -> 'categories') = 'array' then
          insert into public.app_categories (app_id, category_id)
          select v_app_id, c.id from public.categories c
          where c.slug::text in (
            select value from jsonb_array_elements_text(v_payload -> 'categories') limit 3
          )
          on conflict do nothing;
        end if;
      end if;
      update public.submissions set app_id = v_app_id where id = v_sub.id;

    elsif v_sub.kind = 'new_version' then
      if nullif(trim(v_payload ->> 'version'), '') is null then
        raise exception 'the submission needs a version number before it can be approved'
          using errcode = '22023', hint = 'tweakdex';
      end if;
      insert into public.app_versions (app_id, version, build, min_os_version, release_notes, released_at)
      values (
        v_sub.app_id,
        trim(v_payload ->> 'version'),
        coalesce(nullif(trim(v_payload ->> 'build'), ''), ''),
        nullif(trim(v_payload ->> 'min_os_version'), ''),
        nullif(trim(v_payload ->> 'release_notes'), ''),
        now()
      )
      on conflict (app_id, version, build) do update set updated_at = now()
      returning id into v_version_id;
      if v_sub.artifact_id is not null then
        update public.artifacts set app_version_id = v_version_id
          where id = v_sub.artifact_id and app_version_id is null;
      end if;

    elsif v_sub.kind = 'repository' then
      if v_sub.repository_id is null then
        raise exception 'link the submission to a repository before approving it'
          using errcode = '55000', hint = 'tweakdex';
      end if;
      update public.repositories set status = 'active', consecutive_failures = 0
        where id = v_sub.repository_id and status in ('pending', 'rejected', 'paused');
      perform public.enqueue_job('repository_sync', v_sub.repository_id, null, '{}'::jsonb, 5::smallint);
    end if;

    update public.submissions
      set status = 'approved', reviewer_id = v_actor, reviewed_at = now(), review_notes = v_notes
      where id = v_sub.id returning * into v_sub;
  end if;

  perform app_private.log_event(
    'moderation.submission_' || p_decision, 'submissions', v_sub.id,
    jsonb_build_object('kind', v_sub.kind, 'status', v_sub.status, 'notes', v_notes,
                       'app_id', v_sub.app_id, 'repository_id', v_sub.repository_id)
  );
  return v_sub;
end;
$$;

-- ---------------------------------------------------------------------------
-- Rights verification with evidence
-- ---------------------------------------------------------------------------
create or replace function public.set_app_rights(
  p_app_id uuid,
  p_rights public.rights_status,
  p_evidence text,
  p_license_spdx text default null,
  p_source_code_url text default null
)
returns public.apps
language plpgsql security definer
set search_path = ''
as $$
declare
  v_actor uuid := app_private.require_staff();
  v_before public.apps;
  v_after public.apps;
  v_evidence text;
  v_purges integer := 0;
  v_artifact uuid;
begin
  select * into v_before from public.apps where id = p_app_id for update;
  if not found then
    raise exception 'app not found' using errcode = 'P0002', hint = 'tweakdex';
  end if;
  v_evidence := app_private.require_text(p_evidence,
    case when p_rights = 'unverified' then 'A reason' else 'Evidence of redistribution rights' end,
    case when p_rights = 'unverified' then 3 else 10 end);

  update public.apps set
    rights_status = p_rights,
    rights_evidence = v_evidence,
    license_spdx = coalesce(nullif(trim(p_license_spdx), ''), license_spdx),
    source_code_url = coalesce(nullif(trim(p_source_code_url), ''), source_code_url),
    rights_verified_by = case when p_rights = 'unverified' then null else v_actor end,
    rights_verified_at = case when p_rights = 'unverified' then null else now() end
  where id = p_app_id
  returning * into v_after;

  -- Losing verified rights means no binary of this app may stay in storage.
  if p_rights = 'unverified' then
    for v_artifact in
      select ar.id from public.artifacts ar
      join public.app_versions v on v.id = ar.app_version_id
      where v.app_id = p_app_id and ar.storage_key is not null and ar.purged_at is null
    loop
      perform public.enqueue_job('artifact_purge', null, v_artifact, '{"reason":"rights_unverified"}'::jsonb, 10::smallint);
      v_purges := v_purges + 1;
    end loop;
  end if;

  perform app_private.log_event('moderation.rights_set', 'apps', p_app_id, jsonb_build_object(
    'from', v_before.rights_status, 'to', v_after.rights_status, 'evidence', v_evidence,
    'purges_enqueued', v_purges
  ));
  return v_after;
end;
$$;

-- ---------------------------------------------------------------------------
-- Listing status and featuring
-- ---------------------------------------------------------------------------
create or replace function public.set_app_listing(
  p_app_id uuid,
  p_status public.moderation_status,
  p_featured boolean default null,
  p_reason text default null
)
returns public.apps
language plpgsql security definer
set search_path = ''
as $$
declare
  v_actor uuid := app_private.require_staff();
  v_before public.apps;
  v_after public.apps;
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
begin
  select * into v_before from public.apps where id = p_app_id for update;
  if not found then
    raise exception 'app not found' using errcode = 'P0002', hint = 'tweakdex';
  end if;
  if p_status in ('rejected', 'removed') then
    v_reason := app_private.require_text(p_reason, 'A reason');
  end if;
  if coalesce(p_featured, false) and p_status <> 'approved' then
    raise exception 'only approved apps can be featured' using errcode = '22023', hint = 'tweakdex';
  end if;

  update public.apps set
    moderation_status = p_status,
    is_featured = case when p_status <> 'approved' then false else coalesce(p_featured, is_featured) end
  where id = p_app_id
  returning * into v_after;

  perform app_private.log_event('moderation.listing_set', 'apps', p_app_id, jsonb_build_object(
    'from', v_before.moderation_status, 'to', v_after.moderation_status,
    'featured', v_after.is_featured, 'reason', v_reason, 'actor', v_actor
  ));
  return v_after;
end;
$$;

-- ---------------------------------------------------------------------------
-- Reports
-- ---------------------------------------------------------------------------
create or replace function public.resolve_report(
  p_report_id uuid,
  p_status public.report_status,
  p_notes text default null
)
returns public.reports
language plpgsql security definer
set search_path = ''
as $$
declare
  v_actor uuid := app_private.require_staff();
  v_report public.reports;
  v_notes text := nullif(trim(coalesce(p_notes, '')), '');
begin
  select * into v_report from public.reports where id = p_report_id for update;
  if not found then
    raise exception 'report not found' using errcode = 'P0002', hint = 'tweakdex';
  end if;
  if v_report.status in ('resolved', 'dismissed') then
    raise exception 'report is already %', v_report.status using errcode = '55000', hint = 'tweakdex';
  end if;
  if p_status = 'open' or p_status = v_report.status then
    raise exception 'a report can move to triaged, resolved or dismissed' using errcode = '22023', hint = 'tweakdex';
  end if;
  if p_status in ('resolved', 'dismissed') then
    v_notes := app_private.require_text(p_notes, 'Resolution notes');
  end if;

  update public.reports set
    status = p_status,
    handled_by = v_actor,
    handled_at = case when p_status in ('resolved', 'dismissed') then now() else null end,
    resolution_notes = coalesce(v_notes, resolution_notes)
  where id = p_report_id
  returning * into v_report;

  perform app_private.log_event('moderation.report_' || p_status::text, 'reports', p_report_id,
    jsonb_build_object('reason', v_report.reason, 'notes', v_notes,
                       'app_id', v_report.app_id, 'artifact_id', v_report.artifact_id));
  return v_report;
end;
$$;

-- ---------------------------------------------------------------------------
-- Repositories
-- ---------------------------------------------------------------------------
create or replace function public.review_repository(
  p_repository_id uuid,
  p_status public.repository_status,
  p_reason text default null
)
returns public.repositories
language plpgsql security definer
set search_path = ''
as $$
declare
  v_actor uuid := app_private.require_staff();
  v_before public.repositories;
  v_after public.repositories;
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
begin
  if p_status not in ('active', 'paused', 'rejected') then
    raise exception 'a repository can be set to active, paused or rejected' using errcode = '22023', hint = 'tweakdex';
  end if;
  select * into v_before from public.repositories where id = p_repository_id for update;
  if not found then
    raise exception 'repository not found' using errcode = 'P0002', hint = 'tweakdex';
  end if;
  if v_before.status = p_status then
    raise exception 'repository is already %', p_status using errcode = '55000', hint = 'tweakdex';
  end if;
  if p_status in ('paused', 'rejected') then
    v_reason := app_private.require_text(p_reason, 'A reason');
  end if;

  update public.repositories set
    status = p_status,
    consecutive_failures = case when p_status = 'active' then 0 else consecutive_failures end
  where id = p_repository_id
  returning * into v_after;

  -- Pending repository submissions follow the decision.
  update public.submissions set
    status = case when p_status = 'active' then 'approved'::public.submission_status else 'rejected' end,
    reviewer_id = v_actor, reviewed_at = now(),
    review_notes = coalesce(v_reason, 'Decided from the repository page')
  where repository_id = p_repository_id and kind = 'repository'
    and status in ('submitted', 'in_review') and p_status in ('active', 'rejected');

  if p_status = 'active' then
    perform public.enqueue_job('repository_sync', p_repository_id, null, '{}'::jsonb, 5::smallint);
  else
    update public.ingestion_jobs set status = 'cancelled', finished_at = now()
      where repository_id = p_repository_id and status = 'queued';
  end if;

  perform app_private.log_event('moderation.repository_' || p_status::text, 'repositories', p_repository_id,
    jsonb_build_object('from', v_before.status, 'to', v_after.status, 'reason', v_reason));
  return v_after;
end;
$$;

create or replace function public.request_repository_sync(p_repository_id uuid)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_status public.repository_status;
begin
  perform app_private.require_staff();
  select status into v_status from public.repositories where id = p_repository_id;
  if not found then
    raise exception 'repository not found' using errcode = 'P0002', hint = 'tweakdex';
  end if;
  if v_status not in ('active', 'failing') then
    raise exception 'only active or failing repositories are synced' using errcode = '55000', hint = 'tweakdex';
  end if;
  return public.enqueue_job('repository_sync', p_repository_id, null, '{"requested":true}'::jsonb, 5::smallint);
end;
$$;

-- ---------------------------------------------------------------------------
-- Roles (administrators only)
-- ---------------------------------------------------------------------------
create or replace function public.set_user_role(p_user_id uuid, p_role public.user_role)
returns public.profiles
language plpgsql security definer
set search_path = ''
as $$
declare
  v_actor uuid := app_private.require_admin();
  v_before public.profiles;
  v_after public.profiles;
begin
  if p_user_id = v_actor then
    raise exception 'you cannot change your own role' using errcode = '55000', hint = 'tweakdex';
  end if;
  select * into v_before from public.profiles where id = p_user_id for update;
  if not found then
    raise exception 'user not found' using errcode = 'P0002', hint = 'tweakdex';
  end if;
  update public.profiles set role = p_role where id = p_user_id returning * into v_after;
  perform app_private.log_event('admin.role_set', 'profiles', p_user_id,
    jsonb_build_object('from', v_before.role, 'to', v_after.role));
  return v_after;
end;
$$;

-- ---------------------------------------------------------------------------
-- Queue counts for the dashboard (security invoker: RLS decides what is counted)
-- ---------------------------------------------------------------------------
create or replace function public.admin_queue_counts()
returns jsonb
language plpgsql stable security invoker
set search_path = ''
as $$
begin
  perform app_private.require_staff();
  return jsonb_build_object(
    'submissions', (select count(*) from public.submissions where status in ('submitted', 'in_review')),
    'reports', (select count(*) from public.reports where status in ('open', 'triaged')),
    'repositories_pending', (select count(*) from public.repositories where status = 'pending'),
    'repositories_failing', (select count(*) from public.repositories where status = 'failing'),
    'artifacts_flagged', (select count(*) from public.artifacts where status = 'flagged'),
    'apps_pending', (select count(*) from public.apps where moderation_status = 'pending'),
    'apps_unverified', (select count(*) from public.apps
                        where moderation_status = 'approved' and rights_status = 'unverified'),
    'jobs_failed', (select count(*) from public.ingestion_jobs
                    where status = 'failed' and finished_at > now() - interval '7 days')
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Community: submit a repository (security invoker, so RLS and the submission guard apply)
-- ---------------------------------------------------------------------------
create or replace function public.submit_repository(
  p_name text,
  p_source_url text,
  p_description text default null,
  p_homepage_url text default null,
  p_notes text default null
)
returns public.submissions
language plpgsql security invoker
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_repo_id uuid;
  v_sub public.submissions;
begin
  if v_user is null then
    raise exception 'sign in to submit a repository' using errcode = '42501', hint = 'tweakdex';
  end if;
  insert into public.repositories (name, slug, source_url, description, homepage_url, owner_id, status)
  values (
    left(trim(p_name), 120),
    app_private.unique_slug(p_name, 'repositories'),
    trim(p_source_url),
    nullif(trim(coalesce(p_description, '')), ''),
    nullif(trim(coalesce(p_homepage_url, '')), ''),
    v_user,
    'pending'
  ) returning id into v_repo_id;
  insert into public.submissions (submitter_id, kind, status, repository_id, payload)
  values (v_user, 'repository', 'submitted', v_repo_id,
          jsonb_build_object('source_url', trim(p_source_url), 'notes', nullif(trim(coalesce(p_notes, '')), '')))
  returning * into v_sub;
  return v_sub;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------
revoke all on function public.review_submission(uuid, text, text) from public, anon;
revoke all on function public.set_app_rights(uuid, public.rights_status, text, text, text) from public, anon;
revoke all on function public.set_app_listing(uuid, public.moderation_status, boolean, text) from public, anon;
revoke all on function public.resolve_report(uuid, public.report_status, text) from public, anon;
revoke all on function public.review_repository(uuid, public.repository_status, text) from public, anon;
revoke all on function public.request_repository_sync(uuid) from public, anon;
revoke all on function public.set_user_role(uuid, public.user_role) from public, anon;
revoke all on function public.admin_queue_counts() from public, anon;
revoke all on function public.submit_repository(text, text, text, text, text) from public, anon;

grant execute on function public.review_submission(uuid, text, text) to authenticated, service_role;
grant execute on function public.set_app_rights(uuid, public.rights_status, text, text, text) to authenticated, service_role;
grant execute on function public.set_app_listing(uuid, public.moderation_status, boolean, text) to authenticated, service_role;
grant execute on function public.resolve_report(uuid, public.report_status, text) to authenticated, service_role;
grant execute on function public.review_repository(uuid, public.repository_status, text) to authenticated, service_role;
grant execute on function public.request_repository_sync(uuid) to authenticated, service_role;
grant execute on function public.set_user_role(uuid, public.user_role) to authenticated, service_role;
grant execute on function public.admin_queue_counts() to authenticated, service_role;
grant execute on function public.submit_repository(text, text, text, text, text) to authenticated, service_role;
