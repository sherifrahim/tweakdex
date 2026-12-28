-- Milestone 8: email digests of update alerts. The worker sends them once a mail server is configured
-- (SMTP_* in the worker's environment); until then nothing is selected or marked.

-- Users whose digest is due, with their unread, not yet emailed alerts. Worker or service role only.
create or replace function public.due_email_digests(p_limit integer default 50)
returns table (user_id uuid, email text, frequency text, notification_ids uuid[], items jsonb)
language sql stable security definer
set search_path = ''
as $$
  select s.user_id, u.email::text, s.email_digest::text,
         array_agg(n.id order by n.created_at desc) as notification_ids,
         jsonb_agg(jsonb_build_object('app', a.name, 'slug', a.slug::text, 'version', v.version, 'build', v.build)
                   order by n.created_at desc) as items
  from public.notification_settings s
  join auth.users u on u.id = s.user_id
  join public.notifications n on n.user_id = s.user_id and n.read_at is null and n.emailed_at is null
  join public.apps a on a.id = n.app_id and a.moderation_status = 'approved'
  left join public.app_versions v on v.id = n.app_version_id
  where s.email_digest <> 'off'
    and u.email is not null
    and (s.last_digest_at is null
         or s.last_digest_at < now() - case s.email_digest when 'daily' then interval '23 hours'
                                                           else interval '6 days 23 hours' end)
  group by s.user_id, u.email, s.email_digest
  order by min(n.created_at)
  limit least(greatest(coalesce(p_limit, 50), 1), 200);
$$;

-- Records a sent digest so the same alerts are never emailed twice.
create or replace function public.record_email_digest(p_user_id uuid, p_notification_ids uuid[])
returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.notifications set emailed_at = now()
    where user_id = p_user_id and id = any (p_notification_ids) and emailed_at is null;
  get diagnostics v_count = row_count;
  update public.notification_settings set last_digest_at = now() where user_id = p_user_id;
  return v_count;
end;
$$;

revoke all on function public.due_email_digests(integer) from public, anon, authenticated;
revoke all on function public.record_email_digest(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.due_email_digests(integer) to service_role;
grant execute on function public.record_email_digest(uuid, uuid[]) to service_role;
