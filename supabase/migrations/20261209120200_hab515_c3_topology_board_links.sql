-- Epic #515 Release C3: topology (P15, P16, D6), board and representatives (P21, D5), ownership and
-- occupancy (P19, D3) and the person links that follow them (P20, P23).
--
-- Founder decisions of 2026-12-08:
--   D5  one board per condominium; representatives per building where the condominium has
--       buildings, with no implicit financial access; autonomous/hybrid/centralized board models
--       are deferred.
--   D6  an individual house has no board and no towers; the owner administers it, a principal
--       responsible is designated when it is co-owned, and limited capabilities may be delegated
--       to household responsibles (see the capabilities migration).
--   D3  participation is at most 100%; unknown or incomplete percentages are allowed with a
--       warning and never blocked (the existing sum guard already enforces this).

-- ---------------------------------------------------------------------------------------------
-- Single home topology (D6): no buildings, exactly one active house unit.
-- ---------------------------------------------------------------------------------------------
create or replace function public.assert_building_matches_condominium_topology()
returns trigger
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  topology public.condominium_property_topology;
  other_buildings integer;
begin
  select c.property_topology
  into topology
  from public.condominiums c
  where c.id = new.condominium_id;

  if topology is null then
    raise exception 'condominium not found';
  end if;

  if topology = 'house_community' then
    raise exception 'house community cannot contain buildings';
  end if;

  if topology = 'single_home' then
    raise exception 'single home cannot contain buildings';
  end if;

  if topology = 'single_building' then
    select count(*)
    into other_buildings
    from public.buildings b
    where b.condominium_id = new.condominium_id
      and b.id <> new.id;

    if other_buildings > 0 then
      raise exception 'single building condominium cannot contain more than one building';
    end if;
  end if;

  return new;
end;
$$;

create or replace function public.assert_condominium_topology_matches_buildings()
returns trigger
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  current_buildings integer;
  current_units integer;
begin
  if new.property_topology not in ('house_community', 'single_building', 'single_home') then
    return new;
  end if;

  select count(*)
  into current_buildings
  from public.buildings b
  where b.condominium_id = new.id;

  if new.property_topology = 'house_community' and current_buildings > 0 then
    raise exception 'house community cannot contain buildings';
  end if;

  if new.property_topology = 'single_building' and current_buildings > 1 then
    raise exception 'single building condominium cannot contain more than one building';
  end if;

  if new.property_topology = 'single_home' then
    if current_buildings > 0 then
      raise exception 'single home cannot contain buildings';
    end if;
    select count(*) into current_units
    from public.units u
    where u.condominium_id = new.id and u.status = 'active';
    if current_units > 1 then
      raise exception 'single home cannot contain more than one unit';
    end if;
  end if;

  return new;
end;
$$;

create or replace function public.assert_unit_matches_condominium_topology()
returns trigger
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  topology public.condominium_property_topology;
  configured_building_id uuid;
  configured_buildings integer;
begin
  if new.building_id is not null and not exists (
    select 1
    from public.buildings b
    where b.id = new.building_id
      and b.condominium_id = new.condominium_id
  ) then
    raise exception 'unit and building must share condominium';
  end if;

  select c.property_topology
  into topology
  from public.condominiums c
  where c.id = new.condominium_id;

  if topology is null then
    raise exception 'condominium not found';
  end if;

  if topology = 'single_home' then
    if new.building_id is not null then
      raise exception 'single home unit cannot reference a building';
    end if;
    if new.type <> 'house' then
      raise exception 'single home unit must be a house';
    end if;
    if new.status = 'active' and exists (
      select 1 from public.units u
      where u.condominium_id = new.condominium_id
        and u.status = 'active'
        and u.id <> new.id
    ) then
      raise exception 'single home cannot contain more than one unit';
    end if;
    return new;
  end if;

  if topology = 'house_community' then
    if new.building_id is not null then
      raise exception 'house community unit cannot reference a building';
    end if;
    if new.type = 'apartment' then
      raise exception 'apartment unit is incompatible with house community topology';
    end if;
    return new;
  end if;

  if topology = 'single_building' then
    if new.type = 'house' then
      raise exception 'house unit is incompatible with single building topology';
    end if;

    select count(*)
    into configured_buildings
    from public.buildings b
    where b.condominium_id = new.condominium_id;

    if configured_buildings <> 1 then
      raise exception 'single building condominium must have exactly one configured building';
    end if;

    select b.id
    into configured_building_id
    from public.buildings b
    where b.condominium_id = new.condominium_id
    limit 1;

    if new.building_id is null then
      new.building_id := configured_building_id;
    elsif new.building_id <> configured_building_id then
      raise exception 'unit must reference the configured single building';
    end if;

    return new;
  end if;

  if topology = 'multi_building_complex' and new.type = 'house' then
    raise exception 'house unit is incompatible with multi building topology';
  end if;

  return new;
end;
$$;

-- Declared counts per topology: a single home declares one unit and no building.
alter table public.condominiums drop constraint condominiums_property_topology_counts;
alter table public.condominiums add constraint condominiums_property_topology_counts check (
  property_topology = 'unspecified'
  or property_topology = 'mixed'
  or (property_topology = 'house_community' and declared_unit_count is not null and declared_building_count is null)
  or (property_topology = 'single_building' and declared_unit_count is not null and declared_building_count = 1)
  or (property_topology = 'multi_building_complex' and declared_building_count is not null and declared_building_count >= 2)
  or (property_topology = 'single_home' and declared_unit_count = 1 and declared_building_count is null)
);

-- The house of a single home is created with it, so a single home never asks for a fake unit.
create or replace function public.create_single_home_unit()
returns trigger
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
begin
  insert into public.units (condominium_id, code, type, status, created_by)
  values (new.id, 'CASA', 'house', 'active', new.created_by);
  return null;
end;
$$;

revoke all on function public.create_single_home_unit() from public, anon, authenticated;

create trigger condominiums_create_single_home_unit
after insert on public.condominiums
for each row
when (new.property_topology = 'single_home')
execute function public.create_single_home_unit();

-- Creation functions: the single_home branch (generated; the rest of each body is unchanged).
CREATE OR REPLACE FUNCTION public.create_condominium_with_profile_v2(target_organization_id uuid, condominium_name text, country_code text, address_line1 text, city text, timezone text, primary_currency_code text, property_topology condominium_property_topology, secondary_currency_code text DEFAULT NULL::text, legal_name text DEFAULT NULL::text, legal_id_type text DEFAULT NULL::text, legal_id_number text DEFAULT NULL::text, address_line2 text DEFAULT NULL::text, state_region text DEFAULT NULL::text, municipality text DEFAULT NULL::text, parish text DEFAULT NULL::text, postal_code text DEFAULT NULL::text, declared_unit_count integer DEFAULT NULL::integer, declared_building_count integer DEFAULT NULL::integer, first_building_name text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
declare
  created_condominium public.condominiums;
  created_building public.buildings;
  normalized_secondary_currency text;
  normalized_legal_name text;
  normalized_legal_id_type text;
  normalized_legal_id_number text;
  normalized_building_name text;
  normalized_building_count integer;
begin
  if auth.uid() is null or not public.is_organization_owner(target_organization_id) then
    raise exception 'organization owner required';
  end if;

  if trim(condominium_name) = '' or trim(address_line1) = '' or trim(city) = '' or trim(timezone) = '' then
    raise exception 'required condominium information is missing';
  end if;

  if upper(country_code) !~ '^[A-Z]{2}$' or upper(primary_currency_code) !~ '^[A-Z]{3}$' then
    raise exception 'invalid country or currency code';
  end if;

  if property_topology = 'unspecified' then
    raise exception 'property topology is required';
  end if;

  normalized_secondary_currency := nullif(upper(trim(coalesce(secondary_currency_code, ''))), '');
  if normalized_secondary_currency is not null
    and normalized_secondary_currency !~ '^[A-Z]{3}$'
  then
    raise exception 'invalid secondary currency';
  end if;

  if normalized_secondary_currency = upper(primary_currency_code) then
    raise exception 'currencies must be different';
  end if;

  normalized_legal_name := nullif(trim(coalesce(legal_name, '')), '');
  normalized_legal_id_type := nullif(upper(trim(coalesce(legal_id_type, ''))), '');
  normalized_legal_id_number := nullif(upper(trim(coalesce(legal_id_number, ''))), '');

  if (normalized_legal_id_type is null) <> (normalized_legal_id_number is null) then
    raise exception 'legal id type and number must be provided together';
  end if;

  if declared_unit_count is not null and declared_unit_count not between 1 and 100000 then
    raise exception 'invalid declared unit count';
  end if;

  if declared_building_count is not null and declared_building_count not between 1 and 10000 then
    raise exception 'invalid declared building count';
  end if;

  normalized_building_count := declared_building_count;
  normalized_building_name := nullif(trim(coalesce(first_building_name, '')), '');

  case property_topology
    when 'house_community' then
      if declared_unit_count is null then
        raise exception 'house community unit count is required';
      end if;
      if declared_building_count is not null or normalized_building_name is not null then
        raise exception 'house community must not declare a building';
      end if;
    when 'single_building' then
      if declared_unit_count is null then
        raise exception 'single building unit count is required';
      end if;
      if declared_building_count is not null and declared_building_count <> 1 then
        raise exception 'single building topology must have one building';
      end if;
      normalized_building_count := 1;
      normalized_building_name := coalesce(normalized_building_name, trim(condominium_name));
    when 'multi_building_complex' then
      if declared_building_count is null or declared_building_count < 2 then
        raise exception 'multi building complex requires at least two buildings';
      end if;
    when 'single_home' then
      -- Epic #515 C3 (D6): one house, no towers; the house unit is created with the condominium.
      if declared_unit_count is not null and declared_unit_count <> 1 then
        raise exception 'single home has exactly one unit';
      end if;
      if declared_building_count is not null or normalized_building_name is not null then
        raise exception 'single home must not declare a building';
      end if;
      declared_unit_count := 1;
    when 'mixed' then
      null;
    else
      raise exception 'invalid property topology';
  end case;

  insert into public.condominiums (
    organization_id,
    name,
    legal_name,
    legal_id_type,
    legal_id_number,
    country_code,
    address_line1,
    address_line2,
    state_region,
    municipality,
    parish,
    city,
    postal_code,
    timezone,
    primary_currency_code,
    secondary_currency_code,
    property_topology,
    declared_unit_count,
    declared_building_count,
    approximate_units,
    onboarding_completed_at,
    created_by
  )
  values (
    target_organization_id,
    trim(condominium_name),
    normalized_legal_name,
    normalized_legal_id_type,
    normalized_legal_id_number,
    upper(country_code),
    trim(address_line1),
    nullif(trim(coalesce(address_line2, '')), ''),
    nullif(trim(coalesce(state_region, '')), ''),
    nullif(trim(coalesce(municipality, '')), ''),
    nullif(trim(coalesce(parish, '')), ''),
    trim(city),
    nullif(trim(coalesce(postal_code, '')), ''),
    trim(timezone),
    upper(primary_currency_code),
    normalized_secondary_currency,
    property_topology,
    declared_unit_count,
    normalized_building_count,
    declared_unit_count,
    now(),
    auth.uid()
  )
  returning * into created_condominium;

  insert into public.condominium_memberships (condominium_id, user_id, role)
  values (created_condominium.id, auth.uid(), 'condominium_admin');

  if normalized_building_name is not null then
    insert into public.buildings (condominium_id, name, created_by)
    values (created_condominium.id, normalized_building_name, auth.uid())
    returning * into created_building;
  end if;

  return jsonb_build_object(
    'condominium', to_jsonb(created_condominium),
    'building', case when created_building.id is null then null else to_jsonb(created_building) end,
    'role', 'condominium_admin'
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.create_admin_workspace_v2(organization_name text, organization_type text, condominium_name text, country_code text, address_line1 text, city text, timezone text, primary_currency_code text, property_topology condominium_property_topology, secondary_currency_code text DEFAULT NULL::text, legal_name text DEFAULT NULL::text, legal_id_type text DEFAULT NULL::text, legal_id_number text DEFAULT NULL::text, address_line2 text DEFAULT NULL::text, state_region text DEFAULT NULL::text, municipality text DEFAULT NULL::text, parish text DEFAULT NULL::text, postal_code text DEFAULT NULL::text, declared_unit_count integer DEFAULT NULL::integer, declared_building_count integer DEFAULT NULL::integer, first_building_name text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
declare
  created_organization public.organizations;
  created_condominium public.condominiums;
  created_building public.buildings;
  normalized_secondary_currency text;
  normalized_legal_name text;
  normalized_legal_id_type text;
  normalized_legal_id_number text;
  normalized_building_name text;
  normalized_building_count integer;
begin
  if auth.uid() is null then
    raise exception 'authentication required';
  end if;

  if exists (
    select 1
    from public.organization_memberships
    where user_id = auth.uid()
  ) then
    raise exception 'user already belongs to an organization';
  end if;

  if trim(organization_name) = '' or trim(condominium_name) = '' then
    raise exception 'organization and condominium names are required';
  end if;

  if organization_type not in ('independent', 'management_company') then
    raise exception 'invalid organization type';
  end if;

  if upper(country_code) !~ '^[A-Z]{2}$' then
    raise exception 'invalid country code';
  end if;

  if trim(address_line1) = '' or trim(city) = '' or trim(timezone) = '' then
    raise exception 'address, city and timezone are required';
  end if;

  if upper(primary_currency_code) !~ '^[A-Z]{3}$' then
    raise exception 'invalid primary currency';
  end if;

  if property_topology = 'unspecified' then
    raise exception 'property topology is required';
  end if;

  normalized_secondary_currency := nullif(upper(trim(coalesce(secondary_currency_code, ''))), '');
  if normalized_secondary_currency is not null
    and normalized_secondary_currency !~ '^[A-Z]{3}$'
  then
    raise exception 'invalid secondary currency';
  end if;

  if normalized_secondary_currency = upper(primary_currency_code) then
    raise exception 'currencies must be different';
  end if;

  normalized_legal_name := nullif(trim(coalesce(legal_name, '')), '');
  normalized_legal_id_type := nullif(upper(trim(coalesce(legal_id_type, ''))), '');
  normalized_legal_id_number := nullif(upper(trim(coalesce(legal_id_number, ''))), '');

  if (normalized_legal_id_type is null) <> (normalized_legal_id_number is null) then
    raise exception 'legal id type and number must be provided together';
  end if;

  if declared_unit_count is not null and declared_unit_count not between 1 and 100000 then
    raise exception 'invalid declared unit count';
  end if;

  if declared_building_count is not null and declared_building_count not between 1 and 10000 then
    raise exception 'invalid declared building count';
  end if;

  normalized_building_count := declared_building_count;
  normalized_building_name := nullif(trim(coalesce(first_building_name, '')), '');

  case property_topology
    when 'house_community' then
      if declared_unit_count is null then
        raise exception 'house community unit count is required';
      end if;
      if declared_building_count is not null or normalized_building_name is not null then
        raise exception 'house community must not declare a building';
      end if;
    when 'single_building' then
      if declared_unit_count is null then
        raise exception 'single building unit count is required';
      end if;
      if declared_building_count is not null and declared_building_count <> 1 then
        raise exception 'single building topology must have one building';
      end if;
      normalized_building_count := 1;
      normalized_building_name := coalesce(normalized_building_name, trim(condominium_name));
    when 'multi_building_complex' then
      if declared_building_count is null or declared_building_count < 2 then
        raise exception 'multi building complex requires at least two buildings';
      end if;
    when 'single_home' then
      -- Epic #515 C3 (D6): one house, no towers; the house unit is created with the condominium.
      if declared_unit_count is not null and declared_unit_count <> 1 then
        raise exception 'single home has exactly one unit';
      end if;
      if declared_building_count is not null or normalized_building_name is not null then
        raise exception 'single home must not declare a building';
      end if;
      declared_unit_count := 1;
    when 'mixed' then
      null;
    else
      raise exception 'invalid property topology';
  end case;

  insert into public.organizations (name, organization_type, created_by)
  values (trim(organization_name), organization_type, auth.uid())
  returning * into created_organization;

  insert into public.organization_memberships (organization_id, user_id, role)
  values (created_organization.id, auth.uid(), 'organization_owner');

  insert into public.condominiums (
    organization_id,
    name,
    legal_name,
    legal_id_type,
    legal_id_number,
    country_code,
    address_line1,
    address_line2,
    state_region,
    municipality,
    parish,
    city,
    postal_code,
    timezone,
    primary_currency_code,
    secondary_currency_code,
    property_topology,
    declared_unit_count,
    declared_building_count,
    approximate_units,
    onboarding_completed_at,
    created_by
  )
  values (
    created_organization.id,
    trim(condominium_name),
    normalized_legal_name,
    normalized_legal_id_type,
    normalized_legal_id_number,
    upper(country_code),
    trim(address_line1),
    nullif(trim(coalesce(address_line2, '')), ''),
    nullif(trim(coalesce(state_region, '')), ''),
    nullif(trim(coalesce(municipality, '')), ''),
    nullif(trim(coalesce(parish, '')), ''),
    trim(city),
    nullif(trim(coalesce(postal_code, '')), ''),
    trim(timezone),
    upper(primary_currency_code),
    normalized_secondary_currency,
    property_topology,
    declared_unit_count,
    normalized_building_count,
    declared_unit_count,
    now(),
    auth.uid()
  )
  returning * into created_condominium;

  insert into public.condominium_memberships (condominium_id, user_id, role)
  values (created_condominium.id, auth.uid(), 'condominium_admin');

  if normalized_building_name is not null then
    insert into public.buildings (condominium_id, name, created_by)
    values (created_condominium.id, normalized_building_name, auth.uid())
    returning * into created_building;
  end if;

  return jsonb_build_object(
    'organization', to_jsonb(created_organization),
    'condominium', to_jsonb(created_condominium),
    'building', case when created_building.id is null then null else to_jsonb(created_building) end,
    'roles', jsonb_build_array('organization_owner', 'condominium_admin')
  );
end;
$function$
;

-- ---------------------------------------------------------------------------------------------
-- Board, building representatives and household responsibles (D5, D6).
-- ---------------------------------------------------------------------------------------------
alter table public.condominium_person_relationships
  add column building_id uuid,
  add column term_ends_on date,
  add constraint condominium_person_relationships_building_fkey
    foreign key (building_id, condominium_id)
    references public.buildings(id, condominium_id),
  add constraint condominium_person_relationships_building_scope
    check (building_id is null or relationship_type = 'representative'),
  add constraint condominium_person_relationships_term_order
    check (term_ends_on is null or term_ends_on >= starts_at);

create index condominium_person_relationships_building_idx
  on public.condominium_person_relationships (building_id)
  where building_id is not null;

comment on column public.condominium_person_relationships.building_id is
  'Building a representative speaks for (D5). Never grants financial access by itself.';
comment on column public.condominium_person_relationships.term_ends_on is
  'Planned end of a board term, for information. Access ends only when the term is closed.';

-- A board seat gives the board_member role, so only those who administer the condominium appoint
-- it (no self-appointment by assistants). Board seats are recorded when they happen: a seat cannot
-- start or end on a future date, which keeps the role in step with the seat without a scheduler.
create or replace function public.guard_c3_person_relationship()
returns trigger
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  topology public.condominium_property_topology;
  local_today date := greatest(current_date, public.condominium_local_date(new.condominium_id));
  type_changed boolean := tg_op = 'INSERT' or new.relationship_type is distinct from old.relationship_type;
begin
  if tg_op = 'UPDATE' and (
    new.building_id is distinct from old.building_id
    or new.term_ends_on is distinct from old.term_ends_on
  ) then
    raise exception using errcode = '23514', message = 'relationship scope is immutable';
  end if;

  select c.property_topology into topology
  from public.condominiums c where c.id = new.condominium_id;

  if type_changed then
    if new.relationship_type = 'board_member' and topology = 'single_home' then
      raise exception using errcode = '23514', message = 'board_not_available_for_single_home';
    end if;
    if new.relationship_type = 'household_responsible' and topology is distinct from 'single_home' then
      raise exception using errcode = '23514', message = 'household_responsible_requires_single_home';
    end if;
    if new.relationship_type = 'board_member'
      and auth.uid() is not null
      and not public.can_manage_condominium_structure(new.condominium_id) then
      raise exception using errcode = '42501', message = 'board_appointment_requires_administrator';
    end if;
    if new.relationship_type = 'board_member' and new.starts_at > local_today then
      raise exception using errcode = '23514', message = 'board_term_cannot_start_in_future';
    end if;
  end if;

  if new.relationship_type = 'board_member'
    and new.ends_at is not null
    and new.ends_at > local_today
    and (tg_op = 'INSERT' or new.ends_at is distinct from old.ends_at) then
    raise exception using errcode = '23514', message = 'board_term_end_cannot_be_future';
  end if;

  return new;
end;
$$;

revoke all on function public.guard_c3_person_relationship() from public, anon, authenticated;

create trigger c3_person_relationship_guard
before insert or update on public.condominium_person_relationships
for each row execute function public.guard_c3_person_relationship();

-- The board_member role follows the board seats of the person's account: present while a seat is
-- current, removed when the last one closes. A board_member role that never had a seat (granted
-- from Team access) is left alone.
create or replace function public.sync_board_membership(target_condominium uuid, target_user uuid)
returns void
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
begin
  if target_condominium is null or target_user is null then
    return;
  end if;
  if exists (
    select 1
    from public.condominium_person_relationships r
    join public.people p on p.id = r.person_id and p.condominium_id = r.condominium_id
    where r.condominium_id = target_condominium
      and p.auth_user_id = target_user
      and p.status = 'active'
      and r.relationship_type = 'board_member'
      and r.starts_at <= greatest(current_date, public.condominium_local_date(target_condominium))
      and (r.ends_at is null or r.ends_at >= current_date)
      and r.revoked_at is null
  ) then
    insert into public.condominium_memberships (condominium_id, user_id, role)
    values (target_condominium, target_user, 'board_member')
    on conflict do nothing;
  elsif exists (
    select 1
    from public.condominium_person_relationships r
    join public.people p on p.id = r.person_id and p.condominium_id = r.condominium_id
    where r.condominium_id = target_condominium
      and p.auth_user_id = target_user
      and r.relationship_type = 'board_member'
  ) then
    delete from public.condominium_memberships cm
    where cm.condominium_id = target_condominium
      and cm.user_id = target_user
      and cm.role = 'board_member';
  end if;
end;
$$;

revoke all on function public.sync_board_membership(uuid, uuid) from public, anon, authenticated;

create or replace function public.sync_board_membership_from_relationship()
returns trigger
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
begin
  if new.relationship_type = 'board_member'
    or (tg_op = 'UPDATE' and old.relationship_type = 'board_member') then
    perform public.sync_board_membership(
      new.condominium_id,
      (select p.auth_user_id from public.people p where p.id = new.person_id)
    );
  end if;
  return null;
end;
$$;

revoke all on function public.sync_board_membership_from_relationship() from public, anon, authenticated;

create trigger c3_board_membership_sync
after insert or update on public.condominium_person_relationships
for each row execute function public.sync_board_membership_from_relationship();

create or replace function public.sync_board_membership_from_person()
returns trigger
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
begin
  if not exists (
    select 1 from public.condominium_person_relationships r
    where r.person_id = new.id and r.relationship_type = 'board_member'
  ) then
    return null;
  end if;
  if old.auth_user_id is distinct from new.auth_user_id then
    perform public.sync_board_membership(old.condominium_id, old.auth_user_id);
  end if;
  perform public.sync_board_membership(new.condominium_id, new.auth_user_id);
  return null;
end;
$$;

revoke all on function public.sync_board_membership_from_person() from public, anon, authenticated;

create trigger c3_board_membership_sync_person
after update of auth_user_id, status on public.people
for each row execute function public.sync_board_membership_from_person();

-- ---------------------------------------------------------------------------------------------
-- Ownership and occupancy stay separate (P19): an owner-occupant must own the unit.
-- ---------------------------------------------------------------------------------------------
create or replace function public.guard_owner_occupant_requires_ownership()
returns trigger
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  reference_day date;
begin
  if new.occupancy_type <> 'owner_occupant'
    or (tg_op = 'UPDATE' and old.occupancy_type = new.occupancy_type) then
    return new;
  end if;
  reference_day := case when tg_op = 'INSERT' then new.starts_at else current_date end;
  if not exists (
    select 1 from public.unit_owners o
    where o.unit_id = new.unit_id
      and o.person_id = new.person_id
      and o.starts_at <= reference_day
      and (o.ends_at is null or o.ends_at >= reference_day)
      and o.revoked_at is null
  ) then
    raise exception using errcode = '23514', message = 'owner_occupant_requires_ownership';
  end if;
  return new;
end;
$$;

revoke all on function public.guard_owner_occupant_requires_ownership() from public, anon, authenticated;

create trigger c3_owner_occupant_requires_ownership
before insert or update of occupancy_type on public.unit_occupancies
for each row execute function public.guard_owner_occupant_requires_ownership();

-- ---------------------------------------------------------------------------------------------
-- Principal responsible among co-owners (D6): an audited designation, never a silent rewrite.
-- ---------------------------------------------------------------------------------------------
create or replace function public.guard_unit_owner_history()
returns trigger
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
begin
  if tg_op = 'DELETE' and public.is_unit_condominium_purge_authorized(old.unit_id) then return old; end if;
  if tg_op = 'DELETE' then raise exception 'ownership history cannot be deleted'; end if;
  if tg_op = 'UPDATE' then
    if (new.unit_id, new.person_id, new.starts_at, new.created_by, new.created_at) is distinct from (old.unit_id, old.person_id, old.starts_at, old.created_by, old.created_at) then raise exception 'ownership history cannot be rewritten'; end if;
    if new.is_primary_contact is distinct from old.is_primary_contact and current_setting('habitta.audited_primary_owner_designation', true) is distinct from 'on' then raise exception 'ownership history cannot be rewritten'; end if;
    if new.ownership_percentage is distinct from old.ownership_percentage and current_setting('habitta.audited_owner_correction', true) is distinct from 'on' then raise exception 'ownership percentage requires an audited correction'; end if;
    if old.ends_at is not null and new.ends_at is distinct from old.ends_at then raise exception 'closed ownership history cannot be changed'; end if;
    if new.ends_at is not null and new.ends_at < old.starts_at then raise exception 'ownership end date cannot precede start date'; end if;
  end if;
  return new;
end $$;

create or replace function public.designate_unit_primary_owner(target uuid, target_unit uuid, target_assignment uuid)
returns public.unit_owners
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  assignment public.unit_owners;
  previous record;
begin
  if auth.uid() is null or not public.can_manage_people(target) then
    raise exception using errcode = '42501', message = 'permission denied';
  end if;
  perform 1 from public.units u where u.id = target_unit and u.condominium_id = target for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'unit not found';
  end if;
  select o.* into assignment from public.unit_owners o
  where o.id = target_assignment and o.unit_id = target_unit
  for update;
  if assignment.id is null
    or assignment.ends_at is not null
    or assignment.revoked_at is not null
    or assignment.starts_at > current_date then
    raise exception using errcode = '23514', message = 'current ownership required';
  end if;
  perform set_config('habitta.audited_primary_owner_designation', 'on', true);
  for previous in
    select o.* from public.unit_owners o
    where o.unit_id = target_unit and o.id <> assignment.id and o.ends_at is null and o.is_primary_contact
    for update
  loop
    insert into public.person_relationship_corrections(condominium_id, relationship_kind, relationship_id, person_id, before_value, after_value, corrected_by)
    values (target, 'ownership', previous.id, previous.person_id, jsonb_build_object('is_primary_contact', true), jsonb_build_object('is_primary_contact', false), auth.uid());
    update public.unit_owners set is_primary_contact = false where id = previous.id;
  end loop;
  if not assignment.is_primary_contact then
    insert into public.person_relationship_corrections(condominium_id, relationship_kind, relationship_id, person_id, before_value, after_value, corrected_by)
    values (target, 'ownership', assignment.id, assignment.person_id, jsonb_build_object('is_primary_contact', false), jsonb_build_object('is_primary_contact', true), auth.uid());
    update public.unit_owners set is_primary_contact = true where id = assignment.id returning * into assignment;
  end if;
  perform set_config('habitta.audited_primary_owner_designation', 'off', true);
  return assignment;
end;
$$;

revoke all on function public.designate_unit_primary_owner(uuid, uuid, uuid) from public, anon;
grant execute on function public.designate_unit_primary_owner(uuid, uuid, uuid) to authenticated;

-- Participation per unit for the D3 warning: the known total and how many current owners have no
-- percentage. Read through the same people permission as the owners themselves.
create or replace function public.get_unit_participation_status(target uuid)
returns table(unit_id uuid, owners bigint, known_percentage numeric, unknown_owners bigint, primary_owners bigint)
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select u.id,
    count(o.id),
    coalesce(sum(o.ownership_percentage), 0),
    count(o.id) filter (where o.ownership_percentage is null),
    count(o.id) filter (where o.is_primary_contact)
  from public.units u
  left join public.unit_owners o
    on o.unit_id = u.id
    and o.starts_at <= current_date
    and (o.ends_at is null or o.ends_at >= current_date)
    and o.revoked_at is null
  where u.condominium_id = target
    and u.status = 'active'
    and public.can_read_people(target)
  group by u.id;
$$;

revoke all on function public.get_unit_participation_status(uuid) from public, anon;
grant execute on function public.get_unit_participation_status(uuid) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Billing accounts per building during onboarding (P15): one physical building and its single
-- billable building account per name, atomically, before any other unit exists.
-- ---------------------------------------------------------------------------------------------
create or replace function public.provision_building_billing_accounts(target uuid, building_names text[])
returns jsonb
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  condominium_row public.condominiums;
  raw_name text;
  clean_name text;
  building_row public.buildings;
  created_buildings integer := 0;
  created_accounts integer := 0;
begin
  if auth.uid() is null or not public.can_manage_condominium_structure(target) then
    raise exception using errcode = '42501', message = 'condominium structure administrator required';
  end if;
  select c.* into condominium_row from public.condominiums c where c.id = target for update;
  if condominium_row.id is null then
    raise exception using errcode = '42501', message = 'condominium structure administrator required';
  end if;
  if condominium_row.property_topology <> 'multi_building_complex' then
    raise exception using errcode = '22023', message = 'whole-building billing requires a multi-building condominium';
  end if;
  if building_names is null or cardinality(building_names) not between 1 and 500 then
    raise exception using errcode = '22023', message = 'between 1 and 500 buildings are required';
  end if;
  if (select count(distinct lower(btrim(n))) from unnest(building_names) n) <> cardinality(building_names)
    or exists (select 1 from unnest(building_names) n where n is null or char_length(btrim(n)) not between 1 and 40) then
    raise exception using errcode = '22023', message = 'building names must be unique and between 1 and 40 characters';
  end if;
  if condominium_row.charge_scope <> 'building' then
    perform public.set_condominium_charge_scope(target, 'building');
  end if;
  foreach raw_name in array building_names loop
    clean_name := btrim(raw_name);
    select b.* into building_row from public.buildings b
    where b.condominium_id = target and lower(b.name) = lower(clean_name);
    if building_row.id is null then
      insert into public.buildings (condominium_id, name, created_by)
      values (target, clean_name, auth.uid())
      returning * into building_row;
      created_buildings := created_buildings + 1;
    end if;
    if not exists (
      select 1 from public.units u
      where u.condominium_id = target and u.building_id = building_row.id and u.type = 'building'
    ) then
      insert into public.units (condominium_id, building_id, code, type, status, created_by)
      values (target, building_row.id, clean_name, 'building', 'active', auth.uid());
      created_accounts := created_accounts + 1;
    end if;
    building_row := null;
  end loop;
  return jsonb_build_object(
    'condominium_id', target,
    'charge_scope', 'building',
    'created_buildings', created_buildings,
    'created_accounts', created_accounts
  );
end;
$$;

revoke all on function public.provision_building_billing_accounts(uuid, text[]) from public, anon;
grant execute on function public.provision_building_billing_accounts(uuid, text[]) to authenticated;
