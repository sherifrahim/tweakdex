-- Anonymous visitors.
begin;
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);

select tests.expect_count('select 1 from public.apps', 2, 'anon sees approved apps only');
select tests.expect_count('select 1 from public.artifacts', 2, 'anon sees published artifacts of approved apps');
select tests.expect_count('select 1 from public.repositories', 1, 'anon sees active repositories');
select tests.expect_error('select storage_key from public.artifacts', '42501', 'storage_key hidden from anon');
select tests.expect_error('select source_url from public.artifacts', '42501', 'artifact source_url hidden');
select tests.expect_error('select external_download_url from public.repository_apps', '42501',
  'external download URL hidden');
select tests.expect_error('select * from public.submissions', '42501', 'anon cannot read submissions');
select tests.expect_error('select * from public.audit_logs', '42501', 'anon cannot read audit logs');
select tests.expect_error($q$insert into public.favorites (user_id, app_id) values
  ('00000000-0000-0000-0000-0000000000a3', '00000000-0000-0000-0000-0000000000b1')$q$, '42501',
  'anon cannot write favorites');

select tests.expect_count($q$select 1 from public.search_apps('notes')$q$, 1, 'full text search');
select tests.expect_count($q$select 1 from public.search_apps('signl nots')$q$, 1, 'fuzzy search');
select tests.expect_count($q$select 1 from public.search_apps('pending')$q$, 0, 'search hides pending apps');
select tests.expect_count($q$select 1 from public.search_apps(null, 'productivity')$q$, 1, 'category filter');
select tests.expect_count($q$select 1 from public.search_apps(null, null, 'unverified')$q$, 1, 'rights filter');
rollback;

-- Signed-in owner sees their own pending app and quarantined upload.
begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
select tests.expect_count('select 1 from public.apps', 3, 'owner sees own pending app');
select tests.expect_count('select 1 from public.artifacts', 3, 'owner sees own quarantined upload');
rollback;

-- Another user does not.
begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a4","role":"authenticated"}', true);
select tests.expect_count('select 1 from public.apps', 2, 'others do not see pending app');
select tests.expect_count('select 1 from public.artifacts', 2, 'others do not see quarantined upload');
select tests.expect_error($q$insert into public.apps (slug, name, bundle_id) values ('mine', 'Mine', 'com.bob.mine')$q$,
  '42501', 'users cannot create apps directly');
select tests.expect_count($q$select 1 from public.apps where id = '00000000-0000-0000-0000-0000000000b1'$q$, 1, 'visible');
update public.apps set name = 'Hacked' where id = '00000000-0000-0000-0000-0000000000b1';
select tests.expect_true((select name = 'Signal Notes' from public.apps
  where id = '00000000-0000-0000-0000-0000000000b1'), 'non-staff update affects no rows');
rollback;

-- Staff see everything.
begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
select tests.expect_count('select 1 from public.apps', 3, 'moderator sees all apps');
select tests.expect_count('select 1 from public.artifacts', 3, 'moderator sees all artifacts');
select tests.expect_count('select 1 from public.repositories', 2, 'moderator sees all repositories');
update public.apps set moderation_status = 'approved' where id = '00000000-0000-0000-0000-0000000000b2';
select tests.expect_count($q$select 1 from public.apps where moderation_status = 'approved'$q$, 3, 'moderator can approve');
rollback;
