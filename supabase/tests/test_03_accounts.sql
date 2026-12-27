-- Profiles and roles.
begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
update public.profiles set username = 'alice', display_name = 'Alice'
  where id = '00000000-0000-0000-0000-0000000000a3';
select tests.expect_error($q$update public.profiles set role = 'admin'
  where id = '00000000-0000-0000-0000-0000000000a3'$q$, '42501', 'user cannot self-promote');
select tests.expect_error($q$update public.profiles set username = 'Bad Name!'
  where id = '00000000-0000-0000-0000-0000000000a3'$q$, '23514', 'username format');
update public.profiles set display_name = 'Pwned' where id = '00000000-0000-0000-0000-0000000000a4';
select tests.expect_true((select display_name is null from public.profiles
  where id = '00000000-0000-0000-0000-0000000000a4'), 'cannot edit another profile');
rollback;

begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
select tests.expect_error($q$update public.profiles set role = 'admin'
  where id = '00000000-0000-0000-0000-0000000000a2'$q$, '42501', 'moderator cannot become admin');
rollback;

begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
update public.profiles set role = 'moderator' where id = '00000000-0000-0000-0000-0000000000a4';
select tests.expect_true((select role = 'moderator' from public.profiles
  where id = '00000000-0000-0000-0000-0000000000a4'), 'admin can change roles');
select tests.expect_count($q$select 1 from public.audit_logs where action = 'profiles.update'
  and entity_id = '00000000-0000-0000-0000-0000000000a4'$q$, 1, 'role change audited');
rollback;

-- Favorites form the personal library.
begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a4","role":"authenticated"}', true);
insert into public.favorites (user_id, app_id) values
  ('00000000-0000-0000-0000-0000000000a4', '00000000-0000-0000-0000-0000000000b1');
select tests.expect_error($q$insert into public.favorites (user_id, app_id) values
  ('00000000-0000-0000-0000-0000000000a4', '00000000-0000-0000-0000-0000000000b2')$q$, '42501',
  'cannot favourite an invisible app');
select tests.expect_error($q$insert into public.favorites (user_id, app_id) values
  ('00000000-0000-0000-0000-0000000000a3', '00000000-0000-0000-0000-0000000000b1')$q$, '42501',
  'cannot write another user''s library');
select tests.expect_count('select 1 from public.favorites', 1, 'sees own favourites');
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
select tests.expect_count('select 1 from public.favorites', 0, 'cannot see others'' favourites');
rollback;
