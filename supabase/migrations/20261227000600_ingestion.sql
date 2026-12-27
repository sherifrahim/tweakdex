-- Milestone 5: repository ingestion.
-- The crawler stores metadata and links only. It never downloads, mirrors or hosts package binaries.
-- Versions are imported into app_versions only from listings that staff mark as an app's version source.

-- ---------------------------------------------------------------------------
-- repositories: sync bookkeeping
-- ---------------------------------------------------------------------------
alter table public.repositories
  add column last_attempt_at timestamptz,
  add column last_sync_stats jsonb
    check (last_sync_stats is null or jsonb_typeof(last_sync_stats) = 'object');

grant select (last_sync_stats, last_attempt_at) on public.repositories to anon, authenticated;

create index repositories_due_idx on public.repositories (status, coalesce(last_attempt_at, last_synced_at))
  where status in ('active', 'failing');

-- ---------------------------------------------------------------------------
-- repository_apps: sanitized metadata is public, download links are not
-- ---------------------------------------------------------------------------
-- external_payload holds only the sanitized metadata the worker writes (no download URLs).
alter table public.repository_apps
  add column version_source boolean not null default false,
  add constraint repository_apps_payload_object
    check (external_payload is null or jsonb_typeof(external_payload) = 'object'),
  add constraint repository_apps_download_https
    check (external_download_url is null or external_download_url ~ '^https://'),
  add constraint repository_apps_version_source_needs_app
    check (not version_source or app_id is not null);

-- At most one listing per app may feed its version history.
create unique index repository_apps_one_version_source_uidx
  on public.repository_apps (app_id) where version_source;

grant select (external_payload, version_source) on public.repository_apps to anon, authenticated;
-- Linking and version sources change only through the functions below.
revoke update on public.repository_apps from authenticated;

-- ---------------------------------------------------------------------------
-- app_versions: provenance
-- ---------------------------------------------------------------------------
alter table public.app_versions
  add column source_repository_id uuid references public.repositories (id) on delete set null;

create index app_versions_source_repository_idx on public.app_versions (source_repository_id);

-- ---------------------------------------------------------------------------
-- Staff functions for repository listings
-- ---------------------------------------------------------------------------
create or replace function public.link_repository_app(p_repository_app_id uuid, p_app_id uuid)
returns public.repository_apps
language plpgsql security definer
set search_path = ''
as $$
declare
  v_listing public.repository_apps;
  v_app public.apps;
begin
  perform app_private.require_staff();
  select * into v_listing from public.repository_apps where id = p_repository_app_id for update;
  if not found then
    raise exception 'listing not found' using errcode = 'P0002', hint = 'tweakdex';
  end if;
  if p_app_id is not null then
    select * into v_app from public.apps where id = p_app_id;
    if not found then
      raise exception 'app not found' using errcode = 'P0002', hint = 'tweakdex';
    end if;
    -- A listing may only describe the app it claims to be.
    if lower(v_app.bundle_id) <> lower(v_listing.external_bundle_id) then
      raise exception 'the listing is for % but the app is %', v_listing.external_bundle_id, v_app.bundle_id
        using errcode = '22023', hint = 'tweakdex';
    end if;
  end if;
  update public.repository_apps set
    app_id = p_app_id,
    version_source = case when p_app_id is null or p_app_id is distinct from v_listing.app_id then false else version_source end
  where id = p_repository_app_id
  returning * into v_listing;
  perform app_private.log_event(case when p_app_id is null then 'moderation.listing_unlinked' else 'moderation.listing_linked' end,
    'repository_apps', p_repository_app_id, jsonb_build_object('app_id', p_app_id, 'repository_id', v_listing.repository_id));
  return v_listing;
end;
$$;

create or replace function public.set_version_source(p_repository_app_id uuid, p_enabled boolean)
returns public.repository_apps
language plpgsql security definer
set search_path = ''
as $$
declare
  v_listing public.repository_apps;
begin
  perform app_private.require_staff();
  select * into v_listing from public.repository_apps where id = p_repository_app_id for update;
  if not found then
    raise exception 'listing not found' using errcode = 'P0002', hint = 'tweakdex';
  end if;
  if p_enabled and v_listing.app_id is null then
    raise exception 'link the listing to an app first' using errcode = '55000', hint = 'tweakdex';
  end if;
  if p_enabled and exists (
    select 1 from public.repository_apps o
    where o.app_id = v_listing.app_id and o.version_source and o.id <> v_listing.id
  ) then
    raise exception 'another repository already supplies versions for this app' using errcode = '55000', hint = 'tweakdex';
  end if;
  update public.repository_apps set version_source = p_enabled where id = p_repository_app_id returning * into v_listing;
  perform app_private.log_event('moderation.version_source_set', 'repository_apps', p_repository_app_id,
    jsonb_build_object('enabled', p_enabled, 'app_id', v_listing.app_id, 'repository_id', v_listing.repository_id));
  return v_listing;
end;
$$;

revoke all on function public.link_repository_app(uuid, uuid) from public, anon;
revoke all on function public.set_version_source(uuid, boolean) from public, anon;
grant execute on function public.link_repository_app(uuid, uuid) to authenticated, service_role;
grant execute on function public.set_version_source(uuid, boolean) to authenticated, service_role;

-- Client updates of listings are no longer allowed at all; staff use the functions above.
drop policy if exists repository_apps_update_staff on public.repository_apps;
