-- Paginated version history (milestone 3).
begin;
-- 25 older versions of Signal Notes, one a day, plus two sharing a timestamp to exercise the id tie-breaker.
insert into public.app_versions (app_id, version, build, released_at)
select '00000000-0000-0000-0000-0000000000b1', '1.' || n, n::text, now() - make_interval(days => n)
from generate_series(1, 25) as n;
insert into public.app_versions (app_id, version, build, released_at) values
  ('00000000-0000-0000-0000-0000000000b1', '0.9', 'a', '2020-01-01T00:00:00Z'),
  ('00000000-0000-0000-0000-0000000000b1', '0.9', 'b', '2020-01-01T00:00:00Z'),
  ('00000000-0000-0000-0000-0000000000b1', '0.1', '', null);
-- No release date: sorts by when it was recorded.
update public.app_versions set created_at = '2019-01-01T00:00:00Z' where version = '0.1';
-- A version on the pending app must never show up.
insert into public.app_versions (app_id, version, build, released_at)
values ('00000000-0000-0000-0000-0000000000b2', '9.9', '', now());

set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);

select tests.expect_count($q$select 1 from public.app_version_history('signal-notes', 10)$q$, 10, 'first page size');
select tests.expect_true((select version = '2.1.0' from public.app_version_history('signal-notes', 1)), 'newest first');
select tests.expect_count($q$select 1 from public.app_version_history('SIGNAL-NOTES', 100)$q$, 29, 'slug is case-insensitive, limit capped at 51');
select tests.expect_count($q$select 1 from public.app_version_history('signal-notes', 0)$q$, 1, 'limit floor is 1');
select tests.expect_count($q$select 1 from public.app_version_history('pending-thing', 10)$q$, 0, 'pending app hidden from anon');
select tests.expect_count($q$select 1 from public.app_version_history('no-such-app', 10)$q$, 0, 'unknown slug');

-- Walking every page with the keyset cursor returns each version exactly once, in order.
do $$
declare
  v_at timestamptz := null;
  v_id uuid := null;
  v_seen uuid[] := '{}';
  v_prev timestamptz := 'infinity';
  r record;
  v_page int;
begin
  loop
    v_page := 0;
    for r in select * from public.app_version_history('signal-notes', 7, v_at, v_id) loop
      if r.id = any(v_seen) then raise exception 'version % returned twice', r.id; end if;
      if r.sort_at > v_prev then raise exception 'out of order at %', r.id; end if;
      v_seen := v_seen || r.id;
      v_prev := r.sort_at;
      v_at := r.sort_at;
      v_id := r.id;
      v_page := v_page + 1;
    end loop;
    exit when v_page < 7;
  end loop;
  if cardinality(v_seen) <> 29 then raise exception 'expected 29 versions, saw %', cardinality(v_seen); end if;
end $$;
rollback;

-- The owner of a pending app still cannot page its history through this function (listing must be approved).
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
select tests.expect_count($q$select 1 from public.app_version_history('pending-thing', 10)$q$, 0, 'approved listings only');
rollback;
