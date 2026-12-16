begin;
select plan(17);

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, raw_user_meta_data, created_at, updated_at
)
values
  ('00000000-0000-0000-0000-00000000f501','00000000-0000-0000-0000-000000000000','authenticated','authenticated','ana.account@test.local','x','{"full_name":"Ana Prueba"}'::jsonb,now(),now()),
  ('00000000-0000-0000-0000-00000000f502','00000000-0000-0000-0000-000000000000','authenticated','authenticated','luis.account@test.local','x','{"full_name":"Luis Prueba","preferred_language":"en"}'::jsonb,now(),now());

-- 1. The functions run as definer and are not reachable without a session.
select ok((select prosecdef from pg_proc where oid = 'public.update_my_profile_v1(text,text,text)'::regprocedure),
  'update_my_profile_v1 is security definer');
select ok(not has_function_privilege('anon', 'public.update_my_profile_v1(text,text,text)', 'EXECUTE'),
  'anon cannot update a profile');
select ok(not has_function_privilege('anon', 'public.get_my_profile_v1()', 'EXECUTE'),
  'anon cannot read a profile');

set local role authenticated;

-- 2. Without a user in the token nothing is read or written.
select set_config('request.jwt.claim.sub', '', true);
select throws_ok($$ select public.get_my_profile_v1() $$, '42501', null, 'reading requires a session');
select throws_ok($$ select public.update_my_profile_v1('Nadie', null, 'es') $$, '42501', null,
  'writing requires a session');

-- 3. The owner reads and writes only their own row.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000f501', true);
select is(public.get_my_profile_v1() ->> 'full_name', 'Ana Prueba', 'the caller reads their own name');
select is(public.get_my_profile_v1() ->> 'preferred_language', 'es', 'Spanish is the default language');
select is(
  public.update_my_profile_v1('  Ana   María  Prueba ', '+58 412-555 0101', 'en') ->> 'full_name',
  'Ana María Prueba', 'the name is trimmed and saved');
select is(public.get_my_profile_v1() ->> 'phone', '+58 412-555 0101', 'the phone is saved');
select is(public.get_my_profile_v1() ->> 'preferred_language', 'en', 'the language is saved');
select is(public.get_my_profile_v1() ->> 'email', 'ana.account@test.local',
  'the e-mail comes from Auth and is not editable here');

-- 4. Validation happens in the database.
select throws_ok($$ select public.update_my_profile_v1('A', null, 'es') $$, '22023', null,
  'a one-letter name is refused');
select throws_ok($$ select public.update_my_profile_v1('Ana Prueba', 'call me', 'es') $$, '22023', null,
  'a phone with letters is refused');
select throws_ok($$ select public.update_my_profile_v1('Ana Prueba', null, 'fr') $$, '22023', null,
  'an unsupported language is refused');

-- 5. Another person's row is untouched and invisible.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000f502', true);
select is(public.get_my_profile_v1() ->> 'full_name', 'Luis Prueba', 'the second user reads their own name');
select is(public.get_my_profile_v1() ->> 'preferred_language', 'en',
  'a language chosen before this release in Auth metadata is honoured');
select is(
  (select count(*) from public.profiles where id = '00000000-0000-0000-0000-00000000f501'),
  0::bigint, 'profiles RLS still hides other people''s rows');

select * from finish();
rollback;
