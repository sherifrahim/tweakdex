-- Every public table has RLS, and the profile trigger worked.
do $$
declare
  v_missing text;
begin
  select string_agg(c.relname, ', ') into v_missing
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;
  if v_missing is not null then
    raise exception 'tables without RLS: %', v_missing;
  end if;
end;
$$;

select tests.expect_count($q$select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r'$q$, 18, 'the fourteen core entities, notifications and their settings, artifact downloads and push subscriptions');

select tests.expect_count($q$select 1 from public.profiles$q$, 4, 'profiles created on signup');
select tests.expect_true((select display_name = 'alice' from public.profiles
  where id = '00000000-0000-0000-0000-0000000000a3'), 'display name from metadata');

-- Constraints that encode policy.
select tests.expect_error($q$insert into public.artifacts (sha256, size_bytes, origin, status, rights_status,
  app_version_id, storage_bucket, storage_key, is_encrypted)
  values (repeat('e', 64), 10, 'repository', 'published', 'unverified',
  '00000000-0000-0000-0000-0000000000c3', 'artifacts', 'artifacts/x', false)$q$,
  '23514', 'unverified artifact cannot be published with a stored binary');

select tests.expect_error($q$insert into public.artifacts (sha256, size_bytes, origin, status, rights_status,
  app_version_id, storage_bucket, storage_key, is_encrypted)
  values (repeat('f', 64), 10, 'repository', 'published', 'open_source',
  '00000000-0000-0000-0000-0000000000c1', 'artifacts', 'artifacts/y', true)$q$,
  '23514', 'encrypted artifact cannot be published with a stored binary');

select tests.expect_error($q$insert into public.artifacts (sha256, size_bytes, origin, status)
  values ('NOTAHASH', 10, 'repository', 'quarantined')$q$, '23514', 'sha256 format');

select tests.expect_error($q$insert into public.apps (slug, name, bundle_id, rights_status)
  values ('x-app', 'X', 'com.example.x', 'open_source')$q$, '23514', 'open source needs licence and source');

select tests.expect_error($q$insert into public.apps (slug, name, bundle_id, rights_verified_at)
  values ('y-app', 'Y', 'com.example.y', now())$q$, '23514', 'cannot verify unverified rights');

select tests.expect_error($q$insert into public.ingestion_jobs (type, artifact_id)
  values ('repository_sync', '00000000-0000-0000-0000-0000000000d1')$q$, '23514', 'job target matches type');

select tests.expect_error($q$insert into public.repositories (name, slug, source_url)
  values ('Insecure', 'insecure', 'http://example.org/x.json')$q$, '23514', 'repositories are https only');
