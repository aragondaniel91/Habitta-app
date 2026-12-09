-- Commercial Readiness CR-P (F1, with the data model F3/F4 need): condominium payment providers on
-- top of the existing Payment Connector Hub. First provider: Stripe Connect with direct charges, so
-- the charge belongs to the condominium's own Stripe account and Habitta never holds its funds.
--
-- Founder decisions STR-01..STR-06 and CR-D08 (2026-12-09):
--   STR-01 one connected account per condominium, never shared; replacing a connection keeps the
--          old one (status 'replaced') with its charges and history; foreign accounts allowed when
--          the provider enables them. The account country is reported by the provider, not chosen.
--   STR-02 human approval stays. A charge confirmed by the provider moves the payment from draft to
--          submitted through the existing submit_payment(); approval, allocations, receipts and the
--          ledger are untouched. Refunded, disputed or unconfirmed charges block approval.
--   STR-03 processing cost configurable per condominium, connection and currency: absorbed by the
--          condominium, paid by the resident, or shared by percentage. Any resident share requires
--          an explicit, attributable eligibility confirmation; otherwise it stays disabled. The
--          surcharge is recorded apart from the payment, so it never creates credit or inflates a
--          charge. Rates are configuration, never constants.
--   STR-04 Habitta's own per-payment commission exists only as a column pinned to zero.
--   STR-05 condominium Connect data lives here; Habitta SaaS billing stays in habitta_internal.
--   Test isolation: a sandbox connection only accepts test-mode provider data and a production
--   connection only live-mode data, enforced below and again by the Worker per environment.

-- ------------------------------------------------------------------ provider definitions
create table public.payment_provider_definitions (
  provider_key text primary key check (provider_key ~ '^[a-z0-9][a-z0-9_-]{1,31}$'),
  display_name text not null,
  charge_model text not null check (charge_model in ('direct_charges')),
  -- The account country comes from the provider; Habitta does not restrict it by condominium country.
  country_policy text not null check (country_policy in ('provider_reported')),
  supports_resident_surcharge boolean not null default false,
  availability text not null default 'test_only' check (availability in ('test_only', 'live', 'disabled')),
  documentation_url text not null check (documentation_url ~ '^https://'),
  created_at timestamptz not null default now()
);
insert into public.payment_provider_definitions
  (provider_key, display_name, charge_model, country_policy, supports_resident_surcharge, availability, documentation_url)
values
  ('stripe_connect', 'Stripe Connect', 'direct_charges', 'provider_reported', true, 'test_only',
   'https://docs.stripe.com/connect/direct-charges');

alter table public.payment_provider_definitions enable row level security;
revoke all on public.payment_provider_definitions from public, anon, authenticated;
grant select on public.payment_provider_definitions to authenticated;
create policy payment_provider_definitions_read on public.payment_provider_definitions
  for select to authenticated using (true);

-- --------------------------------------------------------------- connection lifecycle (STR-01)
alter table public.condominium_collection_provider_connections
  drop constraint if exists collection_provider_connections_phase1_non_operational;
-- The foundation declared the status check inline; its generated name is truncated, so drop it by
-- definition rather than by a guessed name.
do $$
declare
  c record;
begin
  for c in
    select con.conname from pg_constraint con
    where con.conrelid = 'public.condominium_collection_provider_connections'::regclass
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) like '%connection_status%'
  loop
    execute format('alter table public.condominium_collection_provider_connections drop constraint %I', c.conname);
  end loop;
end;
$$;

alter table public.condominium_collection_provider_connections
  add column condominium_id uuid,
  add column account_country_code text check (account_country_code is null or account_country_code ~ '^[A-Z]{2}$'),
  add column default_currency text check (default_currency is null or default_currency ~ '^[A-Z]{3}$'),
  add column supported_currencies text[] not null default '{}',
  add column livemode boolean,
  add column charges_enabled boolean not null default false,
  add column payouts_enabled boolean not null default false,
  add column capabilities jsonb not null default '{}'::jsonb check (jsonb_typeof(capabilities) = 'object'),
  add column requirements_due jsonb not null default '[]'::jsonb check (jsonb_typeof(requirements_due) = 'array'),
  add column disabled_reason text check (disabled_reason is null or char_length(disabled_reason) <= 200),
  add column last_synced_at timestamptz,
  add column activated_at timestamptz,
  add column replaced_by uuid references public.condominium_collection_provider_connections(id),
  add column replaced_at timestamptz,
  add constraint condominium_collection_provider_connections_condominium_fkey
    foreign key (condominium_id, organization_id) references public.condominiums(id, organization_id) on delete cascade,
  add constraint condominium_collection_provider_connections_status_check check (
    connection_status in ('pending', 'onboarding', 'verifying', 'connected', 'requires_attention', 'disabled', 'replaced')),
  -- Phase 1 catalog placeholders stay pending or disabled. Anything operational is a provider-backed
  -- connection of exactly one condominium with the provider's account id.
  add constraint condominium_collection_provider_connections_operational_shape check (
    connection_status in ('pending', 'disabled')
    or (condominium_id is not null and provider_account_reference is not null)
  ),
  add constraint condominium_collection_provider_connections_livemode_shape check (
    livemode is null or livemode = (environment = 'production')
  ),
  add constraint condominium_collection_provider_connections_replaced_shape check (
    (connection_status = 'replaced') = (replaced_at is not null)
  );

-- One live connection per condominium, provider and environment; one condominium per account.
create unique index collection_provider_connections_one_active_per_condominium
  on public.condominium_collection_provider_connections (condominium_id, provider_key, environment)
  where condominium_id is not null and connection_status not in ('disabled', 'replaced');
create unique index collection_provider_connections_account_not_shared
  on public.condominium_collection_provider_connections (provider_key, environment, provider_account_reference)
  where provider_account_reference is not null and connection_status not in ('disabled', 'replaced');
create unique index collection_provider_connections_account_lookup
  on public.condominium_collection_provider_connections (provider_key, environment, provider_account_reference, created_at);

-- A provider payment method points to its connection.
alter table public.condominium_payment_methods
  add column provider_connection_id uuid references public.condominium_collection_provider_connections(id),
  add constraint condominium_payment_methods_provider_shape check (
    (method_type = 'card_processor') = (provider_connection_id is not null)
  );

-- ------------------------------------------------------------- processing fee policy (STR-03)
create table public.payment_processing_fee_policies (
  id uuid primary key default gen_random_uuid(),
  condominium_id uuid not null references public.condominiums(id) on delete cascade,
  connection_id uuid not null references public.condominium_collection_provider_connections(id) on delete cascade,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  mode text not null check (mode in ('condominium_absorbs', 'resident_pays', 'shared')),
  resident_share_percent numeric(5, 2) not null check (resident_share_percent between 0 and 100),
  -- Provider pricing as configured by the condominium from its own contract: basis points + fixed.
  provider_percent_bps integer not null check (provider_percent_bps between 0 and 2000),
  provider_fixed_amount numeric(12, 2) not null check (provider_fixed_amount >= 0),
  surcharge_eligibility text not null default 'unconfirmed'
    check (surcharge_eligibility in ('unconfirmed', 'confirmed', 'prohibited')),
  eligibility_confirmed_by uuid references auth.users(id) on delete set null,
  eligibility_confirmed_at timestamptz,
  eligibility_basis text check (eligibility_basis is null or char_length(btrim(eligibility_basis)) between 10 and 1000),
  -- STR-04: Habitta commission per payment is disabled and pinned to zero until the founder
  -- authorizes it through a reviewed migration.
  habitta_fee_bps integer not null default 0 check (habitta_fee_bps = 0),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (connection_id, currency),
  constraint payment_processing_fee_policies_mode_shape check (
    (mode = 'condominium_absorbs' and resident_share_percent = 0)
    or (mode = 'resident_pays' and resident_share_percent = 100)
    or (mode = 'shared' and resident_share_percent > 0 and resident_share_percent < 100)
  ),
  -- Any amount charged to the resident needs an attributable confirmation that it is allowed.
  constraint payment_processing_fee_policies_surcharge_allowed check (
    mode = 'condominium_absorbs'
    or (surcharge_eligibility = 'confirmed' and eligibility_confirmed_by is not null
        and eligibility_confirmed_at is not null and eligibility_basis is not null)
  )
);

-- ------------------------------------------------------------------- money helpers (pure)
create function public.currency_minor_units(p_currency text)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case when upper(p_currency) in (
    'BIF', 'CLP', 'DJF', 'GNF', 'JPY', 'KMF', 'KRW', 'MGA', 'PYG', 'RWF', 'UGX', 'VND', 'VUV', 'XAF', 'XOF', 'XPF'
  ) then 0 else 2 end;
$$;

-- Surcharge for a principal under a policy. The provider applies its percentage to the total that
-- includes the surcharge, so the resident share is grossed up; the result is the smallest amount,
-- in the currency's minor unit, whose estimated net still covers the principal. Estimates only:
-- the real fee comes from the provider after the charge.
create function public.calculate_processing_surcharge(
  p_principal numeric,
  p_currency text,
  p_mode text,
  p_resident_share_percent numeric,
  p_provider_percent_bps integer,
  p_provider_fixed_amount numeric
) returns table (surcharge numeric, gross numeric, estimated_provider_fee numeric, estimated_net numeric)
language plpgsql
immutable
set search_path = ''
as $$
declare
  digits integer := public.currency_minor_units(p_currency);
  step numeric := power(10::numeric, -digits);
  rate numeric := coalesce(p_provider_percent_bps, 0)::numeric / 10000;
  fixed numeric := coalesce(p_provider_fixed_amount, 0);
  full_gross numeric;
  full_fee numeric;
  share numeric := coalesce(p_resident_share_percent, 0) / 100;
  s numeric;
  g numeric;
  guard integer := 0;
begin
  if p_principal is null or p_principal <= 0 or round(p_principal, digits) <> p_principal then
    raise exception 'principal must be positive in the currency minor unit' using errcode = '22023';
  end if;
  if rate >= 1 then
    raise exception 'provider rate must be below 100%%' using errcode = '22023';
  end if;
  if p_mode = 'condominium_absorbs' or share = 0 then
    g := p_principal;
    s := 0;
  else
    full_gross := round((p_principal + fixed) / (1 - rate), digits);
    while round(full_gross * rate + fixed, digits) + p_principal > full_gross and guard < 100 loop
      full_gross := full_gross + step;
      guard := guard + 1;
    end loop;
    full_fee := full_gross - p_principal;
    s := case when share >= 1 then full_fee else round(full_fee * share, digits) end;
    g := p_principal + s;
  end if;
  surcharge := s;
  gross := g;
  estimated_provider_fee := round(g * rate + fixed, digits);
  estimated_net := g - estimated_provider_fee;
  return next;
end;
$$;

-- --------------------------------------------------------------------------- provider charges
create table public.provider_payment_charges (
  id uuid primary key default gen_random_uuid(),
  condominium_id uuid not null references public.condominiums(id) on delete cascade,
  connection_id uuid not null references public.condominium_collection_provider_connections(id) on delete cascade,
  payment_id uuid not null,
  provider_key text not null,
  environment text not null check (environment in ('sandbox', 'production')),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  principal_amount numeric(18, 2) not null check (principal_amount > 0),
  surcharge_amount numeric(18, 2) not null default 0 check (surcharge_amount >= 0),
  gross_amount numeric(18, 2) not null check (gross_amount > 0),
  fee_mode text not null,
  estimated_provider_fee numeric(18, 2) not null default 0,
  habitta_fee_amount numeric(18, 2) not null default 0 check (habitta_fee_amount = 0),
  status text not null default 'initiated' check (status in (
    'initiated', 'processing', 'succeeded', 'failed', 'canceled', 'refunded', 'partially_refunded',
    'disputed', 'dispute_won', 'dispute_lost')),
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 180),
  provider_checkout_session_id text,
  provider_payment_intent_id text,
  provider_charge_id text,
  provider_balance_transaction_id text,
  actual_provider_fee numeric(18, 2),
  net_amount numeric(18, 2),
  refunded_amount numeric(18, 2) not null default 0 check (refunded_amount >= 0),
  disputed_amount numeric(18, 2) not null default 0 check (disputed_amount >= 0),
  payout_id text,
  payout_status text check (payout_status is null or payout_status in ('pending', 'in_transit', 'paid', 'failed', 'canceled')),
  payout_arrival_date date,
  reconciliation_difference numeric(18, 2),
  last_provider_event_at timestamptz,
  failure_reason text check (failure_reason is null or char_length(failure_reason) <= 300),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  succeeded_at timestamptz,
  unique (condominium_id, idempotency_key),
  foreign key (payment_id, condominium_id) references public.payments(id, condominium_id) on delete cascade,
  constraint provider_payment_charges_gross_shape check (gross_amount = principal_amount + surcharge_amount + habitta_fee_amount)
);
create unique index provider_payment_charges_intent_once
  on public.provider_payment_charges (provider_key, environment, provider_payment_intent_id)
  where provider_payment_intent_id is not null;
create unique index provider_payment_charges_session_once
  on public.provider_payment_charges (provider_key, environment, provider_checkout_session_id)
  where provider_checkout_session_id is not null;
-- One open attempt per payment: a new attempt only after the previous failed or was canceled.
create unique index provider_payment_charges_one_open_per_payment
  on public.provider_payment_charges (payment_id)
  where status not in ('failed', 'canceled');

create table public.payment_provider_events (
  id uuid primary key default gen_random_uuid(),
  provider_key text not null,
  environment text not null check (environment in ('sandbox', 'production')),
  livemode boolean not null,
  provider_event_id text not null check (char_length(provider_event_id) between 3 and 255),
  event_type text not null check (char_length(event_type) between 3 and 120),
  provider_account_reference text,
  occurred_at timestamptz not null,
  received_at timestamptz not null default now(),
  payload_sha256 text not null check (payload_sha256 ~ '^[0-9a-f]{64}$'),
  processing_status text not null check (processing_status in ('processed', 'ignored', 'rejected', 'out_of_order')),
  rejection_reason text check (rejection_reason is null or char_length(rejection_reason) <= 300),
  connection_id uuid references public.condominium_collection_provider_connections(id) on delete set null,
  charge_id uuid references public.provider_payment_charges(id) on delete set null,
  unique (provider_key, provider_event_id)
);

create table public.payment_provider_alerts (
  id uuid primary key default gen_random_uuid(),
  condominium_id uuid not null references public.condominiums(id) on delete cascade,
  charge_id uuid references public.provider_payment_charges(id) on delete set null,
  connection_id uuid references public.condominium_collection_provider_connections(id) on delete set null,
  kind text not null check (kind in (
    'refund', 'dispute_opened', 'dispute_closed', 'amount_mismatch', 'currency_mismatch',
    'account_requires_attention', 'payout_failed', 'reconciliation_difference', 'approved_then_refunded')),
  message text not null check (char_length(message) between 3 and 500),
  created_at timestamptz not null default now(),
  acknowledged_at timestamptz,
  acknowledged_by uuid references auth.users(id) on delete set null
);
create index payment_provider_alerts_open_idx on public.payment_provider_alerts (condominium_id) where acknowledged_at is null;

alter table public.payment_processing_fee_policies enable row level security;
alter table public.provider_payment_charges enable row level security;
alter table public.payment_provider_events enable row level security;
alter table public.payment_provider_alerts enable row level security;
revoke all on public.payment_processing_fee_policies, public.provider_payment_charges,
  public.payment_provider_events, public.payment_provider_alerts from public, anon, authenticated;
grant select on public.payment_processing_fee_policies, public.provider_payment_charges,
  public.payment_provider_alerts to authenticated;

-- Finance staff of the condominium (same audience as the connection metadata) or the resident who
-- owns the payment for its own charge.
create policy payment_processing_fee_policies_read on public.payment_processing_fee_policies
  for select to authenticated using (public.can_review_payments(condominium_id));
create policy provider_payment_charges_read on public.provider_payment_charges
  for select to authenticated using (
    public.can_review_payments(condominium_id)
    or exists (select 1 from public.payments p where p.id = payment_id and p.submitted_by_user_id = auth.uid())
  );
create policy payment_provider_alerts_read on public.payment_provider_alerts
  for select to authenticated using (public.can_review_payments(condominium_id));

-- ---------------------------------------------------------- approval guard (STR-02, sec. 11)
create function habitta_internal.provider_charge_approval_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  charge_status text;
begin
  if new.status = 'approved' and old.status is distinct from 'approved' then
    select c.status into charge_status
      from public.provider_payment_charges c
      where c.payment_id = new.id
      order by c.created_at desc limit 1;
    if charge_status is not null and charge_status not in ('succeeded', 'dispute_won') then
      raise exception 'provider charge is %; the payment cannot be approved', charge_status
        using errcode = '55000';
    end if;
  end if;
  return new;
end;
$$;
create trigger payments_provider_charge_approval_guard
  before update of status on public.payments
  for each row execute function habitta_internal.provider_charge_approval_guard();

-- ------------------------------------------------------------------- authorization helpers
create function habitta_internal.can_manage_condominium_providers(p_condominium uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.condominiums c
    where c.id = p_condominium
      and public.can_manage_collection_provider_connections(c.organization_id, array[c.id])
  );
$$;
revoke all on function habitta_internal.can_manage_condominium_providers(uuid) from public, anon, authenticated;

-- ------------------------------------------------------------ connection management (users)
create function public.list_condominium_payment_providers(p_condominium uuid)
returns table (
  connection_id uuid, provider_key text, display_name text, environment text, status text,
  account_reference text, account_country_code text, default_currency text, supported_currencies text[],
  charges_enabled boolean, payouts_enabled boolean, capabilities jsonb, requirements_due jsonb,
  disabled_reason text, last_synced_at timestamptz, activated_at timestamptz, replaced_by uuid,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.can_review_payments(p_condominium) then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  return query
    select c.id, c.provider_key, c.display_label, c.environment, c.connection_status,
           -- Only the tail of the account id is shown in the browser.
           case when c.provider_account_reference is null then null
                else '…' || right(c.provider_account_reference, 6) end,
           c.account_country_code, c.default_currency, c.supported_currencies, c.charges_enabled,
           c.payouts_enabled, c.capabilities, c.requirements_due, c.disabled_reason, c.last_synced_at,
           c.activated_at, c.replaced_by, c.created_at
    from public.condominium_collection_provider_connections c
    where c.condominium_id = p_condominium
    order by c.created_at desc;
end;
$$;

-- Starts a provider connection for one condominium. With p_replace the current live connection of
-- the same provider and environment is kept as 'replaced' (history preserved), never deleted.
create function public.begin_provider_connection(
  p_condominium uuid,
  p_provider text,
  p_environment text,
  p_replace boolean default false
) returns public.condominium_collection_provider_connections
language plpgsql
security definer
set search_path = ''
as $$
declare
  definition public.payment_provider_definitions;
  existing public.condominium_collection_provider_connections;
  created public.condominium_collection_provider_connections;
  org uuid;
begin
  if not habitta_internal.can_manage_condominium_providers(p_condominium) then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  select * into definition from public.payment_provider_definitions d where d.provider_key = p_provider;
  if definition.provider_key is null or definition.availability = 'disabled' then
    raise exception 'payment provider not available' using errcode = '22023';
  end if;
  if p_environment not in ('sandbox', 'production') then
    raise exception 'unsupported environment' using errcode = '22023';
  end if;
  if p_environment = 'production' and definition.availability <> 'live' then
    raise exception 'live payments with this provider are not enabled yet' using errcode = '55000';
  end if;
  select c.organization_id into org from public.condominiums c where c.id = p_condominium;
  select * into existing from public.condominium_collection_provider_connections c
    where c.condominium_id = p_condominium and c.provider_key = p_provider and c.environment = p_environment
      and c.connection_status not in ('disabled', 'replaced')
    for update;
  if existing.id is not null and existing.provider_account_reference is null then
    -- An unfinished start: resume it.
    return existing;
  end if;
  if existing.id is not null and not coalesce(p_replace, false) then
    raise exception 'the condominium already has an active connection for this provider' using errcode = '23505';
  end if;

  if existing.id is not null then
    -- Retire the current connection first (the one-active index forbids two), then link it below.
    update public.condominium_collection_provider_connections c
      set connection_status = 'replaced', replaced_at = now(), updated_by = auth.uid(), updated_at = now()
      where c.id = existing.id;
  end if;
  insert into public.condominium_collection_provider_connections
    (organization_id, condominium_id, provider_key, display_label, environment, connection_status,
     created_by, updated_by)
  values (org, p_condominium, p_provider,
    definition.display_name || ' · ' || case p_environment when 'sandbox' then 'prueba' else 'producción' end
      || ' · ' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8),
    p_environment, 'pending', auth.uid(), auth.uid())
  returning * into created;
  insert into public.condominium_collection_provider_connection_assignments
    (connection_id, condominium_id, organization_id, assigned_by)
  values (created.id, p_condominium, org, auth.uid());

  if existing.id is not null then
    update public.condominium_collection_provider_connections c
      set replaced_by = created.id
      where c.id = existing.id;
    update public.condominium_payment_methods m set is_active = false, updated_at = now()
      where m.provider_connection_id = existing.id;
    insert into public.collection_provider_connection_events (connection_id, organization_id, actor_user_id, event_type, metadata)
    values (existing.id, org, auth.uid(), 'disabled', jsonb_build_object('reason', 'replaced', 'replaced_by', created.id));
  end if;
  insert into public.collection_provider_connection_events (connection_id, organization_id, actor_user_id, event_type, metadata)
  values (created.id, org, auth.uid(), 'created', jsonb_build_object('provider_key', p_provider,
    'environment', p_environment, 'replaces', existing.id));
  return created;
end;
$$;

create function public.disable_provider_connection(p_connection uuid)
returns public.condominium_collection_provider_connections
language plpgsql
security definer
set search_path = ''
as $$
declare
  connection public.condominium_collection_provider_connections;
begin
  select * into connection from public.condominium_collection_provider_connections c where c.id = p_connection for update;
  if connection.id is null or connection.condominium_id is null
     or not habitta_internal.can_manage_condominium_providers(connection.condominium_id) then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  if connection.connection_status in ('disabled', 'replaced') then
    return connection;
  end if;
  update public.condominium_collection_provider_connections c
    set connection_status = 'disabled', updated_by = auth.uid(), updated_at = now()
    where c.id = connection.id returning * into connection;
  update public.condominium_payment_methods m set is_active = false, updated_at = now()
    where m.provider_connection_id = connection.id;
  insert into public.collection_provider_connection_events (connection_id, organization_id, actor_user_id, event_type, metadata)
  values (connection.id, connection.organization_id, auth.uid(), 'disabled', '{}'::jsonb);
  return connection;
end;
$$;

-- Fee policy per connection and currency. Resident share needs an attributable confirmation.
create function public.save_processing_fee_policy(
  p_connection uuid,
  p_currency text,
  p_mode text,
  p_resident_share_percent numeric,
  p_provider_percent_bps integer,
  p_provider_fixed_amount numeric,
  p_confirm_surcharge_eligibility boolean default false,
  p_eligibility_basis text default null
) returns public.payment_processing_fee_policies
language plpgsql
security definer
set search_path = ''
as $$
declare
  connection public.condominium_collection_provider_connections;
  definition public.payment_provider_definitions;
  policy public.payment_processing_fee_policies;
  share numeric := case p_mode when 'condominium_absorbs' then 0 when 'resident_pays' then 100
                     else coalesce(p_resident_share_percent, 0) end;
begin
  select * into connection from public.condominium_collection_provider_connections c where c.id = p_connection;
  if connection.id is null or connection.condominium_id is null
     or not habitta_internal.can_manage_condominium_providers(connection.condominium_id) then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  select * into definition from public.payment_provider_definitions d where d.provider_key = connection.provider_key;
  if p_mode <> 'condominium_absorbs' and not definition.supports_resident_surcharge then
    raise exception 'this provider does not support a resident surcharge' using errcode = '22023';
  end if;
  if p_mode <> 'condominium_absorbs' and not coalesce(p_confirm_surcharge_eligibility, false) then
    raise exception 'resident surcharge requires confirming that it is allowed for this account, country and method'
      using errcode = '55000';
  end if;
  insert into public.payment_processing_fee_policies as f (
    condominium_id, connection_id, currency, mode, resident_share_percent, provider_percent_bps,
    provider_fixed_amount, surcharge_eligibility, eligibility_confirmed_by, eligibility_confirmed_at,
    eligibility_basis, created_by)
  values (
    connection.condominium_id, connection.id, upper(btrim(p_currency)), p_mode, share,
    p_provider_percent_bps, coalesce(p_provider_fixed_amount, 0),
    case when p_mode = 'condominium_absorbs' then 'unconfirmed' else 'confirmed' end,
    case when p_mode = 'condominium_absorbs' then null else auth.uid() end,
    case when p_mode = 'condominium_absorbs' then null else now() end,
    case when p_mode = 'condominium_absorbs' then null else nullif(btrim(p_eligibility_basis), '') end,
    auth.uid())
  on conflict (connection_id, currency) do update set
    mode = excluded.mode,
    resident_share_percent = excluded.resident_share_percent,
    provider_percent_bps = excluded.provider_percent_bps,
    provider_fixed_amount = excluded.provider_fixed_amount,
    surcharge_eligibility = excluded.surcharge_eligibility,
    eligibility_confirmed_by = excluded.eligibility_confirmed_by,
    eligibility_confirmed_at = excluded.eligibility_confirmed_at,
    eligibility_basis = excluded.eligibility_basis,
    updated_at = now()
  returning * into policy;
  return policy;
end;
$$;

-- Creates (or reactivates) the card payment method for a connected account and currency.
create function public.activate_provider_payment_method(
  p_connection uuid,
  p_currency text,
  p_display_name text
) returns public.condominium_payment_methods
language plpgsql
security definer
set search_path = ''
as $$
declare
  connection public.condominium_collection_provider_connections;
  method public.condominium_payment_methods;
  v_currency text := upper(btrim(p_currency));
begin
  select * into connection from public.condominium_collection_provider_connections c where c.id = p_connection;
  if connection.id is null or connection.condominium_id is null
     or not habitta_internal.can_manage_condominium_providers(connection.condominium_id) then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  if connection.connection_status <> 'connected' then
    raise exception 'the account is not ready to accept payments' using errcode = '55000';
  end if;
  if not (v_currency = connection.default_currency or v_currency = any(connection.supported_currencies)) then
    raise exception 'currency not supported by the connected account' using errcode = '22023';
  end if;
  if not exists (select 1 from public.payment_processing_fee_policies f
                 where f.connection_id = connection.id and f.currency = v_currency) then
    raise exception 'configure the processing fee policy for this currency first' using errcode = '55000';
  end if;
  select * into method from public.condominium_payment_methods m
    where m.provider_connection_id = connection.id and m.currency_code = v_currency
    order by m.created_at desc limit 1;
  if method.id is null then
    insert into public.condominium_payment_methods (condominium_id, method_type, display_name, currency_code,
      instructions, requires_reference, requires_proof, is_active, created_by, provider_connection_id)
    values (connection.condominium_id, 'card_processor', btrim(p_display_name), v_currency,
      'Pago con tarjeta procesado por ' || (select d.display_name from public.payment_provider_definitions d where d.provider_key = connection.provider_key),
      false, false, true, auth.uid(), connection.id)
    returning * into method;
  else
    update public.condominium_payment_methods m set is_active = true, display_name = btrim(p_display_name), updated_at = now()
      where m.id = method.id returning * into method;
  end if;
  return method;
end;
$$;

-- Preview for the resident before paying: obligations total, surcharge, total, currency, method.
create function public.preview_provider_charge(p_payment uuid)
returns table (
  payment_id uuid, currency text, principal numeric, surcharge numeric, gross numeric,
  fee_mode text, method_name text, connection_ready boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  p public.payments;
  m public.condominium_payment_methods;
  connection public.condominium_collection_provider_connections;
  policy public.payment_processing_fee_policies;
  calc record;
begin
  select * into p from public.payments x where x.id = p_payment;
  if p.id is null or not (public.can_submit_payment(p.unit_id) or public.can_review_payments(p.condominium_id)) then
    raise exception 'payment not found' using errcode = 'P0002';
  end if;
  select * into m from public.condominium_payment_methods x where x.id = p.payment_method_id;
  if m.method_type <> 'card_processor' then
    raise exception 'the payment method is not processed by a provider' using errcode = '22023';
  end if;
  select * into connection from public.condominium_collection_provider_connections c where c.id = m.provider_connection_id;
  select * into policy from public.payment_processing_fee_policies f
    where f.connection_id = connection.id and f.currency = p.original_currency_code;
  select * into calc from public.calculate_processing_surcharge(p.original_amount, p.original_currency_code,
    coalesce(policy.mode, 'condominium_absorbs'), coalesce(policy.resident_share_percent, 0),
    coalesce(policy.provider_percent_bps, 0), coalesce(policy.provider_fixed_amount, 0));
  payment_id := p.id;
  currency := p.original_currency_code;
  principal := p.original_amount;
  surcharge := calc.surcharge;
  gross := calc.gross;
  fee_mode := coalesce(policy.mode, 'condominium_absorbs');
  method_name := m.display_name;
  connection_ready := connection.connection_status = 'connected' and m.is_active and policy.id is not null;
  return next;
end;
$$;

-- The resident (or staff registering for the unit) prepares the provider charge for a draft payment.
-- Amounts are computed here, never taken from the browser. Idempotent per condominium and key.
create function public.prepare_provider_charge(p_payment uuid, p_idempotency_key text)
returns public.provider_payment_charges
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.payments;
  m public.condominium_payment_methods;
  connection public.condominium_collection_provider_connections;
  policy public.payment_processing_fee_policies;
  calc record;
  charge public.provider_payment_charges;
begin
  select * into p from public.payments x where x.id = p_payment for update;
  if p.id is null or not public.can_manage_payment_draft(p.condominium_id, p.submitted_by_user_id) then
    raise exception 'payment not found' using errcode = 'P0002';
  end if;
  select * into charge from public.provider_payment_charges c
    where c.condominium_id = p.condominium_id and c.idempotency_key = p_idempotency_key;
  if charge.id is not null then
    if charge.payment_id <> p.id then
      raise exception 'idempotency key already used for another payment' using errcode = '23505';
    end if;
    return charge;
  end if;
  if p.status not in ('draft', 'correction_requested') then
    raise exception 'only a draft payment can be paid with the provider' using errcode = '55000';
  end if;
  -- A retry after leaving the checkout reuses the open attempt instead of creating a second one.
  select * into charge from public.provider_payment_charges c
    where c.payment_id = p.id and c.status in ('initiated', 'processing')
    order by c.created_at desc limit 1;
  if charge.id is not null then
    return charge;
  end if;
  select * into m from public.condominium_payment_methods x where x.id = p.payment_method_id;
  if m.method_type <> 'card_processor' or not m.is_active then
    raise exception 'the payment method is not available' using errcode = '55000';
  end if;
  select * into connection from public.condominium_collection_provider_connections c
    where c.id = m.provider_connection_id;
  if connection.connection_status <> 'connected' or connection.condominium_id <> p.condominium_id then
    raise exception 'the condominium account is not ready to accept payments' using errcode = '55000';
  end if;
  if p.original_currency_code <> m.currency_code then
    raise exception 'payment currency does not match the method' using errcode = '22023';
  end if;
  select * into policy from public.payment_processing_fee_policies f
    where f.connection_id = connection.id and f.currency = p.original_currency_code;
  if policy.id is null then
    raise exception 'processing fee policy missing' using errcode = '55000';
  end if;
  select * into calc from public.calculate_processing_surcharge(p.original_amount, p.original_currency_code,
    policy.mode, policy.resident_share_percent, policy.provider_percent_bps, policy.provider_fixed_amount);
  insert into public.provider_payment_charges (condominium_id, connection_id, payment_id, provider_key,
    environment, currency, principal_amount, surcharge_amount, gross_amount, fee_mode,
    estimated_provider_fee, idempotency_key, created_by)
  values (p.condominium_id, connection.id, p.id, connection.provider_key, connection.environment,
    p.original_currency_code, p.original_amount, calc.surcharge, calc.gross, policy.mode,
    calc.estimated_provider_fee, p_idempotency_key, auth.uid())
  returning * into charge;
  return charge;
end;
$$;

create function public.list_payment_provider_alerts(p_condominium uuid)
returns setof public.payment_provider_alerts
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.can_review_payments(p_condominium) then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  return query select a.* from public.payment_provider_alerts a
    where a.condominium_id = p_condominium order by a.acknowledged_at nulls first, a.created_at desc limit 200;
end;
$$;

create function public.acknowledge_payment_provider_alert(p_alert uuid)
returns public.payment_provider_alerts
language plpgsql
security definer
set search_path = ''
as $$
declare
  alert public.payment_provider_alerts;
begin
  select * into alert from public.payment_provider_alerts a where a.id = p_alert;
  if alert.id is null or not public.can_review_payments(alert.condominium_id) then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  update public.payment_provider_alerts a set acknowledged_at = coalesce(a.acknowledged_at, now()),
    acknowledged_by = coalesce(a.acknowledged_by, auth.uid())
    where a.id = alert.id returning * into alert;
  return alert;
end;
$$;

-- Reconciliation view for finance staff: one row per provider charge with every amount separated.
create function public.list_provider_charges(p_condominium uuid, p_limit integer default 200)
returns table (
  charge_id uuid, payment_id uuid, unit_id uuid, payment_status text, charge_status text,
  display_state text, currency text, principal_amount numeric, surcharge_amount numeric,
  gross_amount numeric, actual_provider_fee numeric, net_amount numeric, refunded_amount numeric,
  disputed_amount numeric, reconciliation_difference numeric, payout_status text,
  payout_arrival_date date, provider_payment_intent_id text, environment text, created_at timestamptz,
  succeeded_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.can_review_payments(p_condominium) then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  return query
    select c.id, c.payment_id, p.unit_id, p.status::text, c.status,
           case
             when c.status in ('disputed', 'dispute_lost') then 'dispute'
             when c.status in ('refunded', 'partially_refunded') then 'refund'
             when p.status = 'reversed' then 'reversed'
             when c.status = 'initiated' then 'initiated'
             when c.status = 'processing' then 'processing'
             when c.status in ('failed', 'canceled') then c.status
             when p.status = 'approved' and c.payout_status = 'paid' then 'settled'
             when p.status = 'approved' then 'approved'
             when p.status in ('submitted', 'under_review') then 'pending_admin_approval'
             else 'provider_confirmed'
           end,
           c.currency, c.principal_amount, c.surcharge_amount, c.gross_amount, c.actual_provider_fee,
           c.net_amount, c.refunded_amount, c.disputed_amount, c.reconciliation_difference,
           c.payout_status, c.payout_arrival_date, c.provider_payment_intent_id, c.environment,
           c.created_at, c.succeeded_at
    from public.provider_payment_charges c
    join public.payments p on p.id = c.payment_id
    where c.condominium_id = p_condominium
    order by c.created_at desc
    limit least(greatest(coalesce(p_limit, 200), 1), 1000);
end;
$$;

-- ------------------------------------------------------------- service-role (Worker) entry points
-- The Worker calls these only after verifying the provider signature, the environment and the
-- livemode. They never accept amounts from the browser.

create function public.service_attach_provider_account(p_connection uuid, p_account_reference text)
returns public.condominium_collection_provider_connections
language plpgsql
security definer
set search_path = ''
as $$
declare
  connection public.condominium_collection_provider_connections;
begin
  update public.condominium_collection_provider_connections c
    set provider_account_reference = p_account_reference, connection_status = 'onboarding', updated_at = now()
    where c.id = p_connection and c.connection_status = 'pending' and c.provider_account_reference is null
    returning * into connection;
  if connection.id is null then
    select * into connection from public.condominium_collection_provider_connections c
      where c.id = p_connection and c.provider_account_reference = p_account_reference;
    if connection.id is null then
      raise exception 'connection not attachable' using errcode = '55000';
    end if;
  end if;
  return connection;
end;
$$;

-- Eligibility (STR-01, sec. 10): connected only when the provider reports charges enabled, the
-- card_payments capability active, nothing currently due and the mode matching the environment.
create function public.service_sync_provider_account(
  p_provider text,
  p_environment text,
  p_account_reference text,
  p_livemode boolean,
  p_country text,
  p_default_currency text,
  p_supported_currencies text[],
  p_charges_enabled boolean,
  p_payouts_enabled boolean,
  p_details_submitted boolean,
  p_capabilities jsonb,
  p_requirements_due jsonb,
  p_disabled_reason text
) returns public.condominium_collection_provider_connections
language plpgsql
security definer
set search_path = ''
as $$
declare
  connection public.condominium_collection_provider_connections;
  eligible boolean;
  next_status text;
begin
  select * into connection from public.condominium_collection_provider_connections c
    where c.provider_key = p_provider and c.environment = p_environment
      and c.provider_account_reference = p_account_reference
      and c.connection_status not in ('disabled', 'replaced')
    for update;
  if connection.id is null then
    raise exception 'unknown connected account' using errcode = 'P0002';
  end if;
  if p_livemode is distinct from (p_environment = 'production') then
    raise exception 'provider mode does not match the connection environment' using errcode = '22023';
  end if;
  eligible := coalesce(p_charges_enabled, false)
    and coalesce(p_capabilities ->> 'card_payments', '') = 'active'
    and coalesce(jsonb_array_length(p_requirements_due), 0) = 0
    and nullif(btrim(p_disabled_reason), '') is null;
  next_status := case
    when eligible then 'connected'
    when connection.connection_status = 'connected' then 'requires_attention'
    when coalesce(p_details_submitted, false) then 'verifying'
    else 'onboarding'
  end;
  update public.condominium_collection_provider_connections c set
    connection_status = next_status,
    livemode = p_livemode,
    account_country_code = upper(nullif(btrim(p_country), '')),
    connector_country_code = upper(nullif(btrim(p_country), '')),
    default_currency = upper(nullif(btrim(p_default_currency), '')),
    supported_currencies = coalesce((select array_agg(distinct upper(x)) from unnest(p_supported_currencies) x), '{}'),
    charges_enabled = coalesce(p_charges_enabled, false),
    payouts_enabled = coalesce(p_payouts_enabled, false),
    capabilities = coalesce(p_capabilities, '{}'::jsonb),
    requirements_due = coalesce(p_requirements_due, '[]'::jsonb),
    disabled_reason = nullif(btrim(p_disabled_reason), ''),
    last_synced_at = now(),
    activated_at = case when eligible then coalesce(c.activated_at, now()) else c.activated_at end,
    updated_at = now()
  where c.id = connection.id
  returning * into connection;
  if next_status = 'requires_attention' then
    update public.condominium_payment_methods m set is_active = false, updated_at = now()
      where m.provider_connection_id = connection.id;
    insert into public.payment_provider_alerts (condominium_id, connection_id, kind, message)
    values (connection.condominium_id, connection.id, 'account_requires_attention',
      'La cuenta del proveedor dejó de estar habilitada para cobrar; los pagos con tarjeta se desactivaron.');
  end if;
  return connection;
end;
$$;

create function public.service_record_provider_checkout(
  p_charge uuid,
  p_checkout_session_id text,
  p_payment_intent_id text
) returns public.provider_payment_charges
language plpgsql
security definer
set search_path = ''
as $$
declare
  charge public.provider_payment_charges;
begin
  update public.provider_payment_charges c set
    provider_checkout_session_id = coalesce(c.provider_checkout_session_id, p_checkout_session_id),
    provider_payment_intent_id = coalesce(c.provider_payment_intent_id, nullif(btrim(p_payment_intent_id), '')),
    status = case when c.status = 'initiated' then 'processing' else c.status end,
    updated_at = now()
  where c.id = p_charge
    and (c.provider_checkout_session_id is null or c.provider_checkout_session_id = p_checkout_session_id)
  returning * into charge;
  if charge.id is null then
    raise exception 'charge not found or already bound to another checkout' using errcode = '55000';
  end if;
  return charge;
end;
$$;

-- Applies one verified provider event. Idempotent by (provider, event id); validates account,
-- environment, condominium, currency and amount before touching anything; out-of-order events
-- never move a charge backwards.
create function public.service_apply_provider_event(
  p_provider text,
  p_environment text,
  p_livemode boolean,
  p_event_id text,
  p_event_type text,
  p_account_reference text,
  p_occurred_at timestamptz,
  p_payload_sha256 text,
  p_data jsonb
) returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  connection public.condominium_collection_provider_connections;
  charge public.provider_payment_charges;
  p public.payments;
  outcome text := 'processed';
  reason text;
  amount numeric;
  currency text;
  rank_old integer;
  rank_new integer;
begin
  if exists (select 1 from public.payment_provider_events e where e.provider_key = p_provider and e.provider_event_id = p_event_id) then
    return 'duplicate';
  end if;
  if p_livemode is distinct from (p_environment = 'production') then
    outcome := 'rejected'; reason := 'mode does not match environment';
  end if;

  if outcome = 'processed' then
    select * into connection from public.condominium_collection_provider_connections c
      where c.provider_key = p_provider and c.environment = p_environment
        and c.provider_account_reference = p_account_reference
      order by (c.connection_status in ('disabled', 'replaced')), c.created_at desc
      limit 1;
    if connection.id is null then
      outcome := 'rejected'; reason := 'unknown connected account';
    end if;
  end if;

  if outcome = 'processed' and (p_event_type like 'charge.%' or p_event_type like 'payment.%') then
    begin
      select * into charge from public.provider_payment_charges c
        where c.id = nullif(p_data ->> 'charge_id', '')::uuid
          and c.connection_id = connection.id
        for update;
      if charge.id is null then
        select * into charge from public.provider_payment_charges c
          where c.provider_key = p_provider and c.environment = p_environment
            and c.provider_payment_intent_id = nullif(p_data ->> 'payment_intent_id', '')
            and c.connection_id = connection.id
          for update;
      end if;
      if charge.id is null then
        outcome := 'rejected'; reason := 'charge not found for this account';
      elsif charge.condominium_id <> connection.condominium_id then
        outcome := 'rejected'; reason := 'condominium mismatch';
      end if;
    end;
  end if;

  if outcome = 'processed' and p_event_type = 'payment.succeeded' then
    amount := (p_data ->> 'amount')::numeric;
    currency := upper(p_data ->> 'currency');
    if currency is distinct from charge.currency then
      outcome := 'rejected'; reason := 'currency mismatch';
      insert into public.payment_provider_alerts (condominium_id, charge_id, connection_id, kind, message)
      values (charge.condominium_id, charge.id, connection.id, 'currency_mismatch',
        'El proveedor confirmó un cobro en una moneda distinta a la esperada; no se registró.');
    elsif amount is distinct from charge.gross_amount then
      outcome := 'rejected'; reason := 'amount mismatch';
      insert into public.payment_provider_alerts (condominium_id, charge_id, connection_id, kind, message)
      values (charge.condominium_id, charge.id, connection.id, 'amount_mismatch',
        'El proveedor confirmó un importe distinto al esperado; el pago no avanzó.');
    elsif charge.status in ('initiated', 'processing') then
      update public.provider_payment_charges c set
        status = 'succeeded',
        provider_payment_intent_id = coalesce(c.provider_payment_intent_id, p_data ->> 'payment_intent_id'),
        provider_charge_id = coalesce(c.provider_charge_id, p_data ->> 'provider_charge_id'),
        succeeded_at = coalesce(c.succeeded_at, p_occurred_at),
        last_provider_event_at = greatest(coalesce(c.last_provider_event_at, p_occurred_at), p_occurred_at),
        updated_at = now()
      where c.id = charge.id returning * into charge;
      -- STR-02: the confirmed charge enters the existing review cycle as the resident's submission.
      select * into p from public.payments x where x.id = charge.payment_id for update;
      if p.status in ('draft', 'correction_requested') then
        update public.payments x set reference = coalesce(nullif(btrim(x.reference), ''), charge.provider_payment_intent_id),
          updated_at = now()
          where x.id = p.id;
        perform set_config('request.jwt.claim.sub', p.submitted_by_user_id::text, true);
        perform public.submit_payment(p.condominium_id, p.id);
        perform set_config('request.jwt.claim.sub', '', true);
      end if;
    else
      outcome := 'out_of_order';
    end if;
  elsif outcome = 'processed' and p_event_type = 'payment.failed' then
    if charge.status in ('initiated', 'processing') then
      update public.provider_payment_charges c set status = 'failed',
        failure_reason = left(p_data ->> 'failure_reason', 300), updated_at = now(),
        last_provider_event_at = p_occurred_at
      where c.id = charge.id;
    else
      outcome := 'out_of_order';
    end if;
  elsif outcome = 'processed' and p_event_type = 'charge.balance' then
    -- Real fee and net from the provider's balance transaction (F4).
    update public.provider_payment_charges c set
      provider_balance_transaction_id = p_data ->> 'balance_transaction_id',
      actual_provider_fee = (p_data ->> 'fee')::numeric,
      net_amount = (p_data ->> 'net')::numeric,
      payout_status = coalesce(c.payout_status, 'pending'),
      -- The difference is recorded and alerted, never charged to anyone automatically.
      -- Actual net against the net estimated when the charge was prepared.
      reconciliation_difference = (p_data ->> 'net')::numeric - (c.gross_amount - c.estimated_provider_fee),
      updated_at = now()
    where c.id = charge.id returning * into charge;
    if charge.reconciliation_difference is not null and charge.reconciliation_difference < 0 then
      insert into public.payment_provider_alerts (condominium_id, charge_id, connection_id, kind, message)
      values (charge.condominium_id, charge.id, connection.id, 'reconciliation_difference',
        'La comisión real del proveedor fue mayor que la estimada: diferencia de ' || charge.currency || ' ' || abs(charge.reconciliation_difference)::text || '.');
    end if;
  elsif outcome = 'processed' and p_event_type = 'charge.refunded' then
    update public.provider_payment_charges c set
      refunded_amount = greatest(c.refunded_amount, (p_data ->> 'amount_refunded')::numeric),
      status = case when (p_data ->> 'amount_refunded')::numeric >= c.gross_amount then 'refunded' else 'partially_refunded' end,
      last_provider_event_at = greatest(coalesce(c.last_provider_event_at, p_occurred_at), p_occurred_at),
      updated_at = now()
    where c.id = charge.id returning * into charge;
    select * into p from public.payments x where x.id = charge.payment_id;
    insert into public.payment_provider_alerts (condominium_id, charge_id, connection_id, kind, message)
    values (charge.condominium_id, charge.id, connection.id,
      case when p.status = 'approved' then 'approved_then_refunded' else 'refund' end,
      case when p.status = 'approved'
        then 'Se reembolsó un pago ya aprobado. Revíselo y, si corresponde, aplique el reverso auditado.'
        else 'Se reembolsó un cobro; el pago no podrá aprobarse.' end);
  elsif outcome = 'processed' and p_event_type = 'charge.dispute.created' then
    update public.provider_payment_charges c set status = 'disputed',
      disputed_amount = (p_data ->> 'amount')::numeric, updated_at = now(),
      last_provider_event_at = greatest(coalesce(c.last_provider_event_at, p_occurred_at), p_occurred_at)
    where c.id = charge.id returning * into charge;
    insert into public.payment_provider_alerts (condominium_id, charge_id, connection_id, kind, message)
    values (charge.condominium_id, charge.id, connection.id, 'dispute_opened',
      'El residente abrió una disputa sobre un cobro. El pago no podrá aprobarse mientras siga abierta.');
  elsif outcome = 'processed' and p_event_type = 'charge.dispute.closed' then
    update public.provider_payment_charges c set
      status = case when p_data ->> 'outcome' = 'won' then 'dispute_won' else 'dispute_lost' end,
      updated_at = now(), last_provider_event_at = p_occurred_at
    where c.id = charge.id and c.status = 'disputed' returning * into charge;
    insert into public.payment_provider_alerts (condominium_id, charge_id, connection_id, kind, message)
    values (charge.condominium_id, charge.id, connection.id, 'dispute_closed',
      'Se cerró la disputa de un cobro (' || coalesce(p_data ->> 'outcome', 'sin resultado') || ').');
  elsif outcome = 'processed' and p_event_type like 'payout.%' then
    -- Settlement is credited only when the provider reports the payout as paid.
    update public.provider_payment_charges c set
      payout_id = p_data ->> 'payout_id',
      payout_status = case p_event_type when 'payout.paid' then 'paid' when 'payout.failed' then 'failed'
                        when 'payout.canceled' then 'canceled' else 'in_transit' end,
      payout_arrival_date = (p_data ->> 'arrival_date')::date,
      updated_at = now()
    where c.connection_id = connection.id
      and c.provider_balance_transaction_id in (select jsonb_array_elements_text(coalesce(p_data -> 'balance_transaction_ids', '[]'::jsonb)));
    if p_event_type = 'payout.failed' then
      insert into public.payment_provider_alerts (condominium_id, connection_id, kind, message)
      values (connection.condominium_id, connection.id, 'payout_failed',
        'El proveedor informó que una liquidación al banco falló.');
    end if;
  elsif outcome = 'processed' then
    outcome := 'ignored';
  end if;

  insert into public.payment_provider_events (provider_key, environment, livemode, provider_event_id,
    event_type, provider_account_reference, occurred_at, payload_sha256, processing_status,
    rejection_reason, connection_id, charge_id)
  values (p_provider, p_environment, coalesce(p_livemode, false), p_event_id, p_event_type,
    p_account_reference, p_occurred_at, p_payload_sha256, outcome, reason, connection.id, charge.id);
  return outcome;
end;
$$;

-- The full account id stays server-side; the browser only sees its last characters.
create function public.service_get_provider_account_reference(p_connection uuid, p_condominium uuid)
returns table (provider_account_reference text, environment text, connection_status text)
language sql
stable
security definer
set search_path = ''
as $$
  select c.provider_account_reference, c.environment, c.connection_status
  from public.condominium_collection_provider_connections c
  where c.id = p_connection and c.condominium_id = p_condominium;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.list_condominium_payment_providers(uuid)',
    'public.begin_provider_connection(uuid, text, text, boolean)',
    'public.disable_provider_connection(uuid)',
    'public.save_processing_fee_policy(uuid, text, text, numeric, integer, numeric, boolean, text)',
    'public.activate_provider_payment_method(uuid, text, text)',
    'public.preview_provider_charge(uuid)',
    'public.prepare_provider_charge(uuid, text)',
    'public.list_payment_provider_alerts(uuid)',
    'public.acknowledge_payment_provider_alert(uuid)',
    'public.list_provider_charges(uuid, integer)'
  ] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
  foreach fn in array array[
    'public.service_attach_provider_account(uuid, text)',
    'public.service_get_provider_account_reference(uuid, uuid)',
    'public.service_sync_provider_account(text, text, text, boolean, text, text, text[], boolean, boolean, boolean, jsonb, jsonb, text)',
    'public.service_record_provider_checkout(uuid, text, text)',
    'public.service_apply_provider_event(text, text, boolean, text, text, text, timestamptz, text, jsonb)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;

revoke all on function public.currency_minor_units(text) from public;
grant execute on function public.currency_minor_units(text) to anon, authenticated, service_role;
revoke all on function public.calculate_processing_surcharge(numeric, text, text, numeric, integer, numeric) from public;
grant execute on function public.calculate_processing_surcharge(numeric, text, text, numeric, integer, numeric) to authenticated, service_role;
revoke all on function habitta_internal.provider_charge_approval_guard() from public, anon, authenticated;
