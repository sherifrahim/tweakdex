-- Distribution gate.
select tests.expect_true(public.artifact_is_distributable('00000000-0000-0000-0000-0000000000d1'),
  'verified, clean, open-source artifact is distributable');
select tests.expect_true(not public.artifact_is_distributable('00000000-0000-0000-0000-0000000000d3'),
  'unverified artifact is metadata only');
select tests.expect_true(not public.artifact_is_distributable('00000000-0000-0000-0000-0000000000d4'),
  'quarantined artifact is not distributable');

begin;
update public.apps set rights_verified_at = null, rights_verified_by = null
  where id = '00000000-0000-0000-0000-0000000000b1';
select tests.expect_true(not public.artifact_is_distributable('00000000-0000-0000-0000-0000000000d1'),
  'unverified app rights block distribution');
rollback;

begin;
insert into public.security_scans (artifact_id, engine, verdict, scanned_at)
values ('00000000-0000-0000-0000-0000000000d1', 'heuristic', 'suspicious', now());
select tests.expect_true(not public.artifact_is_distributable('00000000-0000-0000-0000-0000000000d1'),
  'suspicious scan blocks distribution');
rollback;

begin;
insert into public.security_scans (artifact_id, engine, verdict, detections, scanned_at)
values ('00000000-0000-0000-0000-0000000000d1', 'virustotal', 'malicious', 12, now());
select tests.expect_true((select status = 'flagged' from public.artifacts
  where id = '00000000-0000-0000-0000-0000000000d1'), 'malicious verdict flags artifact');
select tests.expect_true(not public.artifact_is_distributable('00000000-0000-0000-0000-0000000000d1'),
  'flagged artifact not distributable');
rollback;

-- Users cannot publish or touch artifacts.
begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
update public.artifacts set status = 'published' where id = '00000000-0000-0000-0000-0000000000d4';
select tests.expect_true((select status = 'quarantined' from public.artifacts
  where id = '00000000-0000-0000-0000-0000000000d4'), 'uploader cannot publish own artifact');
select tests.expect_error($q$update public.artifacts set storage_key = 'x'
  where id = '00000000-0000-0000-0000-0000000000d4'$q$, '42501', 'storage columns not writable');
rollback;
