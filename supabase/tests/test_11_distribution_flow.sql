-- Milestone 7: uploads, the distribution gate on every write path, publishing, promotion, downloads,
-- takedowns and the purge sweep. a2 = moderator, a3 = alice, a4 = bob. b1 is approved with verified rights.

-- Shared setup as the database owner.
insert into public.submissions (id, submitter_id, kind, status, app_id, claimed_rights_status, rights_evidence)
values
  ('00000000-0000-0000-0000-000000000f01', '00000000-0000-0000-0000-0000000000a3', 'new_version', 'draft',
   '00000000-0000-0000-0000-0000000000b1', 'open_source', 'Built from the GPL source at the tagged release.'),
  ('00000000-0000-0000-0000-000000000f02', '00000000-0000-0000-0000-0000000000a3', 'new_version', 'draft',
   '00000000-0000-0000-0000-0000000000b1', 'unverified', null),
  ('00000000-0000-0000-0000-000000000f03', '00000000-0000-0000-0000-0000000000a4', 'new_version', 'draft',
   '00000000-0000-0000-0000-0000000000b1', 'unverified', null);

-- ===== Uploads =====
begin;
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select tests.expect_error($q$select * from public.request_upload('00000000-0000-0000-0000-000000000f01', repeat('1', 64), 100)$q$,
  '42501', 'anon cannot request uploads');
rollback;

begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a4","role":"authenticated"}', true);
select tests.expect_error($q$select * from public.request_upload('00000000-0000-0000-0000-000000000f01', repeat('1', 64), 100)$q$,
  'P0002', 'cannot upload into someone else''s submission');
rollback;

begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
select tests.expect_error($q$select * from public.request_upload('00000000-0000-0000-0000-000000000f01', 'ABC', 100)$q$,
  '22023', 'sha256 must be lowercase hex');
select tests.expect_error($q$select * from public.request_upload('00000000-0000-0000-0000-000000000f01', repeat('1', 64), 0)$q$,
  '22023', 'size must be positive');
select tests.expect_error($q$select * from public.request_upload('00000000-0000-0000-0000-000000000f01', repeat('1', 64), 4294967297)$q$,
  '22023', 'size capped at 4 GiB');
select tests.expect_error($q$select * from public.request_upload('00000000-0000-0000-0000-000000000f01', repeat('a', 64), 100)$q$,
  '23505', 'a known package cannot be uploaded again');

create temp table up on commit drop as
  select * from public.request_upload('00000000-0000-0000-0000-000000000f01', repeat('1', 64), 100);
select tests.expect_true((select storage_key = 'uploads/00000000-0000-0000-0000-0000000000a3/' || artifact_id || '.ipa'
  and expires_at > now() from up), 'upload key is under the uploader''s prefix and expires');
select tests.expect_true((select a.status = 'quarantined' and a.rights_status = 'unverified' and a.upload_completed_at is null
  from public.artifacts a join up on up.artifact_id = a.id), 'new upload is quarantined and unverified');
select tests.expect_true((select s.artifact_id = up.artifact_id from public.submissions s, up
  where s.id = '00000000-0000-0000-0000-000000000f01'), 'submission points at the upload');
select tests.expect_error($q$select * from public.request_upload('00000000-0000-0000-0000-000000000f01', repeat('2', 64), 100)$q$,
  '23505', 'one package per submission');
select tests.expect_error($q$select storage_key from public.artifacts$q$, '42501', 'uploader still cannot read storage keys');

select tests.expect_true((select public.complete_upload(artifact_id) is not null from up), 'complete queues inspection');
reset role;
select tests.expect_count($q$select 1 from public.ingestion_jobs j join up on up.artifact_id = j.artifact_id
  where j.type = 'artifact_inspect' and j.status = 'queued'$q$, 1, 'one inspection job');
set local role authenticated;
select tests.expect_error($q$select public.complete_upload(artifact_id) from up$q$, '55000', 'complete only once');
rollback;

-- Another user cannot complete someone else's upload; expired uploads cannot be completed.
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
create temp table up2 on commit drop as
  select * from public.request_upload('00000000-0000-0000-0000-000000000f02', repeat('3', 64), 100);
grant select on up2 to authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a4","role":"authenticated"}', true);
select tests.expect_error($q$select public.complete_upload(artifact_id) from up2$q$, 'P0002', 'not your upload');
reset role;
update public.artifacts set upload_expires_at = now() - interval '2 hours' where id = (select artifact_id from up2);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
select tests.expect_error($q$select public.complete_upload(artifact_id) from up2$q$, '55000', 'expired upload');
rollback;

-- Upload rate limit.
begin;
insert into public.artifacts (sha256, size_bytes, origin, uploaded_by, status)
select lpad(to_hex(n), 64, '0'), 10, 'upload', '00000000-0000-0000-0000-0000000000a3', 'rejected'
from generate_series(1, 10) n;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
select tests.expect_error($q$select * from public.request_upload('00000000-0000-0000-0000-000000000f01', repeat('4', 64), 100)$q$,
  'P0001', 'upload rate limit');
rollback;

-- ===== A package that passed inspection and scanning, ready for a staff decision =====
insert into public.artifacts (id, sha256, size_bytes, origin, uploaded_by, status, rights_status, storage_bucket,
  storage_key, upload_completed_at, inspected_at, is_encrypted, bundle_id, version, build)
values ('00000000-0000-0000-0000-000000000d10', repeat('9', 64), 5000, 'upload', '00000000-0000-0000-0000-0000000000a3',
  'ready', 'unverified', 'quarantine', 'uploads/00000000-0000-0000-0000-0000000000a3/d10.ipa', now(), now(), false,
  'org.openlabs.notes', '2.2.0', '220');
insert into public.app_versions (id, app_id, version, build, released_at)
values ('00000000-0000-0000-0000-000000000c10', '00000000-0000-0000-0000-0000000000b1', '2.2.0', '220', now());

-- ===== Publishing =====
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
select tests.expect_error($q$select public.publish_artifact('00000000-0000-0000-0000-000000000d10',
  '00000000-0000-0000-0000-000000000c10', 'open_source')$q$, '42501', 'users cannot publish');
rollback;

begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
select tests.expect_error($q$select public.publish_artifact('00000000-0000-0000-0000-000000000d10',
  '00000000-0000-0000-0000-000000000c10', 'unverified')$q$, '22023', 'unverified packages are never published');
select tests.expect_error($q$select public.publish_artifact('00000000-0000-0000-0000-000000000d10',
  '00000000-0000-0000-0000-000000000c10', 'open_source')$q$, '55000', 'no clean scan yet');
select tests.expect_error($q$select public.publish_artifact('00000000-0000-0000-0000-0000000000d4',
  '00000000-0000-0000-0000-000000000c10', 'open_source')$q$, '55000', 'quarantined package is not ready');
rollback;

insert into public.security_scans (artifact_id, engine, verdict, scanned_at)
values ('00000000-0000-0000-0000-000000000d10', 'clamav', 'clean', now());

begin;
update public.artifacts set bundle_id = 'com.evil.notes' where id = '00000000-0000-0000-0000-000000000d10';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
select tests.expect_error($q$select public.publish_artifact('00000000-0000-0000-0000-000000000d10',
  '00000000-0000-0000-0000-000000000c10', 'open_source')$q$, '55000', 'bundle ID must match the app');
rollback;

begin;
update public.artifacts set is_encrypted = null where id = '00000000-0000-0000-0000-000000000d10';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
select tests.expect_error($q$select public.publish_artifact('00000000-0000-0000-0000-000000000d10',
  '00000000-0000-0000-0000-000000000c10', 'open_source')$q$, '55000', 'unknown encryption blocks publishing');
rollback;

-- The full path: publish, promote, download, take down.
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
select tests.expect_true(public.publish_artifact('00000000-0000-0000-0000-000000000d10',
  '00000000-0000-0000-0000-000000000c10', 'open_source', 'Matches the tagged GPL source.') is not null, 'staff publish');
reset role;
select tests.expect_count($q$select 1 from public.ingestion_jobs where type = 'artifact_promote'
  and artifact_id = '00000000-0000-0000-0000-000000000d10' and status = 'queued'$q$, 1, 'promotion queued');
set local role authenticated;
select tests.expect_true((select status = 'ready' from public.artifacts where id = '00000000-0000-0000-0000-000000000d10'),
  'still ready until the worker promotes it');
select tests.expect_true(not public.artifact_is_distributable('00000000-0000-0000-0000-000000000d10'), 'not yet distributable');

-- Staff cannot shortcut promotion: storage columns are not theirs, and publishing in quarantine breaks a constraint.
select tests.expect_error($q$select public.complete_promotion('00000000-0000-0000-0000-000000000d10',
  'packages/99/' || repeat('9', 64) || '.ipa')$q$, '42501', 'only the worker completes promotion');
select tests.expect_error($q$update public.artifacts set status = 'published'
  where id = '00000000-0000-0000-0000-000000000d10'$q$, '23514', 'cannot publish a quarantined file');
reset role;

-- As the database owner (stands in for the worker): wrong keys are refused, the right one publishes.
select tests.expect_error($q$select public.complete_promotion('00000000-0000-0000-0000-000000000d10', 'uploads/x.ipa')$q$,
  '22023', 'promotion key format');
select tests.expect_error($q$select public.complete_promotion('00000000-0000-0000-0000-000000000d10',
  'packages/aa/' || repeat('a', 64) || '.ipa')$q$, '22023', 'promotion key must match the hash');
select tests.expect_true((select status = 'published' and storage_bucket = 'artifacts' and published_at is not null
  from public.complete_promotion('00000000-0000-0000-0000-000000000d10', 'packages/99/' || repeat('9', 64) || '.ipa')),
  'promotion publishes');
select tests.expect_true(public.artifact_is_distributable('00000000-0000-0000-0000-000000000d10'), 'now distributable');
select tests.expect_error($q$select public.complete_promotion('00000000-0000-0000-0000-000000000d10',
  'packages/99/' || repeat('9', 64) || '.ipa')$q$, '55000', 'promotion happens once');

-- Downloads.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a4","role":"authenticated"}', true);
select tests.expect_true((select storage_key = 'packages/99/' || repeat('9', 64) || '.ipa'
  and file_name = 'signal-notes-2.2.0.ipa' and size_bytes = 5000
  from public.authorize_download('00000000-0000-0000-0000-000000000d10')), 'authorised download returns the key');
select tests.expect_error($q$select * from public.authorize_download('00000000-0000-0000-0000-0000000000d3')$q$,
  'P0002', 'metadata-only package cannot be downloaded');
select tests.expect_error($q$select * from public.authorize_download('00000000-0000-0000-0000-0000000000d4')$q$,
  'P0002', 'quarantined package cannot be downloaded');
select tests.expect_error($q$select * from public.authorize_download('00000000-0000-0000-0000-00000000ffff')$q$,
  'P0002', 'unknown id gives the same answer');
select tests.expect_count($q$select 1 from public.artifact_downloads$q$, 0, 'users cannot read download records');
reset role;
select tests.expect_count($q$select 1 from public.artifact_downloads where artifact_id = '00000000-0000-0000-0000-000000000d10'$q$,
  1, 'download recorded');

-- A malicious scan after publishing closes the gate at once.
savepoint before_scan;
insert into public.security_scans (artifact_id, engine, verdict, detections, scanned_at)
values ('00000000-0000-0000-0000-000000000d10', 'virustotal', 'malicious', 3, now());
select tests.expect_true(not public.artifact_is_distributable('00000000-0000-0000-0000-000000000d10'), 'flagged after publish');
rollback to savepoint before_scan;

-- Revoking the app's rights closes the gate too, before any purge runs.
savepoint before_rights;
update public.apps set rights_verified_at = null, rights_verified_by = null where id = '00000000-0000-0000-0000-0000000000b1';
select tests.expect_true(not public.artifact_is_distributable('00000000-0000-0000-0000-000000000d10'), 'rights revoked');
rollback to savepoint before_rights;

-- Takedown of one package.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
select tests.expect_error($q$select public.take_down_artifact('00000000-0000-0000-0000-000000000d10', 'because')$q$,
  '42501', 'users cannot take down');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
select tests.expect_error($q$select public.take_down_artifact('00000000-0000-0000-0000-000000000d10', 'no')$q$,
  '22023', 'a takedown needs a reason');
select tests.expect_true((select status = 'withdrawn' from public.take_down_artifact('00000000-0000-0000-0000-000000000d10',
  'Copyright notice from the developer')), 'takedown withdraws');
select tests.expect_true(not public.artifact_is_distributable('00000000-0000-0000-0000-000000000d10'), 'withdrawn is not distributable');
reset role;
select tests.expect_count($q$select 1 from public.ingestion_jobs where type = 'artifact_purge'
  and artifact_id = '00000000-0000-0000-0000-000000000d10' and payload ->> 'reason' = 'takedown'$q$, 1, 'takedown queues a purge');
-- Republishing a withdrawn package directly still has to pass the gate; a stored file without a clean scan cannot.
delete from public.security_scans where artifact_id = '00000000-0000-0000-0000-000000000d10';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
select tests.expect_error($q$update public.artifacts set status = 'published'
  where id = '00000000-0000-0000-0000-000000000d10'$q$, '42501', 'gate trigger blocks a direct republish');
rollback;

-- The gate also binds the database owner and the worker path.
begin;
update public.artifacts set storage_bucket = 'artifacts', storage_key = 'packages/99/' || repeat('9', 64) || '.ipa',
  app_version_id = '00000000-0000-0000-0000-000000000c10', rights_status = 'open_source', bundle_id = 'com.other.app'
  where id = '00000000-0000-0000-0000-000000000d10';
select tests.expect_error($q$update public.artifacts set status = 'published'
  where id = '00000000-0000-0000-0000-000000000d10'$q$, '42501', 'bundle mismatch: gate refuses even the owner');
select tests.expect_error($q$insert into public.artifacts (sha256, size_bytes, origin, status, rights_status, app_version_id,
  storage_bucket, storage_key, is_encrypted, bundle_id)
  values (repeat('8', 64), 10, 'repository', 'published', 'open_source', '00000000-0000-0000-0000-000000000c10',
  'artifacts', 'packages/88/x.ipa', false, 'org.openlabs.notes')$q$, '42501', 'insert straight to published is gated');
rollback;

-- ===== App takedown with a report =====
begin;
insert into public.reports (id, reporter_id, app_id, reason, details)
values ('00000000-0000-0000-0000-000000000f10', '00000000-0000-0000-0000-0000000000a4',
        '00000000-0000-0000-0000-0000000000b1', 'copyright', 'This is not the developer''s build.');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
select tests.expect_true(public.take_down_app('00000000-0000-0000-0000-0000000000b1', 'Valid copyright notice',
  '00000000-0000-0000-0000-000000000f10') = 1, 'one stored package withdrawn');
reset role;
select tests.expect_true((select moderation_status = 'removed' from public.apps where id = '00000000-0000-0000-0000-0000000000b1'),
  'app removed');
select tests.expect_true((select status = 'withdrawn' from public.artifacts where id = '00000000-0000-0000-0000-0000000000d1'),
  'its published package is withdrawn');
select tests.expect_true((select status = 'resolved' and resolution_notes = 'Valid copyright notice'
  from public.reports where id = '00000000-0000-0000-0000-000000000f10'), 'report resolved');
select tests.expect_true(not public.artifact_is_distributable('00000000-0000-0000-0000-0000000000d1'), 'nothing left to download');
rollback;

-- ===== Maintenance sweep =====
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
select tests.expect_error('select public.enqueue_distribution_maintenance()', '42501', 'staff cannot run the sweep');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
create temp table up3 on commit drop as
  select * from public.request_upload('00000000-0000-0000-0000-000000000f02', repeat('5', 64), 100);
reset role;
update public.artifacts set upload_expires_at = now() - interval '2 hours' where id = (select artifact_id from up3);
update public.artifacts set status = 'withdrawn' where id = '00000000-0000-0000-0000-000000000d10';
select tests.expect_true(public.enqueue_distribution_maintenance() >= 2, 'sweep queued purges');
select tests.expect_true((select a.status = 'rejected' and a.inspection #>> '{error,code}' = 'upload_abandoned'
  from public.artifacts a join up3 on up3.artifact_id = a.id), 'abandoned upload rejected');
select tests.expect_count($q$select 1 from public.ingestion_jobs j join up3 on up3.artifact_id = j.artifact_id
  where j.type = 'artifact_purge' and j.payload ->> 'reason' = 'upload_abandoned'$q$, 1, 'abandoned upload purged');
select tests.expect_count($q$select 1 from public.ingestion_jobs where type = 'artifact_purge'
  and artifact_id = '00000000-0000-0000-0000-000000000d10' and payload ->> 'reason' = 'withdrawn'$q$, 1, 'withdrawn package purged');
select tests.expect_count($q$select 1 from public.ingestion_jobs where type = 'artifact_purge'
  and artifact_id = '00000000-0000-0000-0000-0000000000d1'$q$, 0, 'published package untouched');
select public.enqueue_distribution_maintenance();
select tests.expect_count($q$select 1 from public.ingestion_jobs where type = 'artifact_purge'
  and artifact_id = '00000000-0000-0000-0000-000000000d10'$q$, 1, 'sweep is idempotent while a purge is queued');

-- After the purge ran, the same user may upload the same file again.
update public.artifacts set storage_bucket = null, storage_key = null, purged_at = now() where id = (select artifact_id from up3);
update public.submissions set artifact_id = null where id = '00000000-0000-0000-0000-000000000f02';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
select tests.expect_count($q$select 1 from public.request_upload('00000000-0000-0000-0000-000000000f02', repeat('5', 64), 100)$q$,
  1, 're-upload after purge');
rollback;
