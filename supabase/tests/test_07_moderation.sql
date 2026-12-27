-- Milestone 4: moderation functions.

-- Users cannot call staff functions.
begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
select tests.expect_error($q$select public.set_app_rights('00000000-0000-0000-0000-0000000000b3', 'open_source',
  'MIT licence in the repository root')$q$, '42501', 'user cannot set rights');
select tests.expect_error($q$select public.admin_queue_counts()$q$, '42501', 'user cannot read queue counts');
select tests.expect_error($q$select public.set_user_role('00000000-0000-0000-0000-0000000000a4', 'admin')$q$,
  '42501', 'user cannot grant roles');
rollback;

begin;
set local role anon;
select tests.expect_error($q$select public.review_submission('00000000-0000-0000-0000-0000000000f1', 'approve')$q$,
  '42501', 'anon cannot execute review_submission');
rollback;

-- New app submission: approval creates an approved, rights-unverified app with categories.
begin;
insert into public.submissions (id, submitter_id, kind, status, payload, claimed_rights_status, rights_evidence)
values ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a3', 'new_app', 'submitted',
        '{"name":"Signal Notes","bundle_id":"org.alice.newapp","subtitle":"Notes","source_code_url":"https://github.com/alice/newapp","license_spdx":"MIT","categories":["productivity","utilities","nope"]}',
        'open_source', 'MIT licence, https://github.com/alice/newapp');
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
select public.review_submission('00000000-0000-0000-0000-0000000000f1', 'start_review');
select tests.expect_true((select status = 'in_review' and reviewer_id = '00000000-0000-0000-0000-0000000000a2'
  from public.submissions where id = '00000000-0000-0000-0000-0000000000f1'), 'start review');
select tests.expect_error($q$select public.review_submission('00000000-0000-0000-0000-0000000000f1', 'reject', '')$q$,
  '22023', 'reject needs a reason');
select public.review_submission('00000000-0000-0000-0000-0000000000f1', 'approve', 'Looks good');
select tests.expect_true((select a.slug = 'signal-notes-2' and a.moderation_status = 'approved'
  and a.rights_status = 'unverified' and a.rights_verified_at is null
  and a.created_by = '00000000-0000-0000-0000-0000000000a3'
  from public.apps a join public.submissions s on s.app_id = a.id
  where s.id = '00000000-0000-0000-0000-0000000000f1'), 'approved app is listed, slug made unique, rights unverified');
select tests.expect_count($q$select 1 from public.app_categories ac join public.submissions s on s.app_id = ac.app_id
  where s.id = '00000000-0000-0000-0000-0000000000f1'$q$, 2, 'known categories attached');
select tests.expect_error($q$select public.review_submission('00000000-0000-0000-0000-0000000000f1', 'reject', 'late')$q$,
  '55000', 'decided submission is locked');
reset role;
select tests.expect_count($q$select 1 from public.audit_logs where action = 'moderation.submission_approve'
  and entity_id = '00000000-0000-0000-0000-0000000000f1' and actor_id = '00000000-0000-0000-0000-0000000000a2'
  and after ->> 'notes' = 'Looks good'$q$, 1, 'approval is audited with notes');
select tests.expect_true((select count(*) > 0 from public.audit_logs where action = 'apps.insert'
  and actor_id = '00000000-0000-0000-0000-0000000000a2'), 'app creation is audited');
rollback;

-- Moderators cannot review their own submissions. Admins can.
begin;
insert into public.submissions (id, submitter_id, kind, status, payload)
values ('00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-0000000000a2', 'new_app', 'submitted',
        '{"name":"Mod App","bundle_id":"org.mod.app"}');
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
select tests.expect_error($q$select public.review_submission('00000000-0000-0000-0000-0000000000f3', 'approve')$q$,
  '42501', 'no self review for moderators');
rollback;

-- Repository submission flow.
begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a4","role":"authenticated"}', true);
create temp table s on commit drop as
  select (public.submit_repository('Bob Source', 'https://bob.example/apps.json', 'Open tools')).id as id;
select tests.expect_true((select r.status = 'pending' and r.slug = 'bob-source'
  and r.owner_id = '00000000-0000-0000-0000-0000000000a4'
  from public.repositories r join public.submissions x on x.repository_id = r.id where x.id = (select id from s)),
  'user repository is pending and linked to a submission');
select tests.expect_error($q$select public.submit_repository('Again', 'https://bob.example/apps.json')$q$,
  '23505', 'source URL is unique');
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
select public.review_submission((select id from s), 'approve', null);
select tests.expect_true((select r.status = 'active' from public.repositories r
  join public.submissions x on x.repository_id = r.id where x.id = (select id from s)), 'approval activates repository');
select tests.expect_count($q$select 1 from public.ingestion_jobs j join public.submissions x on x.repository_id = j.repository_id
  where x.id = (select id from s) and j.type = 'repository_sync' and j.status = 'queued'$q$, 1, 'approval enqueues a sync');
rollback;

-- Repository review from the repository page.
begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
select tests.expect_error($q$select public.review_repository('00000000-0000-0000-0000-0000000000e2', 'rejected')$q$,
  '22023', 'rejection needs a reason');
select tests.expect_error($q$select public.review_repository('00000000-0000-0000-0000-0000000000e2', 'failing')$q$,
  '22023', 'failing is set by the worker only');
select tests.expect_error($q$select public.request_repository_sync('00000000-0000-0000-0000-0000000000e2')$q$,
  '55000', 'pending repositories are not synced');
select public.review_repository('00000000-0000-0000-0000-0000000000e1', 'paused', 'Source is down for maintenance');
select tests.expect_true((select status = 'paused' from public.repositories
  where id = '00000000-0000-0000-0000-0000000000e1'), 'pause');
select public.review_repository('00000000-0000-0000-0000-0000000000e1', 'active');
select tests.expect_true((select public.request_repository_sync('00000000-0000-0000-0000-0000000000e1') is not null),
  'manual sync is deduplicated against the activation sync');
select tests.expect_count($q$select 1 from public.ingestion_jobs where repository_id = '00000000-0000-0000-0000-0000000000e1'
  and status = 'queued'$q$, 1, 'one queued sync');
rollback;

-- Rights verification.
begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
select tests.expect_error($q$select public.set_app_rights('00000000-0000-0000-0000-0000000000b3', 'open_source', 'short')$q$,
  '22023', 'evidence must be substantial');
select tests.expect_error($q$select public.set_app_rights('00000000-0000-0000-0000-0000000000b3', 'open_source',
  'Licence file says MIT, checked the repository')$q$, '23514', 'open source needs a licence and source URL');
select public.set_app_rights('00000000-0000-0000-0000-0000000000b3', 'open_source',
  'Licence file says MIT, checked the repository', 'MIT', 'https://github.com/example/player');
select tests.expect_true((select rights_status = 'open_source' and rights_verified_by = '00000000-0000-0000-0000-0000000000a2'
  and rights_verified_at is not null and license_spdx = 'MIT'
  from public.apps where id = '00000000-0000-0000-0000-0000000000b3'), 'rights verified');
-- Downgrading an app with a stored binary enqueues a purge.
select public.set_app_rights('00000000-0000-0000-0000-0000000000b1', 'unverified', 'Licence was withdrawn upstream');
select tests.expect_true((select rights_status = 'unverified' and rights_verified_at is null
  from public.apps where id = '00000000-0000-0000-0000-0000000000b1'), 'downgrade clears verification');
select tests.expect_count($q$select 1 from public.ingestion_jobs where type = 'artifact_purge'
  and artifact_id = '00000000-0000-0000-0000-0000000000d1'$q$, 1, 'stored binary is queued for purge');
select tests.expect_true((select not public.artifact_is_distributable('00000000-0000-0000-0000-0000000000d1')),
  'downgraded app is no longer distributable');
rollback;

-- Listing status.
begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
select tests.expect_error($q$select public.set_app_listing('00000000-0000-0000-0000-0000000000b1', 'removed')$q$,
  '22023', 'removal needs a reason');
select tests.expect_error($q$select public.set_app_listing('00000000-0000-0000-0000-0000000000b2', 'pending', true)$q$,
  '22023', 'cannot feature unapproved');
select public.set_app_listing('00000000-0000-0000-0000-0000000000b1', 'removed', null, 'Takedown request upheld');
select tests.expect_true((select moderation_status = 'removed' and not is_featured from public.apps
  where id = '00000000-0000-0000-0000-0000000000b1'), 'removed apps are unfeatured');
rollback;

-- Reports.
begin;
insert into public.reports (id, reporter_id, app_id, reason, details) values
  ('00000000-0000-0000-0000-0000000000f4', '00000000-0000-0000-0000-0000000000a4',
   '00000000-0000-0000-0000-0000000000b3', 'copyright', 'Looks like a paid app redistributed.');
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
select (public.admin_queue_counts() ->> 'reports')::int = 1 as one_open_report \gset
select tests.expect_true(:'one_open_report'::boolean, 'queue counts reports');
select public.resolve_report('00000000-0000-0000-0000-0000000000f4', 'triaged');
select tests.expect_error($q$select public.resolve_report('00000000-0000-0000-0000-0000000000f4', 'dismissed')$q$,
  '22023', 'closing needs notes');
select public.resolve_report('00000000-0000-0000-0000-0000000000f4', 'resolved', 'Listing removed');
select tests.expect_true((select status = 'resolved' and handled_at is not null and resolution_notes = 'Listing removed'
  from public.reports where id = '00000000-0000-0000-0000-0000000000f4'), 'report resolved');
select tests.expect_error($q$select public.resolve_report('00000000-0000-0000-0000-0000000000f4', 'triaged')$q$,
  '55000', 'closed reports stay closed');
rollback;

-- Roles.
begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
select tests.expect_error($q$select public.set_user_role('00000000-0000-0000-0000-0000000000a4', 'moderator')$q$,
  '42501', 'moderators cannot grant roles');
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
select tests.expect_error($q$select public.set_user_role('00000000-0000-0000-0000-0000000000a1', 'user')$q$,
  '55000', 'admins cannot change their own role');
select public.set_user_role('00000000-0000-0000-0000-0000000000a4', 'moderator');
select tests.expect_true((select role = 'moderator' from public.profiles
  where id = '00000000-0000-0000-0000-0000000000a4'), 'admin grants moderator');
select tests.expect_count($q$select 1 from public.audit_logs where action = 'admin.role_set'
  and entity_id = '00000000-0000-0000-0000-0000000000a4'$q$, 1, 'role change audited');
rollback;

-- Category writes are audited.
begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
insert into public.categories (slug, name) values ('test-category', 'Test');
reset role;
select tests.expect_count($q$select 1 from public.audit_logs where action = 'categories.insert'
  and actor_id = '00000000-0000-0000-0000-0000000000a2'$q$, 1, 'category insert audited');
rollback;
