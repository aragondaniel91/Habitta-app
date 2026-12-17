-- Release F (pilot readiness), F1: onboard the first real customer from Super Admin without manual
-- database work.
--
-- 1. Commercial condition on the customer invitation: 'standard' (today's behaviour) or
--    'free_pilot' with 1 to 12 free months. A free pilot is monthly by construction, takes the
--    guided onboarding path (no self-service trial) and is activated by the operator in one step.
-- 2. platform_start_free_pilot: active subscription, automatic billing off, no billing consent, and
--    a gifted 'free' adjustment for the pilot months (HAB-424), audited. It never creates payments,
--    invoices, receivables or ledger rows.
-- 3. Recurring billing documents honour HAB-424 adjustments: a gifted month is skipped and a coupon
--    bills its effective amount. Before this the generator billed the full contracted amount during
--    a gift, which would have billed a free pilot.
-- 4. The onboarding queue derives "activation pending" from the condominium's subscription. The
--    snapshot was not enough: the web app onboards through create_admin_workspace_v2 and the
--    HAB-484 link trigger, whose snapshot never carries guided_activation, so a guided customer
--    was never flagged; and a flagged one was never cleared after activation.
-- 5. The signed-in customer recovers the condition with the accepted invitation, so the web app
--    does not hand a pilot to the self-service trial.
--
-- Not changed: the self-service trial, existing invitations ('standard'), HAB-484 term enforcement,
-- billing consent rules and every financial table of the condominiums.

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
    'billing_period', invitation.billing_period,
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
  subscription_status text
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
      case
        when ci.onboarding_completed_at is not null then 'completed'
        when ci.status = 'pending' and ci.expires_at <= now() then 'expired'
        else ci.status::text
      end as derived_operational_state,
      -- Completed onboarding still needs the operator when there is no subscription (guided
      -- plan) or, for a free pilot, until the subscription is confirmed and active. A
      -- self-service trial already has its subscription and needs nothing.
      ci.onboarding_completed_at is not null
        and case
          when ci.commercial_condition = 'free_pilot' then not coalesce(
            s.commercial_status = 'confirmed' and s.status in ('active', 'past_due'), false)
          else s.id is null
        end as derived_guided_activation_pending
    from public.customer_invitations ci
    left join public.subscriptions s on s.condominium_id = ci.onboarding_condominium_id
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
    q.current_subscription_status
  from queue q
  order by q.created_at desc;
end;
$$;
revoke all on function public.list_customer_invitations_for_platform() from public, anon;
grant execute on function public.list_customer_invitations_for_platform() to authenticated;

-- ------------------------------------------------------------------ free pilot activation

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

  select * into invitation
    from public.customer_invitations ci
   where ci.onboarding_condominium_id = p_condominium_id and ci.status = 'accepted'
   order by ci.onboarding_completed_at desc
   limit 1;

  select * into current_sub
    from public.subscriptions s where s.condominium_id = p_condominium_id for update;

  if current_sub.id is null then
    -- Guided onboarding created the workspace without a subscription. The plan comes from the
    -- invitation; HAB-484's trigger rejects any other plan or period for that condominium.
    select * into selected_plan
      from public.plans p
     where p.code = lower(btrim(coalesce(p_plan_code, invitation.plan_code, '')))
       and p.is_public;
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
      actor, starts_on, null, 'Release F free pilot: catalogue term after the pilot'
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
    if p_plan_code is not null then
      raise exception using errcode = '22023', message = 'the plan of an existing subscription is not changed here';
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
    -- Automatic billing is switched off and any recorded billing consent is cleared: a pilot never
    -- charges. Activating paid billing later is a separate, explicit platform action.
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

  insert into public.subscription_events(
    subscription_id, condominium_id, event_type, actor_user_id, reason, payload
  ) values (
    current_sub.id, p_condominium_id, 'gifted_access_granted', actor, 'free_pilot',
    jsonb_build_object(
      'adjustment_id', gift.id,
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
      'subscription_id', current_sub.id, 'adjustment_id', gift.id, 'months', p_months,
      'effective_from', starts_on, 'effective_to', ends_on, 'invitation_id', invitation.id
    )
  );

  return jsonb_build_object(
    'subscription_id', current_sub.id,
    'status', current_sub.status,
    'commercial_status', current_sub.commercial_status,
    'auto_bill_enabled', current_sub.auto_bill_enabled,
    'plan_code', current_term.plan_code,
    'pilot_months', p_months,
    'pilot_starts_on', starts_on,
    'pilot_ends_on', ends_on,
    'adjustment_id', gift.id
  );
end;
$$;

revoke all on function public.platform_start_free_pilot(uuid,integer,text,text) from public, anon;
grant execute on function public.platform_start_free_pilot(uuid,integer,text,text) to authenticated, service_role;


-- ------------------------------------------------------------------ recurring billing documents
-- Same signature, result shape, idempotency and exclusions as Super Admin V2, plus the adjustment.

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

    if candidate.status not in ('active', 'past_due') then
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
