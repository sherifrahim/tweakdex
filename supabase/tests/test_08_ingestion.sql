-- Milestone 5: repository listings, version sources and the worker's limits.

-- Clients read sanitized metadata but never download links, and cannot edit listings directly.
begin;
set local role anon;
select tests.expect_count($q$select external_payload, version_source from public.repository_apps$q$, 1,
  'anon reads listing metadata of active repositories');
select tests.expect_error($q$select external_download_url from public.repository_apps$q$, '42501',
  'download links stay hidden');
select tests.expect_count($q$select last_sync_stats, last_attempt_at from public.repositories$q$, 1, 'sync stats readable');
rollback;

begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
select tests.expect_error($q$update public.repository_apps set version_source = true$q$, '42501',
  'even staff change listings only through functions');
rollback;

-- Staff link listings only to the app they describe, and choose one version source per app.
begin;
insert into public.repository_apps (id, repository_id, external_bundle_id, external_name)
values ('00000000-0000-0000-0000-0000000000f6', '00000000-0000-0000-0000-0000000000e1', 'com.example.player', 'Player');
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
select tests.expect_error($q$select public.set_version_source('00000000-0000-0000-0000-0000000000f6', true)$q$,
  '55000', 'version source needs a linked app');
select tests.expect_error($q$select public.link_repository_app('00000000-0000-0000-0000-0000000000f6',
  '00000000-0000-0000-0000-0000000000b1')$q$, '22023', 'bundle ID must match');
select public.link_repository_app('00000000-0000-0000-0000-0000000000f6', '00000000-0000-0000-0000-0000000000b3');
select public.set_version_source('00000000-0000-0000-0000-0000000000f6', true);
select tests.expect_true((select version_source from public.repository_apps
  where id = '00000000-0000-0000-0000-0000000000f6'), 'version source on');
select public.link_repository_app('00000000-0000-0000-0000-0000000000f6', null);
select tests.expect_true((select app_id is null and not version_source from public.repository_apps
  where id = '00000000-0000-0000-0000-0000000000f6'), 'unlinking clears the version source');
reset role;
select tests.expect_count($q$select 1 from public.audit_logs where action like 'moderation.listing_%'
  and entity_id = '00000000-0000-0000-0000-0000000000f6'$q$, 2, 'link changes audited');
rollback;

begin;
insert into public.repositories (id, name, slug, source_url, status) values
  ('00000000-0000-0000-0000-0000000000e3', 'Mirror', 'mirror', 'https://mirror.example/source.json', 'active');
insert into public.repository_apps (id, repository_id, app_id, external_bundle_id, external_name, version_source) values
  ('00000000-0000-0000-0000-0000000000f7', '00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000b3',
   'com.example.player', 'Player', true),
  ('00000000-0000-0000-0000-0000000000f8', '00000000-0000-0000-0000-0000000000e3', '00000000-0000-0000-0000-0000000000b3',
   'com.example.player', 'Player', false);
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
select tests.expect_error($q$select public.set_version_source('00000000-0000-0000-0000-0000000000f8', true)$q$,
  '55000', 'one version source per app');
rollback;

-- Worker: writes listings and links, never marks version sources, imports versions only from a version source.
begin;
set local role ios_worker;
insert into public.repository_apps (repository_id, external_bundle_id, external_name, external_version,
  external_download_url, external_payload)
values ('00000000-0000-0000-0000-0000000000e1', 'org.new.app', 'New', '1.0', 'https://example.org/new.ipa', '{"name":"New"}')
on conflict (repository_id, external_bundle_id) do update set external_version = excluded.external_version,
  last_seen_at = now();
select tests.expect_error($q$insert into public.repository_apps (repository_id, external_bundle_id, external_name,
  version_source) values ('00000000-0000-0000-0000-0000000000e1', 'org.x.y', 'X', true)$q$, '42501',
  'worker cannot create a version source');
select tests.expect_error($q$update public.repository_apps set version_source = true
  where external_bundle_id = 'org.openlabs.notes'$q$, '42501', 'worker cannot mark a version source');
select tests.expect_error($q$insert into public.repository_apps (repository_id, external_bundle_id, external_name,
  external_download_url) values ('00000000-0000-0000-0000-0000000000e1', 'org.x.z', 'X', 'http://plain.example/a.ipa')$q$,
  '23514', 'download links must be https');
select tests.expect_error($q$insert into public.app_versions (app_id, version, build, source_repository_id)
  values ('00000000-0000-0000-0000-0000000000b1', '9.9', '1', '00000000-0000-0000-0000-0000000000e1')$q$, '42501',
  'no version import without a version source');
update public.repositories set status = 'active' where id = '00000000-0000-0000-0000-0000000000e2';
reset role;
select tests.expect_true((select status = 'pending' from public.repositories
  where id = '00000000-0000-0000-0000-0000000000e2'), 'worker cannot see or activate pending repositories');
update public.repository_apps set version_source = true where external_bundle_id = 'org.openlabs.notes';
set local role ios_worker;
insert into public.app_versions (app_id, version, build, source_repository_id)
values ('00000000-0000-0000-0000-0000000000b1', '2.2.0', '220', '00000000-0000-0000-0000-0000000000e1')
on conflict (app_id, version, build) do nothing;
select tests.expect_count($q$select 1 from public.app_versions where version = '2.2.0'
  and source_repository_id = '00000000-0000-0000-0000-0000000000e1'$q$, 1, 'version imported from version source');
select tests.expect_error($q$insert into public.app_versions (app_id, version, build, source_repository_id)
  values ('00000000-0000-0000-0000-0000000000b1', '2.3.0', '1', '00000000-0000-0000-0000-0000000000e2')$q$, '42501',
  'version must come from the source repository');
rollback;
