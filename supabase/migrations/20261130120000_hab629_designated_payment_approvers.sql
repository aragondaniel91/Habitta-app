-- HAB-629 founder decision (30-nov-2026): who may approve a payment that an administrator
-- registered.
--
--   1. Sole administrator, no payment_reviewer           -> may approve their own registration.
--   2. Administrator with a payment_reviewer             -> the author cannot self-approve.
--   3. Several administrators, no payment_reviewer       -> another administrator authorized by
--                                                           the principal administrator approves.
--   4. Several administrators with a payment_reviewer    -> same as 2.
--   5. Reviewers of other condominiums never take part.
--
-- Rules 1, 2, 4 and 5 are exactly the HAB-455 behaviour and are not changed: while a distinct
-- payment_reviewer exists only the author is blocked. This migration adds rule 3.
--
-- Interpretation confirmed by the founder for rule 3:
--   * The principal administrator is the existing organization_owner role.
--   * "Administrators" of a condominium are the users who can manage it: its condominium_admin
--     members plus the owners of its organization (the same set can_manage_condominium_structure
--     authorizes). The usual onboarding makes the owner a condominium_admin too, so that person
--     counts once.
--   * The rule applies only to payments registered by an administrator; resident payments keep
--     their current approval path.
--   * Authorized approvers are the principal (organization owner) and the condominium_admin
--     members the principal designated, always excluding the author.
--
-- No parallel permission system: the designation is an attribute of the existing
-- condominium_memberships row, it is managed only by the organization owner, it is audited in the
-- existing condominium_team_access_events table, and it disappears with the membership (suspend
-- and remove delete that row) or when the member stops being a condominium_admin.

alter table public.condominium_memberships
  add column if not exists payment_approval_designated_at timestamptz,
  add column if not exists payment_approval_designated_by uuid references auth.users(id);

alter table public.condominium_memberships
  drop constraint if exists condominium_memberships_payment_approval_designation_check;
alter table public.condominium_memberships
  add constraint condominium_memberships_payment_approval_designation_check check (
    (payment_approval_designated_at is null and payment_approval_designated_by is null)
    or (
      payment_approval_designated_at is not null
      and payment_approval_designated_by is not null
      and role = 'condominium_admin'::public.condominium_role
    )
  );

alter table public.condominium_team_access_events
  drop constraint if exists condominium_team_access_events_event_type_check;
alter table public.condominium_team_access_events
  add constraint condominium_team_access_events_event_type_check check (
    event_type in (
      'role_changed', 'suspended', 'reactivated', 'removed',
      'payment_approver_designated', 'payment_approver_revoked'
    )
  );

-- A role change away from condominium_admin (manage_condominium_team_member 'change_role')
-- revokes the designation instead of failing the check constraint, and leaves an audit event.
create or replace function public.clear_payment_approval_designation_on_role_change()
returns trigger
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
begin
  if old.payment_approval_designated_at is not null
     and new.role is distinct from 'condominium_admin'::public.condominium_role then
    new.payment_approval_designated_at := null;
    new.payment_approval_designated_by := null;
    insert into public.condominium_team_access_events
      (condominium_id, user_id, event_type, from_role, to_role, actor_user_id)
    values
      (new.condominium_id, new.user_id, 'payment_approver_revoked', old.role, new.role, auth.uid());
  end if;
  return new;
end;
$$;

drop trigger if exists condominium_memberships_clear_payment_approval_designation
  on public.condominium_memberships;
create trigger condominium_memberships_clear_payment_approval_designation
before update of role on public.condominium_memberships
for each row
execute function public.clear_payment_approval_designation_on_role_change();

-- Is the user an administrator of the condominium (condominium_admin or organization owner)?
create or replace function public.is_condominium_administrator(target uuid, target_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select target_user is not null and (
    exists (
      select 1 from public.condominium_memberships cm
      where cm.condominium_id = target
        and cm.user_id = target_user
        and cm.role = 'condominium_admin'::public.condominium_role
    )
    or exists (
      select 1
      from public.condominiums c
      join public.organization_memberships om on om.organization_id = c.organization_id
      where c.id = target
        and om.user_id = target_user
        and om.role = 'organization_owner'::public.organization_role
    )
  );
$$;

create or replace function public.count_condominium_administrators(target uuid)
returns bigint
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select count(distinct administrators.user_id)
  from (
    select cm.user_id
    from public.condominium_memberships cm
    where cm.condominium_id = target
      and cm.role = 'condominium_admin'::public.condominium_role
    union
    select om.user_id
    from public.condominiums c
    join public.organization_memberships om on om.organization_id = c.organization_id
    where c.id = target
      and om.role = 'organization_owner'::public.organization_role
  ) administrators;
$$;

-- Authorized approver under rule 3: the principal, or a designated condominium_admin.
create or replace function public.is_authorized_payment_approver(target uuid, target_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select target_user is not null and (
    exists (
      select 1
      from public.condominiums c
      join public.organization_memberships om on om.organization_id = c.organization_id
      where c.id = target
        and om.user_id = target_user
        and om.role = 'organization_owner'::public.organization_role
    )
    or exists (
      select 1 from public.condominium_memberships cm
      where cm.condominium_id = target
        and cm.user_id = target_user
        and cm.role = 'condominium_admin'::public.condominium_role
        and cm.payment_approval_designated_at is not null
    )
  );
$$;

-- Single source of truth for the founder's rules. Returns null when the approver may approve, or
-- the domain reason that blocks the approval. Only the condominium's own memberships count
-- (rule 5).
create or replace function public.payment_approval_block_reason(
  target uuid,
  submitter uuid,
  approver uuid
)
returns text
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  has_reviewer boolean;
begin
  select exists (
    select 1 from public.condominium_memberships cm
    where cm.condominium_id = target
      and cm.role = 'payment_reviewer'::public.condominium_role
  ) into has_reviewer;

  -- Rules 2 and 4 (HAB-455, unchanged): with a distinct payment_reviewer the author is blocked.
  if approver = submitter and exists (
    select 1 from public.condominium_memberships cm
    where cm.condominium_id = target
      and cm.role = 'payment_reviewer'::public.condominium_role
      and cm.user_id <> approver
  ) then
    return 'independent payment approval required';
  end if;

  -- Rule 3: several administrators and no payment_reviewer, for an administrator's registration.
  if not has_reviewer
     and public.is_condominium_administrator(target, submitter)
     and public.count_condominium_administrators(target) >= 2
     and (approver = submitter or not public.is_authorized_payment_approver(target, approver)) then
    return 'designated payment approver required';
  end if;

  return null;
end;
$$;

revoke all on function
  public.clear_payment_approval_designation_on_role_change(),
  public.is_condominium_administrator(uuid, uuid),
  public.count_condominium_administrators(uuid),
  public.is_authorized_payment_approver(uuid, uuid),
  public.payment_approval_block_reason(uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function
  public.is_condominium_administrator(uuid, uuid),
  public.count_condominium_administrators(uuid),
  public.is_authorized_payment_approver(uuid, uuid),
  public.payment_approval_block_reason(uuid, uuid, uuid)
  to service_role;

-- The database guard: same trigger and name as HAB-455, now driven by the shared rules.
create or replace function public.enforce_independent_payment_approval()
returns trigger
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  reason text;
begin
  if old.status is distinct from 'approved'::public.payment_status
     and new.status = 'approved'::public.payment_status
     and new.approved_by is not null then
    reason := public.payment_approval_block_reason(
      old.condominium_id, old.submitted_by_user_id, new.approved_by
    );
    if reason is not null then
      raise exception using errcode = '42501', message = reason;
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.enforce_independent_payment_approval()
  from public, anon, authenticated, service_role;

-- The caller's requirement for a payment: null when they may approve it now, otherwise the
-- domain reason. Advisory for the review UI; the trigger stays the authorization boundary.
create or replace function public.payment_approval_requirement(
  target uuid,
  target_payment uuid
)
returns text
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  payment public.payments;
begin
  if auth.uid() is null or not public.can_review_payments(target) then
    return 'approval denied';
  end if;

  select * into payment
  from public.payments
  where id = target_payment
    and condominium_id = target;

  if payment.id is null or payment.status not in ('submitted', 'under_review') then
    return 'invalid payment status';
  end if;

  return public.payment_approval_block_reason(target, payment.submitted_by_user_id, auth.uid());
end;
$$;

create or replace function public.can_approve_payment(
  target uuid,
  target_payment uuid
) returns boolean
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select public.payment_approval_requirement(target, target_payment) is null;
$$;

revoke all on function
  public.payment_approval_requirement(uuid, uuid),
  public.can_approve_payment(uuid, uuid)
  from public, anon;
grant execute on function
  public.payment_approval_requirement(uuid, uuid),
  public.can_approve_payment(uuid, uuid)
  to authenticated, service_role;

-- The principal designates or revokes a condominium_admin as authorized payment approver.
create or replace function public.set_payment_approval_designation(
  target_condominium_id uuid,
  target_user_id uuid,
  designated boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  membership public.condominium_memberships;
begin
  if auth.uid() is null or not public.is_organization_owner_for_condominium(target_condominium_id) then
    raise exception using errcode = '42501', message = 'organization owner required';
  end if;
  if designated is null then
    raise exception 'invalid designation';
  end if;

  select * into membership
  from public.condominium_memberships cm
  where cm.condominium_id = target_condominium_id
    and cm.user_id = target_user_id
    and cm.role = 'condominium_admin'::public.condominium_role
  for update;

  if membership.id is null then
    raise exception 'condominium administrator membership required';
  end if;

  if (membership.payment_approval_designated_at is not null) = designated then
    return jsonb_build_object(
      'user_id', target_user_id, 'payment_approval_designated', designated, 'changed', false
    );
  end if;

  update public.condominium_memberships
  set payment_approval_designated_at = case when designated then now() end,
      payment_approval_designated_by = case when designated then auth.uid() end,
      updated_at = now()
  where id = membership.id;

  insert into public.condominium_team_access_events
    (condominium_id, user_id, event_type, from_role, to_role, actor_user_id)
  values (
    target_condominium_id,
    target_user_id,
    case when designated then 'payment_approver_designated' else 'payment_approver_revoked' end,
    membership.role,
    membership.role,
    auth.uid()
  );

  return jsonb_build_object(
    'user_id', target_user_id, 'payment_approval_designated', designated, 'changed', true
  );
end;
$$;

revoke all on function public.set_payment_approval_designation(uuid, uuid, boolean)
  from public, anon;
grant execute on function public.set_payment_approval_designation(uuid, uuid, boolean)
  to authenticated, service_role;

-- Which rule applies to the condominium right now, for the Team and payment review screens.
create or replace function public.get_payment_approval_policy(target_condominium_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  administrator_count bigint;
  reviewer_count bigint;
  designated_count bigint;
begin
  if auth.uid() is null
     or not (
       public.can_manage_condominium_structure(target_condominium_id)
       or public.can_review_payments(target_condominium_id)
     ) then
    raise exception using errcode = '42501', message = 'condominium administrator required';
  end if;

  administrator_count := public.count_condominium_administrators(target_condominium_id);
  select count(*) into reviewer_count
  from public.condominium_memberships cm
  where cm.condominium_id = target_condominium_id
    and cm.role = 'payment_reviewer'::public.condominium_role;
  select count(*) into designated_count
  from public.condominium_memberships cm
  where cm.condominium_id = target_condominium_id
    and cm.role = 'condominium_admin'::public.condominium_role
    and cm.payment_approval_designated_at is not null;

  return jsonb_build_object(
    'mode',
    case
      when reviewer_count > 0 then 'independent_reviewer'
      when administrator_count >= 2 then 'designated_administrators'
      else 'sole_administrator'
    end,
    'administrator_count', administrator_count,
    'reviewer_count', reviewer_count,
    'designated_count', designated_count,
    'can_designate', public.is_organization_owner_for_condominium(target_condominium_id)
  );
end;
$$;

revoke all on function public.get_payment_approval_policy(uuid) from public, anon;
grant execute on function public.get_payment_approval_policy(uuid) to authenticated, service_role;

-- The Team screen shows which administrators are designated. Adding a column changes the return
-- type, so the function is recreated with the same body plus that column.
drop function if exists public.list_condominium_team_access(uuid);
create function public.list_condominium_team_access(target_condominium_id uuid)
returns table (
  user_id uuid,
  email text,
  full_name text,
  role public.condominium_role,
  status text,
  joined_at timestamptz,
  changed_at timestamptz,
  payment_approval_designated boolean
)
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
begin
  if auth.uid() is null or not public.can_manage_condominium_structure(target_condominium_id) then
    raise exception 'condominium administrator required';
  end if;

  return query
  select
    s.user_id,
    au.email::text,
    nullif(trim(coalesce(au.raw_user_meta_data ->> 'full_name', '')), '')::text,
    s.role,
    s.status,
    s.first_joined_at,
    s.changed_at,
    coalesce(cm.payment_approval_designated_at is not null, false)
  from public.condominium_team_access_states s
  join auth.users au on au.id = s.user_id
  left join public.condominium_memberships cm
    on cm.condominium_id = s.condominium_id
   and cm.user_id = s.user_id
   and cm.role = 'condominium_admin'::public.condominium_role
  where s.condominium_id = target_condominium_id
    and s.status in ('active', 'suspended')
  order by
    case s.status when 'active' then 0 else 1 end,
    s.first_joined_at,
    au.email;
end;
$$;
revoke all on function public.list_condominium_team_access(uuid) from public, anon;
grant execute on function public.list_condominium_team_access(uuid) to authenticated;
