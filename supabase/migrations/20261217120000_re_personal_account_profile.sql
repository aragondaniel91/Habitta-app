-- Release E (Configuración): personal account ("Mi cuenta").
--
-- Additive only. public.profiles had no write path for its owner (RLS allows SELECT of the own
-- row, nothing else), so a person could not correct their own name; the name shown on payments
-- and exports comes from profiles.full_name. This migration adds two personal fields and one
-- self-service read/write pair that only ever touches the caller's own row.
--
-- It does not touch roles, memberships, permissions, condominium data or any financial table.
-- The e-mail address and the password stay with Supabase Auth (verified change flows); they are
-- never stored here.

alter table public.profiles
  add column if not exists phone text,
  add column if not exists preferred_language text;

alter table public.profiles
  add constraint profiles_phone_shape
  check (phone is null or (char_length(phone) between 5 and 40 and phone ~ '^\+?[0-9][0-9 ().-]*[0-9]$'));

alter table public.profiles
  add constraint profiles_preferred_language
  check (preferred_language is null or preferred_language in ('es', 'en'));

-- preferred_language is null until the person chooses one; the interface then falls back to a
-- language set before this release in Auth metadata, and otherwise to Spanish.

-- The caller's own personal profile. A person whose profile row predates the signup trigger still
-- gets an answer (from Auth metadata) instead of an error.
create function public.get_my_profile_v1()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  result jsonb;
begin
  if caller is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'user_id', u.id,
    'email', u.email,
    'full_name', coalesce(nullif(btrim(p.full_name), ''), nullif(btrim(u.raw_user_meta_data ->> 'full_name'), '')),
    'phone', p.phone,
    'preferred_language', coalesce(p.preferred_language,
      case when u.raw_user_meta_data ->> 'preferred_language' = 'en' then 'en' else 'es' end),
    'updated_at', p.updated_at
  )
  into result
  from auth.users u
  left join public.profiles p on p.id = u.id
  where u.id = caller;

  if result is null then
    raise exception 'profile not found' using errcode = 'P0002';
  end if;
  return result;
end;
$$;

-- Writes only the caller's own row. Validation lives here, not in the browser.
create function public.update_my_profile_v1(
  p_full_name text,
  p_phone text,
  p_preferred_language text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  clean_name text := regexp_replace(btrim(coalesce(p_full_name, '')), '\s+', ' ', 'g');
  clean_phone text := nullif(btrim(coalesce(p_phone, '')), '');
  clean_language text := coalesce(nullif(btrim(p_preferred_language), ''), 'es');
begin
  if caller is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if char_length(clean_name) not between 2 and 120 then
    raise exception 'invalid full name' using errcode = '22023';
  end if;
  if clean_phone is not null
     and (char_length(clean_phone) not between 5 and 40
          or clean_phone !~ '^\+?[0-9][0-9 ().-]*[0-9]$') then
    raise exception 'invalid phone' using errcode = '22023';
  end if;
  if clean_language not in ('es', 'en') then
    raise exception 'invalid language' using errcode = '22023';
  end if;

  insert into public.profiles as p (id, full_name, phone, preferred_language, updated_at)
  values (caller, clean_name, clean_phone, clean_language, now())
  on conflict (id) do update
    set full_name = excluded.full_name,
        phone = excluded.phone,
        preferred_language = excluded.preferred_language,
        updated_at = now();

  return public.get_my_profile_v1();
end;
$$;

revoke all on function public.get_my_profile_v1() from public, anon;
revoke all on function public.update_my_profile_v1(text, text, text) from public, anon;
grant execute on function public.get_my_profile_v1() to authenticated;
grant execute on function public.update_my_profile_v1(text, text, text) to authenticated;
