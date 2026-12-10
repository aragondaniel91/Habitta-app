-- Commercial Readiness: Super Admin UX/UI V2.
--
-- 1. Configurable trial length (default 30 days, so nothing changes until the founder changes it).
--    The two functions that start a trial are re-created verbatim from their latest definition;
--    only the fixed `interval '30 days'` is replaced by the setting. Trials already running keep
--    the end date they were given.
-- 2. Recurring billing documents generated from subscriptions, on demand, idempotent per
--    subscription and period. They reuse platform_issue_saas_invoice (numbering, validation,
--    due date) and are collection documents, not tax invoices.
-- 3. Read models for the executive dashboard, Customer 360 and the operations center. Only
--    aggregates and staff identities: no resident identity, receivable, payment or ledger row.

-- --------------------------------------------------------------------------- 1. trial length
alter table public.platform_business_settings
  add column trial_days integer not null default 30 check (trial_days between 7 and 90);

create function habitta_internal.trial_duration_days()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select s.trial_days from public.platform_business_settings s where s.id), 30);
$$;

revoke all on function habitta_internal.trial_duration_days() from public, anon, authenticated;

create function public.platform_set_trial_days(p_days integer)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  previous integer;
begin
  perform habitta_internal.require_platform_admin();
  if p_days is null or p_days not between 7 and 90 then
    raise exception 'trial days must be between 7 and 90' using errcode = '22023';
  end if;
  select s.trial_days into previous from public.platform_business_settings s where s.id;
  update public.platform_business_settings s
     set trial_days = p_days, updated_by = auth.uid(), updated_at = now()
   where s.id;
  perform habitta_internal.record_platform_audit(
    'settings.trial_days_changed', 'platform_business_settings', 'trial_days', null,
    format('Duración de la prueba: %s → %s días (solo pruebas nuevas)', previous, p_days),
    jsonb_build_object('previous', previous, 'next', p_days));
  return p_days;
end;
$$;

create or replace function public.platform_start_30_day_trial(
  p_condominium_id uuid,
  p_plan_code text,
  p_billing_period text
)
returns jsonb
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  existing public.subscriptions;
  selected_plan public.plans;
  created public.subscriptions;
  amount numeric(10,2);
  started timestamptz := clock_timestamp();
  ends_at timestamptz;
begin
  perform public.hab424_require_platform_admin();
  perform public.hab424_customer_subscription(p_condominium_id);

  select * into existing from public.subscriptions where condominium_id = p_condominium_id for update;
  if existing.id is not null then
    raise exception using errcode = '23505', message = 'condominium already has a subscription';
  end if;

  select * into selected_plan from public.plans where code = p_plan_code and is_public;
  if selected_plan.code is null then
    raise exception using errcode = '22023', message = 'public plan not found';
  end if;
  if p_billing_period not in ('monthly', 'annual') then
    raise exception using errcode = '22023', message = 'billing period must be monthly or annual';
  end if;

  amount := case when p_billing_period = 'annual'
    then selected_plan.catalog_annual_usd
    else selected_plan.catalog_monthly_usd
  end;
  ends_at := started + make_interval(days => habitta_internal.trial_duration_days());

  insert into public.subscriptions(
    condominium_id, status, commercial_status, trial_starts_at, trial_ends_at,
    current_period_end, auto_bill_enabled
  ) values (
    p_condominium_id, 'trialing', 'not_yet_confirmed', started, ends_at,
    null, false
  ) returning * into created;

  insert into public.subscription_terms(
    subscription_id, plan_code, contracted_period_amount, currency, billing_period,
    contracted_unit_limit, unlimited_units, origin, catalog_reference_amount,
    authorized_by, effective_from, effective_to, note
  ) values (
    created.id, selected_plan.code, amount, 'USD', p_billing_period,
    selected_plan.default_unit_limit, false, 'catalog', amount,
    auth.uid(), current_date, null, 'HAB-424 30-day trial commercial term'
  );

  insert into public.subscription_events(
    subscription_id, condominium_id, event_type, to_status, to_plan, actor_user_id, reason, payload
  ) values (
    created.id, p_condominium_id, 'trial_started', 'trialing', selected_plan.code,
    auth.uid(), 'platform_30_day_trial',
    jsonb_build_object('trial_starts_at', started, 'trial_ends_at', ends_at, 'billing_period', p_billing_period)
  );

  return jsonb_build_object(
    'subscription_id', created.id,
    'status', created.status,
    'commercial_status', created.commercial_status,
    'plan_code', selected_plan.code,
    'billing_period', p_billing_period,
    'contracted_period_amount', amount,
    'trial_starts_at', started,
    'trial_ends_at', ends_at,
    'auto_bill_enabled', false
  );
end;
$$;


create or replace function public.create_self_service_trial_workspace_v1(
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
  normalized_plan_code text := lower(btrim(p_plan_code));
  normalized_billing_period text := lower(btrim(p_billing_period));
  selected_plan public.plans;
  previous_request habitta_internal.self_service_onboarding_requests;
  request_fingerprint text;
  workspace jsonb;
  created_subscription public.subscriptions;
  organization_id uuid;
  condominium_id uuid;
  contracted_amount numeric(10,2);
  trial_started_at timestamptz := clock_timestamp();
  trial_ends_at timestamptz;
  result jsonb;
begin
  if actor is null then
    raise exception using errcode = '42501', message = 'authentication required';
  end if;
  if p_idempotency_key is null then
    raise exception using errcode = '22023', message = 'idempotency key is required';
  end if;

  -- Serialize first-workspace creation per authenticated user. This is a user-scoped lock, not a
  -- global tenant lock, and prevents two different browser retries from both passing the
  -- no-membership check before either transaction commits.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor::text, 437));

  request_fingerprint := pg_catalog.md5(
    pg_catalog.jsonb_build_object(
      'organization_name', btrim(p_organization_name),
      'organization_type', p_organization_type,
      'condominium_name', btrim(p_condominium_name),
      'country_code', upper(p_country_code),
      'address_line1', btrim(p_address_line1),
      'city', btrim(p_city),
      'timezone', btrim(p_timezone),
      'primary_currency_code', upper(p_primary_currency_code),
      'property_topology', p_property_topology::text,
      'plan_code', normalized_plan_code,
      'billing_period', normalized_billing_period,
      'secondary_currency_code', nullif(upper(btrim(coalesce(p_secondary_currency_code, ''))), ''),
      'legal_name', nullif(btrim(coalesce(p_legal_name, '')), ''),
      'legal_id_type', nullif(upper(btrim(coalesce(p_legal_id_type, ''))), ''),
      'legal_id_number', nullif(upper(btrim(coalesce(p_legal_id_number, ''))), ''),
      'address_line2', nullif(btrim(coalesce(p_address_line2, '')), ''),
      'state_region', nullif(btrim(coalesce(p_state_region, '')), ''),
      'municipality', nullif(btrim(coalesce(p_municipality, '')), ''),
      'parish', nullif(btrim(coalesce(p_parish, '')), ''),
      'postal_code', nullif(btrim(coalesce(p_postal_code, '')), ''),
      'declared_unit_count', p_declared_unit_count,
      'declared_building_count', p_declared_building_count,
      'first_building_name', nullif(btrim(coalesce(p_first_building_name, '')), '')
    )::text
  );

  select * into previous_request
  from habitta_internal.self_service_onboarding_requests r
  where r.user_id = actor
    and r.idempotency_key = p_idempotency_key;

  if previous_request.user_id is not null then
    if previous_request.request_fingerprint <> request_fingerprint then
      raise exception using errcode = '22023', message = 'idempotency key reused with different onboarding request';
    end if;
    return previous_request.result_payload;
  end if;

  if exists (
    select 1
    from public.organization_memberships om
    where om.user_id = actor
  ) then
    raise exception using errcode = '23505', message = 'self-service onboarding is only available for the first workspace';
  end if;

  if normalized_plan_code not in ('esencial', 'comunidad') then
    raise exception using errcode = '23514', message = 'selected plan requires guided onboarding';
  end if;

  select * into selected_plan
  from public.plans p
  where p.code = normalized_plan_code
    and p.is_public;

  if selected_plan.code is null then
    raise exception using errcode = '22023', message = 'public plan not found';
  end if;

  if normalized_billing_period not in ('monthly', 'annual') then
    raise exception using errcode = '22023', message = 'billing period must be monthly or annual';
  end if;

  if p_declared_unit_count is not null
    and p_declared_unit_count > selected_plan.default_unit_limit
  then
    raise exception using errcode = '23514', message = 'selected plan unit limit exceeded';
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
  );

  organization_id := (workspace #>> '{organization,id}')::uuid;
  condominium_id := (workspace #>> '{condominium,id}')::uuid;

  if organization_id is null or condominium_id is null then
    raise exception using errcode = 'P0001', message = 'workspace creation did not return required identifiers';
  end if;
  if not exists (
    select 1
    from public.organizations o
    where o.id = organization_id
      and o.account_type = 'customer'
      and o.created_by = actor
  ) then
    raise exception using errcode = '23514', message = 'self-service onboarding requires a customer organization';
  end if;

  contracted_amount := case
    when normalized_billing_period = 'annual' then selected_plan.catalog_annual_usd
    else selected_plan.catalog_monthly_usd
  end;
  trial_ends_at := trial_started_at + make_interval(days => habitta_internal.trial_duration_days());

  insert into public.subscriptions(
    condominium_id,
    status,
    commercial_status,
    trial_starts_at,
    trial_ends_at,
    current_period_end,
    auto_bill_enabled
  ) values (
    condominium_id,
    'trialing',
    'not_yet_confirmed',
    trial_started_at,
    trial_ends_at,
    null,
    false
  ) returning * into created_subscription;

  insert into public.subscription_terms(
    subscription_id,
    plan_code,
    contracted_period_amount,
    currency,
    billing_period,
    contracted_unit_limit,
    unlimited_units,
    origin,
    catalog_reference_amount,
    authorized_by,
    effective_from,
    effective_to,
    note
  ) values (
    created_subscription.id,
    selected_plan.code,
    contracted_amount,
    'USD',
    normalized_billing_period,
    selected_plan.default_unit_limit,
    false,
    'catalog',
    contracted_amount,
    actor,
    current_date,
    null,
    'HAB-437 self-service 30-day trial term'
  );

  insert into public.subscription_events(
    subscription_id,
    condominium_id,
    event_type,
    to_status,
    to_plan,
    actor_user_id,
    reason,
    payload
  ) values (
    created_subscription.id,
    condominium_id,
    'trial_started',
    'trialing',
    selected_plan.code,
    actor,
    'self_service_30_day_trial',
    pg_catalog.jsonb_build_object(
      'trial_starts_at', trial_started_at,
      'trial_ends_at', trial_ends_at,
      'billing_period', normalized_billing_period,
      'onboarding', 'self_service'
    )
  );

  result := workspace || pg_catalog.jsonb_build_object(
    'trial', pg_catalog.jsonb_build_object(
      'subscription_id', created_subscription.id,
      'status', created_subscription.status,
      'commercial_status', created_subscription.commercial_status,
      'plan_code', selected_plan.code,
      'billing_period', normalized_billing_period,
      'contracted_period_amount', contracted_amount,
      'trial_starts_at', trial_started_at,
      'trial_ends_at', trial_ends_at,
      'auto_bill_enabled', false
    )
  );

  insert into habitta_internal.self_service_onboarding_requests(
    user_id,
    idempotency_key,
    request_fingerprint,
    organization_id,
    condominium_id,
    subscription_id,
    result_payload
  ) values (
    actor,
    p_idempotency_key,
    request_fingerprint,
    organization_id,
    condominium_id,
    created_subscription.id,
    result
  );

  return result;
end;
$$;


-- ------------------------------------------------------------- 2. recurring billing documents
-- One call bills one calendar month. Monthly terms are billed every month; annual terms only in
-- the anniversary month of their effective date. Subscriptions billed automatically by the
-- payment provider (auto_bill_enabled), trials, demo and internal accounts are never billed here.
-- Idempotency: a subscription already holding an issued document for the same period start is
-- reported as already_issued; a per-subscription advisory lock serialises concurrent runs.
create function public.platform_generate_subscription_invoices(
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

    if candidate.status not in ('active', 'past_due') then
      outcome := 'skipped_status';
    elsif candidate.commercial_status <> 'confirmed' then
      outcome := 'skipped_not_confirmed';
    elsif candidate.auto_bill_enabled then
      outcome := 'skipped_automatic_billing';
    elsif candidate.amt <= 0 then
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
          month_start, v_end, candidate.cur, candidate.amt, null,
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

-- -------------------------------------------------------------------- 3. read models
create function public.platform_dashboard_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  result jsonb;
begin
  perform habitta_internal.require_platform_admin();
  with customer_subs as (
    select s.*, o.id as org_id, o.name as org_name, c.name as condo_name
    from public.subscriptions s
    join public.condominiums c on c.id = s.condominium_id
    join public.organizations o on o.id = c.organization_id
    where o.account_type = 'customer'
  ), current_terms as (
    select distinct on (st.subscription_id) st.subscription_id, st.contracted_period_amount, st.currency,
           st.billing_period, st.plan_code
    from public.subscription_terms st
    where st.effective_from <= current_date and (st.effective_to is null or st.effective_to >= current_date)
    order by st.subscription_id, st.effective_from desc, st.created_at desc
  )
  select jsonb_build_object(
    'observed_at', now(),
    'organizations', (select coalesce(jsonb_object_agg(x.account_type, x.n), '{}'::jsonb)
      from (select o.account_type::text as account_type, count(*) as n from public.organizations o group by 1) x),
    'subscriptions', (select coalesce(jsonb_object_agg(x.status, x.n), '{}'::jsonb)
      from (select cs.status::text as status, count(*) as n from customer_subs cs group by 1) x),
    'subscriptions_by_plan', (select coalesce(jsonb_agg(jsonb_build_object('plan_code', x.plan_code, 'count', x.n) order by x.n desc), '[]'::jsonb)
      from (select ct.plan_code, count(*) as n from customer_subs cs join current_terms ct on ct.subscription_id = cs.id
            where cs.status in ('active', 'past_due', 'trialing') group by 1) x),
    'mrr', (select coalesce(jsonb_agg(jsonb_build_object('currency', x.currency, 'amount', x.amount)), '[]'::jsonb)
      from (select ct.currency, round(sum(case when ct.billing_period = 'annual' then ct.contracted_period_amount / 12
                                               else ct.contracted_period_amount end), 2) as amount
            from customer_subs cs join current_terms ct on ct.subscription_id = cs.id
            where cs.status in ('active', 'past_due') and cs.commercial_status = 'confirmed'
            group by ct.currency) x),
    'trials_ending', (select coalesce(jsonb_agg(jsonb_build_object('organization_id', x.org_id,
        'organization_name', x.org_name, 'condominium_name', x.condo_name, 'trial_ends_at', x.trial_ends_at)
        order by x.trial_ends_at), '[]'::jsonb)
      from (select cs.org_id, cs.org_name, cs.condo_name, cs.trial_ends_at from customer_subs cs
            where cs.status = 'trialing' and cs.trial_ends_at <= now() + interval '14 days'
            order by cs.trial_ends_at limit 8) x),
    'past_due', (select coalesce(jsonb_agg(jsonb_build_object('organization_id', x.org_id,
        'organization_name', x.org_name, 'condominium_name', x.condo_name)), '[]'::jsonb)
      from (select cs.org_id, cs.org_name, cs.condo_name from customer_subs cs where cs.status = 'past_due' limit 8) x),
    'collections_by_month', (select coalesce(jsonb_agg(jsonb_build_object('month', x.month, 'currency', x.currency,
        'amount', x.amount) order by x.month, x.currency), '[]'::jsonb)
      from (select to_char(date_trunc('month', p.received_on), 'YYYY-MM') as month, p.currency, sum(p.amount) as amount
            from public.saas_payments_received p
            where p.reversed_at is null and p.received_on >= (date_trunc('month', now()) - interval '5 months')::date
            group by 1, 2) x),
    'invoicing', (select coalesce(jsonb_agg(to_jsonb(b)), '[]'::jsonb) from (
      select i.currency,
             sum(bal.outstanding_amount) filter (where bal.payment_state in ('pending', 'partially_paid', 'overdue')) as outstanding,
             sum(bal.outstanding_amount) filter (where bal.payment_state = 'overdue') as overdue,
             count(*) filter (where bal.payment_state = 'overdue') as overdue_count,
             count(*) filter (where i.status = 'issued' and i.due_date between current_date and current_date + 7
                              and bal.outstanding_amount > 0) as due_next_7_days
      from public.saas_invoices i join public.saas_invoice_balances bal on bal.invoice_id = i.id
      group by i.currency) b),
    'support', jsonb_build_object(
      'open', (select count(*) from public.support_requests r where r.status in ('open', 'in_progress', 'waiting_customer')),
      'urgent', (select count(*) from public.support_requests r where r.priority in ('urgent', 'high') and r.status in ('open', 'in_progress')),
      'unassigned', (select count(*) from public.support_requests r where r.assigned_to is null and r.status = 'open'),
      'demo_requests_open', (select count(*) from public.support_requests r where r.category = 'sales_demo' and r.status in ('open', 'in_progress'))),
    'onboarding', jsonb_build_object(
      'pending', (select count(*) from public.customer_invitations i where i.status = 'pending' and i.expires_at > now()),
      'expiring_3_days', (select count(*) from public.customer_invitations i where i.status = 'pending'
                          and i.expires_at between now() and now() + interval '3 days'),
      'accepted_30_days', (select count(*) from public.customer_invitations i where i.status = 'accepted'
                           and i.accepted_at > now() - interval '30 days')),
    'legal', jsonb_build_object(
      'terms_current', exists (select 1 from public.legal_document_states d where d.kind = 'terms' and d.lifecycle_state = 'current'),
      'privacy_current', exists (select 1 from public.legal_document_states d where d.kind = 'privacy' and d.lifecycle_state = 'current')),
    'trial_days', habitta_internal.trial_duration_days()
  ) into result;
  return result;
end;
$$;

-- Everything Customer 360 shows beyond the commercial read model of HAB-464. Staff identities
-- only: residents are counted, never listed.
create function public.platform_get_customer_workspace(p_organization uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  result jsonb;
begin
  perform habitta_internal.require_platform_admin();
  if not exists (select 1 from public.organizations o where o.id = p_organization) then
    raise exception 'organization not found' using errcode = 'P0002';
  end if;
  select jsonb_build_object(
    'invoices', (select coalesce(jsonb_agg(to_jsonb(x) order by x.issued_at desc), '[]'::jsonb) from (
      select i.id, i.invoice_number, i.condominium_id, c.name as condominium_name, i.plan_code, i.description,
             i.period_start, i.period_end, i.currency, i.amount, b.paid_amount, b.outstanding_amount,
             b.payment_state, i.issued_at, i.due_date
      from public.saas_invoices i
      join public.saas_invoice_balances b on b.invoice_id = i.id
      left join public.condominiums c on c.id = i.condominium_id
      where i.organization_id = p_organization
      order by i.issued_at desc limit 50) x),
    'payments', (select coalesce(jsonb_agg(to_jsonb(x) order by x.received_on desc), '[]'::jsonb) from (
      select p.id, i.invoice_number, p.amount, p.currency, p.method, p.reference, p.received_on, p.reversed_at
      from public.saas_payments_received p
      join public.saas_invoices i on i.id = p.invoice_id
      where i.organization_id = p_organization
      order by p.received_on desc limit 50) x),
    'staff', (select coalesce(jsonb_agg(to_jsonb(x) order by x.scope, x.email), '[]'::jsonb) from (
      select 'organization' as scope, om.user_id, lower(u.email) as email, om.role::text as role,
             null::text as condominium_name, u.last_sign_in_at, u.banned_until
      from public.organization_memberships om join auth.users u on u.id = om.user_id
      where om.organization_id = p_organization
      union all
      select 'condominium', cm.user_id, lower(u.email), cm.role::text, c.name, u.last_sign_in_at, u.banned_until
      from public.condominium_memberships cm
      join public.condominiums c on c.id = cm.condominium_id
      join auth.users u on u.id = cm.user_id
      where c.organization_id = p_organization
        and cm.role in ('condominium_admin', 'accountant', 'assistant', 'payment_reviewer', 'board_member')) x),
    'resident_count', (select count(distinct cm.user_id) from public.condominium_memberships cm
      join public.condominiums c on c.id = cm.condominium_id
      where c.organization_id = p_organization
        and cm.role::text in ('owner', 'tenant', 'family_member', 'authorized_occupant')),
    'support', (select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc), '[]'::jsonb) from (
      select r.id, r.reference, r.category, r.priority, r.status, r.subject, r.created_at, r.updated_at
      from public.support_requests r where r.organization_id = p_organization
      order by r.created_at desc limit 50) x),
    'announcements', (select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc), '[]'::jsonb) from (
      select a.id, a.title, a.status, a.published_at, a.created_at
      from public.platform_announcements a
      where a.audience = 'all_customers' and a.status = 'published' or a.organization_id = p_organization
      order by a.created_at desc limit 20) x),
    'audit', (select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc), '[]'::jsonb) from (
      select e.action, e.summary, e.created_at, lower(u.email) as actor_email
      from public.platform_admin_audit_events e left join auth.users u on u.id = e.actor_user_id
      where e.organization_id = p_organization
      order by e.created_at desc limit 50) x)
  ) into result;
  return result;
end;
$$;

-- The operations center: platform_get_health plus the signals the console can actually observe.
create function public.platform_get_operations_health()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform habitta_internal.require_platform_admin();
  return public.platform_get_health() || jsonb_build_object(
    'stripe_connect', jsonb_build_object(
      'connections_by_status', (select coalesce(jsonb_object_agg(x.status, x.n), '{}'::jsonb)
        from (select c.connection_status as status, count(*) as n from public.condominium_collection_provider_connections c group by 1) x),
      'events_24h', (select count(*) from public.payment_provider_events e where e.received_at > now() - interval '24 hours'),
      'last_event_at', (select max(e.received_at) from public.payment_provider_events e),
      'open_alerts', (select count(*) from public.payment_provider_alerts a where a.acknowledged_at is null)),
    'scheduled_work', jsonb_build_object(
      'last_notification_processed_at', (select max(e.processed_at) from public.notification_events e),
      'expired_trials_pending', (select count(*) from public.subscriptions s
        where s.status = 'trialing' and s.trial_ends_at < now()))
  );
end;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.platform_set_trial_days(integer)',
    'public.platform_generate_subscription_invoices(date, boolean)',
    'public.platform_dashboard_summary()',
    'public.platform_get_customer_workspace(uuid)',
    'public.platform_get_operations_health()'
  ] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end;
$$;
