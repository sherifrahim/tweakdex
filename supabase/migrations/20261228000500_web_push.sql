-- Milestone 8: web push for update alerts (home-screen web app on iPhone, and desktop browsers).
-- A browser's push subscription is stored per user. The worker sends each new alert once to every
-- subscription of its user, through the browser vendor's push service, signed with the VAPID key.

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  -- Only the major browser push services are accepted, so the worker never posts to an arbitrary host.
  endpoint text not null unique check (
    char_length(endpoint) <= 1024
    and endpoint ~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)/[^\s]+$'
  ),
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{80,100}$'),
  auth text not null check (auth ~ '^[A-Za-z0-9_-]{16,32}$'),
  user_agent text check (user_agent is null or char_length(user_agent) <= 300),
  failure_count integer not null default 0 check (failure_count >= 0),
  last_success_at timestamptz,
  created_at timestamptz not null default now()
);
create index push_subscriptions_user_idx on public.push_subscriptions (user_id);

alter table public.notifications add column pushed_at timestamptz;
create index notifications_push_pending_idx on public.notifications (created_at) where pushed_at is null;

alter table public.push_subscriptions enable row level security;
revoke all on table public.push_subscriptions from anon, authenticated;
grant select, delete on public.push_subscriptions to authenticated;
grant insert (user_id, endpoint, p256dh, auth, user_agent) on public.push_subscriptions to authenticated;

create policy push_subscriptions_select_own on public.push_subscriptions
  for select to authenticated using (user_id = (select auth.uid()));
create policy push_subscriptions_insert_own on public.push_subscriptions
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy push_subscriptions_delete_own on public.push_subscriptions
  for delete to authenticated using (user_id = (select auth.uid()));

-- Saves (or moves to the caller) a browser subscription. At most 10 per user; the oldest is replaced.
create or replace function public.save_push_subscription(
  p_endpoint text, p_p256dh text, p_auth text, p_user_agent text default null
)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'sign in first' using errcode = '42501', hint = 'tweakdex';
  end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
  values (v_uid, p_endpoint, p_p256dh, p_auth, left(p_user_agent, 300))
  on conflict (endpoint) do update
    set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
        user_agent = excluded.user_agent, failure_count = 0
  returning id into v_id;
  delete from public.push_subscriptions s
    where s.user_id = v_uid and s.id in (
      select id from public.push_subscriptions where user_id = v_uid order by created_at desc offset 10);
  return v_id;
end;
$$;

-- Alerts not pushed yet (from the last 7 days), with the subscriptions to send them to. Worker only.
create or replace function public.due_push_notifications(p_limit integer default 100)
returns table (notification_id uuid, subscription_id uuid, endpoint text, p256dh text, auth text,
               app_name text, app_slug text, version text)
language sql stable security definer
set search_path = ''
as $$
  select n.id, s.id, s.endpoint, s.p256dh, s.auth, a.name, a.slug::text, v.version
  from public.notifications n
  join public.push_subscriptions s on s.user_id = n.user_id
  join public.apps a on a.id = n.app_id and a.moderation_status = 'approved'
  left join public.app_versions v on v.id = n.app_version_id
  left join public.notification_settings ns on ns.user_id = n.user_id
  where n.pushed_at is null and n.read_at is null and n.created_at > now() - interval '7 days'
    and coalesce(ns.in_app, true)
  order by n.created_at
  limit least(greatest(coalesce(p_limit, 100), 1), 500);
$$;

-- Records the outcome for one subscription. Gone (404 or 410 from the push service) removes it;
-- five failures in a row remove it too.
create or replace function public.record_push_result(p_subscription_id uuid, p_ok boolean, p_gone boolean default false)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if p_gone then
    delete from public.push_subscriptions where id = p_subscription_id;
  elsif p_ok then
    update public.push_subscriptions set failure_count = 0, last_success_at = now() where id = p_subscription_id;
  else
    update public.push_subscriptions set failure_count = failure_count + 1 where id = p_subscription_id;
    delete from public.push_subscriptions where id = p_subscription_id and failure_count >= 5;
  end if;
end;
$$;

-- Marks alerts as handled for push once every subscription was tried, so each is sent once.
create or replace function public.mark_notifications_pushed(p_ids uuid[])
returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.notifications set pushed_at = now() where id = any (p_ids) and pushed_at is null;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.save_push_subscription(text, text, text, text) from public, anon;
revoke all on function public.due_push_notifications(integer) from public, anon, authenticated;
revoke all on function public.record_push_result(uuid, boolean, boolean) from public, anon, authenticated;
revoke all on function public.mark_notifications_pushed(uuid[]) from public, anon, authenticated;
grant execute on function public.save_push_subscription(text, text, text, text) to authenticated, service_role;
grant execute on function public.due_push_notifications(integer) to service_role;
grant execute on function public.record_push_result(uuid, boolean, boolean) to service_role;
grant execute on function public.mark_notifications_pushed(uuid[]) to service_role;
