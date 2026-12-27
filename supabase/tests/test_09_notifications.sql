-- Milestone 8: library notifications.

begin;
-- Alice and Bob save Signal Notes. Bob turns in-app notifications off.
insert into public.favorites (user_id, app_id) values
  ('00000000-0000-0000-0000-0000000000a3', '00000000-0000-0000-0000-0000000000b1'),
  ('00000000-0000-0000-0000-0000000000a4', '00000000-0000-0000-0000-0000000000b1');
insert into public.notification_settings (user_id, in_app) values ('00000000-0000-0000-0000-0000000000a4', false);

insert into public.app_versions (app_id, version, build, released_at)
values ('00000000-0000-0000-0000-0000000000b1', '2.2.0', '220', now());
select tests.expect_count($q$select 1 from public.notifications where app_id = '00000000-0000-0000-0000-0000000000b1'$q$, 1,
  'one notification, for the user with notifications on');

-- A back-filled older version stays quiet.
insert into public.app_versions (app_id, version, build, released_at)
values ('00000000-0000-0000-0000-0000000000b1', '1.0.0', '100', now() - interval '1 year');
select tests.expect_count($q$select 1 from public.notifications$q$, 1, 'older versions do not notify');

-- A newer version supersedes the unread notice.
insert into public.app_versions (app_id, version, build, released_at)
values ('00000000-0000-0000-0000-0000000000b1', '2.3.0', '230', now() + interval '1 minute');
select tests.expect_count($q$select 1 from public.notifications n join public.app_versions v on v.id = n.app_version_id
  where v.version = '2.3.0'$q$, 1, 'newest version notifies');
select tests.expect_count($q$select 1 from public.notifications$q$, 1, 'unread older notice replaced');

-- Versions of unlisted apps never notify.
insert into public.favorites (user_id, app_id) values ('00000000-0000-0000-0000-0000000000a3', '00000000-0000-0000-0000-0000000000b2');
insert into public.app_versions (app_id, version, build) values ('00000000-0000-0000-0000-0000000000b2', '0.1', '1');
select tests.expect_count($q$select 1 from public.notifications where app_id = '00000000-0000-0000-0000-0000000000b2'$q$, 0,
  'pending apps do not notify');

-- Users see and mark only their own.
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a4","role":"authenticated"}', true);
select tests.expect_count('select 1 from public.notifications', 0, 'bob sees none');
select tests.expect_true((select public.mark_notifications_read() = 0), 'bob marks nothing');
select tests.expect_error($q$insert into public.notifications (user_id, kind, app_id)
  values ('00000000-0000-0000-0000-0000000000a4', 'new_version', '00000000-0000-0000-0000-0000000000b1')$q$,
  '42501', 'clients cannot create notifications');
select tests.expect_error($q$insert into public.notification_settings (user_id) values ('00000000-0000-0000-0000-0000000000a3')$q$,
  '42501', 'cannot write settings for someone else');
update public.notification_settings set email_digest = 'weekly' where user_id = '00000000-0000-0000-0000-0000000000a4';
select tests.expect_true((select email_digest = 'weekly' from public.notification_settings), 'own settings saved');

select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
select tests.expect_count('select 1 from public.notifications where read_at is null', 1, 'alice has one unread');
select tests.expect_error($q$update public.notifications set app_id = '00000000-0000-0000-0000-0000000000b3'$q$,
  '42501', 'only read_at is writable');
select tests.expect_true((select public.mark_notifications_read() = 1), 'alice marks it read');
select tests.expect_count('select 1 from public.notifications where read_at is null', 0, 'nothing unread');
rollback;

begin;
set local role anon;
select tests.expect_error('select * from public.notifications', '42501', 'anon cannot read notifications');
select tests.expect_error('select public.mark_notifications_read()', '42501', 'anon cannot mark');
rollback;
