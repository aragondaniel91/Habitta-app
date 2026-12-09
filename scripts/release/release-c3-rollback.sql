-- Release C3 (Epic #515) emergency rollback. Run ONLY with the founder's authorization, after the
-- pre-migration backup was verified, and only while C3 has not been used: no single home, household
-- responsible, building representative, planned board term, capability grant, vote cast through a
-- transferred seat, or link closed under the immediate revocation exists. Once C3 data exists it is
-- history and is corrected forward, never by dropping it. The script refuses to run otherwise.
--
-- Generated from the exact difference between the pre-C3 schema (main a7019fe5) and the schema with
-- the C3 migrations (scratch tool gen-rollback.mjs; reviewed by hand). It restores the
-- 32 functions C3 replaced to their exact previous bodies, removes the
-- 19 functions, 9 triggers, 2 tables, 9 columns and 3 constraints C3 added, and restores the
-- topology count constraint. What it cannot undo: the enum values 'single_home' and
-- 'household_responsible' (PostgreSQL cannot drop enum values; unused they are inert).
begin;

do $guard$
begin
  if exists (select 1 from public.condominiums where property_topology::text = 'single_home') then
    raise exception 'C3 rollback refused: single homes exist';
  end if;
  if exists (
    select 1 from public.condominium_person_relationships
    where relationship_type::text = 'household_responsible'
      or building_id is not null
      or term_ends_on is not null
      or revoked_at is not null
  ) then
    raise exception 'C3 rollback refused: C3 relationships or revocations were recorded';
  end if;
  if exists (select 1 from public.unit_owners where revoked_at is not null)
    or exists (select 1 from public.unit_occupancies where revoked_at is not null) then
    raise exception 'C3 rollback refused: links were closed with immediate revocation';
  end if;
  if exists (select 1 from public.person_capability_grants) then
    raise exception 'C3 rollback refused: capabilities were granted';
  end if;
  if exists (select 1 from public.governance_votes where represented_user_id is not null) then
    raise exception 'C3 rollback refused: votes were cast through a transferred seat';
  end if;
end
$guard$;

-- 1. Triggers added by C3.
drop trigger c3_board_membership_sync_person on public.people;
drop trigger zz_person_link_revocation on public.unit_owners;
drop trigger condominiums_create_single_home_unit on public.condominiums;
drop trigger zz_person_link_revocation on public.condominium_person_relationships;
drop trigger c3_person_relationship_guard on public.condominium_person_relationships;
drop trigger c3_board_membership_sync on public.condominium_person_relationships;
drop trigger zz_person_link_revocation on public.unit_occupancies;
drop trigger c3_owner_occupant_requires_ownership on public.unit_occupancies;
drop trigger person_capability_grants_guard on public.person_capability_grants;

-- 2. Previous function bodies (verbatim pre-C3 definitions).
CREATE OR REPLACE FUNCTION public.accept_invitation(raw_token text)
 RETURNS invitations
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
declare
  invite public.invitations;
  authenticated_email text;
  existing_person_user uuid;
  required_occupancy public.occupancy_type;
begin
  if auth.uid() is null then
    raise exception 'authentication required';
  end if;

  select lower(au.email)
    into authenticated_email
  from auth.users au
  where au.id = auth.uid();

  select i.*
    into invite
  from public.invitations i
  where i.token_hash = encode(extensions.digest(raw_token, 'sha256'), 'hex')
  for update;

  if invite.id is null
     or invite.status <> 'pending'
     or invite.expires_at < now()
     or authenticated_email is null
     or lower(invite.email) <> authenticated_email then
    raise exception 'invalid invitation';
  end if;

  if invite.intended_role = 'owner'::public.condominium_role and not exists (
    select 1 from public.unit_owners uo
    where uo.unit_id = invite.unit_id
      and uo.person_id = invite.person_id
      and uo.ends_at is null
  ) then
    raise exception 'resident assignment is no longer active';
  end if;

  if invite.intended_role = 'tenant'::public.condominium_role and not exists (
    select 1 from public.unit_occupancies uo
    where uo.unit_id = invite.unit_id
      and uo.person_id = invite.person_id
      and uo.occupancy_type = 'tenant'
      and uo.ends_at is null
  ) then
    raise exception 'resident assignment is no longer active';
  end if;

  if invite.intended_role in (
    'family_member'::public.condominium_role,
    'authorized_occupant'::public.condominium_role
  ) then
    required_occupancy := case invite.intended_role
      when 'family_member'::public.condominium_role then 'family_member'::public.occupancy_type
      else 'authorized_occupant'::public.occupancy_type
    end;

    -- The person, the unit, the condominium, the type and both dates, all read now. A token minted
    -- while the relationship was alive buys nothing once it has ended or changed.
    if not exists (
      select 1
      from public.unit_occupancies uo
      join public.units u on u.id = uo.unit_id
      join public.people p on p.id = uo.person_id
      where uo.unit_id = invite.unit_id
        and uo.person_id = invite.person_id
        and uo.occupancy_type = required_occupancy
        and uo.starts_at <= current_date
        and (uo.ends_at is null or uo.ends_at >= current_date)
        and u.condominium_id = invite.condominium_id
        and u.status = 'active'
        and p.condominium_id = invite.condominium_id
        and p.status = 'active'
        -- The person's current address, not the one frozen into the invitation. Changing the
        -- email on the person record has to invalidate a token minted against the old one:
        -- otherwise the invitation keeps pointing at an address the record no longer claims.
        and lower(trim(p.email)) = lower(invite.email)
    ) then
      raise exception 'resident assignment is no longer active';
    end if;
  end if;

  select p.auth_user_id into existing_person_user
  from public.people p
  where p.id = invite.person_id
  for update;

  if existing_person_user is not null and existing_person_user <> auth.uid() then
    raise exception 'person already linked';
  end if;

  update public.people
  set auth_user_id = auth.uid(), updated_at = now()
  where id = invite.person_id;

  insert into public.condominium_memberships(condominium_id, user_id, role)
  values (invite.condominium_id, auth.uid(), invite.intended_role)
  on conflict (condominium_id, user_id, role) do nothing;

  update public.invitations
  set status = 'accepted', accepted_at = now()
  where id = invite.id
  returning * into invite;

  return invite;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.assert_building_matches_condominium_topology()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.assert_condominium_topology_matches_buildings()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
declare
  current_buildings integer;
begin
  if new.property_topology not in ('house_community', 'single_building') then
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

  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.assert_resident_invitation_assignment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
declare
  person_email text;
  required_occupancy public.occupancy_type;
begin
  select lower(p.email)
    into person_email
  from public.people p
  where p.id = new.person_id
    and p.condominium_id = new.condominium_id
    and p.status = 'active';

  if person_email is null then
    raise exception 'resident invitation requires an active person with email';
  end if;

  if lower(trim(new.email)) <> person_email then
    raise exception 'invitation email must match person email';
  end if;

  if new.unit_id is null then
    raise exception 'resident invitation requires unit';
  end if;

  if new.intended_role = 'owner'::public.condominium_role then
    if not exists (
      select 1
      from public.unit_owners uo
      join public.units u on u.id = uo.unit_id
      where uo.unit_id = new.unit_id
        and uo.person_id = new.person_id
        and uo.ends_at is null
        and u.condominium_id = new.condominium_id
        and u.status = 'active'
    ) then
      raise exception 'owner invitation requires active ownership assignment';
    end if;
  elsif new.intended_role = 'tenant'::public.condominium_role then
    if not exists (
      select 1
      from public.unit_occupancies uo
      join public.units u on u.id = uo.unit_id
      where uo.unit_id = new.unit_id
        and uo.person_id = new.person_id
        and uo.occupancy_type = 'tenant'
        and uo.ends_at is null
        and u.condominium_id = new.condominium_id
        and u.status = 'active'
    ) then
      raise exception 'tenant invitation requires active tenant assignment';
    end if;
  elsif new.intended_role in (
    'family_member'::public.condominium_role,
    'authorized_occupant'::public.condominium_role
  ) then
    -- Exact mapping, both ways. A family invitation is satisfied only by a family occupancy, and
    -- an authorized-occupant invitation only by an authorized-occupant one.
    required_occupancy := case new.intended_role
      when 'family_member'::public.condominium_role then 'family_member'::public.occupancy_type
      else 'authorized_occupant'::public.occupancy_type
    end;

    if not exists (
      select 1
      from public.unit_occupancies uo
      join public.units u on u.id = uo.unit_id
      where uo.unit_id = new.unit_id
        and uo.person_id = new.person_id
        and uo.occupancy_type = required_occupancy
        and uo.starts_at <= current_date
        and (uo.ends_at is null or uo.ends_at >= current_date)
        and u.condominium_id = new.condominium_id
        and u.status = 'active'
    ) then
      raise exception 'resident invitation requires the matching active residential relationship';
    end if;
  else
    raise exception 'unsupported resident invitation role';
  end if;

  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.assert_unit_matches_condominium_topology()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET row_security TO 'off'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.can_manage_announcements(target uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
  select public.is_organization_owner_for_condominium(target)
    or exists (
      select 1
      from public.condominium_memberships cm
      where cm.condominium_id = target
        and cm.user_id = auth.uid()
        and cm.role in ('condominium_admin', 'assistant')
    );
$function$
;

CREATE OR REPLACE FUNCTION public.can_manage_service_requests(target uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
  select public.is_organization_owner_for_condominium(target)
    or exists (
      select 1
      from public.condominium_memberships cm
      where cm.condominium_id = target
        and cm.user_id = auth.uid()
        and cm.role in ('condominium_admin', 'assistant')
    );
$function$
;

CREATE OR REPLACE FUNCTION public.can_propose_payment_agreement(target_unit uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
  select exists (
    select 1 from public.units u where u.id = target_unit and u.status = 'active' and (
      exists (select 1 from public.unit_owners o join public.people p on p.id=o.person_id
              where o.unit_id=u.id and p.auth_user_id=auth.uid() and p.status='active'
                and o.starts_at <= current_date and (o.ends_at is null or o.ends_at >= current_date))
      or exists (select 1 from public.unit_occupancies o join public.people p on p.id=o.person_id
                 where o.unit_id=u.id and o.occupancy_type='tenant' and p.auth_user_id=auth.uid()
                   and p.status='active' and o.starts_at <= current_date and (o.ends_at is null or o.ends_at >= current_date))
    )
  );
$function$
;

CREATE OR REPLACE FUNCTION public.can_read_board_aggregates(target uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$ select public.can_read_receivables(target) or public.is_organization_owner_for_condominium(target) or exists(select 1 from public.condominium_memberships where condominium_id=target and user_id=auth.uid() and role='board_member') $function$
;

CREATE OR REPLACE FUNCTION public.can_read_financial_unit(target uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
  select public.can_read_receivables(u.condominium_id)
    or exists (
      select 1
      from public.unit_owners o
      join public.people p on p.id = o.person_id
      where o.unit_id = target
        and p.auth_user_id = auth.uid()
        and p.status = 'active'
        and o.starts_at <= current_date
        and (o.ends_at is null or o.ends_at >= current_date)
    )
    or exists (
      select 1
      from public.unit_occupancies o
      join public.people p on p.id = o.person_id
      where o.unit_id = target
        and p.auth_user_id = auth.uid()
        and p.status = 'active'
        and o.occupancy_type in ('owner_occupant', 'tenant')
        and o.starts_at <= current_date
        and (o.ends_at is null or o.ends_at >= current_date)
    )
  from public.units u
  where u.id = target
    and u.status = 'active';
$function$
;

CREATE OR REPLACE FUNCTION public.can_read_late_fee_settings(target uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
  select public.can_read_receivables(target)
    or exists (
      select 1
      from public.condominium_memberships cm
      where cm.condominium_id = target
        and cm.user_id = auth.uid()
        and (
          cm.role = 'board_member'
          or (cm.role = 'owner' and public.has_active_owner_relationship(target))
          or (
            cm.role = 'tenant'
            and exists (
              select 1
              from public.people p
              join public.unit_occupancies uo on uo.person_id = p.id
              join public.units u on u.id = uo.unit_id
              where p.auth_user_id = auth.uid()
                and p.condominium_id = target
                and p.status = 'active'
                and u.condominium_id = target
                and u.status = 'active'
                and uo.occupancy_type = 'tenant'
                and uo.starts_at <= current_date
                and (uo.ends_at is null or uo.ends_at >= current_date)
            )
          )
        )
    );
$function$
;

CREATE OR REPLACE FUNCTION public.can_read_payment_methods(target uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
  select
    public.can_review_payments(target)
    or exists (
      select 1
      from public.condominium_memberships cm
      where cm.condominium_id = target
        and cm.user_id = auth.uid()
        and cm.role = 'assistant'
    )
    or exists (
      select 1
      from public.units u
      join public.unit_owners o on o.unit_id = u.id
      join public.people p on p.id = o.person_id
      where u.condominium_id = target
        and p.auth_user_id = auth.uid()
        and p.status = 'active'
        and o.starts_at <= current_date
        and (o.ends_at is null or o.ends_at >= current_date)
    )
    or exists (
      select 1
      from public.units u
      join public.unit_occupancies o on o.unit_id = u.id
      join public.people p on p.id = o.person_id
      where u.condominium_id = target
        and p.auth_user_id = auth.uid()
        and p.status = 'active'
        and o.occupancy_type in ('owner_occupant', 'tenant', 'authorized_occupant')
        and o.starts_at <= current_date
        and (o.ends_at is null or o.ends_at >= current_date)
    );
$function$
;

CREATE OR REPLACE FUNCTION public.can_read_unit(target_unit uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
  select exists (
    select 1
    from public.units u
    where u.id = target_unit
      and u.status = 'active'
      and (
        public.is_organization_owner_for_condominium(u.condominium_id)
        or exists (
          select 1 from public.condominium_memberships cm
          where cm.condominium_id = u.condominium_id
            and cm.user_id = auth.uid()
            and public.is_staff_role(cm.role)
        )
        or exists (
          select 1
          from public.unit_owners owner_link
          join public.people p on p.id = owner_link.person_id
          where owner_link.unit_id = u.id
            and owner_link.starts_at <= current_date
            and (owner_link.ends_at is null or owner_link.ends_at >= current_date)
            and p.condominium_id = u.condominium_id
            and p.status = 'active'
            and p.auth_user_id = auth.uid()
        )
        or public.is_active_tenant_for_unit(u.condominium_id, u.id)
        or exists (
          select 1
          from public.people p
          join public.unit_occupancies uo on uo.person_id = p.id
          where uo.unit_id = u.id
            and uo.occupancy_type in ('family_member', 'authorized_occupant')
            and uo.starts_at <= current_date
            and (uo.ends_at is null or uo.ends_at >= current_date)
            and p.condominium_id = u.condominium_id
            and p.status = 'active'
            and p.auth_user_id = auth.uid()
        )
      )
  );
$function$
;

CREATE OR REPLACE FUNCTION public.can_request_unit_credit_application(target_unit uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
  select exists (
    select 1 from public.unit_owners o
    join public.people p on p.id = o.person_id
    where o.unit_id = target_unit
      and p.auth_user_id = auth.uid()
      and p.status = 'active'
      and o.starts_at <= current_date
      and (o.ends_at is null or o.ends_at >= current_date)
  ) or exists (
    select 1 from public.unit_occupancies o
    join public.people p on p.id = o.person_id
    where o.unit_id = target_unit
      and p.auth_user_id = auth.uid()
      and p.status = 'active'
      and o.occupancy_type = 'owner_occupant'
      and o.starts_at <= current_date
      and (o.ends_at is null or o.ends_at >= current_date)
  );
$function$
;

CREATE OR REPLACE FUNCTION public.can_submit_payment(target_unit uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
  select public.can_manage_people(u.condominium_id)
    or (
      not public.is_restricted_resident_only_for_condominium(u.condominium_id)
      and (
        exists (
          select 1
          from public.unit_owners o
          join public.people p on p.id = o.person_id
          where o.unit_id = target_unit
            and o.starts_at <= current_date
            and (o.ends_at is null or o.ends_at >= current_date)
            and p.status = 'active'
            and p.auth_user_id = auth.uid()
        )
        or exists (
          select 1
          from public.unit_occupancies o
          join public.people p on p.id = o.person_id
          where o.unit_id = target_unit
            and o.starts_at <= current_date
            and (o.ends_at is null or o.ends_at >= current_date)
            and p.status = 'active'
            and p.auth_user_id = auth.uid()
            -- Being somebody's family is not a financial standing. Unchanged from HAB-418.
            and o.occupancy_type in ('owner_occupant', 'tenant')
        )
      )
    )
  from public.units u
  where u.id = target_unit
    and u.status = 'active';
$function$
;

CREATE OR REPLACE FUNCTION public.capture_assembly_eligibility(target_condominium_id uuid, target_assembly_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
declare
  basis public.governance_voting_basis;
  captured integer;
begin
  select voting_basis into basis
  from public.assemblies
  where id = target_assembly_id and condominium_id = target_condominium_id;

  if basis is null then
    raise exception 'assembly not found';
  end if;

  if exists (
    select 1 from public.assembly_eligibility_snapshots
    where assembly_id = target_assembly_id
  ) then
    raise exception 'assembly eligibility already captured';
  end if;

  if basis = 'one_per_unit' then
    insert into public.assembly_eligibility_snapshots (
      assembly_id, condominium_id, entity_kind, unit_id, label
    )
    select
      target_assembly_id,
      target_condominium_id,
      'unit',
      u.id,
      u.code
    from public.units u
    where u.condominium_id = target_condominium_id
      and u.status = 'active'
      and exists (
        select 1
        from public.unit_owners uo
        join public.people p on p.id = uo.person_id
        where uo.unit_id = u.id
          and p.condominium_id = target_condominium_id
          and p.status = 'active'
          and uo.starts_at <= current_date
          and (uo.ends_at is null or uo.ends_at >= current_date)
      )
    order by u.code;
  else
    insert into public.assembly_eligibility_snapshots (
      assembly_id, condominium_id, entity_kind, person_id, label
    )
    select distinct on (p.id)
      target_assembly_id,
      target_condominium_id,
      'owner',
      p.id,
      trim(p.first_name || ' ' || p.last_name)
    from public.unit_owners uo
    join public.units u on u.id = uo.unit_id
    join public.people p on p.id = uo.person_id
    where u.condominium_id = target_condominium_id
      and u.status = 'active'
      and p.condominium_id = target_condominium_id
      and p.status = 'active'
      and uo.starts_at <= current_date
      and (uo.ends_at is null or uo.ends_at >= current_date)
    order by p.id;
  end if;

  select count(*)::integer into captured
  from public.assembly_eligibility_snapshots
  where assembly_id = target_assembly_id;

  return captured;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.capture_governance_eligibility(target_condominium uuid, target_proposal uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
declare
  proposal public.governance_proposals;
  captured integer;
  captured_at_value timestamptz := now();
begin
  if auth.uid() is null or not public.can_manage_governance(target_condominium) then
    raise exception 'governance manager required';
  end if;

  select *
  into proposal
  from public.governance_proposals
  where id = target_proposal
    and condominium_id = target_condominium
  for update;

  if proposal.id is null then
    raise exception 'proposal not found';
  end if;

  if proposal.status <> 'draft' then
    raise exception 'governance eligibility can only be captured from draft';
  end if;

  if proposal.eligibility_captured_at is not null
    or exists (
      select 1
      from public.governance_eligibility_snapshots s
      where s.proposal_id = proposal.id
    )
  then
    raise exception 'governance eligibility already captured';
  end if;

  if proposal.voting_basis = 'one_per_owner' then
    insert into public.governance_eligibility_snapshots (
      proposal_id,
      condominium_id,
      voting_basis,
      eligible_user_id,
      unit_id,
      label,
      captured_at
    )
    select distinct on (p.auth_user_id)
      proposal.id,
      target_condominium,
      proposal.voting_basis,
      p.auth_user_id,
      null,
      coalesce(
        nullif(trim(concat_ws(' ', p.first_name, p.last_name)), ''),
        p.email,
        p.auth_user_id::text
      ),
      captured_at_value
    from public.unit_owners uo
    join public.units u
      on u.id = uo.unit_id
      and u.condominium_id = target_condominium
      and u.status = 'active'
    join public.people p
      on p.id = uo.person_id
      and p.condominium_id = target_condominium
      and p.auth_user_id is not null
      and p.status = 'active'
    where uo.starts_at <= current_date
      and (uo.ends_at is null or uo.ends_at >= current_date)
    order by p.auth_user_id, u.code;

    select count(distinct eligible_user_id)
    into captured
    from public.governance_eligibility_snapshots
    where proposal_id = proposal.id;
  else
    insert into public.governance_eligibility_snapshots (
      proposal_id,
      condominium_id,
      voting_basis,
      eligible_user_id,
      unit_id,
      label,
      captured_at
    )
    select distinct on (u.id, p.auth_user_id)
      proposal.id,
      target_condominium,
      proposal.voting_basis,
      p.auth_user_id,
      u.id,
      u.code,
      captured_at_value
    from public.unit_owners uo
    join public.units u
      on u.id = uo.unit_id
      and u.condominium_id = target_condominium
      and u.status = 'active'
    join public.people p
      on p.id = uo.person_id
      and p.condominium_id = target_condominium
      and p.auth_user_id is not null
      and p.status = 'active'
    where uo.starts_at <= current_date
      and (uo.ends_at is null or uo.ends_at >= current_date)
    order by u.id, p.auth_user_id;

    select count(distinct unit_id)
    into captured
    from public.governance_eligibility_snapshots
    where proposal_id = proposal.id;
  end if;

  update public.governance_proposals
  set
    eligibility_count = coalesce(captured, 0),
    eligibility_captured_at = captured_at_value,
    eligibility_snapshot_source = 'lifecycle'
  where id = proposal.id;

  return coalesce(captured, 0);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.cast_governance_vote(target_condominium uuid, target_proposal uuid, target_option uuid, target_unit uuid DEFAULT NULL::uuid)
 RETURNS governance_votes
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
declare
  proposal public.governance_proposals;
  created_vote public.governance_votes;
begin
  if auth.uid() is null or not public.can_read_governance(target_condominium) then
    raise exception 'governance membership required';
  end if;

  select *
  into proposal
  from public.governance_proposals
  where id = target_proposal
    and condominium_id = target_condominium
  for update;

  if proposal.id is null
    or proposal.status <> 'open'
    or coalesce(proposal.opens_at, proposal.created_at) > now()
    or proposal.closes_at <= now()
  then
    raise exception 'proposal is not open for voting';
  end if;

  if proposal.eligibility_captured_at is null then
    raise exception 'governance eligibility snapshot required';
  end if;

  if not exists (
    select 1
    from public.governance_options go
    where go.id = target_option
      and go.proposal_id = proposal.id
      and go.condominium_id = target_condominium
  ) then
    raise exception 'invalid voting option';
  end if;

  if proposal.voting_basis = 'one_per_owner' then
    if target_unit is not null then
      raise exception 'unit is not valid for owner voting';
    end if;

    if not exists (
      select 1
      from public.governance_eligibility_snapshots s
      where s.proposal_id = proposal.id
        and s.condominium_id = target_condominium
        and s.voting_basis = 'one_per_owner'
        and s.eligible_user_id = auth.uid()
    ) then
      raise exception 'snapshotted ownership required';
    end if;
  else
    if target_unit is null or not exists (
      select 1
      from public.governance_eligibility_snapshots s
      where s.proposal_id = proposal.id
        and s.condominium_id = target_condominium
        and s.voting_basis = 'one_per_unit'
        and s.eligible_user_id = auth.uid()
        and s.unit_id = target_unit
    ) then
      raise exception 'snapshotted unit ownership required';
    end if;
  end if;

  insert into public.governance_votes (
    proposal_id,
    option_id,
    condominium_id,
    user_id,
    unit_id
  )
  values (
    proposal.id,
    target_option,
    target_condominium,
    auth.uid(),
    target_unit
  )
  returning * into created_vote;

  insert into public.governance_events (
    proposal_id,
    condominium_id,
    event_type,
    actor_user_id,
    metadata
  )
  values (
    proposal.id,
    target_condominium,
    'vote_cast',
    auth.uid(),
    jsonb_build_object('unit_id', target_unit)
  );

  return created_vote;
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

CREATE OR REPLACE FUNCTION public.create_payment_draft(target uuid, target_unit uuid, target_method uuid, submitted_for uuid, payment_on date, amount numeric, currency text, payer text, reference_value text, notes_value text, key text)
 RETURNS payments
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
declare
  existing public.payments;
  created public.payments;
  method public.condominium_payment_methods;
  own_person uuid;
  is_staff boolean;
begin
  if auth.uid() is null or target is null or target_unit is null or payment_on is null
    or amount is null or amount<=0 or amount<>round(amount,2)
    or currency !~ '^[A-Z]{3}$' or coalesce(trim(payer),'')=''
    or coalesce(trim(key),'')='' then
    raise exception 'invalid payment draft';
  end if;

  is_staff:=public.can_register_payment_for(target);
  perform pg_advisory_xact_lock(hashtextextended(target::text||':'||key,0));
  select * into existing from public.payments
    where condominium_id=target and idempotency_key=key;
  if found then
    if not is_staff and submitted_for is null then
      submitted_for:=existing.submitted_for_person_id;
    end if;
    if (existing.unit_id,existing.payment_method_id,existing.submitted_for_person_id,
        existing.payment_date,existing.original_amount,existing.original_currency_code,
        existing.payer_name,existing.reference,existing.notes)
       is distinct from
       (target_unit,target_method,submitted_for,payment_on,amount,currency,
        trim(payer),nullif(trim(reference_value),''),nullif(trim(notes_value),'')) then
      raise exception 'idempotency conflict' using errcode='23505';
    end if;
    return existing;
  end if;

  select * into method from public.condominium_payment_methods
    where id=target_method and condominium_id=target and is_active;
  if method.id is null or method.currency_code<>currency
    or not exists(select 1 from public.units where id=target_unit and condominium_id=target) then
    raise exception 'invalid payment method or unit';
  end if;

  if is_staff then
    if submitted_for is not null and not exists(
      select 1 from public.people p
      where p.id=submitted_for and p.condominium_id=target and p.status='active'
        and (
          exists(select 1 from public.unit_owners o where o.unit_id=target_unit and o.person_id=p.id
            and o.starts_at<=current_date and (o.ends_at is null or o.ends_at>=current_date))
          or exists(select 1 from public.unit_occupancies o where o.unit_id=target_unit and o.person_id=p.id
            and o.starts_at<=current_date and (o.ends_at is null or o.ends_at>=current_date))
        )
    ) then raise exception 'invalid represented person'; end if;
  else
    select p.id into own_person from public.people p
      where p.condominium_id=target and p.auth_user_id=auth.uid() and p.status='active'
        and (
          exists(select 1 from public.unit_owners o where o.unit_id=target_unit and o.person_id=p.id
            and o.starts_at<=current_date and (o.ends_at is null or o.ends_at>=current_date))
          or exists(select 1 from public.unit_occupancies o where o.unit_id=target_unit and o.person_id=p.id
            and o.occupancy_type in ('owner_occupant','tenant','authorized_occupant')
            and o.starts_at<=current_date and (o.ends_at is null or o.ends_at>=current_date))
        ) limit 1;
    if own_person is null or (submitted_for is not null and submitted_for<>own_person) then
      raise exception using errcode='42501', message='payment submission denied';
    end if;
    submitted_for:=coalesce(submitted_for,own_person);
  end if;

  insert into public.payments(
    condominium_id,unit_id,submitted_by_user_id,submitted_for_person_id,payment_method_id,
    payment_date,original_amount,original_currency_code,payer_name,reference,notes,idempotency_key
  ) values (
    target,target_unit,auth.uid(),submitted_for,target_method,payment_on,amount,currency,
    trim(payer),nullif(trim(reference_value),''),nullif(trim(notes_value),''),key
  ) returning * into created;
  return created;
end $function$
;

CREATE OR REPLACE FUNCTION public.finalize_announcement_publication(target_announcement uuid, publication_actor uuid)
 RETURNS announcements
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
declare
  current_announcement public.announcements;
  published_announcement public.announcements;
  notification_event_id uuid;
begin
  select * into current_announcement
  from public.announcements a
  where a.id = target_announcement
  for update;

  if current_announcement.id is null then raise exception 'announcement not found'; end if;
  if current_announcement.status not in ('draft', 'scheduled') then
    raise exception 'announcement cannot be published';
  end if;
  if current_announcement.expires_at is not null and current_announcement.expires_at <= now() then
    raise exception 'announcement has expired';
  end if;

  update public.announcements
  set status = 'published',
      publish_at = coalesce(publish_at, now()),
      published_at = now(),
      updated_by = publication_actor,
      version = version + 1,
      updated_at = now()
  where id = current_announcement.id
  returning * into published_announcement;

  insert into public.announcement_recipients (
    announcement_id,
    condominium_id,
    user_id,
    person_id,
    audience_reason
  )
  with people_targets as (
    select
      p.auth_user_id as user_id,
      p.id as person_id,
      published_announcement.audience::text as audience_reason
    from public.people p
    where p.condominium_id = published_announcement.condominium_id
      and p.auth_user_id is not null
      and p.status = 'active'
      and case published_announcement.audience
        when 'everyone' then true
        when 'owners' then exists (
          select 1
          from public.unit_owners owner_link
          join public.units u on u.id = owner_link.unit_id
          where owner_link.person_id = p.id
            and u.condominium_id = published_announcement.condominium_id
            and owner_link.starts_at <= current_date
            and (owner_link.ends_at is null or owner_link.ends_at >= current_date)
        )
        when 'tenants' then exists (
          select 1
          from public.unit_occupancies occupancy
          join public.units u on u.id = occupancy.unit_id
          where occupancy.person_id = p.id
            and u.condominium_id = published_announcement.condominium_id
            and occupancy.occupancy_type in ('tenant', 'family_member', 'authorized_occupant')
            and occupancy.starts_at <= current_date
            and (occupancy.ends_at is null or occupancy.ends_at >= current_date)
        )
        when 'building' then exists (
          select 1
          from public.units u
          where u.condominium_id = published_announcement.condominium_id
            and u.building_id = published_announcement.building_id
            and (
              exists (
                select 1 from public.unit_owners owner_link
                where owner_link.unit_id = u.id
                  and owner_link.person_id = p.id
                  and owner_link.starts_at <= current_date
                  and (owner_link.ends_at is null or owner_link.ends_at >= current_date)
              )
              or exists (
                select 1 from public.unit_occupancies occupancy
                where occupancy.unit_id = u.id
                  and occupancy.person_id = p.id
                  and occupancy.starts_at <= current_date
                  and (occupancy.ends_at is null or occupancy.ends_at >= current_date)
              )
            )
        )
        when 'unit' then exists (
          select 1
          from public.units u
          where u.id = published_announcement.unit_id
            and u.condominium_id = published_announcement.condominium_id
            and (
              exists (
                select 1 from public.unit_owners owner_link
                where owner_link.unit_id = u.id
                  and owner_link.person_id = p.id
                  and owner_link.starts_at <= current_date
                  and (owner_link.ends_at is null or owner_link.ends_at >= current_date)
              )
              or exists (
                select 1 from public.unit_occupancies occupancy
                where occupancy.unit_id = u.id
                  and occupancy.person_id = p.id
                  and occupancy.starts_at <= current_date
                  and (occupancy.ends_at is null or occupancy.ends_at >= current_date)
              )
            )
        )
        else false
      end
  ),
  membership_targets as (
    select cm.user_id, null::uuid as person_id, cm.role::text as audience_reason
    from public.condominium_memberships cm
    where cm.condominium_id = published_announcement.condominium_id
      and (
        published_announcement.audience = 'everyone'
        or (published_announcement.audience = 'board' and cm.role = 'board_member')
      )
  ),
  organization_targets as (
    select om.user_id, null::uuid as person_id, 'organization_owner'::text as audience_reason
    from public.organization_memberships om
    join public.condominiums c on c.organization_id = om.organization_id
    where c.id = published_announcement.condominium_id
      and om.role = 'organization_owner'
      and published_announcement.audience = 'everyone'
  ),
  targets as (
    select * from people_targets
    union all
    select * from membership_targets
    union all
    select * from organization_targets
  )
  select distinct on (targets.user_id)
    published_announcement.id,
    published_announcement.condominium_id,
    targets.user_id,
    targets.person_id,
    targets.audience_reason
  from targets
  where targets.user_id is not null
  order by targets.user_id, targets.person_id nulls last
  on conflict (announcement_id, user_id) do nothing;

  insert into public.announcement_events (
    announcement_id,
    condominium_id,
    event_type,
    actor_user_id,
    from_value,
    to_value,
    metadata
  ) values (
    published_announcement.id,
    published_announcement.condominium_id,
    'published',
    publication_actor,
    jsonb_build_object('status', current_announcement.status, 'publish_at', current_announcement.publish_at),
    jsonb_build_object('status', published_announcement.status, 'published_at', published_announcement.published_at),
    jsonb_build_object(
      'recipient_count', (
        select count(*) from public.announcement_recipients r
        where r.announcement_id = published_announcement.id
      )
    )
  );

  insert into public.notification_events (
    condominium_id,
    event_type,
    aggregate_type,
    aggregate_id,
    actor_user_id,
    payload,
    deduplication_key,
    status,
    processed_at
  ) values (
    published_announcement.condominium_id,
    'announcement_published',
    'announcement',
    published_announcement.id,
    publication_actor,
    jsonb_build_object(
      'condominium_id', published_announcement.condominium_id,
      'condominium_name', (
        select c.name from public.condominiums c
        where c.id = published_announcement.condominium_id
      ),
      'announcement_id', published_announcement.id,
      'announcement_title', published_announcement.title,
      'announcement_summary', published_announcement.summary,
      'priority', published_announcement.priority,
      'requires_acknowledgement', published_announcement.requires_acknowledgement,
      'action_url', '/app/announcements'
    ),
    'announcement:' || published_announcement.id::text || ':published',
    'expanded',
    now()
  ) returning id into notification_event_id;

  insert into public.notifications (
    condominium_id,
    recipient_user_id,
    event_id,
    notification_type,
    title,
    body,
    action_url,
    metadata
  )
  select
    published_announcement.condominium_id,
    recipient.user_id,
    notification_event_id,
    'announcement_published',
    published_announcement.title,
    published_announcement.summary,
    '/app/announcements',
    jsonb_build_object(
      'announcement_id', published_announcement.id,
      'priority', published_announcement.priority,
      'requires_acknowledgement', published_announcement.requires_acknowledgement
    )
  from public.announcement_recipients recipient
  left join public.notification_preferences preference
    on preference.condominium_id = published_announcement.condominium_id
   and preference.user_id = recipient.user_id
   and preference.notification_type = 'announcement_published'
  where recipient.announcement_id = published_announcement.id
    and coalesce(preference.in_app_enabled, true)
  on conflict (event_id, recipient_user_id) do nothing;

  insert into public.notification_deliveries (
    condominium_id,
    event_id,
    recipient_user_id,
    recipient_email,
    channel,
    template_key,
    payload,
    deduplication_key
  )
  select
    published_announcement.condominium_id,
    notification_event_id,
    recipient.user_id,
    lower(auth_user.email),
    'email',
    'announcement_published',
    jsonb_build_object(
      'condominium_name', (
        select c.name from public.condominiums c
        where c.id = published_announcement.condominium_id
      ),
      'announcement_title', published_announcement.title,
      'announcement_summary', published_announcement.summary,
      'priority', published_announcement.priority,
      'action_url', '/app/announcements'
    ),
    'delivery:' || notification_event_id::text || ':' || recipient.user_id::text
  from public.announcement_recipients recipient
  join auth.users auth_user on auth_user.id = recipient.user_id
  join public.condominium_notification_settings settings
    on settings.condominium_id = published_announcement.condominium_id
  left join public.notification_preferences preference
    on preference.condominium_id = published_announcement.condominium_id
   and preference.user_id = recipient.user_id
   and preference.notification_type = 'announcement_published'
  where recipient.announcement_id = published_announcement.id
    and auth_user.email is not null
    and settings.email_enabled
    and coalesce(preference.email_enabled, true)
  on conflict (deduplication_key) do nothing;

  return published_announcement;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.get_governance_eligibility(target_condominium uuid, target_proposal uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
declare
  proposal public.governance_proposals;
  eligible_units jsonb := '[]'::jsonb;
  voter_eligible boolean := false;
begin
  if auth.uid() is null or not public.can_read_governance(target_condominium) then
    raise exception 'governance membership required';
  end if;

  select *
  into proposal
  from public.governance_proposals
  where id = target_proposal
    and condominium_id = target_condominium;

  if proposal.id is null then
    raise exception 'proposal not found';
  end if;

  if proposal.eligibility_captured_at is not null then
    select exists (
      select 1
      from public.governance_eligibility_snapshots s
      where s.proposal_id = proposal.id
        and s.eligible_user_id = auth.uid()
    )
    into voter_eligible;

    if proposal.voting_basis = 'one_per_unit' then
      select coalesce(
        jsonb_agg(
          jsonb_build_object('id', rows.unit_id, 'code', rows.label)
          order by rows.label, rows.unit_id
        ),
        '[]'::jsonb
      )
      into eligible_units
      from (
        select distinct s.unit_id, s.label
        from public.governance_eligibility_snapshots s
        where s.proposal_id = proposal.id
          and s.eligible_user_id = auth.uid()
          and s.unit_id is not null
      ) rows;
    end if;
  else
    select coalesce(
      jsonb_agg(
        jsonb_build_object('id', rows.id, 'code', rows.code)
        order by rows.code
      ),
      '[]'::jsonb
    )
    into eligible_units
    from (
      select distinct u.id, u.code
      from public.people p
      join public.unit_owners uo
        on uo.person_id = p.id
        and uo.starts_at <= current_date
        and (uo.ends_at is null or uo.ends_at >= current_date)
      join public.units u
        on u.id = uo.unit_id
        and u.condominium_id = target_condominium
        and u.status = 'active'
      where p.condominium_id = target_condominium
        and p.auth_user_id = auth.uid()
        and p.status = 'active'
    ) rows;

    voter_eligible := jsonb_array_length(eligible_units) > 0;
  end if;

  return jsonb_build_object(
    'basis', proposal.voting_basis,
    'eligible', voter_eligible,
    'units', case
      when proposal.voting_basis = 'one_per_unit' then eligible_units
      else '[]'::jsonb
    end,
    'eligible_count', proposal.eligibility_count,
    'snapshot_captured_at', proposal.eligibility_captured_at,
    'snapshot_source', proposal.eligibility_snapshot_source,
    'votes', (
      select coalesce(
        jsonb_agg(
          jsonb_build_object(
            'id', gv.id,
            'option_id', gv.option_id,
            'unit_id', gv.unit_id,
            'cast_at', gv.cast_at
          )
          order by gv.cast_at
        ),
        '[]'::jsonb
      )
      from public.governance_votes gv
      where gv.proposal_id = target_proposal
        and gv.user_id = auth.uid()
    )
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.get_governance_results(target_condominium uuid, target_proposal uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
declare
  proposal public.governance_proposals;
  eligible_count bigint;
  vote_count bigint;
  options_result jsonb;
  quorum_value numeric;
  approval_option_id uuid;
  approval_vote_count bigint := 0;
  approval_percentage_value numeric := 0;
begin
  if auth.uid() is null or not public.can_read_governance(target_condominium) then
    raise exception 'governance membership required';
  end if;

  select *
  into proposal
  from public.governance_proposals
  where id = target_proposal
    and condominium_id = target_condominium;

  if proposal.id is null then
    raise exception 'proposal not found';
  end if;

  if proposal.eligibility_captured_at is not null then
    if proposal.voting_basis = 'one_per_owner' then
      select count(distinct s.eligible_user_id)
      into eligible_count
      from public.governance_eligibility_snapshots s
      where s.proposal_id = proposal.id;
    else
      select count(distinct s.unit_id)
      into eligible_count
      from public.governance_eligibility_snapshots s
      where s.proposal_id = proposal.id;
    end if;
  elsif proposal.status <> 'draft' then
    raise exception 'governance eligibility snapshot required';
  elsif proposal.voting_basis = 'one_per_owner' then
    select count(distinct p.auth_user_id)
    into eligible_count
    from public.people p
    join public.unit_owners uo
      on uo.person_id = p.id
      and uo.starts_at <= current_date
      and (uo.ends_at is null or uo.ends_at >= current_date)
    join public.units u
      on u.id = uo.unit_id
      and u.condominium_id = target_condominium
      and u.status = 'active'
    where p.condominium_id = target_condominium
      and p.auth_user_id is not null
      and p.status = 'active';
  else
    select count(distinct u.id)
    into eligible_count
    from public.units u
    join public.unit_owners uo
      on uo.unit_id = u.id
      and uo.starts_at <= current_date
      and (uo.ends_at is null or uo.ends_at >= current_date)
    join public.people p
      on p.id = uo.person_id
      and p.auth_user_id is not null
      and p.status = 'active'
    where u.condominium_id = target_condominium
      and u.status = 'active';
  end if;

  select count(*)
  into vote_count
  from public.governance_votes gv
  where gv.proposal_id = proposal.id;

  quorum_value := case
    when eligible_count = 0 then 0
    else round((vote_count::numeric / eligible_count::numeric) * 100, 2)
  end;

  select go.id
  into approval_option_id
  from public.governance_options go
  where go.proposal_id = proposal.id
  order by go.sort_order, lower(go.label), go.id
  limit 1;

  if approval_option_id is not null then
    select count(*)
    into approval_vote_count
    from public.governance_votes gv
    where gv.proposal_id = proposal.id
      and gv.option_id = approval_option_id;
  end if;

  approval_percentage_value := case
    when vote_count = 0 then 0
    else round((approval_vote_count::numeric / vote_count::numeric) * 100, 2)
  end;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', option_rows.id,
        'label', option_rows.label,
        'description', option_rows.description,
        'sort_order', option_rows.sort_order,
        'votes', option_rows.votes,
        'percentage', case
          when vote_count = 0 then 0
          else round((option_rows.votes::numeric / vote_count::numeric) * 100, 2)
        end
      )
      order by option_rows.sort_order, lower(option_rows.label), option_rows.id
    ),
    '[]'::jsonb
  )
  into options_result
  from (
    select
      go.id,
      go.label,
      go.description,
      go.sort_order,
      count(gv.id) as votes
    from public.governance_options go
    left join public.governance_votes gv
      on gv.option_id = go.id
      and gv.proposal_id = go.proposal_id
    where go.proposal_id = proposal.id
    group by go.id, go.label, go.description, go.sort_order
  ) option_rows;

  return jsonb_build_object(
    'proposal_id', proposal.id,
    'status', proposal.status,
    'voting_basis', proposal.voting_basis,
    'eligible_count', eligible_count,
    'votes_cast', vote_count,
    'participation_percentage', quorum_value,
    'quorum_percentage', proposal.quorum_percentage,
    'quorum_met', quorum_value >= proposal.quorum_percentage,
    'approval_option_id', approval_option_id,
    'approval_vote_count', approval_vote_count,
    'approval_percentage', approval_percentage_value,
    'approval_threshold_percentage', proposal.approval_threshold_percentage,
    'approval_threshold_met', approval_percentage_value >= proposal.approval_threshold_percentage,
    'snapshot_captured_at', proposal.eligibility_captured_at,
    'snapshot_source', proposal.eligibility_snapshot_source,
    'options', options_result
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.guard_unit_owner_history()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
begin
  if tg_op = 'DELETE' and public.is_unit_condominium_purge_authorized(old.unit_id) then return old; end if;
  if tg_op = 'DELETE' then raise exception 'ownership history cannot be deleted'; end if;
  if tg_op = 'UPDATE' then
    if (new.unit_id, new.person_id, new.starts_at, new.is_primary_contact, new.created_by, new.created_at) is distinct from (old.unit_id, old.person_id, old.starts_at, old.is_primary_contact, old.created_by, old.created_at) then raise exception 'ownership history cannot be rewritten'; end if;
    if new.ownership_percentage is distinct from old.ownership_percentage and current_setting('habitta.audited_owner_correction', true) is distinct from 'on' then raise exception 'ownership percentage requires an audited correction'; end if;
    if old.ends_at is not null and new.ends_at is distinct from old.ends_at then raise exception 'closed ownership history cannot be changed'; end if;
    if new.ends_at is not null and new.ends_at < old.starts_at then raise exception 'ownership end date cannot precede start date'; end if;
  end if;
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION public.has_active_owner_relationship(target uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
  select exists (
    select 1
    from public.unit_owners o
    join public.people p on p.id = o.person_id
    join public.units u on u.id = o.unit_id
    where p.auth_user_id = auth.uid()
      and p.condominium_id = target
      and p.status = 'active'
      and u.condominium_id = target
      and u.status = 'active'
      and o.starts_at <= current_date
      and (o.ends_at is null or o.ends_at >= current_date)
  );
$function$
;

CREATE OR REPLACE FUNCTION public.has_active_resident_relation(target_condominium uuid, target_type occupancy_type)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
  select exists (
    select 1
    from public.people p
    join public.unit_occupancies uo on uo.person_id = p.id
    join public.units u on u.id = uo.unit_id
    where p.auth_user_id = auth.uid()
      and p.condominium_id = target_condominium
      and p.status = 'active'
      and u.condominium_id = target_condominium
      and u.status = 'active'
      and uo.occupancy_type = target_type
      and uo.starts_at <= current_date
      and (uo.ends_at is null or uo.ends_at >= current_date)
  );
$function$
;

CREATE OR REPLACE FUNCTION public.has_active_tenant_occupancy(target_condominium uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
  select exists (
    select 1
    from public.people p
    join public.unit_occupancies uo on uo.person_id = p.id
    join public.units u on u.id = uo.unit_id
    where p.auth_user_id = auth.uid()
      and p.condominium_id = target_condominium
      and p.status = 'active'
      and uo.occupancy_type = 'tenant'
      and (uo.ends_at is null or uo.ends_at >= current_date)
      and u.condominium_id = target_condominium
      and u.status = 'active'
  );
$function$
;

CREATE OR REPLACE FUNCTION public.is_active_tenant_for_unit(target_condominium uuid, target_unit uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
  select exists (
    select 1
    from public.people p
    join public.unit_occupancies uo on uo.person_id = p.id
    join public.units u on u.id = uo.unit_id
    where p.auth_user_id = auth.uid()
      and p.condominium_id = target_condominium
      and p.status = 'active'
      and uo.unit_id = target_unit
      and uo.occupancy_type = 'tenant'
      and (uo.ends_at is null or uo.ends_at >= current_date)
      and u.condominium_id = target_condominium
      and u.status = 'active'
  );
$function$
;

CREATE OR REPLACE FUNCTION public.is_current_announcement_recipient(target_announcement uuid, target_user uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET row_security TO 'off'
AS $function$
  select exists (
    select 1
    from public.announcements a
    where a.id = target_announcement
      and target_user is not null
      and (
        -- Valid operational roles (including board) are independent of a
        -- residential relationship. Their membership remains condominium-scoped.
        exists (
          select 1
          from public.condominium_memberships staff_membership
          where staff_membership.condominium_id = a.condominium_id
            and staff_membership.user_id = target_user
            and public.is_staff_role(staff_membership.role)
        )
        or exists (
          select 1
          from public.organization_memberships om
          join public.condominiums c on c.organization_id = om.organization_id
          where c.id = a.condominium_id
            and om.user_id = target_user
            and om.role = 'organization_owner'
        )
        or exists (
          select 1
          from public.condominium_memberships cm
          where cm.condominium_id = a.condominium_id
            and cm.user_id = target_user
            and (
              (cm.role = 'owner' and exists (
                select 1
                from public.people p
                join public.unit_owners o on o.person_id = p.id
                join public.units u on u.id = o.unit_id
                where p.auth_user_id = target_user
                  and p.condominium_id = a.condominium_id
                  and p.status = 'active'
                  and u.condominium_id = a.condominium_id
                  and u.status = 'active'
                  and o.starts_at <= current_date
                  and (o.ends_at is null or o.ends_at >= current_date)
                  and a.audience in ('everyone', 'owners', 'building', 'unit')
                  and (a.audience <> 'building' or u.building_id = a.building_id)
                  and (a.audience <> 'unit' or u.id = a.unit_id)
              ))
              or (cm.role in ('tenant', 'family_member', 'authorized_occupant') and exists (
                select 1
                from public.people p
                join public.unit_occupancies o on o.person_id = p.id
                join public.units u on u.id = o.unit_id
                where p.auth_user_id = target_user
                  and p.condominium_id = a.condominium_id
                  and p.status = 'active'
                  and u.condominium_id = a.condominium_id
                  and u.status = 'active'
                  and o.occupancy_type = cm.role::text::public.occupancy_type
                  and o.starts_at <= current_date
                  and (o.ends_at is null or o.ends_at >= current_date)
                  and a.audience in ('everyone', 'tenants', 'building', 'unit')
                  and (a.audience <> 'building' or u.building_id = a.building_id)
                  and (a.audience <> 'unit' or u.id = a.unit_id)
              ))
            )
        )
      )
  );
$function$
;

CREATE OR REPLACE FUNCTION public.revoke_stale_tenant_membership_after_occupancy()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
declare
  old_condominium uuid;
  old_user uuid;
  affected_role public.condominium_role;
begin
  affected_role := public.membership_role_for_occupancy(old.occupancy_type);
  if affected_role is null then
    return null;
  end if;

  -- Updating the same occupancy to a current or future end date keeps it active.
  if tg_op = 'UPDATE'
     and new.occupancy_type = old.occupancy_type
     and (new.ends_at is null or new.ends_at >= current_date)
     and new.person_id = old.person_id
     and new.unit_id = old.unit_id then
    return null;
  end if;

  select p.condominium_id, p.auth_user_id
    into old_condominium, old_user
  from public.people p
  where p.id = old.person_id;

  if old_user is null then
    return null;
  end if;

  if not exists (
    select 1
    from public.people p
    join public.unit_occupancies uo on uo.person_id = p.id
    join public.units u on u.id = uo.unit_id
    where p.auth_user_id = old_user
      and p.condominium_id = old_condominium
      and p.status = 'active'
      and uo.occupancy_type = old.occupancy_type
      and (uo.ends_at is null or uo.ends_at >= current_date)
      -- A relationship that has not started yet is not one that keeps a membership alive. Tenant
      -- keeps its existing semantics, which omit this check, because changing it would alter live
      -- behaviour; the two roles introduced here get the strict reading they were promised.
      and (
        old.occupancy_type = 'tenant'::public.occupancy_type
        or uo.starts_at <= current_date
      )
      and u.condominium_id = old_condominium
      and u.status = 'active'
  ) then
    delete from public.condominium_memberships cm
    where cm.condominium_id = old_condominium
      and cm.user_id = old_user
      and cm.role = affected_role;
  end if;

  return null;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.snapshot_inserted_non_draft_governance_proposal()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
declare
  captured integer := 0;
  captured_at_value timestamptz := now();
begin
  if new.status = 'draft' or new.eligibility_captured_at is not null then
    return new;
  end if;

  if new.voting_basis = 'one_per_owner' then
    insert into public.governance_eligibility_snapshots (
      proposal_id,
      condominium_id,
      voting_basis,
      eligible_user_id,
      unit_id,
      label,
      captured_at
    )
    select distinct on (p.auth_user_id)
      new.id,
      new.condominium_id,
      new.voting_basis,
      p.auth_user_id,
      null,
      coalesce(
        nullif(trim(concat_ws(' ', p.first_name, p.last_name)), ''),
        p.email,
        p.auth_user_id::text
      ),
      captured_at_value
    from public.unit_owners uo
    join public.units u
      on u.id = uo.unit_id
      and u.condominium_id = new.condominium_id
      and u.status = 'active'
    join public.people p
      on p.id = uo.person_id
      and p.condominium_id = new.condominium_id
      and p.auth_user_id is not null
      and p.status = 'active'
    where uo.starts_at <= current_date
      and (uo.ends_at is null or uo.ends_at >= current_date)
    order by p.auth_user_id, u.code;

    select count(distinct eligible_user_id)
    into captured
    from public.governance_eligibility_snapshots
    where proposal_id = new.id;
  else
    insert into public.governance_eligibility_snapshots (
      proposal_id,
      condominium_id,
      voting_basis,
      eligible_user_id,
      unit_id,
      label,
      captured_at
    )
    select distinct on (u.id, p.auth_user_id)
      new.id,
      new.condominium_id,
      new.voting_basis,
      p.auth_user_id,
      u.id,
      u.code,
      captured_at_value
    from public.unit_owners uo
    join public.units u
      on u.id = uo.unit_id
      and u.condominium_id = new.condominium_id
      and u.status = 'active'
    join public.people p
      on p.id = uo.person_id
      and p.condominium_id = new.condominium_id
      and p.auth_user_id is not null
      and p.status = 'active'
    where uo.starts_at <= current_date
      and (uo.ends_at is null or uo.ends_at >= current_date)
    order by u.id, p.auth_user_id;

    select count(distinct unit_id)
    into captured
    from public.governance_eligibility_snapshots
    where proposal_id = new.id;
  end if;

  update public.governance_proposals
  set
    eligibility_count = coalesce(captured, 0),
    eligibility_captured_at = captured_at_value,
    eligibility_snapshot_source = 'migration_backfill'
  where id = new.id;

  return new;
end;
$function$
;

-- 3. Functions added by C3.
drop function public.caller_owns_unit_now(uuid);
drop function public.condominium_local_date(uuid);
drop function public.create_single_home_unit();
drop function public.designate_unit_primary_owner(uuid,uuid,uuid);
drop function public.get_unit_participation_status(uuid);
drop function public.governance_owner_seat_for_caller(uuid);
drop function public.grant_person_capability(uuid,uuid,text,uuid,timestamp with time zone,timestamp with time zone,text);
drop function public.guard_c3_person_relationship();
drop function public.guard_owner_occupant_requires_ownership();
drop function public.guard_person_capability_grant();
drop function public.has_person_capability(uuid,text,uuid);
drop function public.person_holds_capability(uuid,text,uuid);
drop function public.person_unit_basis_is_current(uuid,uuid);
drop function public.provision_building_billing_accounts(uuid,text[]);
drop function public.record_person_link_revocation();
drop function public.revoke_person_capability(uuid,uuid,text);
drop function public.sync_board_membership(uuid,uuid);
drop function public.sync_board_membership_from_person();
drop function public.sync_board_membership_from_relationship();

-- 4. Tables added by C3.
drop table public.person_capability_grants;
drop table public.person_capability_catalog;

-- 5. Indexes, constraints and columns added by C3; previous constraint definitions.
drop index if exists public.condominium_person_relationships_building_idx;
drop index if exists public.governance_votes_represented_unique;
alter table public.condominium_person_relationships drop constraint if exists condominium_person_relationships_building_fkey;
alter table public.condominium_person_relationships drop constraint if exists condominium_person_relationships_building_scope;
alter table public.condominium_person_relationships drop constraint if exists condominium_person_relationships_term_order;
alter table public.unit_owners drop column revoked_at;
alter table public.unit_owners drop column revoked_by;
alter table public.governance_votes drop column represented_user_id;
alter table public.condominium_person_relationships drop column revoked_at;
alter table public.condominium_person_relationships drop column revoked_by;
alter table public.condominium_person_relationships drop column building_id;
alter table public.condominium_person_relationships drop column term_ends_on;
alter table public.unit_occupancies drop column revoked_at;
alter table public.unit_occupancies drop column revoked_by;
alter table public.condominiums drop constraint condominiums_property_topology_counts;
alter table public.condominiums add constraint condominiums_property_topology_counts CHECK (((property_topology = 'unspecified'::condominium_property_topology) OR (property_topology = 'mixed'::condominium_property_topology) OR ((property_topology = 'house_community'::condominium_property_topology) AND (declared_unit_count IS NOT NULL) AND (declared_building_count IS NULL)) OR ((property_topology = 'single_building'::condominium_property_topology) AND (declared_unit_count IS NOT NULL) AND (declared_building_count = 1)) OR ((property_topology = 'multi_building_complex'::condominium_property_topology) AND (declared_building_count IS NOT NULL) AND (declared_building_count >= 2))));

-- 6. Forget the C3 migrations so they can be re-applied.
delete from supabase_migrations.schema_migrations
where version in ('20261209120000', '20261209120100', '20261209120200', '20261209120300', '20261209120400');

commit;
