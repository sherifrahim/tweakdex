-- Web push subscriptions and delivery bookkeeping (milestone 8). a3 = alice, a4 = bob.
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);

select tests.expect_true(public.save_push_subscription('https://fcm.googleapis.com/fcm/send/abc123',
  repeat('B', 87), repeat('a', 22), 'Test browser') is not null, 'alice subscribes');
select tests.expect_error($q$select public.save_push_subscription('https://evil.example/push/1', repeat('B', 87), repeat('a', 22))$q$,
  '23514', 'only known push services');
select tests.expect_error($q$select public.save_push_subscription('http://fcm.googleapis.com/fcm/send/x', repeat('B', 87), repeat('a', 22))$q$,
  '23514', 'https only');
select tests.expect_error($q$select public.save_push_subscription('https://fcm.googleapis.com.evil.example/x', repeat('B', 87), repeat('a', 22))$q$,
  '23514', 'no look-alike hosts');
select tests.expect_error($q$select public.save_push_subscription('https://web.push.apple.com/x', 'short', repeat('a', 22))$q$,
  '23514', 'key format checked');
select tests.expect_count('select 1 from public.push_subscriptions', 1, 'alice sees her subscription');
select tests.expect_error($q$update public.push_subscriptions set failure_count = 0$q$, '42501', 'users cannot edit delivery state');
select tests.expect_error('select * from public.due_push_notifications()', '42501', 'users cannot list due pushes');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a4","role":"authenticated"}', true);
select tests.expect_count('select 1 from public.push_subscriptions', 0, 'bob cannot see it');
select tests.expect_error($q$insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
  values ('00000000-0000-0000-0000-0000000000a3', 'https://fcm.googleapis.com/fcm/send/zz', repeat('B', 87), repeat('a', 22))$q$,
  '42501', 'bob cannot subscribe for alice');
reset role;

-- A new version of a saved app is due for push to alice's subscription, once.
insert into public.favorites (user_id, app_id) values ('00000000-0000-0000-0000-0000000000a3', '00000000-0000-0000-0000-0000000000b1')
  on conflict do nothing;
insert into public.app_versions (app_id, version, build, released_at)
  values ('00000000-0000-0000-0000-0000000000b1', '4.0.0', '400', now() + interval '1 minute');
select tests.expect_true((select app_slug = 'signal-notes' and version = '4.0.0' from public.due_push_notifications()
  where endpoint = 'https://fcm.googleapis.com/fcm/send/abc123'), 'due for push');
select public.mark_notifications_pushed(array(select notification_id from public.due_push_notifications()));
select tests.expect_count('select 1 from public.due_push_notifications()', 0, 'pushed once');

-- Gone subscriptions are removed; repeated failures remove them too.
select public.record_push_result((select id from public.push_subscriptions limit 1), false);
select tests.expect_true((select failure_count = 1 from public.push_subscriptions limit 1), 'failure counted');
select public.record_push_result((select id from public.push_subscriptions limit 1), true);
select tests.expect_true((select failure_count = 0 and last_success_at is not null from public.push_subscriptions limit 1), 'success resets');
select public.record_push_result((select id from public.push_subscriptions limit 1), false, true);
select tests.expect_count('select 1 from public.push_subscriptions', 0, 'gone is removed');
rollback;
