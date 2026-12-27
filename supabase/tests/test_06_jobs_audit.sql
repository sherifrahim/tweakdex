-- Job queue.
begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
select tests.expect_error($q$select public.enqueue_job('repository_sync', '00000000-0000-0000-0000-0000000000e1')$q$,
  '42501', 'users cannot enqueue jobs');
select tests.expect_error($q$insert into public.ingestion_jobs (type, repository_id)
  values ('repository_sync', '00000000-0000-0000-0000-0000000000e1')$q$, '42501', 'no direct job inserts');
rollback;

begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
create temp table j on commit drop as
  select public.enqueue_job('repository_sync', '00000000-0000-0000-0000-0000000000e1') as id
  union all
  select public.enqueue_job('repository_sync', '00000000-0000-0000-0000-0000000000e1');
select tests.expect_count('select distinct id from j', 1, 'enqueue is deduplicated');
select tests.expect_count($q$select 1 from public.audit_logs where action = 'job.enqueued'$q$, 0,
  'moderator cannot read audit log');
rollback;

begin;
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select public.enqueue_job('artifact_inspect', null, '00000000-0000-0000-0000-0000000000d4');
rollback;

-- Worker role: claim and complete a job, cannot publish.
begin;
select public.enqueue_job('artifact_inspect', null, '00000000-0000-0000-0000-0000000000d4');
set local role ios_worker;
with next_job as (
  select id from public.ingestion_jobs
  where status = 'queued' and run_after <= now()
  order by priority desc, run_after
  for update skip locked limit 1
)
update public.ingestion_jobs j set status = 'running', locked_at = now(), locked_by = 'test-worker',
  attempts = attempts + 1
from next_job where j.id = next_job.id;
select tests.expect_count($q$select 1 from public.ingestion_jobs where status = 'running'
  and locked_by = 'test-worker'$q$, 1, 'worker claims a job');
update public.artifacts set status = 'ready', bundle_id = 'com.alice.app', is_encrypted = false
  where id = '00000000-0000-0000-0000-0000000000d4';
select tests.expect_error($q$update public.artifacts set status = 'published'
  where id = '00000000-0000-0000-0000-0000000000d4'$q$, '42501', 'worker cannot publish');
select tests.expect_error($q$update public.apps set name = 'x'
  where id = '00000000-0000-0000-0000-0000000000b1'$q$, '42501', 'worker cannot edit apps');
select tests.expect_error('select * from public.profiles', '42501', 'worker cannot read profiles');
rollback;

-- Audit log is append-only, even for the owner.
select tests.expect_true((select count(*) > 0 from public.audit_logs), 'audit rows exist');
select tests.expect_error('update public.audit_logs set action = $$x.y$$', '42501', 'audit update blocked');
select tests.expect_error('delete from public.audit_logs', '42501', 'audit delete blocked');
select tests.expect_error('truncate public.audit_logs', '42501', 'audit truncate blocked');

begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
select tests.expect_true((select count(*) > 0 from public.audit_logs), 'admin reads audit log');
select tests.expect_error('delete from public.audit_logs', '42501', 'admin cannot delete audit log');
rollback;
