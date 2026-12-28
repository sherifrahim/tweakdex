-- Fixtures, inserted as the database owner.
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000a1', 'admin@example.test', '{"full_name":"Admin"}'),
  ('00000000-0000-0000-0000-0000000000a2', 'mod@example.test', '{"name":"Moderator"}'),
  ('00000000-0000-0000-0000-0000000000a3', 'alice@example.test', '{"user_name":"alice"}'),
  ('00000000-0000-0000-0000-0000000000a4', 'bob@example.test', '{}');

update public.profiles set role = 'admin' where id = '00000000-0000-0000-0000-0000000000a1';
update public.profiles set role = 'moderator' where id = '00000000-0000-0000-0000-0000000000a2';

insert into public.apps (id, slug, name, subtitle, developer_name, bundle_id, source_code_url, license_spdx,
  rights_status, rights_verified_at, rights_verified_by, moderation_status, is_featured, description)
values
  ('00000000-0000-0000-0000-0000000000b1', 'signal-notes', 'Signal Notes', 'Encrypted notes', 'Open Labs',
   'org.openlabs.notes', 'https://github.com/openlabs/notes', 'GPL-3.0-only',
   'open_source', now(), '00000000-0000-0000-0000-0000000000a2', 'approved', true,
   'A private notebook with end-to-end encryption and markdown support.'),
  ('00000000-0000-0000-0000-0000000000b3', 'mystery-player', 'Mystery Player', null, 'Unknown',
   'com.example.player', null, null, 'unverified', null, null, 'approved', false, 'Video player.');

insert into public.apps (id, slug, name, bundle_id, moderation_status, created_by)
values ('00000000-0000-0000-0000-0000000000b2', 'pending-thing', 'Pending Thing', 'com.example.pending',
        'pending', '00000000-0000-0000-0000-0000000000a3');

insert into public.app_categories (app_id, category_id)
select '00000000-0000-0000-0000-0000000000b1', id from public.categories where slug = 'productivity';

insert into public.app_versions (id, app_id, version, build, min_os_version, released_at) values
  ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000b1', '2.1.0', '210', '16.0', now()),
  ('00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000b3', '1.0', '1', '15.0', now());

insert into public.artifacts (id, app_version_id, sha256, size_bytes, origin, source_url, status, rights_status,
  storage_bucket, storage_key, is_encrypted, bundle_id, version, build)
values
  ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000c1', repeat('a', 64), 1048576,
   'repository', 'https://github.com/openlabs/notes/releases/download/v2.1.0/notes.ipa', 'ready',
   'open_source', 'artifacts', 'packages/aa/' || repeat('a', 64) || '.ipa', false, 'org.openlabs.notes', '2.1.0', '210'),
  ('00000000-0000-0000-0000-0000000000d3', '00000000-0000-0000-0000-0000000000c3', repeat('b', 64), 2048,
   'repository', null, 'published', 'unverified', null, null, false, 'com.example.player', '1.0', '1');

insert into public.artifacts (id, sha256, size_bytes, origin, uploaded_by, status, storage_bucket, storage_key)
values ('00000000-0000-0000-0000-0000000000d4', repeat('c', 64), 4096, 'upload',
        '00000000-0000-0000-0000-0000000000a3', 'quarantined', 'quarantine', 'quarantine/d4');

insert into public.security_scans (artifact_id, engine, verdict, scanned_at) values
  ('00000000-0000-0000-0000-0000000000d1', 'clamav', 'clean', now());

-- Published only once inspected and scanned clean: the distribution gate trigger checks this.
update public.artifacts set inspected_at = now(), status = 'published'
  where id = '00000000-0000-0000-0000-0000000000d1';

insert into public.repositories (id, name, slug, source_url, status) values
  ('00000000-0000-0000-0000-0000000000e1', 'Open Source iOS', 'open-source-ios', 'https://example.org/source.json', 'active'),
  ('00000000-0000-0000-0000-0000000000e2', 'Pending Repo', 'pending-repo', 'https://example.org/pending.json', 'pending');

insert into public.repository_apps (repository_id, app_id, external_bundle_id, external_name, external_download_url)
values ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000b1', 'org.openlabs.notes',
        'Signal Notes', 'https://example.org/notes.ipa');
