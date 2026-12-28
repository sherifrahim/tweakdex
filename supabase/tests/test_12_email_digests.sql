-- Email digest selection (milestone 8). a3 = alice saves Signal Notes (b1).
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
select tests.expect_error('select * from public.due_email_digests()', '42501', 'users cannot list digests');
select tests.expect_error($q$select public.record_email_digest('00000000-0000-0000-0000-0000000000a3', '{}')$q$,
  '42501', 'users cannot record digests');
reset role;

insert into public.favorites (user_id, app_id) values ('00000000-0000-0000-0000-0000000000a3', '00000000-0000-0000-0000-0000000000b1')
  on conflict do nothing;
insert into public.notification_settings (user_id, email_digest) values ('00000000-0000-0000-0000-0000000000a3', 'daily')
  on conflict (user_id) do update set email_digest = 'daily', last_digest_at = null;
insert into public.app_versions (app_id, version, build, released_at)
  values ('00000000-0000-0000-0000-0000000000b1', '3.0.0', '300', now() + interval '1 minute');

select tests.expect_true((select email = 'alice@example.test' and frequency = 'daily'
  and items -> 0 ->> 'version' = '3.0.0' and cardinality(notification_ids) = 1
  from public.due_email_digests() where user_id = '00000000-0000-0000-0000-0000000000a3'), 'alice is due one alert');

select tests.expect_true(public.record_email_digest('00000000-0000-0000-0000-0000000000a3',
  (select notification_ids from public.due_email_digests() where user_id = '00000000-0000-0000-0000-0000000000a3')) = 1,
  'recorded');
select tests.expect_count($q$select 1 from public.due_email_digests() where user_id = '00000000-0000-0000-0000-0000000000a3'$q$,
  0, 'not due again after sending');

-- Read alerts and switched-off digests are never emailed.
update public.notification_settings set last_digest_at = now() - interval '2 days'
  where user_id = '00000000-0000-0000-0000-0000000000a3';
update public.notifications set emailed_at = null where user_id = '00000000-0000-0000-0000-0000000000a3';
update public.notifications set read_at = now() where user_id = '00000000-0000-0000-0000-0000000000a3';
select tests.expect_count($q$select 1 from public.due_email_digests() where user_id = '00000000-0000-0000-0000-0000000000a3'$q$,
  0, 'read alerts are not emailed');
update public.notifications set read_at = null where user_id = '00000000-0000-0000-0000-0000000000a3';
update public.notification_settings set email_digest = 'off' where user_id = '00000000-0000-0000-0000-0000000000a3';
select tests.expect_count($q$select 1 from public.due_email_digests() where user_id = '00000000-0000-0000-0000-0000000000a3'$q$,
  0, 'off means off');
update public.notification_settings set email_digest = 'weekly' where user_id = '00000000-0000-0000-0000-0000000000a3';
select tests.expect_count($q$select 1 from public.due_email_digests() where user_id = '00000000-0000-0000-0000-0000000000a3'$q$,
  0, 'weekly waits a week');
rollback;
