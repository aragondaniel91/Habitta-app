-- HAB-629 founder decision (30-nov-2026): who may approve a payment that an administrator
-- registered.
--
--   1. Sole administrator, no payment_reviewer           -> may approve their own registration.
--   2. Administrator with a payment_reviewer             -> a payment_reviewer other than the
--                                                           author approves.
--   3. Several administrators, no payment_reviewer       -> another administrator authorized by
--                                                           the principal administrator approves.
--   4. Several administrators with a payment_reviewer    -> same as 2.
--   5. Reviewers of other condominiums never take part.
--
-- Interpretation confirmed by the founder:
--   * The principal administrator is the existing organization_owner role. It has the authority
--     to designate authorized approvers in every condominium of its organization, with or without
--     a role in that condominium. Being the owner grants no approval permission by itself: an
--     owner approves under rule 3 only as a designated condominium_admin of that condominium.
--   * "Administrators" of a condominium are only the users who exercise that role there: its
--     condominium_admin members. The organization owner counts only when it also holds
--     condominium_admin in that condominium, never merely for being the owner.
--   * Rules 2, 3 and 4 apply only to payments registered by an administrator. Whether the author
--     was an administrator is captured when the payment is registered and kept for its whole life,
--     so a later role change of the author does not move the payment to another rule.
--   * When an eligible payment_reviewer (one who is not the author) exists, an administrator's
--     registration is approved by a payment_reviewer, never by another administrator (Codex
--     audit of #638, founder confirmation 30-nov-2026).
--   * Resident and staff (non-administrator) registrations keep the HAB-455 behaviour: only the
--     author is blocked while a distinct payment_reviewer exists.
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

-- Does the user exercise the administrator role in this condominium? Only a condominium_admin
-- membership counts; being the organization owner does not by itself.
create or replace function public.is_condominium_administrator(target uuid, target_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select target_user is not null and exists (
    select 1 from public.condominium_memberships cm
    where cm.condominium_id = target
      and cm.user_id = target_user
      and cm.role = 'condominium_admin'::public.condominium_role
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
  select count(distinct cm.user_id)
  from public.condominium_memberships cm
  where cm.condominium_id = target
    and cm.role = 'condominium_admin'::public.condominium_role;
$$;

-- Authorized approver under rule 3: a condominium_admin the principal designated. The principal
-- itself has no automatic approval permission; it can designate itself when it is a
-- condominium_admin of the condominium, which is explicit and audited like any designation.
create or replace function public.is_authorized_payment_approver(target uuid, target_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select target_user is not null and exists (
    select 1 from public.condominium_memberships cm
    where cm.condominium_id = target
      and cm.user_id = target_user
      and cm.role = 'condominium_admin'::public.condominium_role
      and cm.payment_approval_designated_at is not null
  );
$$;

-- Whether the author was an administrator is fixed when the payment is registered and never
-- changes afterwards: a later role change of the author cannot move a payment to another rule.
alter table public.payments
  add column if not exists submitted_by_administrator boolean;

comment on column public.payments.submitted_by_administrator is
  'HAB-629: whether the author was a condominium_admin of the condominium when the payment was '
  'registered. Captured on insert and write-once. Payments pending approval when the column was '
  'introduced were initialized from the recorded team history (team events, first incorporation, '
  'membership creation and accepted invitations), or from the author role at migration time when '
  'nothing was recorded after the registration. Payments already finalized (approved, rejected, '
  'reversed) at that moment keep null; the approval rule never reads them.';

create or replace function public.capture_payment_submitter_administrator()
returns trigger
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
begin
  if tg_op = 'INSERT' then
    new.submitted_by_administrator :=
      public.is_condominium_administrator(new.condominium_id, new.submitted_by_user_id);
  else
    -- Write-once: a captured value never changes. Only a row without a value (one registered
    -- before this migration) can receive one, which is what the initialization below does.
    new.submitted_by_administrator :=
      coalesce(old.submitted_by_administrator, new.submitted_by_administrator);
  end if;
  return new;
end;
$$;

drop trigger if exists payments_capture_submitter_administrator on public.payments;
create trigger payments_capture_submitter_administrator
before insert or update on public.payments
for each row
execute function public.capture_payment_submitter_administrator();

-- Was the author a condominium_admin of the condominium when it registered the payment?
-- Only recorded evidence is used. Each recorded point tells the author's team state right before
-- it:
--   * condominium_team_access_events (HAB-167): role_changed and suspended carry the active role
--     in from_role; reactivated means the author was suspended (no active role); removed carries
--     from_role, which was active unless the point before it is a suspension;
--   * incorporation into the team, which leaves no team event when an invitation creates the
--     membership: condominium_team_access_states.first_joined_at (first staff membership ever),
--     the created_at of the current staff membership row, and an accepted admin invitation that
--     created a membership (it has no role_changed event of its own and the author had no active
--     staff membership before it). Before an incorporation the author held no staff role.
-- The first point after the registration decides. Without any later point the team state has
-- not changed since the registration, so the role at migration time is used (documented
-- fallback). Invitations are matched by the author's current email; nothing else is assumed.
create or replace function public.payment_submitter_was_administrator_at(
  target uuid,
  submitter uuid,
  registered_at timestamptz
)
returns boolean
language plpgsql
stable
set search_path = public
as $$
declare
  point record;
  previous_kind text;
begin
  for point in
    with points as (
      select e.occurred_at as at, e.event_type as kind, e.from_role, 1 as priority
      from public.condominium_team_access_events e
      where e.condominium_id = target
        and e.user_id = submitter
        and e.event_type in ('role_changed', 'suspended', 'reactivated', 'removed')
      union all
      select s.first_joined_at, 'incorporated', null::public.condominium_role, 0
      from public.condominium_team_access_states s
      where s.condominium_id = target
        and s.user_id = submitter
      union all
      select cm.created_at, 'incorporated', null::public.condominium_role, 0
      from public.condominium_memberships cm
      where cm.condominium_id = target
        and cm.user_id = submitter
        and cm.role in ('condominium_admin', 'accountant', 'assistant', 'payment_reviewer')
      union all
      select i.accepted_at, 'invitation_accepted', null::public.condominium_role, 0
      from public.admin_invitations i
      join auth.users u on u.id = submitter
      where i.condominium_id = target
        and i.status = 'accepted'
        and i.accepted_at is not null
        and lower(i.email) = lower(u.email)
        and not exists (
          select 1
          from public.condominium_team_access_events e
          where e.condominium_id = target
            and e.user_id = submitter
            and e.metadata ->> 'invitation_id' = i.id::text
        )
    )
    select p.*,
      (select q.kind
       from points q
       where q.at < p.at
       order by q.at desc, q.priority desc
       limit 1) as kind_before
    from points p
    where p.at > registered_at
    order by p.at, p.priority, p.kind
  loop
    if point.kind = 'invitation_accepted' then
      -- An acceptance creates a membership only when the author had no active staff role; when
      -- the author already held the role it changed nothing and is not a point of change.
      if point.kind_before is null or point.kind_before in ('suspended', 'removed') then
        return false;
      end if;
      continue;
    end if;

    if point.kind in ('incorporated', 'reactivated') then
      return false;
    end if;

    if point.kind = 'removed' then
      previous_kind := point.kind_before;
      if previous_kind = 'suspended' then
        return false;
      end if;
    end if;

    return point.from_role is not distinct from 'condominium_admin'::public.condominium_role;
  end loop;

  return public.is_condominium_administrator(target, submitter);
end;
$$;

-- Initializes the payments that are still pending approval and have no captured value. Finalized
-- payments, receipts and ledger entries are not touched. Returns the number of payments updated;
-- running it again is a no-op.
create or replace function public.initialize_pending_payment_submitter_administrator()
returns integer
language plpgsql
set search_path = public
as $$
declare
  updated integer;
begin
  update public.payments p
  set submitted_by_administrator = public.payment_submitter_was_administrator_at(
    p.condominium_id, p.submitted_by_user_id, p.created_at
  )
  where p.submitted_by_administrator is null
    and p.status in ('draft', 'submitted', 'under_review', 'correction_requested');
  get diagnostics updated = row_count;
  return updated;
end;
$$;

select public.initialize_pending_payment_submitter_administrator();

-- From here on a payment that can still be approved always carries the captured condition.
alter table public.payments
  drop constraint if exists payments_submitted_by_administrator_pending_check;
alter table public.payments
  add constraint payments_submitted_by_administrator_pending_check check (
    submitted_by_administrator is not null
    or status in ('approved', 'rejected', 'reversed')
  );

-- Single source of truth for the founder's rules. Returns null when the approver may approve, or
-- the domain reason that blocks the approval. Only the condominium's own memberships count
-- (rule 5). submitter_was_administrator is the condition captured at registration. It is never
-- null for a payment that can be approved (check constraint); a null fails closed.
create or replace function public.payment_approval_block_reason(
  target uuid,
  submitter uuid,
  submitter_was_administrator boolean,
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
  by_administrator boolean;
  has_eligible_reviewer boolean;
  administrator_count bigint;
begin
  if submitter_was_administrator is null then
    raise exception using errcode = '42501', message = 'payment approval context missing';
  end if;
  by_administrator := submitter_was_administrator;

  select exists (
    select 1 from public.condominium_memberships cm
    where cm.condominium_id = target
      and cm.role = 'payment_reviewer'::public.condominium_role
      and cm.user_id is distinct from submitter
  ) into has_eligible_reviewer;

  if has_eligible_reviewer then
    -- HAB-455, every registration: the author never approves while a distinct reviewer exists.
    if approver is not distinct from submitter then
      return 'independent payment approval required';
    end if;
    -- Rules 2 and 4: an administrator's registration is approved by a payment_reviewer.
    if by_administrator and not exists (
      select 1 from public.condominium_memberships cm
      where cm.condominium_id = target
        and cm.user_id = approver
        and cm.role = 'payment_reviewer'::public.condominium_role
    ) then
      return 'independent payment approval required';
    end if;
    return null;
  end if;

  if not by_administrator then
    return null;
  end if;

  -- The author counts as an administrator of the condominium for its own registration even if
  -- its role changed afterwards.
  select count(distinct u.user_id) into administrator_count
  from (
    select cm.user_id
    from public.condominium_memberships cm
    where cm.condominium_id = target
      and cm.role = 'condominium_admin'::public.condominium_role
    union
    select submitter
  ) u;

  -- Rule 3: several administrators and no eligible reviewer.
  if administrator_count >= 2
     and (approver is not distinct from submitter
          or not public.is_authorized_payment_approver(target, approver)) then
    return 'designated payment approver required';
  end if;

  -- Rule 1.
  return null;
end;
$$;

revoke all on function
  public.clear_payment_approval_designation_on_role_change(),
  public.capture_payment_submitter_administrator(),
  public.payment_submitter_was_administrator_at(uuid, uuid, timestamptz),
  public.initialize_pending_payment_submitter_administrator(),
  public.is_condominium_administrator(uuid, uuid),
  public.count_condominium_administrators(uuid),
  public.is_authorized_payment_approver(uuid, uuid),
  public.payment_approval_block_reason(uuid, uuid, boolean, uuid)
  from public, anon, authenticated;
-- One-off initialization helpers: no client or service caller needs them.
revoke all on function
  public.payment_submitter_was_administrator_at(uuid, uuid, timestamptz),
  public.initialize_pending_payment_submitter_administrator()
  from service_role;
grant execute on function
  public.is_condominium_administrator(uuid, uuid),
  public.count_condominium_administrators(uuid),
  public.is_authorized_payment_approver(uuid, uuid),
  public.payment_approval_block_reason(uuid, uuid, boolean, uuid)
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
      old.condominium_id, old.submitted_by_user_id, old.submitted_by_administrator, new.approved_by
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

  return public.payment_approval_block_reason(
    target, payment.submitted_by_user_id, payment.submitted_by_administrator, auth.uid()
  );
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
