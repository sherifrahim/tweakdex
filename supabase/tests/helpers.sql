create schema tests;
grant usage on schema tests to anon, authenticated, ios_worker;

-- Run a statement and require that it fails with the given SQLSTATE.
create function tests.expect_error(p_sql text, p_errcode text, p_label text)
returns void language plpgsql as $$
declare
  v_state text;
begin
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate;
    if v_state <> p_errcode then
      raise exception '[%] expected SQLSTATE %, got %: %', p_label, p_errcode, v_state, sqlerrm;
    end if;
    return;
  end;
  raise exception '[%] expected failure %, statement succeeded', p_label, p_errcode;
end;
$$;

-- Require that a query returns exactly p_expected rows.
create function tests.expect_count(p_sql text, p_expected bigint, p_label text)
returns void language plpgsql as $$
declare
  v_count bigint;
begin
  execute format('select count(*) from (%s) q', p_sql) into v_count;
  if v_count <> p_expected then
    raise exception '[%] expected % rows, got %', p_label, p_expected, v_count;
  end if;
end;
$$;

create function tests.expect_true(p_value boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_value is distinct from true then
    raise exception '[%] expected true, got %', p_label, p_value;
  end if;
end;
$$;

grant execute on all functions in schema tests to anon, authenticated, ios_worker;
