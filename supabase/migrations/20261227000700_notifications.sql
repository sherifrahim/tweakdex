-- Milestone 8: personal libraries and notifications.
-- When a new version of a saved app is recorded, everyone who saved it gets one in-app notification.
-- Email digests are a stored preference only until a mail provider is configured (see docs/07).

create type public.email_digest as enum ('off', 'daily', 'weekly');

create table public.notification_settings (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  in_app boolean not null default true,
  email_digest public.email_digest not null default 'off',
  last_digest_at timestamptz,
  updated_at timestamptz not null default now()
);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('new_version')),
  app_id uuid not null references public.apps (id) on delete cascade,
  app_version_id uuid references public.app_versions (id) on delete cascade,
  read_at timestamptz,
  emailed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, app_version_id)
);

create index notifications_user_recent_idx on public.notifications (user_id, created_at desc, id desc);
create index notifications_user_unread_idx on public.notifications (user_id) where read_at is null;
create index notifications_app_idx on public.notifications (app_id);
create index notifications_version_idx on public.notifications (app_version_id);

create trigger notification_settings_touch_updated_at before update on public.notification_settings
  for each row execute function app_private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Fan-out when a version is recorded
-- ---------------------------------------------------------------------------
create or replace function app_private.notify_new_version()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_listed boolean;
begin
  select a.moderation_status = 'approved' into v_listed from public.apps a where a.id = new.app_id;
  if not coalesce(v_listed, false) then
    return null;
  end if;
  -- Only the newest version notifies. Back-filled older versions stay quiet.
  if exists (
    select 1 from public.app_versions v
    where v.app_id = new.app_id and v.id <> new.id
      and coalesce(v.released_at, v.created_at) > coalesce(new.released_at, new.created_at)
  ) then
    return null;
  end if;

  -- An unread notice about an older version of the same app is superseded.
  delete from public.notifications n
  using public.favorites f
  where f.app_id = new.app_id and n.user_id = f.user_id and n.app_id = new.app_id and n.read_at is null;

  insert into public.notifications (user_id, kind, app_id, app_version_id)
  select f.user_id, 'new_version', new.app_id, new.id
  from public.favorites f
  left join public.notification_settings s on s.user_id = f.user_id
  where f.app_id = new.app_id and coalesce(s.in_app, true)
  on conflict (user_id, app_version_id) do nothing;
  return null;
end;
$$;

create trigger app_versions_notify after insert on public.app_versions
  for each row execute function app_private.notify_new_version();

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.notifications enable row level security;
alter table public.notification_settings enable row level security;
revoke all on table public.notifications from anon, authenticated;
revoke all on table public.notification_settings from anon, authenticated;

grant select, delete on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;

create policy notifications_select_own on public.notifications
  for select to authenticated using (user_id = (select auth.uid()));
create policy notifications_update_own on public.notifications
  for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy notifications_delete_own on public.notifications
  for delete to authenticated using (user_id = (select auth.uid()));

grant select on public.notification_settings to authenticated;
grant insert (user_id, in_app, email_digest) on public.notification_settings to authenticated;
grant update (in_app, email_digest) on public.notification_settings to authenticated;

create policy notification_settings_select_own on public.notification_settings
  for select to authenticated using (user_id = (select auth.uid()));
create policy notification_settings_insert_own on public.notification_settings
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy notification_settings_update_own on public.notification_settings
  for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Mark read (security invoker: RLS limits it to the caller's own rows)
-- ---------------------------------------------------------------------------
create or replace function public.mark_notifications_read(p_ids uuid[] default null)
returns integer
language plpgsql security invoker
set search_path = ''
as $$
declare
  v_count integer;
begin
  if (select auth.uid()) is null then
    raise exception 'sign in first' using errcode = '42501', hint = 'tweakdex';
  end if;
  if p_ids is not null and cardinality(p_ids) > 500 then
    raise exception 'too many notifications at once' using errcode = '22023', hint = 'tweakdex';
  end if;
  update public.notifications set read_at = now()
  where user_id = (select auth.uid()) and read_at is null and (p_ids is null or id = any (p_ids));
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.mark_notifications_read(uuid[]) from public, anon;
grant execute on function public.mark_notifications_read(uuid[]) to authenticated, service_role;
