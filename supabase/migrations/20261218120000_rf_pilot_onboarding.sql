-- Release F (pilot readiness), F1: onboard the first real customer from Super Admin without manual
-- database work.
--
-- 1. Commercial condition on the customer invitation: 'standard' (today's behaviour) or
--    'free_pilot' with 1 to 12 free months. A free pilot is monthly by construction, takes the
--    guided onboarding path (no self-service trial) and is activated by the operator in one step.
-- 2. A persistent free pilot condition (subscription_pilots). platform_start_free_pilot starts it
--    from the accepted free pilot invitation only (same duration and plan, serialized, idempotent):
--    active subscription, automatic billing off, no billing consent, a gifted 'free' adjustment,
--    audited. It never creates payments, invoices, receivables or ledger rows.
-- 3. While the pilot is not converted, PostgreSQL refuses every subscription invoice (individual
--    or recurring) and every automatic charge for any period, and keeps automatic billing off. When
--    the free months end the pilot waits for a decision (extend, convert, close): nothing is
--    billed, suspended or deleted by the mere expiry. A conversion bills only periods starting on
--    or after its effective date, which is never in the past nor inside the free months.
--    Recurring billing documents also honour HAB-424 adjustments: a gifted month is skipped and a
--    coupon bills its effective amount.
--    Rollback: the self-service trial refuses a caller holding a free pilot invitation, and a
--    condominium onboarded from one never becomes a trial, so an earlier web app cannot turn a
--    pilot into a 30-day trial; it stops before writing anything.
-- 4. The onboarding queue derives "activation pending" from the condominium's subscription. The
--    snapshot was not enough: the web app onboards through create_admin_workspace_v2 and the
--    HAB-484 link trigger, whose snapshot never carries guided_activation, so a guided customer
--    was never flagged; and a flagged one was never cleared after activation.
-- 5. The signed-in customer recovers the condition with the accepted invitation, so the web app
--    does not hand a pilot to the self-service trial.
--
-- Not changed: the self-service trial for everyone else, existing invitations ('standard'), HAB-484
-- term enforcement, billing consent rules and every financial table of the condominiums.

alter table public.customer_invitations
  add column commercial_condition text not null default 'standard',
  add column pilot_months smallint;

alter table public.customer_invitations
  add constraint customer_invitations_commercial_condition_shape
    check (commercial_condition in ('standard', 'free_pilot')),
  add constraint customer_invitations_pilot_shape
    check (
      (commercial_condition = 'standard' and pilot_months is null)
      or (
        commercial_condition = 'free_pilot'
        and pilot_months between 1 and 12
        and billing_period = 'monthly'
      )
    );

comment on column public.customer_invitations.commercial_condition is
  'standard: catalogue plan (self-service trial or guided activation). free_pilot: guided onboarding, then platform_start_free_pilot; never billed automatically.';

-- ------------------------------------------------------------------ invitation with condition

create function public.create_customer_invitation_v3(
  target_email text,
  target_plan_code text,
  target_billing_period text,
  target_reference text default null,
  target_notes text default null,
  target_expires_at timestamptz default null,
  target_commercial_condition text default 'standard',
  target_pilot_months integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  condition text := lower(btrim(coalesce(target_commercial_condition, 'standard')));
  created jsonb;
begin
  if auth.uid() is null or not public.is_platform_admin() then
    raise exception using errcode = '42501', message = 'platform administrator required';
  end if;
  if condition not in ('standard', 'free_pilot') then
    raise exception using errcode = '22023', message = 'commercial condition must be standard or free_pilot';
  end if;
  if condition = 'free_pilot' then
    if target_pilot_months is null or target_pilot_months not between 1 and 12 then
      raise exception using errcode = '22023', message = 'pilot months must be between 1 and 12';
    end if;
    if lower(btrim(coalesce(target_billing_period, ''))) <> 'monthly' then
      raise exception using errcode = '22023', message = 'a free pilot is billed monthly after it ends';
    end if;
  elsif target_pilot_months is not null then
    raise exception using errcode = '22023', message = 'pilot months apply only to a free pilot';
  end if;

  -- v2 keeps every existing rule: platform admin, public plan, period, expiration window, email
  -- shape, and a resend superseding the previous pending token.
  created := public.create_customer_invitation_v2(
    target_email, target_plan_code, target_billing_period,
    target_reference, target_notes, target_expires_at
  );

  update public.customer_invitations
     set commercial_condition = condition,
         pilot_months = case when condition = 'free_pilot' then target_pilot_months::smallint end
   where id = (created ->> 'id')::uuid;

  return created || jsonb_build_object(
    'commercial_condition', condition,
    'pilot_months', case when condition = 'free_pilot' then target_pilot_months end
  );
end;
$$;

revoke all on function public.create_customer_invitation_v3(text,text,text,text,text,timestamptz,text,integer)
  from public, anon;
grant execute on function public.create_customer_invitation_v3(text,text,text,text,text,timestamptz,text,integer)
  to authenticated;

-- ------------------------------------------------------------------ preview shows the condition

create or replace function public.get_customer_invitation_preview_v2(raw_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, extensions
set row_security = off
as $$
declare
  invitation public.customer_invitations;
  actor uuid := auth.uid();
begin
  select * into invitation
    from public.customer_invitations ci
   where ci.token_hash = encode(digest(coalesce(raw_token, ''), 'sha256'), 'hex');

  if invitation.id is null then
    return jsonb_build_object('found', false);
  end if;

  if invitation.status = 'pending' and invitation.expires_at > now() then
    return jsonb_build_object(
      'found', true,
      'status', 'pending',
      'email', invitation.email,
      'plan_code', invitation.plan_code,
      'billing_period', invitation.billing_period,
      'commercial_condition', invitation.commercial_condition,
      'pilot_months', invitation.pilot_months,
      'expires_at', invitation.expires_at
    );
  end if;

  -- After acceptance only the same authenticated user may recover the onboarding context. This
  -- makes refresh/retry safe without turning an old token into a public customer lookup.
  if invitation.status = 'accepted' and actor is not null and invitation.accepted_by = actor then
    return jsonb_build_object(
      'found', true,
      'status', 'accepted',
      'id', invitation.id,
      'email', invitation.email,
      'plan_code', invitation.plan_code,
      'billing_period', invitation.billing_period,
      'commercial_condition', invitation.commercial_condition,
      'pilot_months', invitation.pilot_months,
      'expires_at', invitation.expires_at,
      'onboarding_completed', invitation.onboarding_completed_at is not null
    );
  end if;

  return jsonb_build_object('found', false);
end;
$$;

-- ------------------------------------------------------------------ signed-in recovery

create or replace function public.get_my_customer_onboarding_invitation()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  actor uuid := auth.uid();
  invitation public.customer_invitations;
begin
  if actor is null then
    raise exception using errcode = '42501', message = 'authentication required';
  end if;

  select * into invitation
  from public.customer_invitations ci
  where ci.accepted_by = actor
    and ci.status = 'accepted'
    and ci.onboarding_completed_at is null
  order by ci.accepted_at desc
  limit 1;

  if invitation.id is null then
    return jsonb_build_object('found', false);
  end if;

  return jsonb_build_object(
    'found', true,
    'id', invitation.id,
    'email', invitation.email,
    'plan_code', invitation.plan_code,
    -- Rollback compatibility (Codex NO-GO on 465128c9): a web app earlier than Release F turns
    -- plan_code + billing_period into a self-service trial intent. A pilot carries no billing period
    -- here, so that app takes the guided path instead; the current app reads the pilot fields.
    'billing_period', case when invitation.commercial_condition = 'free_pilot' then null
                           else invitation.billing_period end,
    'commercial_condition', invitation.commercial_condition,
    'pilot_months', invitation.pilot_months,
    'accepted_at', invitation.accepted_at
  );
end;
$$;

-- ------------------------------------------------------------------ workspace provisioning
create or replace function public.create_customer_invitation_workspace_v1(
  p_invitation_id uuid,
  p_idempotency_key uuid,
  p_organization_name text,
  p_organization_type text,
  p_condominium_name text,
  p_country_code text,
  p_address_line1 text,
  p_city text,
  p_timezone text,
  p_primary_currency_code text,
  p_property_topology public.condominium_property_topology,
  p_secondary_currency_code text default null,
  p_legal_name text default null,
  p_legal_id_type text default null,
  p_legal_id_number text default null,
  p_address_line2 text default null,
  p_state_region text default null,
  p_municipality text default null,
  p_parish text default null,
  p_postal_code text default null,
  p_declared_unit_count integer default null,
  p_declared_building_count integer default null,
  p_first_building_name text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor uuid := auth.uid();
  invitation public.customer_invitations;
  workspace jsonb;
  created_organization_id uuid;
  created_condominium_id uuid;
  guided boolean;
begin
  if actor is null then
    raise exception using errcode = '42501', message = 'authentication required';
  end if;
  if p_idempotency_key is null then
    raise exception using errcode = '22023', message = 'idempotency key is required';
  end if;

  select * into invitation
    from public.customer_invitations ci
   where ci.id = p_invitation_id
   for update;

  if invitation.id is null then
    raise exception using errcode = 'P0002', message = 'customer invitation not found';
  end if;
  if invitation.status <> 'accepted' or invitation.accepted_by is distinct from actor then
    raise exception using errcode = '42501', message = 'accepted customer invitation required';
  end if;
  if invitation.onboarding_result is not null then
    return invitation.onboarding_result;
  end if;
  if invitation.plan_code is null or invitation.billing_period is null then
    raise exception using errcode = '23514', message = 'customer invitation commercial intent is incomplete';
  end if;
  if exists (select 1 from public.organization_memberships om where om.user_id = actor) then
    raise exception using errcode = '23505', message = 'customer invitation onboarding is only available for the first workspace';
  end if;

  -- Release F: a free pilot never starts the self-service trial. It takes the guided path and waits
  -- for the operator's explicit activation (platform_start_free_pilot), which never bills.
  guided := invitation.plan_code not in ('esencial', 'comunidad')
    or invitation.commercial_condition = 'free_pilot';

  if guided then
    if not exists (
      select 1 from public.plans p where p.code = invitation.plan_code and p.is_public
    ) then
      raise exception using errcode = '22023', message = 'public plan not found';
    end if;

    workspace := public.create_admin_workspace_v2(
      organization_name => p_organization_name,
      organization_type => p_organization_type,
      condominium_name => p_condominium_name,
      country_code => p_country_code,
      address_line1 => p_address_line1,
      city => p_city,
      timezone => p_timezone,
      primary_currency_code => p_primary_currency_code,
      property_topology => p_property_topology,
      secondary_currency_code => p_secondary_currency_code,
      legal_name => p_legal_name,
      legal_id_type => p_legal_id_type,
      legal_id_number => p_legal_id_number,
      address_line2 => p_address_line2,
      state_region => p_state_region,
      municipality => p_municipality,
      parish => p_parish,
      postal_code => p_postal_code,
      declared_unit_count => p_declared_unit_count,
      declared_building_count => p_declared_building_count,
      first_building_name => p_first_building_name
    ) || jsonb_build_object(
      'guided_activation', jsonb_build_object(
        'required', true,
        'plan_code', invitation.plan_code,
        'billing_period', invitation.billing_period,
        'commercial_condition', invitation.commercial_condition,
        'pilot_months', invitation.pilot_months,
        'status', 'pending_platform_activation'
      )
    );
  else
    workspace := public.create_self_service_trial_workspace_v1(
      p_organization_name => p_organization_name,
      p_organization_type => p_organization_type,
      p_condominium_name => p_condominium_name,
      p_country_code => p_country_code,
      p_address_line1 => p_address_line1,
      p_city => p_city,
      p_timezone => p_timezone,
      p_primary_currency_code => p_primary_currency_code,
      p_property_topology => p_property_topology,
      p_plan_code => invitation.plan_code,
      p_billing_period => invitation.billing_period,
      p_idempotency_key => p_idempotency_key,
      p_secondary_currency_code => p_secondary_currency_code,
      p_legal_name => p_legal_name,
      p_legal_id_type => p_legal_id_type,
      p_legal_id_number => p_legal_id_number,
      p_address_line2 => p_address_line2,
      p_state_region => p_state_region,
      p_municipality => p_municipality,
      p_parish => p_parish,
      p_postal_code => p_postal_code,
      p_declared_unit_count => p_declared_unit_count,
      p_declared_building_count => p_declared_building_count,
      p_first_building_name => p_first_building_name
    );
  end if;

  created_organization_id := (workspace #>> '{organization,id}')::uuid;
  created_condominium_id := (workspace #>> '{condominium,id}')::uuid;
  if created_organization_id is null or created_condominium_id is null then
    raise exception using errcode = 'P0001', message = 'workspace creation did not return required identifiers';
  end if;
  if not public.is_organization_owner(created_organization_id) then
    raise exception using errcode = '42501', message = 'created organization ownership mismatch';
  end if;
  if not exists (
    select 1 from public.condominiums c
    where c.id = created_condominium_id and c.organization_id = created_organization_id
  ) then
    raise exception using errcode = '23514', message = 'created condominium organization mismatch';
  end if;

  update public.customer_invitations
     set onboarding_organization_id = created_organization_id,
         onboarding_condominium_id = created_condominium_id,
         onboarding_completed_at = now(),
         onboarding_result = workspace
   where id = invitation.id;

  return workspace;
end;
$$;

-- ------------------------------------------------------------------ onboarding queue

drop function public.list_customer_invitations_for_platform();

create function public.list_customer_invitations_for_platform()
returns table (
  id uuid,
  email text,
  plan_code text,
  billing_period text,
  reference text,
  notes text,
  status public.customer_invitation_status,
  delivery_status text,
  delivery_error_code text,
  expires_at timestamptz,
  accepted_at timestamptz,
  created_at timestamptz,
  last_delivery_at timestamptz,
  onboarding_organization_id uuid,
  onboarding_condominium_id uuid,
  onboarding_completed_at timestamptz,
  operational_state text,
  blocker_code text,
  next_action_code text,
  guided_activation_pending boolean,
  commercial_condition text,
  pilot_months smallint,
  subscription_status text,
  pilot_status text,
  pilot_ends_on date,
  pilot_billable_from date
)
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
begin
  if auth.uid() is null or not public.is_platform_admin() then
    raise exception using errcode = '42501', message = 'platform administrator required';
  end if;

  return query
  with queue as (
    select
      ci.*,
      s.status::text as current_subscription_status,
      -- Release F: the persistent pilot condition. 'decision_pending' is an active pilot whose
      -- free months are over and that Super Admin has not extended, converted or closed yet.
      case
        when p.id is null then null
        when p.status = 'active' and current_date >= p.ends_on then 'decision_pending'
        else p.status
      end as derived_pilot_status,
      p.ends_on as current_pilot_ends_on,
      p.billable_from as current_pilot_billable_from,
      case
        when ci.onboarding_completed_at is not null then 'completed'
        when ci.status = 'pending' and ci.expires_at <= now() then 'expired'
        else ci.status::text
      end as derived_operational_state,
      -- Completed onboarding still needs the operator when there is no subscription (guided
      -- plan) or, for a free pilot, until the pilot is started. A self-service trial already has
      -- its subscription and needs nothing.
      ci.onboarding_completed_at is not null
        and case
          when ci.commercial_condition = 'free_pilot' then p.id is null
          else s.id is null
        end as derived_guided_activation_pending
    from public.customer_invitations ci
    left join public.subscriptions s on s.condominium_id = ci.onboarding_condominium_id
    left join public.subscription_pilots p on p.condominium_id = ci.onboarding_condominium_id
  )
  select
    q.id,
    q.email,
    q.plan_code,
    q.billing_period,
    q.reference,
    q.notes,
    q.status,
    q.delivery_status,
    q.delivery_error_code,
    q.expires_at,
    q.accepted_at,
    q.created_at,
    q.last_delivery_at,
    q.onboarding_organization_id,
    q.onboarding_condominium_id,
    q.onboarding_completed_at,
    q.derived_operational_state,
    case
      when q.derived_operational_state = 'completed' and q.derived_guided_activation_pending
        then 'pending_platform_activation'
      when q.derived_operational_state = 'completed' and q.derived_pilot_status = 'decision_pending'
        then 'pilot_decision_pending'
      when q.derived_operational_state = 'completed' then 'none'
      when q.derived_operational_state = 'accepted' then 'awaiting_workspace_completion'
      when q.derived_operational_state = 'expired' then 'invitation_expired'
      when q.derived_operational_state = 'revoked' then 'invitation_revoked'
      when q.derived_operational_state = 'pending' and q.delivery_status = 'failed'
        then 'email_delivery_failed'
      when q.derived_operational_state = 'pending' then 'awaiting_customer_acceptance'
      else 'none'
    end,
    case
      when q.derived_operational_state = 'completed' and q.derived_guided_activation_pending
        and q.commercial_condition = 'free_pilot'
        then 'start_free_pilot'
      when q.derived_operational_state = 'completed' and q.derived_guided_activation_pending
        then 'complete_commercial_activation'
      when q.derived_operational_state = 'completed' and q.derived_pilot_status = 'decision_pending'
        then 'decide_free_pilot'
      when q.derived_operational_state = 'completed' then 'open_customer_360'
      when q.derived_operational_state = 'accepted' then 'customer_complete_workspace'
      when q.derived_operational_state in ('expired', 'revoked') then 'issue_new_invitation'
      when q.derived_operational_state = 'pending' and q.delivery_status = 'failed'
        then 'resend_invitation'
      when q.derived_operational_state = 'pending' then 'wait_customer_acceptance'
      else 'none'
    end,
    q.derived_guided_activation_pending,
    q.commercial_condition,
    q.pilot_months,
    q.current_subscription_status,
    q.derived_pilot_status,
    q.current_pilot_ends_on,
    q.current_pilot_billable_from
  from queue q
  order by q.created_at desc;
end;
$$;
revoke all on function public.list_customer_invitations_for_platform() from public, anon;
grant execute on function public.list_customer_invitations_for_platform() to authenticated;

-- ------------------------------------------------------------------ free pilot condition
-- Release F (Codex NO-GO correction): the pilot is a persistent, explicit commercial condition of
-- the subscription, not only a gifted adjustment. While it applies, the database refuses every
-- subscription invoice (individual or from the recurring run) and every automatic charge, for any
-- period: current, future or partly covered. It does not end by itself: when the free months are
-- over the pilot waits for a commercial decision (extend, convert or close) and nothing is billed,
-- suspended or deleted meanwhile. Conversion is a separate, explicit platform decision with an
-- effective date and the customer's commercial acceptance; nothing before that date is billed.

create table public.subscription_pilots (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null unique references public.subscriptions(id) on delete cascade,
  condominium_id uuid not null unique references public.condominiums(id) on delete cascade,
  invitation_id uuid references public.customer_invitations(id) on delete set null,
  status text not null default 'active' check (status in ('active', 'converted', 'closed')),
  initial_months smallint not null check (initial_months between 1 and 12),
  extended_months smallint not null default 0 check (extended_months between 0 and 120),
  starts_on date not null,
  -- First day without the pilot (exclusive end, like the gifted adjustment).
  ends_on date not null,
  billable_from date,
  started_by uuid references auth.users(id) on delete set null,
  started_at timestamptz not null default now(),
  note text check (note is null or char_length(note) <= 500),
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  decision_note text check (decision_note is null or char_length(btrim(decision_note)) between 3 and 500),
  commercial_acceptance_at timestamptz,
  commercial_acceptance_reference text check (
    commercial_acceptance_reference is null
    or char_length(btrim(commercial_acceptance_reference)) between 3 and 300),
  closes_on date,
  updated_at timestamptz not null default now(),
  constraint subscription_pilots_period check (ends_on > starts_on),
  -- Converted: billing starts on a date chosen explicitly, never inside the free months, with the
  -- customer's acceptance on record. Active and closed pilots have no billing date at all.
  constraint subscription_pilots_decision_shape check (
    (status = 'active' and billable_from is null and decided_at is null and closes_on is null)
    or (status = 'converted' and billable_from is not null and billable_from >= ends_on
        and decided_at is not null and decision_note is not null
        and commercial_acceptance_at is not null and commercial_acceptance_reference is not null
        and closes_on is null)
    or (status = 'closed' and billable_from is null and decided_at is not null
        and decision_note is not null and closes_on is not null)
  )
);

alter table public.subscription_pilots enable row level security;
revoke all on table public.subscription_pilots from public, anon, authenticated;
grant select on table public.subscription_pilots to service_role;

comment on table public.subscription_pilots is
  'Release F: free pilot condition. active (free; decision pending once ends_on is reached), converted (billable from billable_from) or closed. Only Super Admin RPCs write it.';

-- Whether a subscription invoice or charge for a period starting on p_period_start is refused by
-- the pilot condition. Shared by the triggers and the recurring run, so they never disagree.
create function habitta_internal.free_pilot_blocks_billing(p_subscription_id uuid, p_period_start date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select p.status in ('active', 'closed')
           or (p.status = 'converted' and p_period_start < p.billable_from)
      from public.subscription_pilots p
     where p.subscription_id = p_subscription_id
  ), false);
$$;
revoke all on function habitta_internal.free_pilot_blocks_billing(uuid, date) from public, anon, authenticated;

-- Every path that writes a subscription invoice (platform_issue_saas_invoice, the recurring run or
-- any later one) passes through this trigger.
create function habitta_internal.free_pilot_invoice_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_subscription uuid := new.subscription_id;
begin
  if target_subscription is null and new.condominium_id is not null then
    select s.id into target_subscription
      from public.subscriptions s where s.condominium_id = new.condominium_id;
  end if;

  if target_subscription is not null then
    if habitta_internal.free_pilot_blocks_billing(target_subscription, new.period_start) then
      raise exception using errcode = '23514',
        message = 'free pilot: this subscription is not invoiced for that period',
        hint = 'Extend, convert or close the pilot from Super Admin; a converted pilot bills from its effective date.';
    end if;
  -- An organization-level invoice (no condominium) would cover every condominium of the
  -- organization: refused while any of its pilots blocks that period (active, closed, or converted
  -- with a later effective date), by the same rule as a condominium invoice. Its other, eligible
  -- condominiums are still invoiced one by one.
  elsif new.condominium_id is null and exists (
    select 1
      from public.subscription_pilots p
      join public.condominiums c on c.id = p.condominium_id
     where c.organization_id = new.organization_id
       and habitta_internal.free_pilot_blocks_billing(p.subscription_id, new.period_start)
  ) then
    raise exception using errcode = '23514',
      message = 'free pilot: an organization with a free pilot is invoiced per condominium';
  end if;
  return new;
end;
$$;
revoke all on function habitta_internal.free_pilot_invoice_guard() from public, anon, authenticated;

create trigger rf_free_pilot_invoice_guard
before insert or update of subscription_id, condominium_id, organization_id, period_start
on public.saas_invoices
for each row execute function habitta_internal.free_pilot_invoice_guard();

create function habitta_internal.free_pilot_charge_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if habitta_internal.free_pilot_blocks_billing(new.subscription_id, new.billing_cycle_on) then
    raise exception using errcode = '23514',
      message = 'free pilot: this subscription is not charged for that period';
  end if;
  return new;
end;
$$;
revoke all on function habitta_internal.free_pilot_charge_guard() from public, anon, authenticated;

create trigger rf_free_pilot_charge_guard
before insert or update of subscription_id, billing_cycle_on
on habitta_internal.saas_billing_attempts
for each row execute function habitta_internal.free_pilot_charge_guard();

-- The subscription itself: automatic billing stays off while the pilot is not converted, and a
-- condominium onboarded from a free pilot invitation never becomes a self-service trial (also the
-- rollback guard: an earlier web app that still sends the plan intent cannot turn it into a trial).
create function habitta_internal.free_pilot_subscription_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.auto_bill_enabled and exists (
    select 1 from public.subscription_pilots p
     where p.subscription_id = new.id and p.status in ('active', 'closed')
  ) then
    raise exception using errcode = '23514',
      message = 'free pilot: automatic billing stays off until the pilot is converted';
  end if;
  if new.status = 'trialing'
     and (tg_op = 'INSERT' or old.status is distinct from 'trialing')
     and exists (
       select 1 from public.customer_invitations ci
        where ci.onboarding_condominium_id = new.condominium_id
          and ci.commercial_condition = 'free_pilot'
     ) then
    raise exception using errcode = '23514',
      message = 'free pilot: selected plan requires guided onboarding, not a trial';
  end if;
  return new;
end;
$$;
revoke all on function habitta_internal.free_pilot_subscription_guard() from public, anon, authenticated;

create trigger rf_free_pilot_subscription_guard
before insert or update of auto_bill_enabled, status
on public.subscriptions
for each row execute function habitta_internal.free_pilot_subscription_guard();

-- ------------------------------------------------------------------ rollback guard (web app)
-- An earlier web app reads a free pilot invitation as a plan intent and calls the self-service
-- trial. The trial now refuses a caller who holds a free pilot invitation, before it creates
-- anything: the transaction writes nothing, the invitation stays as it was, and the message
-- contains 'selected plan requires guided onboarding', which that app already shows as
-- «Este plan requiere acompañamiento de Habitta». The current app falls back to the guided path.
-- The original function moves, unchanged and with its name, to habitta_internal.

alter function public.create_self_service_trial_workspace_v1(
  text, text, text, text, text, text, text, text, public.condominium_property_topology, text, text,
  uuid, text, text, text, text, text, text, text, text, text, integer, integer, text
) set schema habitta_internal;
revoke all on function habitta_internal.create_self_service_trial_workspace_v1(
  text, text, text, text, text, text, text, text, public.condominium_property_topology, text, text,
  uuid, text, text, text, text, text, text, text, text, text, integer, integer, text
) from public, anon, authenticated, service_role;

create function public.create_self_service_trial_workspace_v1(
  p_organization_name text,
  p_organization_type text,
  p_condominium_name text,
  p_country_code text,
  p_address_line1 text,
  p_city text,
  p_timezone text,
  p_primary_currency_code text,
  p_property_topology public.condominium_property_topology,
  p_plan_code text,
  p_billing_period text,
  p_idempotency_key uuid,
  p_secondary_currency_code text default null,
  p_legal_name text default null,
  p_legal_id_type text default null,
  p_legal_id_number text default null,
  p_address_line2 text default null,
  p_state_region text default null,
  p_municipality text default null,
  p_parish text default null,
  p_postal_code text default null,
  p_declared_unit_count integer default null,
  p_declared_building_count integer default null,
  p_first_building_name text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor uuid := auth.uid();
  actor_email text;
begin
  if actor is not null then
    select lower(u.email) into actor_email from auth.users u where u.id = actor;
    if exists (
      select 1 from public.customer_invitations ci
       where ci.commercial_condition = 'free_pilot'
         and (
           (ci.status = 'accepted' and ci.accepted_by = actor and ci.onboarding_completed_at is null)
           or (ci.status = 'pending' and lower(ci.email) = actor_email and ci.expires_at > now())
         )
    ) then
      raise exception using errcode = '23514',
        message = 'free pilot: selected plan requires guided onboarding, not a trial';
    end if;
  end if;

  return habitta_internal.create_self_service_trial_workspace_v1(
    p_organization_name, p_organization_type, p_condominium_name, p_country_code, p_address_line1,
    p_city, p_timezone, p_primary_currency_code, p_property_topology, p_plan_code, p_billing_period,
    p_idempotency_key, p_secondary_currency_code, p_legal_name, p_legal_id_type, p_legal_id_number,
    p_address_line2, p_state_region, p_municipality, p_parish, p_postal_code, p_declared_unit_count,
    p_declared_building_count, p_first_building_name);
end;
$$;
revoke all on function public.create_self_service_trial_workspace_v1(
  text, text, text, text, text, text, text, text, public.condominium_property_topology, text, text,
  uuid, text, text, text, text, text, text, text, text, text, integer, integer, text
) from public, anon;
grant execute on function public.create_self_service_trial_workspace_v1(
  text, text, text, text, text, text, text, text, public.condominium_property_topology, text, text,
  uuid, text, text, text, text, text, text, text, text, text, integer, integer, text
) to authenticated;

-- ------------------------------------------------------------------ free pilot activation
-- Authorized by the accepted free pilot invitation of the condominium: the duration and the plan
-- must be the invitation's. Serialized on that invitation; a repeated request with the same
-- duration returns the pilot already started without writing anything again.

create function public.platform_start_free_pilot(
  p_condominium_id uuid,
  p_months integer,
  p_plan_code text default null,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor uuid := auth.uid();
  target public.condominiums;
  account_type text;
  invitation public.customer_invitations;
  existing public.subscription_pilots;
  pilot public.subscription_pilots;
  current_sub public.subscriptions;
  current_term public.subscription_terms;
  selected_plan public.plans;
  prior_status public.subscription_status;
  starts_on date := current_date;
  ends_on date;
  gift public.subscription_adjustments;
  note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  perform habitta_internal.require_platform_admin();
  if p_months is null or p_months not between 1 and 12 then
    raise exception using errcode = '22023', message = 'pilot months must be between 1 and 12';
  end if;
  if note is not null and char_length(note) > 500 then
    raise exception using errcode = '22023', message = 'note is too long';
  end if;

  select * into target from public.condominiums c where c.id = p_condominium_id;
  if target.id is null then
    raise exception using errcode = 'P0002', message = 'condominium not found';
  end if;
  select o.account_type::text into account_type
    from public.organizations o where o.id = target.organization_id;
  if account_type is distinct from 'customer' then
    raise exception using errcode = '23514', message = 'a free pilot is only for customer accounts';
  end if;

  -- The authorizing invitation, locked: concurrent starts for this condominium wait here.
  select * into invitation
    from public.customer_invitations ci
   where ci.onboarding_condominium_id = p_condominium_id
     and ci.status = 'accepted'
     and ci.onboarding_completed_at is not null
   order by ci.onboarding_completed_at desc
   limit 1
   for update;
  if invitation.id is null then
    raise exception using errcode = 'P0002',
      message = 'no completed customer invitation for this condominium';
  end if;
  if invitation.commercial_condition <> 'free_pilot' then
    raise exception using errcode = '23514', message = 'the invitation did not authorize a free pilot';
  end if;
  if p_months <> invitation.pilot_months then
    raise exception using errcode = '22023', message = 'pilot months do not match the invitation';
  end if;
  if p_plan_code is not null and lower(btrim(p_plan_code)) <> invitation.plan_code then
    raise exception using errcode = '22023', message = 'plan does not match the invitation';
  end if;

  select * into existing from public.subscription_pilots p where p.condominium_id = p_condominium_id;
  if existing.id is not null then
    if existing.invitation_id is not distinct from invitation.id
       and existing.initial_months = p_months then
      select * into current_sub from public.subscriptions s where s.id = existing.subscription_id;
      return jsonb_build_object(
        'already_started', true,
        'subscription_id', existing.subscription_id,
        'status', current_sub.status,
        'commercial_status', current_sub.commercial_status,
        'auto_bill_enabled', current_sub.auto_bill_enabled,
        'pilot_status', existing.status,
        'pilot_months', existing.initial_months,
        'pilot_starts_on', existing.starts_on,
        'pilot_ends_on', existing.ends_on
      );
    end if;
    raise exception using errcode = '23505', message = 'a free pilot was already started for this condominium';
  end if;

  select * into current_sub
    from public.subscriptions s where s.condominium_id = p_condominium_id for update;

  if current_sub.id is null then
    -- Guided onboarding created the workspace without a subscription. The plan is the invitation's;
    -- HAB-484's trigger also rejects any other plan or period for that condominium.
    select * into selected_plan
      from public.plans p
     where p.code = invitation.plan_code and p.is_public;
    if selected_plan.code is null then
      raise exception using errcode = '22023', message = 'public plan not found';
    end if;
    if selected_plan.catalog_monthly_usd is null or selected_plan.catalog_monthly_usd <= 0 then
      raise exception using errcode = '23514', message = 'the plan has no monthly catalogue price';
    end if;

    insert into public.subscriptions(
      condominium_id, status, commercial_status, trial_starts_at, trial_ends_at,
      current_period_end, auto_bill_enabled, billing_consent_at, billing_method_ready_at
    ) values (
      p_condominium_id, 'active', 'confirmed', null, null, null, false, null, null
    ) returning * into current_sub;

    insert into public.subscription_terms(
      subscription_id, plan_code, contracted_period_amount, currency, billing_period,
      contracted_unit_limit, unlimited_units, origin, catalog_reference_amount,
      authorized_by, effective_from, effective_to, note
    ) values (
      current_sub.id, selected_plan.code, selected_plan.catalog_monthly_usd, 'USD', 'monthly',
      selected_plan.default_unit_limit, false, 'catalog', selected_plan.catalog_monthly_usd,
      actor, starts_on, null, 'Release F free pilot: catalogue term, billed only after a conversion'
    ) returning * into current_term;

    insert into public.subscription_events(
      subscription_id, condominium_id, event_type, to_status, to_plan, actor_user_id, reason, payload
    ) values (
      current_sub.id, p_condominium_id, 'subscription_activated', 'active', selected_plan.code,
      actor, 'free_pilot',
      jsonb_build_object('auto_bill_enabled', false, 'pilot_months', p_months)
    );
  else
    if current_sub.status = 'cancelled' then
      raise exception using errcode = '23514', message = 'cancelled subscription cannot start a pilot';
    end if;

    select * into current_term
      from public.subscription_terms t
     where t.subscription_id = current_sub.id
       and t.effective_from <= starts_on
       and (t.effective_to is null or t.effective_to > starts_on)
     order by t.effective_from desc
     limit 1;
    if current_term.id is null then
      raise exception using errcode = '23514', message = 'subscription has no commercial term for today';
    end if;
    if current_term.billing_period <> 'monthly' then
      raise exception using errcode = '23514', message = 'a free pilot requires a monthly commercial term';
    end if;

    prior_status := current_sub.status;
    -- A pilot never charges: automatic billing off and any recorded billing consent cleared.
    update public.subscriptions
       set status = 'active',
           commercial_status = 'confirmed',
           auto_bill_enabled = false,
           billing_consent_at = null,
           billing_method_ready_at = null,
           updated_at = now()
     where id = current_sub.id
     returning * into current_sub;

    insert into public.subscription_events(
      subscription_id, condominium_id, event_type, from_status, to_status, actor_user_id, reason, payload
    ) values (
      current_sub.id, p_condominium_id, 'subscription_activated', prior_status, 'active',
      actor, 'free_pilot',
      jsonb_build_object('auto_bill_enabled', false, 'pilot_months', p_months)
    );
  end if;

  ends_on := (starts_on + make_interval(months => p_months))::date;

  -- HAB-424 forbids overlapping adjustments; that error surfaces unchanged.
  insert into public.subscription_adjustments(
    subscription_id, offer_id, source, adjustment_kind, percentage_off, fixed_amount,
    currency, reference_period_amount, effective_period_amount,
    effective_from, effective_to, authorized_by, note
  ) values (
    current_sub.id, null, 'gift', 'free', null, null,
    current_term.currency, current_term.contracted_period_amount, 0,
    starts_on, ends_on, actor, coalesce(note, 'Piloto gratuito')
  ) returning * into gift;

  insert into public.subscription_pilots(
    subscription_id, condominium_id, invitation_id, status, initial_months, starts_on, ends_on,
    started_by, note
  ) values (
    current_sub.id, p_condominium_id, invitation.id, 'active', p_months, starts_on, ends_on,
    actor, note
  ) returning * into pilot;

  insert into public.subscription_events(
    subscription_id, condominium_id, event_type, actor_user_id, reason, payload
  ) values (
    current_sub.id, p_condominium_id, 'gifted_access_granted', actor, 'free_pilot',
    jsonb_build_object(
      'adjustment_id', gift.id,
      'pilot_id', pilot.id,
      'months', p_months,
      'effective_from', starts_on,
      'effective_to', ends_on,
      'reference_period_amount', current_term.contracted_period_amount
    )
  );

  perform habitta_internal.record_platform_audit(
    'subscriptions.free_pilot_started', 'condominium', p_condominium_id::text, target.organization_id,
    format('Piloto gratuito de %s meses para %s (hasta %s), sin cobro automático',
      p_months, target.name, to_char(ends_on, 'YYYY-MM-DD')),
    jsonb_build_object(
      'subscription_id', current_sub.id, 'pilot_id', pilot.id, 'adjustment_id', gift.id,
      'months', p_months, 'effective_from', starts_on, 'effective_to', ends_on,
      'invitation_id', invitation.id
    )
  );

  return jsonb_build_object(
    'already_started', false,
    'subscription_id', current_sub.id,
    'status', current_sub.status,
    'commercial_status', current_sub.commercial_status,
    'auto_bill_enabled', current_sub.auto_bill_enabled,
    'plan_code', current_term.plan_code,
    'pilot_status', pilot.status,
    'pilot_months', p_months,
    'pilot_starts_on', starts_on,
    'pilot_ends_on', ends_on,
    'adjustment_id', gift.id
  );
end;
$$;

revoke all on function public.platform_start_free_pilot(uuid,integer,text,text) from public, anon;
grant execute on function public.platform_start_free_pilot(uuid,integer,text,text) to authenticated, service_role;

-- The pilot to decide on, locked. p_expected_ends_on is the end date the operator saw: a request
-- built on a pilot that changed meanwhile (a repeated click, another operator) is refused instead
-- of being applied twice.
-- The refusal is PT409 (HTTP 409 Conflict through PostgREST), never 40001: PostgREST retries a
-- transaction that fails with serialization_failure, and this refusal is deterministic, so a 40001
-- here is retried until the gateway times out (PostgREST #3673, fixed after v14.7).
create function habitta_internal.lock_free_pilot_for_decision(
  p_condominium_id uuid,
  p_expected_ends_on date
)
returns public.subscription_pilots
language plpgsql
security definer
set search_path = ''
as $$
declare
  pilot public.subscription_pilots;
begin
  select * into pilot from public.subscription_pilots p
   where p.condominium_id = p_condominium_id
   for update;
  if pilot.id is null then
    raise exception using errcode = 'P0002', message = 'free pilot not found';
  end if;
  if pilot.status <> 'active' then
    raise exception using errcode = '23514', message = 'the free pilot was already converted or closed';
  end if;
  if p_expected_ends_on is null or p_expected_ends_on <> pilot.ends_on then
    raise exception using errcode = 'PT409',
      message = 'the free pilot changed since it was read; reload and decide again';
  end if;
  return pilot;
end;
$$;
revoke all on function habitta_internal.lock_free_pilot_for_decision(uuid, date) from public, anon, authenticated;

-- ------------------------------------------------------------------ extend
create function public.platform_extend_free_pilot(
  p_condominium_id uuid,
  p_expected_ends_on date,
  p_months integer,
  p_note text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor uuid := auth.uid();
  pilot public.subscription_pilots;
  target public.condominiums;
  current_term public.subscription_terms;
  extension_from date;
  new_ends_on date;
  gift public.subscription_adjustments;
  note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  perform habitta_internal.require_platform_admin();
  if p_months is null or p_months not between 1 and 12 then
    raise exception using errcode = '22023', message = 'pilot months must be between 1 and 12';
  end if;
  if note is null or char_length(note) not between 3 and 500 then
    raise exception using errcode = '22023', message = 'a reason of 3 to 500 characters is required';
  end if;
  pilot := habitta_internal.lock_free_pilot_for_decision(p_condominium_id, p_expected_ends_on);
  select * into target from public.condominiums c where c.id = p_condominium_id;

  -- Months already over stay free (they were never billable); the extension runs from today when
  -- the pilot had already ended.
  extension_from := greatest(pilot.ends_on, current_date);
  new_ends_on := (extension_from + make_interval(months => p_months))::date;

  select * into current_term from public.subscription_terms t
   where t.subscription_id = pilot.subscription_id
     and t.effective_from <= extension_from
     and (t.effective_to is null or t.effective_to > extension_from)
   order by t.effective_from desc
   limit 1;

  insert into public.subscription_adjustments(
    subscription_id, offer_id, source, adjustment_kind, percentage_off, fixed_amount,
    currency, reference_period_amount, effective_period_amount,
    effective_from, effective_to, authorized_by, note
  ) values (
    pilot.subscription_id, null, 'gift', 'free', null, null,
    coalesce(current_term.currency, 'USD'), coalesce(current_term.contracted_period_amount, 0), 0,
    extension_from, new_ends_on, actor, note
  ) returning * into gift;

  update public.subscription_pilots
     set ends_on = new_ends_on,
         extended_months = extended_months + p_months,
         updated_at = now()
   where id = pilot.id
   returning * into pilot;

  insert into public.subscription_events(
    subscription_id, condominium_id, event_type, actor_user_id, reason, payload
  ) values (
    pilot.subscription_id, p_condominium_id, 'gifted_access_granted', actor, 'free_pilot_extended',
    jsonb_build_object('pilot_id', pilot.id, 'adjustment_id', gift.id, 'months', p_months,
      'effective_from', extension_from, 'effective_to', new_ends_on, 'previous_ends_on', p_expected_ends_on)
  );

  perform habitta_internal.record_platform_audit(
    'subscriptions.free_pilot_extended', 'condominium', p_condominium_id::text, target.organization_id,
    format('Piloto gratuito de %s extendido %s meses (hasta %s)', target.name, p_months,
      to_char(new_ends_on, 'YYYY-MM-DD')),
    jsonb_build_object('pilot_id', pilot.id, 'adjustment_id', gift.id, 'months', p_months,
      'previous_ends_on', p_expected_ends_on, 'ends_on', new_ends_on, 'reason', note)
  );

  return jsonb_build_object(
    'pilot_status', pilot.status, 'pilot_ends_on', pilot.ends_on,
    'extended_months', pilot.extended_months, 'adjustment_id', gift.id
  );
end;
$$;
revoke all on function public.platform_extend_free_pilot(uuid, date, integer, text) from public, anon;
grant execute on function public.platform_extend_free_pilot(uuid, date, integer, text) to authenticated, service_role;

-- ------------------------------------------------------------------ convert
-- An individual decision with an effective date and the customer's commercial acceptance. The
-- first billable period starts on or after p_effective_on, which can be neither in the past nor
-- inside the free months: free periods are never billed retroactively. Automatic billing stays
-- off; enabling it is a later, separate platform action with the customer's billing consent.
create function public.platform_convert_free_pilot(
  p_condominium_id uuid,
  p_expected_ends_on date,
  p_effective_on date,
  p_commercial_acceptance_at timestamptz,
  p_acceptance_reference text,
  p_decision_note text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor uuid := auth.uid();
  pilot public.subscription_pilots;
  target public.condominiums;
  current_sub public.subscriptions;
  reference text := nullif(btrim(coalesce(p_acceptance_reference, '')), '');
  decision text := nullif(btrim(coalesce(p_decision_note, '')), '');
begin
  perform habitta_internal.require_platform_admin();
  if p_effective_on is null then
    raise exception using errcode = '22023', message = 'an effective date is required';
  end if;
  if p_commercial_acceptance_at is null or p_commercial_acceptance_at > now() then
    raise exception using errcode = '22023', message = 'the customer commercial acceptance is required and cannot be in the future';
  end if;
  if reference is null or char_length(reference) not between 3 and 300 then
    raise exception using errcode = '22023', message = 'an acceptance reference of 3 to 300 characters is required';
  end if;
  if decision is null or char_length(decision) not between 3 and 500 then
    raise exception using errcode = '22023', message = 'a decision note of 3 to 500 characters is required';
  end if;
  pilot := habitta_internal.lock_free_pilot_for_decision(p_condominium_id, p_expected_ends_on);
  if p_effective_on < current_date then
    raise exception using errcode = '22023', message = 'the effective date cannot be in the past';
  end if;
  if p_effective_on < pilot.ends_on then
    raise exception using errcode = '22023', message = 'the effective date cannot be inside the free pilot months';
  end if;

  select * into current_sub from public.subscriptions s where s.id = pilot.subscription_id for update;
  if current_sub.status = 'cancelled' then
    raise exception using errcode = '23514', message = 'cancelled subscription cannot be converted';
  end if;
  select * into target from public.condominiums c where c.id = p_condominium_id;

  update public.subscription_pilots
     set status = 'converted',
         billable_from = p_effective_on,
         decided_by = actor,
         decided_at = now(),
         decision_note = decision,
         commercial_acceptance_at = p_commercial_acceptance_at,
         commercial_acceptance_reference = reference,
         updated_at = now()
   where id = pilot.id
   returning * into pilot;

  update public.subscriptions
     set commercial_status = 'confirmed', updated_at = now()
   where id = current_sub.id;

  insert into public.subscription_events(
    subscription_id, condominium_id, event_type, actor_user_id, reason, payload
  ) values (
    pilot.subscription_id, p_condominium_id, 'free_pilot_converted', actor, decision,
    jsonb_build_object('pilot_id', pilot.id, 'billable_from', p_effective_on,
      'commercial_acceptance_at', p_commercial_acceptance_at, 'acceptance_reference', reference,
      'auto_bill_enabled', false)
  );

  perform habitta_internal.record_platform_audit(
    'subscriptions.free_pilot_converted', 'condominium', p_condominium_id::text, target.organization_id,
    format('Piloto gratuito de %s convertido en cliente de pago desde %s', target.name,
      to_char(p_effective_on, 'YYYY-MM-DD')),
    jsonb_build_object('pilot_id', pilot.id, 'billable_from', p_effective_on,
      'commercial_acceptance_at', p_commercial_acceptance_at, 'acceptance_reference', reference,
      'decision_note', decision)
  );

  return jsonb_build_object(
    'pilot_status', pilot.status, 'billable_from', pilot.billable_from,
    'auto_bill_enabled', false
  );
end;
$$;
revoke all on function public.platform_convert_free_pilot(uuid, date, date, timestamptz, text, text) from public, anon;
grant execute on function public.platform_convert_free_pilot(uuid, date, date, timestamptz, text, text) to authenticated, service_role;

-- ------------------------------------------------------------------ close
-- Ends the pilot without a paid relationship: nothing is ever billed for it and the subscription
-- cancellation is scheduled through the existing lifecycle (process_scheduled_cancellations). No
-- data is deleted.
create function public.platform_close_free_pilot(
  p_condominium_id uuid,
  p_expected_ends_on date,
  p_closes_on date,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor uuid := auth.uid();
  pilot public.subscription_pilots;
  target public.condominiums;
  current_sub public.subscriptions;
  reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  perform habitta_internal.require_platform_admin();
  if reason is null or char_length(reason) not between 3 and 500 then
    raise exception using errcode = '22023', message = 'a reason of 3 to 500 characters is required';
  end if;
  if p_closes_on is null or p_closes_on < current_date then
    raise exception using errcode = '22023', message = 'the closing date cannot be in the past';
  end if;
  pilot := habitta_internal.lock_free_pilot_for_decision(p_condominium_id, p_expected_ends_on);
  select * into current_sub from public.subscriptions s where s.id = pilot.subscription_id for update;
  select * into target from public.condominiums c where c.id = p_condominium_id;

  update public.subscription_pilots
     set status = 'closed',
         closes_on = p_closes_on,
         decided_by = actor,
         decided_at = now(),
         decision_note = reason,
         updated_at = now()
   where id = pilot.id
   returning * into pilot;

  if current_sub.status <> 'cancelled' then
    update public.subscriptions
       set cancel_at = p_closes_on, updated_at = now()
     where id = current_sub.id;
  end if;

  insert into public.subscription_events(
    subscription_id, condominium_id, event_type, from_status, to_status, actor_user_id, reason, payload
  ) values (
    pilot.subscription_id, p_condominium_id, 'free_pilot_closed', current_sub.status, null, actor, reason,
    jsonb_build_object('pilot_id', pilot.id, 'cancel_at', p_closes_on)
  );

  perform habitta_internal.record_platform_audit(
    'subscriptions.free_pilot_closed', 'condominium', p_condominium_id::text, target.organization_id,
    format('Piloto gratuito de %s cerrado; la suscripción termina el %s, sin cobros', target.name,
      to_char(p_closes_on, 'YYYY-MM-DD')),
    jsonb_build_object('pilot_id', pilot.id, 'cancel_at', p_closes_on, 'reason', reason)
  );

  return jsonb_build_object('pilot_status', pilot.status, 'closes_on', pilot.closes_on);
end;
$$;
revoke all on function public.platform_close_free_pilot(uuid, date, date, text) from public, anon;
grant execute on function public.platform_close_free_pilot(uuid, date, date, text) to authenticated, service_role;
-- ------------------------------------------------------------------ recurring billing documents
-- Same signature, result shape, idempotency and exclusions as Super Admin V2, plus the HAB-424
-- adjustment and the free pilot condition ('skipped_free_pilot': an active or closed pilot, or a
-- period before the conversion date). The saas_invoices trigger enforces the same rule.

create or replace function public.platform_generate_subscription_invoices(
  p_period_month date,
  p_dry_run boolean default true
) returns table (
  subscription_id uuid, organization_id uuid, organization_name text, condominium_id uuid,
  condominium_name text, plan_code text, billing_period text, currency text, amount numeric,
  period_start date, period_end date, outcome text, invoice_id uuid, invoice_number text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  month_start date;
  candidate record;
  existing public.saas_invoices;
  issued public.saas_invoices;
  v_end date;
  issued_count integer := 0;
  adjustment public.subscription_adjustments;
begin
  perform habitta_internal.require_platform_admin();
  if p_period_month is null then
    raise exception 'period month required' using errcode = '22023';
  end if;
  month_start := date_trunc('month', p_period_month)::date;

  for candidate in
    select s.id as sid, o.id as oid, o.name as oname, c.id as cid, c.name as cname, s.status,
           s.commercial_status, s.auto_bill_enabled, t.plan_code as pcode, t.billing_period as period,
           t.currency as cur, t.contracted_period_amount as amt, t.effective_from
    from public.subscriptions s
    join public.condominiums c on c.id = s.condominium_id
    join public.organizations o on o.id = c.organization_id
    join lateral (
      select st.* from public.subscription_terms st
      where st.subscription_id = s.id
        and st.effective_from <= month_start
        and (st.effective_to is null or st.effective_to >= month_start)
      order by st.effective_from desc, st.created_at desc
      limit 1
    ) t on true
    where o.account_type = 'customer'
    order by o.name, c.name
  loop
    v_end := case when candidate.period = 'annual'
                  then (month_start + interval '1 year' - interval '1 day')::date
                  else (month_start + interval '1 month' - interval '1 day')::date end;
    subscription_id := candidate.sid; organization_id := candidate.oid;
    organization_name := candidate.oname; condominium_id := candidate.cid;
    condominium_name := candidate.cname; plan_code := candidate.pcode;
    billing_period := candidate.period; currency := candidate.cur; amount := candidate.amt;
    period_start := month_start; period_end := v_end; invoice_id := null; invoice_number := null;

    -- Release F: a HAB-424 adjustment in force on the first day of the period decides the amount.
    -- A gift ('free') is never billed; a coupon bills its effective amount.
    adjustment := null;
    select a.* into adjustment from public.subscription_adjustments a
    where a.subscription_id = candidate.sid
      and a.effective_from <= month_start
      and a.effective_to > month_start
    order by a.effective_from desc
    limit 1;
    if adjustment.id is not null and adjustment.adjustment_kind <> 'free' then
      amount := adjustment.effective_period_amount;
    end if;

    if habitta_internal.free_pilot_blocks_billing(candidate.sid, month_start) then
      outcome := 'skipped_free_pilot';
    elsif candidate.status not in ('active', 'past_due') then
      outcome := 'skipped_status';
    elsif candidate.commercial_status <> 'confirmed' then
      outcome := 'skipped_not_confirmed';
    elsif candidate.auto_bill_enabled then
      outcome := 'skipped_automatic_billing';
    elsif adjustment.id is not null and adjustment.adjustment_kind = 'free' then
      outcome := 'skipped_gifted';
    elsif amount <= 0 then
      outcome := 'skipped_zero_amount';
    elsif candidate.period = 'annual'
          and extract(month from candidate.effective_from) <> extract(month from month_start) then
      outcome := 'not_due';
    else
      perform pg_advisory_xact_lock(hashtextextended('saas-recurring:' || candidate.sid::text, 0));
      select i.* into existing from public.saas_invoices i
      where i.subscription_id = candidate.sid and i.period_start = month_start and i.status = 'issued'
      limit 1;
      if existing.id is not null then
        outcome := 'already_issued'; invoice_id := existing.id; invoice_number := existing.invoice_number;
      elsif p_dry_run then
        outcome := 'would_issue';
      else
        issued := public.platform_issue_saas_invoice(
          candidate.oid, candidate.cid,
          format('Suscripción %s · %s', candidate.pcode, to_char(month_start, 'YYYY-MM')),
          month_start, v_end, candidate.cur, amount, null,
          'Documento de cobro generado desde la suscripción.');
        outcome := 'issued'; invoice_id := issued.id; invoice_number := issued.invoice_number;
        issued_count := issued_count + 1;
      end if;
    end if;
    return next;
  end loop;

  if not p_dry_run then
    perform habitta_internal.record_platform_audit(
      'saas_invoices.generated_from_subscriptions', 'billing_run', to_char(month_start, 'YYYY-MM'), null,
      format('Cobros del período %s generados: %s', to_char(month_start, 'YYYY-MM'), issued_count),
      jsonb_build_object('period_month', month_start, 'issued', issued_count));
  end if;
end;
$$;
