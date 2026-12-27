-- Submissions.
begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
insert into public.submissions (submitter_id, kind, status, payload, claimed_rights_status, rights_evidence)
values ('00000000-0000-0000-0000-0000000000a3', 'new_app', 'submitted',
        '{"name":"My App"}', 'open_source', 'MIT, https://github.com/alice/app');
select tests.expect_error($q$insert into public.submissions (submitter_id, kind, status)
  values ('00000000-0000-0000-0000-0000000000a3', 'new_app', 'approved')$q$, '42501', 'cannot self-approve on insert');
select tests.expect_error($q$update public.submissions set status = 'in_review'
  where payload ->> 'name' = 'My App'$q$, '42501', 'cannot move own submission into review');
select tests.expect_error($q$update public.submissions set review_notes = 'lgtm'
  where payload ->> 'name' = 'My App'$q$, '42501', 'review fields are staff only');
select tests.expect_error($q$insert into public.submissions (submitter_id, kind, status)
  values ('00000000-0000-0000-0000-0000000000a4', 'new_app', 'draft')$q$, '42501', 'cannot submit as someone else');
select tests.expect_error($q$insert into public.submissions (submitter_id, kind, claimed_rights_status)
  values ('00000000-0000-0000-0000-0000000000a3', 'new_app', 'authorized_modified')$q$, '23514',
  'rights claim needs evidence');
update public.submissions set status = 'withdrawn' where payload ->> 'name' = 'My App';
select tests.expect_true((select status = 'withdrawn' from public.submissions
  where payload ->> 'name' = 'My App'), 'owner can withdraw');
rollback;

begin;
insert into public.submissions (id, submitter_id, kind, status)
values ('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000a3', 'new_app', 'submitted');
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
update public.submissions set status = 'approved', reviewer_id = '00000000-0000-0000-0000-0000000000a2',
  reviewed_at = now(), review_notes = 'Verified licence' where id = '00000000-0000-0000-0000-0000000000f2';
select tests.expect_true((select status = 'approved' from public.submissions
  where id = '00000000-0000-0000-0000-0000000000f2'), 'moderator can approve');
rollback;

-- Repositories.
begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
insert into public.repositories (name, slug, source_url, owner_id, status)
values ('Alice Repo', 'alice-repo', 'https://alice.example/source.json', '00000000-0000-0000-0000-0000000000a3', 'pending');
select tests.expect_error($q$insert into public.repositories (name, slug, source_url, owner_id, status)
  values ('Active', 'active-repo', 'https://x.example/s.json', '00000000-0000-0000-0000-0000000000a3', 'active')$q$,
  '42501', 'user repositories start pending');
select tests.expect_count($q$select 1 from public.repositories where slug = 'alice-repo'$q$, 1, 'owner sees pending repo');
rollback;

-- Reports.
begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a4","role":"authenticated"}', true);
insert into public.reports (reporter_id, app_id, reason, details)
values ('00000000-0000-0000-0000-0000000000a4', '00000000-0000-0000-0000-0000000000b3', 'copyright',
        'This looks like a redistributed paid app.');
select tests.expect_error($q$insert into public.reports (reporter_id, app_id, reason, details)
  values ('00000000-0000-0000-0000-0000000000a4', '00000000-0000-0000-0000-0000000000b3', 'other', 'short')$q$,
  '23514', 'report details length');
rollback;
