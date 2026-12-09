-- Epic #515 Release C3, P22 and D4: a closed catalog of additional capabilities, granted per
-- person, period and scope.
--
-- Founder decision D4 (2026-12-08): roles stay fixed; additional capabilities come from a closed
-- catalog, per person, period and scope, validated on the server, with no privilege escalation
-- and with independent financial approval preserved.
--
--   * The catalog is data written only by migrations. No capability approves, reviews, reverses or
--     records anything financial, nor manages people, team access, structure or capabilities.
--     Approving payments and credit applications stays with the HAB-629 / C2 rules, unchanged.
--   * Only those who administer the condominium (condominium_admin or the organization owner)
--     grant or revoke. Nobody grants to themselves. Holders cannot pass a capability on.
--   * A unit capability needs a current link of the holder to that unit (ownership or occupancy),
--     or, in a single home, a current household-responsible relationship (D6). When that link
--     closes the capability stops at once, without touching the grant (D1).
--   * Grants are append-only: revoking records who and when, and ends access at that instant.
--   * Every check is evaluated when access is requested; nothing depends on a scheduler.

create table public.person_capability_catalog (
  code text primary key,
  scope_kind text not null check (scope_kind in ('unit', 'condominium')),
  label text not null,
  description text not null,
  sort_order integer not null,
  constraint person_capability_catalog_code_shape check (code ~ '^[a-z]+[.][a-z_]+$')
);

insert into public.person_capability_catalog (code, scope_kind, label, description, sort_order) values
  ('unit.finance_read', 'unit', 'Consultar la cuenta de la unidad',
   'Ver estado de cuenta, cargos, pagos y saldo a favor de la unidad indicada.', 10),
  ('unit.payments_submit', 'unit', 'Registrar pagos de la unidad',
   'Preparar y enviar pagos de la unidad indicada. No aprueba pagos: la aprobación sigue siendo independiente.', 20),
  ('community.announcements_manage', 'condominium', 'Preparar anuncios',
   'Redactar y gestionar anuncios de la comunidad, sujetos a la revisión que el condominio tenga configurada.', 30),
  ('community.requests_manage', 'condominium', 'Atender solicitudes',
   'Gestionar las solicitudes de servicio de la comunidad.', 40),
  ('board.reports_read', 'condominium', 'Consultar reportes agregados',
   'Ver los totales financieros agregados del condominio, sin detalle por unidad ni por persona.', 50);

alter table public.person_capability_catalog enable row level security;
revoke all on table public.person_capability_catalog from public, anon, authenticated;
grant select on table public.person_capability_catalog to authenticated;
create policy person_capability_catalog_read on public.person_capability_catalog
  for select to authenticated using (true);

create table public.person_capability_grants (
  id uuid primary key default gen_random_uuid(),
  condominium_id uuid not null references public.condominiums(id) on delete cascade,
  person_id uuid not null,
  capability_code text not null references public.person_capability_catalog(code),
  unit_id uuid,
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  note text,
  granted_by uuid not null,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by uuid,
  revocation_reason text,
  constraint person_capability_grants_person_fkey
    foreign key (person_id, condominium_id) references public.people(id, condominium_id),
  constraint person_capability_grants_unit_fkey
    foreign key (unit_id, condominium_id) references public.units(id, condominium_id),
  constraint person_capability_grants_period check (ends_at is null or ends_at > starts_at),
  constraint person_capability_grants_note_length check (note is null or char_length(note) <= 300),
  constraint person_capability_grants_reason_length
    check (revocation_reason is null or char_length(revocation_reason) <= 300),
  constraint person_capability_grants_revocation_pair
    check ((revoked_at is null) = (revoked_by is null)),
  -- One effective grant of a capability per person and scope at any instant.
  constraint person_capability_grants_no_overlap exclude using gist (
    person_id with =,
    capability_code with =,
    (coalesce(unit_id, condominium_id)) with =,
    tstzrange(
      starts_at,
      case
        when revoked_at is not null
          then greatest(starts_at, least(revoked_at, coalesce(ends_at, 'infinity'::timestamptz)))
        else ends_at
      end,
      '[)'
    ) with &&
  )
);

create index person_capability_grants_person_idx
  on public.person_capability_grants (condominium_id, person_id, capability_code);
create index person_capability_grants_unit_idx
  on public.person_capability_grants (unit_id) where unit_id is not null;

comment on table public.person_capability_grants is
  'Additional capabilities from person_capability_catalog, per person, period and scope (Epic #515 C3, D4). Append-only; revocation ends access at once.';

-- Scope must match the catalog: unit capabilities name a unit, condominium ones do not.
create or replace function public.guard_person_capability_grant()
returns trigger
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  catalog_scope text;
begin
  if tg_op = 'DELETE' then
    if public.is_condominium_purge_authorized(old.condominium_id) then
      return old;
    end if;
    raise exception using errcode = '42501', message = 'capability grants cannot be deleted';
  end if;
  if tg_op = 'UPDATE' then
    if (new.id, new.condominium_id, new.person_id, new.capability_code, new.unit_id, new.starts_at,
        new.ends_at, new.note, new.granted_by, new.created_at)
      is distinct from
       (old.id, old.condominium_id, old.person_id, old.capability_code, old.unit_id, old.starts_at,
        old.ends_at, old.note, old.granted_by, old.created_at)
      or old.revoked_at is not null then
      raise exception using errcode = '42501', message = 'capability grants are append-only';
    end if;
    return new;
  end if;
  select c.scope_kind into catalog_scope
  from public.person_capability_catalog c where c.code = new.capability_code;
  if (catalog_scope = 'unit') <> (new.unit_id is not null) then
    raise exception using errcode = '23514', message = 'capability_scope_mismatch';
  end if;
  return new;
end;
$$;

revoke all on function public.guard_person_capability_grant() from public, anon, authenticated;

create trigger person_capability_grants_guard
before insert or update or delete on public.person_capability_grants
for each row execute function public.guard_person_capability_grant();

-- The link that makes a unit capability meaningful is still current (ownership, occupancy or, in a
-- single home, a household-responsible relationship).
create or replace function public.person_unit_basis_is_current(target_person uuid, target_unit uuid)
returns boolean
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select exists (
      select 1 from public.unit_owners o
      where o.person_id = target_person and o.unit_id = target_unit
        and o.starts_at <= current_date
        and (o.ends_at is null or o.ends_at >= current_date)
        and o.revoked_at is null
    )
    or exists (
      select 1 from public.unit_occupancies o
      where o.person_id = target_person and o.unit_id = target_unit
        and o.starts_at <= current_date
        and (o.ends_at is null or o.ends_at >= current_date)
        and o.revoked_at is null
    )
    or exists (
      select 1
      from public.condominium_person_relationships r
      join public.units u on u.id = target_unit and u.condominium_id = r.condominium_id
      join public.condominiums c on c.id = r.condominium_id and c.property_topology = 'single_home'
      where r.person_id = target_person
        and r.relationship_type = 'household_responsible'
        and r.starts_at <= current_date
        and (r.ends_at is null or r.ends_at >= current_date)
        and r.revoked_at is null
    );
$$;

revoke all on function public.person_unit_basis_is_current(uuid, uuid) from public, anon, authenticated;

-- Whether a given person currently holds a capability (used inside other definer functions).
create or replace function public.person_holds_capability(
  target_person uuid,
  capability text,
  target_unit uuid default null
)
returns boolean
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select exists (
    select 1
    from public.person_capability_grants g
    join public.people p on p.id = g.person_id and p.condominium_id = g.condominium_id
    where g.person_id = target_person
      and g.capability_code = capability
      and p.status = 'active'
      and g.revoked_at is null
      and g.starts_at <= now()
      and (g.ends_at is null or g.ends_at > now())
      and (
        (g.unit_id is null and target_unit is null)
        or (
          g.unit_id = target_unit
          and public.person_unit_basis_is_current(g.person_id, g.unit_id)
        )
      )
  );
$$;

revoke all on function public.person_holds_capability(uuid, text, uuid) from public, anon, authenticated;

-- Whether the caller holds a capability in a condominium (and unit, for unit capabilities).
create or replace function public.has_person_capability(
  target uuid,
  capability text,
  target_unit uuid default null
)
returns boolean
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select auth.uid() is not null and exists (
    select 1
    from public.people p
    where p.condominium_id = target
      and p.auth_user_id = auth.uid()
      and public.person_holds_capability(p.id, capability, target_unit)
  );
$$;

revoke all on function public.has_person_capability(uuid, text, uuid) from public, anon;
grant execute on function public.has_person_capability(uuid, text, uuid) to authenticated;

alter table public.person_capability_grants enable row level security;
revoke all on table public.person_capability_grants from public, anon, authenticated;
grant select on table public.person_capability_grants to authenticated;
create policy person_capability_grants_read on public.person_capability_grants
  for select to authenticated
  using (
    public.can_read_people(condominium_id)
    or exists (
      select 1 from public.people p
      where p.id = person_capability_grants.person_id
        and p.condominium_id = person_capability_grants.condominium_id
        and p.auth_user_id = auth.uid()
    )
  );

create or replace function public.grant_person_capability(
  target uuid,
  target_person uuid,
  capability text,
  target_unit uuid default null,
  starts_on timestamptz default null,
  ends_on timestamptz default null,
  grant_note text default null
)
returns public.person_capability_grants
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  catalog_row public.person_capability_catalog;
  grantee public.people;
  effective_start timestamptz := greatest(coalesce(starts_on, now()), now());
  created public.person_capability_grants;
begin
  if auth.uid() is null or not public.can_manage_condominium_structure(target) then
    raise exception using errcode = '42501', message = 'capability_grant_requires_administrator';
  end if;
  select c.* into catalog_row from public.person_capability_catalog c where c.code = capability;
  if catalog_row.code is null then
    raise exception using errcode = '22023', message = 'unknown_capability';
  end if;
  select p.* into grantee from public.people p
  where p.id = target_person and p.condominium_id = target and p.status = 'active';
  if grantee.id is null then
    raise exception using errcode = '23514', message = 'person_not_eligible';
  end if;
  if grantee.auth_user_id is not distinct from auth.uid() then
    raise exception using errcode = '42501', message = 'capability_self_grant_forbidden';
  end if;
  if catalog_row.scope_kind = 'unit' then
    if target_unit is null or not exists (
      select 1 from public.units u where u.id = target_unit and u.condominium_id = target and u.status = 'active'
    ) then
      raise exception using errcode = '23514', message = 'capability_requires_unit';
    end if;
    if not public.person_unit_basis_is_current(target_person, target_unit) then
      raise exception using errcode = '23514', message = 'capability_requires_current_link';
    end if;
  elsif target_unit is not null then
    raise exception using errcode = '23514', message = 'capability_scope_mismatch';
  end if;
  if ends_on is not null and ends_on <= effective_start then
    raise exception using errcode = '22023', message = 'capability_period_invalid';
  end if;
  begin
    insert into public.person_capability_grants (
      condominium_id, person_id, capability_code, unit_id, starts_at, ends_at, note, granted_by
    ) values (
      target, target_person, capability, target_unit, effective_start, ends_on,
      nullif(btrim(coalesce(grant_note, '')), ''), auth.uid()
    )
    returning * into created;
  exception
    when exclusion_violation then
      raise exception using errcode = '23505', message = 'capability_already_granted';
  end;
  return created;
end;
$$;

revoke all on function public.grant_person_capability(uuid, uuid, text, uuid, timestamptz, timestamptz, text) from public, anon;
grant execute on function public.grant_person_capability(uuid, uuid, text, uuid, timestamptz, timestamptz, text) to authenticated;

create or replace function public.revoke_person_capability(
  target uuid,
  target_grant uuid,
  reason text default null
)
returns public.person_capability_grants
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  current_grant public.person_capability_grants;
begin
  if auth.uid() is null or not public.can_manage_condominium_structure(target) then
    raise exception using errcode = '42501', message = 'capability_grant_requires_administrator';
  end if;
  select g.* into current_grant from public.person_capability_grants g
  where g.id = target_grant and g.condominium_id = target
  for update;
  if current_grant.id is null then
    raise exception using errcode = 'P0002', message = 'capability_grant_not_found';
  end if;
  if current_grant.revoked_at is not null then
    return current_grant;
  end if;
  update public.person_capability_grants
  set revoked_at = now(),
      revoked_by = auth.uid(),
      revocation_reason = nullif(btrim(coalesce(reason, '')), '')
  where id = current_grant.id
  returning * into current_grant;
  return current_grant;
end;
$$;

revoke all on function public.revoke_person_capability(uuid, uuid, text) from public, anon;
grant execute on function public.revoke_person_capability(uuid, uuid, text) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Where each capability is honoured. Every other condition of these functions is unchanged.
-- ---------------------------------------------------------------------------------------------
create or replace function public.can_manage_announcements(target uuid)
returns boolean
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select public.is_organization_owner_for_condominium(target)
    or exists (
      select 1
      from public.condominium_memberships cm
      where cm.condominium_id = target
        and cm.user_id = auth.uid()
        and cm.role in ('condominium_admin', 'assistant')
    )
    or public.has_person_capability(target, 'community.announcements_manage');
$$;

create or replace function public.can_manage_service_requests(target uuid)
returns boolean
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select public.is_organization_owner_for_condominium(target)
    or exists (
      select 1
      from public.condominium_memberships cm
      where cm.condominium_id = target
        and cm.user_id = auth.uid()
        and cm.role in ('condominium_admin', 'assistant')
    )
    or public.has_person_capability(target, 'community.requests_manage');
$$;

create or replace function public.can_read_board_aggregates(target uuid)
returns boolean
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select public.can_read_receivables(target)
    or public.is_organization_owner_for_condominium(target)
    or exists (
      select 1 from public.condominium_memberships
      where condominium_id = target and user_id = auth.uid() and role = 'board_member'
    )
    or public.has_person_capability(target, 'board.reports_read');
$$;

-- Unit capabilities (generated from the definitions left by the revocation migration).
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
    or public.has_person_capability(u.condominium_id, 'unit.finance_read', u.id)
  from public.units u
  where u.id = target
    and u.status = 'active';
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
    or public.has_person_capability(u.condominium_id, 'unit.payments_submit', u.id)
  from public.units u
  where u.id = target_unit
    and u.status = 'active';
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
          or public.person_holds_capability(p.id, 'unit.payments_submit', target_unit)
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
