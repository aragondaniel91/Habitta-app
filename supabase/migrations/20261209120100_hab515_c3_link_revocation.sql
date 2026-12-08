-- Epic #515 Release C3, D1 and P23: closing a person link revokes the access it gave at once.
--
-- Founder decision D1 (2026-12-08): closing a link revokes it immediately and records the date and
-- time; permissions that come from the person's other current links are kept.
--
-- Until now `ends_at` (a date, inclusive) was the only end of an ownership, occupancy or community
-- relationship, so a link closed today kept working until the end of the day. A link closed on or
-- before the condominium's local today now records `revoked_at` (and who closed it), and every
-- access predicate that reads "the link is current" also requires `revoked_at is null`. A link
-- closed with a future date is a scheduled end and keeps the inclusive-date meaning.
--
-- `revoked_at` is derived by a trigger and can never be set, changed or cleared by a client.
-- Authorization keeps being evaluated when access is checked, never by a scheduled cleanup.
--
-- Not changed on purpose (financial rules and records, not access):
--   is_unit_financial_beneficiary (C2 self-benefit block: a link closed today still blocks the
--   approval, the stricter reading), get_receivables_portfolio_people, create_payment_agreement and
--   the installment-plan obligor selection.

alter table public.unit_owners
  add column revoked_at timestamptz,
  add column revoked_by uuid;
alter table public.unit_occupancies
  add column revoked_at timestamptz,
  add column revoked_by uuid;
alter table public.condominium_person_relationships
  add column revoked_at timestamptz,
  add column revoked_by uuid;

comment on column public.unit_owners.revoked_at is
  'When the ownership was closed with an end date on or before the local today: access ends at this instant (D1).';
comment on column public.unit_occupancies.revoked_at is
  'When the occupancy was closed with an end date on or before the local today: access ends at this instant (D1).';
comment on column public.condominium_person_relationships.revoked_at is
  'When the relationship was closed with an end date on or before the local today: access ends at this instant (D1).';

-- The condominium's own calendar day, so "closed today" means today where the building is.
create or replace function public.condominium_local_date(target uuid)
returns date
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  zone text;
begin
  select c.timezone into zone from public.condominiums c where c.id = target;
  if zone is null then
    return current_date;
  end if;
  return (now() at time zone zone)::date;
exception
  when invalid_parameter_value then
    return current_date;
end;
$$;

revoke all on function public.condominium_local_date(uuid) from public, anon, authenticated;

create or replace function public.record_person_link_revocation()
returns trigger
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  link_condominium uuid;
begin
  if tg_op = 'UPDATE' and old.revoked_at is not null then
    new.revoked_at := old.revoked_at;
    new.revoked_by := old.revoked_by;
    return new;
  end if;

  -- Only closing an existing link revokes it. A link recorded with a period that ends today is a
  -- period, not a closure, and keeps the inclusive-date meaning.
  if tg_op = 'INSERT' or new.ends_at is null then
    new.revoked_at := null;
    new.revoked_by := null;
    return new;
  end if;

  if tg_table_name = 'condominium_person_relationships' then
    link_condominium := new.condominium_id;
  else
    select u.condominium_id into link_condominium from public.units u where u.id = new.unit_id;
  end if;

  if new.ends_at <= greatest(current_date, public.condominium_local_date(link_condominium)) then
    new.revoked_at := now();
    new.revoked_by := auth.uid();
  else
    new.revoked_at := null;
    new.revoked_by := null;
  end if;
  return new;
end;
$$;

revoke all on function public.record_person_link_revocation() from public, anon, authenticated;

-- Named to run after the existing history guards (BEFORE triggers fire in name order), so the
-- value a client sends is always replaced by the derived one.
create trigger zz_person_link_revocation
before insert or update on public.unit_owners
for each row execute function public.record_person_link_revocation();
create trigger zz_person_link_revocation
before insert or update on public.unit_occupancies
for each row execute function public.record_person_link_revocation();
create trigger zz_person_link_revocation
before insert or update on public.condominium_person_relationships
for each row execute function public.record_person_link_revocation();

-- Access predicates: "(x.ends_at is null or x.ends_at >= current_date)" over a person link now also
-- requires "x.revoked_at is null". Bodies are otherwise identical to the definitions they replace
-- (generated from the live pre-C3 definitions; release-c3-rollback.sql restores those).
-- accept_invitation(text): uo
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
        and ((uo.ends_at is null or uo.ends_at >= current_date) and uo.revoked_at is null)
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

-- assert_resident_invitation_assignment(): uo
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
        and ((uo.ends_at is null or uo.ends_at >= current_date) and uo.revoked_at is null)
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

-- can_read_financial_unit(uuid): o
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
        and ((o.ends_at is null or o.ends_at >= current_date) and o.revoked_at is null)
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
        and ((o.ends_at is null or o.ends_at >= current_date) and o.revoked_at is null)
    )
  from public.units u
  where u.id = target
    and u.status = 'active';
$function$
;

-- can_submit_payment(uuid): o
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
            and ((o.ends_at is null or o.ends_at >= current_date) and o.revoked_at is null)
            and p.status = 'active'
            and p.auth_user_id = auth.uid()
        )
        or exists (
          select 1
          from public.unit_occupancies o
          join public.people p on p.id = o.person_id
          where o.unit_id = target_unit
            and o.starts_at <= current_date
            and ((o.ends_at is null or o.ends_at >= current_date) and o.revoked_at is null)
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

-- can_read_payment_methods(uuid): o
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
        and ((o.ends_at is null or o.ends_at >= current_date) and o.revoked_at is null)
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
        and ((o.ends_at is null or o.ends_at >= current_date) and o.revoked_at is null)
    );
$function$
;

-- create_payment_draft(uuid,uuid,uuid,uuid,date,numeric,text,text,text,text,text): o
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
            and o.starts_at<=current_date and ((o.ends_at is null or o.ends_at>=current_date) and o.revoked_at is null))
          or exists(select 1 from public.unit_occupancies o where o.unit_id=target_unit and o.person_id=p.id
            and o.starts_at<=current_date and ((o.ends_at is null or o.ends_at>=current_date) and o.revoked_at is null))
        )
    ) then raise exception 'invalid represented person'; end if;
  else
    select p.id into own_person from public.people p
      where p.condominium_id=target and p.auth_user_id=auth.uid() and p.status='active'
        and (
          exists(select 1 from public.unit_owners o where o.unit_id=target_unit and o.person_id=p.id
            and o.starts_at<=current_date and ((o.ends_at is null or o.ends_at>=current_date) and o.revoked_at is null))
          or exists(select 1 from public.unit_occupancies o where o.unit_id=target_unit and o.person_id=p.id
            and o.occupancy_type in ('owner_occupant','tenant','authorized_occupant')
            and o.starts_at<=current_date and ((o.ends_at is null or o.ends_at>=current_date) and o.revoked_at is null))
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

-- can_read_late_fee_settings(uuid): uo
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
                and ((uo.ends_at is null or uo.ends_at >= current_date) and uo.revoked_at is null)
            )
          )
        )
    );
$function$
;

-- is_active_tenant_for_unit(uuid,uuid): uo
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
      and ((uo.ends_at is null or uo.ends_at >= current_date) and uo.revoked_at is null)
      and u.condominium_id = target_condominium
      and u.status = 'active'
  );
$function$
;

-- has_active_tenant_occupancy(uuid): uo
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
      and ((uo.ends_at is null or uo.ends_at >= current_date) and uo.revoked_at is null)
      and u.condominium_id = target_condominium
      and u.status = 'active'
  );
$function$
;

-- can_read_unit(uuid): owner_link, uo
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
            and ((owner_link.ends_at is null or owner_link.ends_at >= current_date) and owner_link.revoked_at is null)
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
            and ((uo.ends_at is null or uo.ends_at >= current_date) and uo.revoked_at is null)
            and p.condominium_id = u.condominium_id
            and p.status = 'active'
            and p.auth_user_id = auth.uid()
        )
      )
  );
$function$
;

-- revoke_stale_tenant_membership_after_occupancy(): new, uo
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
     and ((new.ends_at is null or new.ends_at >= current_date) and new.revoked_at is null)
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
      and ((uo.ends_at is null or uo.ends_at >= current_date) and uo.revoked_at is null)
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

-- has_active_resident_relation(uuid,occupancy_type): uo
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
      and ((uo.ends_at is null or uo.ends_at >= current_date) and uo.revoked_at is null)
  );
$function$
;

-- can_propose_payment_agreement(uuid): o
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
                and o.starts_at <= current_date and ((o.ends_at is null or o.ends_at >= current_date) and o.revoked_at is null))
      or exists (select 1 from public.unit_occupancies o join public.people p on p.id=o.person_id
                 where o.unit_id=u.id and o.occupancy_type='tenant' and p.auth_user_id=auth.uid()
                   and p.status='active' and o.starts_at <= current_date and ((o.ends_at is null or o.ends_at >= current_date) and o.revoked_at is null))
    )
  );
$function$
;

-- has_active_owner_relationship(uuid): o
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
      and ((o.ends_at is null or o.ends_at >= current_date) and o.revoked_at is null)
  );
$function$
;

-- is_current_announcement_recipient(uuid,uuid): o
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
                  and ((o.ends_at is null or o.ends_at >= current_date) and o.revoked_at is null)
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
                  and ((o.ends_at is null or o.ends_at >= current_date) and o.revoked_at is null)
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

-- finalize_announcement_publication(uuid,uuid): owner_link, occupancy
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
            and ((owner_link.ends_at is null or owner_link.ends_at >= current_date) and owner_link.revoked_at is null)
        )
        when 'tenants' then exists (
          select 1
          from public.unit_occupancies occupancy
          join public.units u on u.id = occupancy.unit_id
          where occupancy.person_id = p.id
            and u.condominium_id = published_announcement.condominium_id
            and occupancy.occupancy_type in ('tenant', 'family_member', 'authorized_occupant')
            and occupancy.starts_at <= current_date
            and ((occupancy.ends_at is null or occupancy.ends_at >= current_date) and occupancy.revoked_at is null)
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
                  and ((owner_link.ends_at is null or owner_link.ends_at >= current_date) and owner_link.revoked_at is null)
              )
              or exists (
                select 1 from public.unit_occupancies occupancy
                where occupancy.unit_id = u.id
                  and occupancy.person_id = p.id
                  and occupancy.starts_at <= current_date
                  and ((occupancy.ends_at is null or occupancy.ends_at >= current_date) and occupancy.revoked_at is null)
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
                  and ((owner_link.ends_at is null or owner_link.ends_at >= current_date) and owner_link.revoked_at is null)
              )
              or exists (
                select 1 from public.unit_occupancies occupancy
                where occupancy.unit_id = u.id
                  and occupancy.person_id = p.id
                  and occupancy.starts_at <= current_date
                  and ((occupancy.ends_at is null or occupancy.ends_at >= current_date) and occupancy.revoked_at is null)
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

-- can_request_unit_credit_application(uuid): o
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
      and ((o.ends_at is null or o.ends_at >= current_date) and o.revoked_at is null)
  ) or exists (
    select 1 from public.unit_occupancies o
    join public.people p on p.id = o.person_id
    where o.unit_id = target_unit
      and p.auth_user_id = auth.uid()
      and p.status = 'active'
      and o.occupancy_type = 'owner_occupant'
      and o.starts_at <= current_date
      and ((o.ends_at is null or o.ends_at >= current_date) and o.revoked_at is null)
  );
$function$
;

-- get_governance_eligibility(uuid,uuid): uo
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
        and ((uo.ends_at is null or uo.ends_at >= current_date) and uo.revoked_at is null)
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

-- get_governance_results(uuid,uuid): uo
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
      and ((uo.ends_at is null or uo.ends_at >= current_date) and uo.revoked_at is null)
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
      and ((uo.ends_at is null or uo.ends_at >= current_date) and uo.revoked_at is null)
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

-- snapshot_inserted_non_draft_governance_proposal(): uo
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
      and ((uo.ends_at is null or uo.ends_at >= current_date) and uo.revoked_at is null)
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
      and ((uo.ends_at is null or uo.ends_at >= current_date) and uo.revoked_at is null)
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

-- capture_assembly_eligibility(uuid,uuid): uo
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
          and ((uo.ends_at is null or uo.ends_at >= current_date) and uo.revoked_at is null)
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
      and ((uo.ends_at is null or uo.ends_at >= current_date) and uo.revoked_at is null)
    order by p.id;
  end if;

  select count(*)::integer into captured
  from public.assembly_eligibility_snapshots
  where assembly_id = target_assembly_id;

  return captured;
end;
$function$
;
