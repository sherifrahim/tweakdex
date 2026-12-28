-- Milestone 3: paginated version history.
-- Versions are ordered by when they were released (falling back to when they were recorded), newest first,
-- with the id as a tie-breaker so keyset pages are stable while new versions arrive.

create index app_versions_app_sort_idx
  on public.app_versions (app_id, (coalesce(released_at, created_at)) desc, id desc);

create or replace function public.app_version_history(
  p_slug text,
  p_limit integer default 20,
  p_before_at timestamptz default null,
  p_before_id uuid default null
)
returns table (
  id uuid,
  app_id uuid,
  version text,
  build text,
  min_os_version text,
  release_notes text,
  released_at timestamptz,
  created_at timestamptz,
  sort_at timestamptz
)
language sql stable security invoker
set search_path = ''
as $$
  -- Security invoker: RLS on apps and app_versions decides what the caller can see.
  select v.id, v.app_id, v.version, v.build, v.min_os_version, v.release_notes, v.released_at, v.created_at,
         coalesce(v.released_at, v.created_at) as sort_at
  from public.apps a
  join public.app_versions v on v.app_id = a.id
  where a.slug = lower(p_slug)
    and a.moderation_status = 'approved'
    and (
      p_before_at is null
      or (coalesce(v.released_at, v.created_at), v.id) < (p_before_at, coalesce(p_before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid))
    )
  order by coalesce(v.released_at, v.created_at) desc, v.id desc
  limit least(greatest(coalesce(p_limit, 20), 1), 51);
$$;

revoke all on function public.app_version_history(text, integer, timestamptz, uuid) from public;
grant execute on function public.app_version_history(text, integer, timestamptz, uuid)
  to anon, authenticated, service_role;
