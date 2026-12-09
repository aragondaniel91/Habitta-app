-- Commercial Readiness CR-C / CR-D05: Super Admin manages the plan catalogue and SaaS billing.
--
-- * Plans: the catalogue already drives mihabitta.com (/public/v1/plans) and onboarding. Editing a
--   price changes the catalogue only; contracted amounts live in subscription_terms and never move.
-- * Collection: CR-D05 keeps Stripe optional. Automatic collection is the existing auto_bill_enabled
--   path (consent + ready method). Manual collection is new: invoices issued by Habitta and payments
--   received by transfer or other authorized methods, recorded by a Platform Admin.
-- * Separation: these tables hold Habitta's own revenue. They have no link to any condominium
--   ledger, payment, receivable or treasury table, and condominium roles can never read them.

-- ----------------------------------------------------------------------- business settings
create table public.platform_business_settings (
  id boolean primary key default true check (id),
  business_display_name text not null default 'Habitta'
    check (char_length(btrim(business_display_name)) between 2 and 80),
  -- CR-D01: the company is not constituted. Nothing is invented while this says pending.
  legal_entity_status text not null default 'pending_incorporation'
    check (legal_entity_status in ('pending_incorporation', 'incorporated')),
  legal_entity_name text check (legal_entity_name is null or char_length(btrim(legal_entity_name)) between 2 and 160),
  tax_identifier text check (tax_identifier is null or char_length(btrim(tax_identifier)) between 2 and 60),
  legal_address text check (legal_address is null or char_length(legal_address) <= 300),
  support_email text check (support_email is null or support_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  sales_email text check (sales_email is null or sales_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  privacy_email text check (privacy_email is null or privacy_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  default_currency text not null default 'USD' check (default_currency ~ '^[A-Z]{3}$'),
  invoice_due_days integer not null default 10 check (invoice_due_days between 0 and 90),
  invoice_prefix text not null default 'HB' check (invoice_prefix ~ '^[A-Z]{2,6}$'),
  cancellation_policy text check (cancellation_policy is null or char_length(cancellation_policy) <= 2000),
  payment_terms text check (payment_terms is null or char_length(payment_terms) <= 2000),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint platform_business_settings_entity_shape check (
    legal_entity_status = 'incorporated'
    or (legal_entity_name is null and tax_identifier is null and legal_address is null)
  )
);
insert into public.platform_business_settings (id, support_email, sales_email)
values (true, 'hola@mihabitta.com', 'hola@mihabitta.com');

-- Habitta's own receiving accounts for manual SaaS collection (never a condominium's account).
create table public.saas_collection_accounts (
  id uuid primary key default gen_random_uuid(),
  label text not null check (char_length(btrim(label)) between 2 and 80),
  method text not null check (method in ('bank_transfer', 'international_transfer', 'zelle', 'cash', 'card_provider', 'other')),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  instructions text check (instructions is null or char_length(instructions) <= 1000),
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (label)
);

-- ------------------------------------------------------------------------- manual invoices
create table public.saas_invoices (
  id uuid primary key default gen_random_uuid(),
  invoice_number text not null unique,
  -- Organizations are only deleted by the pre-launch reset (HAB-418) of synthetic tenants.
  organization_id uuid not null references public.organizations(id) on delete cascade,
  condominium_id uuid references public.condominiums(id) on delete set null,
  subscription_id uuid references public.subscriptions(id) on delete set null,
  plan_code text references public.plans(code),
  description text not null check (char_length(btrim(description)) between 3 and 300),
  period_start date not null,
  period_end date not null,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  amount numeric(12, 2) not null check (amount > 0 and amount = round(amount, 2)),
  collection_method text not null default 'manual' check (collection_method in ('manual', 'automatic')),
  status text not null default 'issued' check (status in ('issued', 'void')),
  issued_at timestamptz not null default now(),
  due_date date not null,
  voided_at timestamptz,
  void_reason text check (void_reason is null or char_length(btrim(void_reason)) between 3 and 300),
  notes text check (notes is null or char_length(notes) <= 1000),
  created_by uuid references auth.users(id) on delete set null,
  constraint saas_invoices_period_ordered check (period_end >= period_start),
  constraint saas_invoices_void_shape check ((status = 'void') = (voided_at is not null and void_reason is not null))
);
create index saas_invoices_organization_idx on public.saas_invoices (organization_id, issued_at desc);

create table habitta_internal.saas_invoice_sequences (
  prefix text not null,
  year integer not null,
  last_number integer not null default 0,
  primary key (prefix, year)
);

create table public.saas_payments_received (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.saas_invoices(id) on delete cascade,
  collection_account_id uuid references public.saas_collection_accounts(id) on delete set null,
  amount numeric(12, 2) not null check (amount > 0 and amount = round(amount, 2)),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  received_on date not null,
  method text not null check (method in ('bank_transfer', 'international_transfer', 'zelle', 'cash', 'card_provider', 'other')),
  reference text check (reference is null or char_length(btrim(reference)) between 1 and 120),
  notes text check (notes is null or char_length(notes) <= 500),
  recorded_by uuid references auth.users(id) on delete set null,
  recorded_at timestamptz not null default now(),
  reversed_at timestamptz,
  reversed_by uuid references auth.users(id) on delete set null,
  reversal_reason text check (reversal_reason is null or char_length(btrim(reversal_reason)) between 3 and 300),
  constraint saas_payments_reversal_shape check ((reversed_at is null) = (reversal_reason is null))
);
create index saas_payments_received_invoice_idx on public.saas_payments_received (invoice_id);
create unique index saas_payments_received_reference_once
  on public.saas_payments_received (method, reference)
  where reference is not null and reversed_at is null;

-- Corrections are explicit void/reversal records, never edits or deletes.
create function habitta_internal.saas_billing_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    -- Only as the cascade of deleting the owning organization (or invoice) itself.
    if tg_table_name = 'saas_invoices' then
      if not exists (select 1 from public.organizations o where o.id = (to_jsonb(old) ->> 'organization_id')::uuid) then
        return old;
      end if;
    elsif not exists (select 1 from public.saas_invoices i where i.id = (to_jsonb(old) ->> 'invoice_id')::uuid) then
      return old;
    end if;
    raise exception 'SaaS billing records cannot be deleted' using errcode = '42501';
  end if;
  if tg_table_name = 'saas_invoices' then
    if (to_jsonb(old) ->> 'status') = 'void'
       or (to_jsonb(new) - array['status', 'voided_at', 'void_reason', 'created_by'])
          is distinct from (to_jsonb(old) - array['status', 'voided_at', 'void_reason', 'created_by']) then
      raise exception 'issued invoices are immutable; void and reissue instead' using errcode = '42501';
    end if;
  else
    if (to_jsonb(old) ->> 'reversed_at') is not null
       or (to_jsonb(new) - array['reversed_at', 'reversed_by', 'reversal_reason', 'recorded_by'])
          is distinct from (to_jsonb(old) - array['reversed_at', 'reversed_by', 'reversal_reason', 'recorded_by']) then
      raise exception 'recorded payments are immutable; reverse instead' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

create trigger saas_invoices_immutable before update or delete on public.saas_invoices
  for each row execute function habitta_internal.saas_billing_immutable();
create trigger saas_payments_received_immutable before update or delete on public.saas_payments_received
  for each row execute function habitta_internal.saas_billing_immutable();

-- Balance per invoice, from non-reversed payments in the invoice currency.
create view public.saas_invoice_balances
with (security_invoker = true) as
select
  i.id as invoice_id,
  i.amount,
  coalesce(sum(p.amount) filter (where p.reversed_at is null and p.currency = i.currency), 0)::numeric(12, 2) as paid_amount,
  greatest(i.amount - coalesce(sum(p.amount) filter (where p.reversed_at is null and p.currency = i.currency), 0), 0)::numeric(12, 2) as outstanding_amount,
  case
    when i.status = 'void' then 'void'
    when coalesce(sum(p.amount) filter (where p.reversed_at is null and p.currency = i.currency), 0) >= i.amount then 'paid'
    when coalesce(sum(p.amount) filter (where p.reversed_at is null and p.currency = i.currency), 0) > 0 then 'partially_paid'
    when i.due_date < current_date then 'overdue'
    else 'pending'
  end as payment_state
from public.saas_invoices i
left join public.saas_payments_received p on p.invoice_id = i.id
group by i.id;

alter table public.platform_business_settings enable row level security;
alter table public.saas_collection_accounts enable row level security;
alter table public.saas_invoices enable row level security;
alter table public.saas_payments_received enable row level security;
revoke all on public.platform_business_settings, public.saas_collection_accounts,
  public.saas_invoices, public.saas_payments_received, public.saas_invoice_balances
  from public, anon, authenticated;
grant select on public.platform_business_settings, public.saas_collection_accounts,
  public.saas_invoices, public.saas_payments_received, public.saas_invoice_balances to authenticated;
create policy platform_business_settings_read on public.platform_business_settings
  for select to authenticated using (public.is_platform_admin());
create policy saas_collection_accounts_read on public.saas_collection_accounts
  for select to authenticated using (public.is_platform_admin());
create policy saas_invoices_read on public.saas_invoices
  for select to authenticated using (public.is_platform_admin());
create policy saas_payments_received_read on public.saas_payments_received
  for select to authenticated using (public.is_platform_admin());
revoke all on habitta_internal.saas_invoice_sequences from public, anon, authenticated;

-- ---------------------------------------------------------------------- platform helpers
create function habitta_internal.require_platform_admin()
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if not public.is_platform_admin() then
    raise exception 'platform administrator required' using errcode = '42501';
  end if;
end;
$$;

-- -------------------------------------------------------------------------------- plans
create function public.platform_list_plans()
returns table (
  code text, name text, catalog_monthly_usd numeric, catalog_annual_usd numeric,
  default_unit_limit integer, is_public boolean, sort_order smallint,
  capabilities text[], active_subscriptions bigint, created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform habitta_internal.require_platform_admin();
  return query
    select p.code, p.name, p.catalog_monthly_usd, p.catalog_annual_usd, p.default_unit_limit,
           p.is_public, p.sort_order,
           coalesce((select array_agg(pc.capability order by pc.capability)
                     from public.plan_capabilities pc where pc.plan_code = p.code), '{}'),
           (select count(distinct t.subscription_id) from public.subscription_terms t
              join public.subscriptions s on s.id = t.subscription_id
             where t.plan_code = p.code and t.effective_to is null
               and s.status in ('trialing', 'active', 'past_due')),
           p.created_at
    from public.plans p
    order by p.sort_order, p.code;
end;
$$;

create function public.platform_list_capabilities()
returns table (code text, domain text, name text, description text, status text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform habitta_internal.require_platform_admin();
  return query select c.code, c.domain, c.name, c.description, c.status
    from public.capabilities c order by c.domain, c.name;
end;
$$;

create function public.platform_save_plan(
  p_code text,
  p_name text,
  p_catalog_monthly_usd numeric,
  p_catalog_annual_usd numeric,
  p_default_unit_limit integer,
  p_is_public boolean,
  p_sort_order integer,
  p_capabilities text[]
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  previous public.plans;
  normalized_code text := lower(btrim(p_code));
begin
  perform habitta_internal.require_platform_admin();
  if normalized_code !~ '^[a-z][a-z0-9_]{1,30}$' then
    raise exception 'invalid plan code' using errcode = '22023';
  end if;
  if p_catalog_monthly_usd is null or p_catalog_monthly_usd <= 0
     or p_catalog_annual_usd is null or p_catalog_annual_usd <= 0
     or p_catalog_monthly_usd <> round(p_catalog_monthly_usd, 2)
     or p_catalog_annual_usd <> round(p_catalog_annual_usd, 2) then
    raise exception 'plan prices must be positive amounts with two decimals' using errcode = '22023';
  end if;
  if p_default_unit_limit is null or p_default_unit_limit <= 0 then
    raise exception 'plan unit limit must be positive' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(coalesce(p_capabilities, '{}')) c(code)
             where not exists (select 1 from public.capabilities k where k.code = c.code)) then
    raise exception 'unknown capability' using errcode = '22023';
  end if;

  select * into previous from public.plans p where p.code = normalized_code;
  insert into public.plans (code, name, catalog_monthly_usd, catalog_annual_usd,
    default_unit_limit, is_public, sort_order)
  values (normalized_code, btrim(p_name), p_catalog_monthly_usd, p_catalog_annual_usd,
    p_default_unit_limit, coalesce(p_is_public, false), coalesce(p_sort_order, 99)::smallint)
  on conflict (code) do update set
    name = excluded.name,
    catalog_monthly_usd = excluded.catalog_monthly_usd,
    catalog_annual_usd = excluded.catalog_annual_usd,
    default_unit_limit = excluded.default_unit_limit,
    is_public = excluded.is_public,
    sort_order = excluded.sort_order;

  delete from public.plan_capabilities pc
    where pc.plan_code = normalized_code and pc.capability <> all(coalesce(p_capabilities, '{}'));
  insert into public.plan_capabilities (plan_code, capability)
    select normalized_code, c.code from unnest(coalesce(p_capabilities, '{}')) c(code)
    on conflict do nothing;

  perform habitta_internal.record_platform_audit(
    case when previous.code is null then 'plans.created' else 'plans.updated' end,
    'plan', normalized_code, null, btrim(p_name),
    jsonb_build_object(
      'before', case when previous.code is null then null else jsonb_build_object(
        'monthly', previous.catalog_monthly_usd, 'annual', previous.catalog_annual_usd,
        'unit_limit', previous.default_unit_limit, 'is_public', previous.is_public) end,
      'after', jsonb_build_object('monthly', p_catalog_monthly_usd, 'annual', p_catalog_annual_usd,
        'unit_limit', p_default_unit_limit, 'is_public', coalesce(p_is_public, false)),
      'capabilities', to_jsonb(coalesce(p_capabilities, '{}'))));
end;
$$;

-- ------------------------------------------------------------------ business settings RPCs
create function public.platform_get_business_settings()
returns public.platform_business_settings
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  settings public.platform_business_settings;
begin
  perform habitta_internal.require_platform_admin();
  select * into settings from public.platform_business_settings s where s.id;
  return settings;
end;
$$;

create function public.platform_update_business_settings(p_settings jsonb)
returns public.platform_business_settings
language plpgsql
security definer
set search_path = ''
as $$
declare
  settings public.platform_business_settings;
begin
  perform habitta_internal.require_platform_admin();
  if jsonb_typeof(p_settings) <> 'object' then
    raise exception 'settings object required' using errcode = '22023';
  end if;
  update public.platform_business_settings s set
    business_display_name = coalesce(nullif(btrim(p_settings ->> 'business_display_name'), ''), s.business_display_name),
    legal_entity_status = coalesce(p_settings ->> 'legal_entity_status', s.legal_entity_status),
    legal_entity_name = case when p_settings ? 'legal_entity_name' then nullif(btrim(p_settings ->> 'legal_entity_name'), '') else s.legal_entity_name end,
    tax_identifier = case when p_settings ? 'tax_identifier' then nullif(btrim(p_settings ->> 'tax_identifier'), '') else s.tax_identifier end,
    legal_address = case when p_settings ? 'legal_address' then nullif(btrim(p_settings ->> 'legal_address'), '') else s.legal_address end,
    support_email = case when p_settings ? 'support_email' then nullif(btrim(p_settings ->> 'support_email'), '') else s.support_email end,
    sales_email = case when p_settings ? 'sales_email' then nullif(btrim(p_settings ->> 'sales_email'), '') else s.sales_email end,
    privacy_email = case when p_settings ? 'privacy_email' then nullif(btrim(p_settings ->> 'privacy_email'), '') else s.privacy_email end,
    default_currency = coalesce(nullif(upper(btrim(p_settings ->> 'default_currency')), ''), s.default_currency),
    invoice_due_days = coalesce((p_settings ->> 'invoice_due_days')::integer, s.invoice_due_days),
    invoice_prefix = coalesce(nullif(upper(btrim(p_settings ->> 'invoice_prefix')), ''), s.invoice_prefix),
    cancellation_policy = case when p_settings ? 'cancellation_policy' then nullif(btrim(p_settings ->> 'cancellation_policy'), '') else s.cancellation_policy end,
    payment_terms = case when p_settings ? 'payment_terms' then nullif(btrim(p_settings ->> 'payment_terms'), '') else s.payment_terms end,
    updated_by = auth.uid(),
    updated_at = now()
  where s.id
  returning * into settings;
  perform habitta_internal.record_platform_audit('business.settings_updated', 'business_settings',
    'singleton', null, 'Configuración del negocio', jsonb_build_object('keys', (select jsonb_agg(k) from jsonb_object_keys(p_settings) k)));
  return settings;
end;
$$;

-- --------------------------------------------------------------- collection accounts RPCs
create function public.platform_save_collection_account(
  p_id uuid, p_label text, p_method text, p_currency text, p_instructions text, p_is_active boolean
) returns public.saas_collection_accounts
language plpgsql
security definer
set search_path = ''
as $$
declare
  account public.saas_collection_accounts;
begin
  perform habitta_internal.require_platform_admin();
  if p_id is null then
    insert into public.saas_collection_accounts (label, method, currency, instructions, is_active, created_by)
    values (btrim(p_label), p_method, upper(btrim(p_currency)), nullif(btrim(p_instructions), ''),
      coalesce(p_is_active, true), auth.uid())
    returning * into account;
  else
    update public.saas_collection_accounts a set
      label = btrim(p_label), method = p_method, currency = upper(btrim(p_currency)),
      instructions = nullif(btrim(p_instructions), ''), is_active = coalesce(p_is_active, true),
      updated_at = now()
    where a.id = p_id returning * into account;
    if account.id is null then
      raise exception 'collection account not found' using errcode = 'P0002';
    end if;
  end if;
  perform habitta_internal.record_platform_audit('billing.collection_account_saved',
    'saas_collection_account', account.id::text, null, account.label,
    jsonb_build_object('method', account.method, 'currency', account.currency, 'is_active', account.is_active));
  return account;
end;
$$;

create function public.platform_list_collection_accounts()
returns setof public.saas_collection_accounts
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform habitta_internal.require_platform_admin();
  return query select a.* from public.saas_collection_accounts a order by a.is_active desc, a.label;
end;
$$;

-- ------------------------------------------------------------------------- invoices RPCs
create function public.platform_issue_saas_invoice(
  p_organization uuid,
  p_condominium uuid,
  p_description text,
  p_period_start date,
  p_period_end date,
  p_currency text,
  p_amount numeric,
  p_due_date date default null,
  p_notes text default null
) returns public.saas_invoices
language plpgsql
security definer
set search_path = ''
as $$
declare
  settings public.platform_business_settings;
  subscription public.subscriptions;
  current_plan text;
  next_number integer;
  invoice public.saas_invoices;
begin
  perform habitta_internal.require_platform_admin();
  if not exists (select 1 from public.organizations o where o.id = p_organization) then
    raise exception 'organization not found' using errcode = 'P0002';
  end if;
  if p_condominium is not null and not exists (
    select 1 from public.condominiums c where c.id = p_condominium and c.organization_id = p_organization) then
    raise exception 'condominium does not belong to the organization' using errcode = '22023';
  end if;
  select * into settings from public.platform_business_settings s where s.id;
  if p_condominium is not null then
    select * into subscription from public.subscriptions s where s.condominium_id = p_condominium;
    select t.plan_code into current_plan from public.subscription_terms t
      where t.subscription_id = subscription.id and t.effective_to is null
      order by t.effective_from desc limit 1;
  end if;

  insert into habitta_internal.saas_invoice_sequences (prefix, year, last_number)
  values (settings.invoice_prefix, extract(year from now())::integer, 1)
  on conflict (prefix, year) do update set last_number = habitta_internal.saas_invoice_sequences.last_number + 1
  returning last_number into next_number;

  insert into public.saas_invoices (
    invoice_number, organization_id, condominium_id, subscription_id, plan_code, description,
    period_start, period_end, currency, amount, collection_method, due_date, notes, created_by)
  values (
    settings.invoice_prefix || '-' || extract(year from now())::integer || '-' || lpad(next_number::text, 5, '0'),
    p_organization, p_condominium, subscription.id, current_plan, btrim(p_description),
    p_period_start, p_period_end, upper(btrim(coalesce(p_currency, settings.default_currency))), p_amount,
    case when subscription.auto_bill_enabled then 'automatic' else 'manual' end,
    coalesce(p_due_date, current_date + settings.invoice_due_days), nullif(btrim(p_notes), ''), auth.uid())
  returning * into invoice;

  perform habitta_internal.record_platform_audit('billing.invoice_issued', 'saas_invoice',
    invoice.id::text, p_organization, invoice.invoice_number,
    jsonb_build_object('amount', invoice.amount, 'currency', invoice.currency,
      'period_start', invoice.period_start, 'period_end', invoice.period_end));
  return invoice;
end;
$$;

create function public.platform_void_saas_invoice(p_invoice uuid, p_reason text)
returns public.saas_invoices
language plpgsql
security definer
set search_path = ''
as $$
declare
  invoice public.saas_invoices;
begin
  perform habitta_internal.require_platform_admin();
  if exists (select 1 from public.saas_payments_received p where p.invoice_id = p_invoice and p.reversed_at is null) then
    raise exception 'reverse the payments received before voiding the invoice' using errcode = '55000';
  end if;
  update public.saas_invoices i set status = 'void', voided_at = now(), void_reason = btrim(p_reason)
    where i.id = p_invoice and i.status = 'issued'
    returning * into invoice;
  if invoice.id is null then
    raise exception 'invoice not found or already void' using errcode = 'P0002';
  end if;
  perform habitta_internal.record_platform_audit('billing.invoice_voided', 'saas_invoice',
    invoice.id::text, invoice.organization_id, invoice.invoice_number, jsonb_build_object('reason', invoice.void_reason));
  return invoice;
end;
$$;

create function public.platform_record_saas_payment(
  p_invoice uuid,
  p_amount numeric,
  p_currency text,
  p_received_on date,
  p_method text,
  p_reference text default null,
  p_collection_account uuid default null,
  p_notes text default null
) returns public.saas_payments_received
language plpgsql
security definer
set search_path = ''
as $$
declare
  invoice public.saas_invoices;
  outstanding numeric;
  payment public.saas_payments_received;
begin
  perform habitta_internal.require_platform_admin();
  select * into invoice from public.saas_invoices i where i.id = p_invoice for update;
  if invoice.id is null or invoice.status <> 'issued' then
    raise exception 'invoice not found or void' using errcode = 'P0002';
  end if;
  if upper(btrim(p_currency)) <> invoice.currency then
    raise exception 'payment currency must match the invoice currency' using errcode = '22023';
  end if;
  select b.outstanding_amount into outstanding from public.saas_invoice_balances b where b.invoice_id = invoice.id;
  if p_amount > outstanding then
    raise exception 'payment exceeds the outstanding amount' using errcode = '22023';
  end if;
  if p_received_on > current_date then
    raise exception 'a payment cannot be received in the future' using errcode = '22023';
  end if;
  insert into public.saas_payments_received (invoice_id, collection_account_id, amount, currency,
    received_on, method, reference, notes, recorded_by)
  values (invoice.id, p_collection_account, p_amount, invoice.currency, p_received_on, p_method,
    nullif(btrim(p_reference), ''), nullif(btrim(p_notes), ''), auth.uid())
  returning * into payment;
  perform habitta_internal.record_platform_audit('billing.payment_recorded', 'saas_invoice',
    invoice.id::text, invoice.organization_id, invoice.invoice_number,
    jsonb_build_object('payment_id', payment.id, 'amount', payment.amount, 'method', payment.method));
  return payment;
end;
$$;

create function public.platform_reverse_saas_payment(p_payment uuid, p_reason text)
returns public.saas_payments_received
language plpgsql
security definer
set search_path = ''
as $$
declare
  payment public.saas_payments_received;
  invoice public.saas_invoices;
begin
  perform habitta_internal.require_platform_admin();
  update public.saas_payments_received p
    set reversed_at = now(), reversed_by = auth.uid(), reversal_reason = btrim(p_reason)
    where p.id = p_payment and p.reversed_at is null
    returning * into payment;
  if payment.id is null then
    raise exception 'payment not found or already reversed' using errcode = 'P0002';
  end if;
  select * into invoice from public.saas_invoices i where i.id = payment.invoice_id;
  perform habitta_internal.record_platform_audit('billing.payment_reversed', 'saas_invoice',
    invoice.id::text, invoice.organization_id, invoice.invoice_number,
    jsonb_build_object('payment_id', payment.id, 'reason', payment.reversal_reason));
  return payment;
end;
$$;

create function public.platform_list_saas_invoices(
  p_organization uuid default null,
  p_state text default null,
  p_limit integer default 100
) returns table (
  id uuid, invoice_number text, organization_id uuid, organization_name text,
  condominium_id uuid, condominium_name text, plan_code text, description text,
  period_start date, period_end date, currency text, amount numeric, paid_amount numeric,
  outstanding_amount numeric, payment_state text, collection_method text, issued_at timestamptz,
  due_date date, void_reason text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform habitta_internal.require_platform_admin();
  return query
    select i.id, i.invoice_number, i.organization_id, o.name, i.condominium_id, c.name, i.plan_code,
           i.description, i.period_start, i.period_end, i.currency, i.amount, b.paid_amount,
           b.outstanding_amount, b.payment_state, i.collection_method, i.issued_at, i.due_date, i.void_reason
    from public.saas_invoices i
    join public.saas_invoice_balances b on b.invoice_id = i.id
    join public.organizations o on o.id = i.organization_id
    left join public.condominiums c on c.id = i.condominium_id
    where (p_organization is null or i.organization_id = p_organization)
      and (p_state is null or b.payment_state = p_state)
    order by i.issued_at desc
    limit least(greatest(coalesce(p_limit, 100), 1), 500);
end;
$$;

create function public.platform_list_saas_payments(p_invoice uuid)
returns setof public.saas_payments_received
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform habitta_internal.require_platform_admin();
  return query select p.* from public.saas_payments_received p where p.invoice_id = p_invoice
    order by p.recorded_at;
end;
$$;

-- Real numbers only: everything below comes from recorded invoices and payments.
create function public.platform_billing_summary()
returns table (
  currency text,
  invoiced_this_month numeric,
  collected_this_month numeric,
  outstanding_total numeric,
  overdue_total numeric,
  overdue_invoices bigint,
  open_invoices bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform habitta_internal.require_platform_admin();
  return query
    with currencies as (
      select distinct i.currency from public.saas_invoices i
    )
    select cur.currency,
      coalesce((select sum(i.amount) from public.saas_invoices i
        where i.currency = cur.currency and i.status = 'issued'
          and i.issued_at >= date_trunc('month', now())), 0)::numeric,
      coalesce((select sum(p.amount) from public.saas_payments_received p
        where p.currency = cur.currency and p.reversed_at is null
          and p.received_on >= date_trunc('month', now())::date), 0)::numeric,
      coalesce((select sum(b.outstanding_amount) from public.saas_invoice_balances b
        join public.saas_invoices i on i.id = b.invoice_id
        where i.currency = cur.currency and b.payment_state in ('pending', 'partially_paid', 'overdue')), 0)::numeric,
      coalesce((select sum(b.outstanding_amount) from public.saas_invoice_balances b
        join public.saas_invoices i on i.id = b.invoice_id
        where i.currency = cur.currency and i.status = 'issued' and i.due_date < current_date
          and b.outstanding_amount > 0), 0)::numeric,
      (select count(*) from public.saas_invoice_balances b join public.saas_invoices i on i.id = b.invoice_id
        where i.currency = cur.currency and i.status = 'issued' and i.due_date < current_date and b.outstanding_amount > 0),
      (select count(*) from public.saas_invoice_balances b join public.saas_invoices i on i.id = b.invoice_id
        where i.currency = cur.currency and b.payment_state in ('pending', 'partially_paid', 'overdue'))
    from currencies cur
    order by cur.currency;
end;
$$;

revoke all on function habitta_internal.require_platform_admin() from public, anon, authenticated;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.platform_list_plans()',
    'public.platform_list_capabilities()',
    'public.platform_save_plan(text, text, numeric, numeric, integer, boolean, integer, text[])',
    'public.platform_get_business_settings()',
    'public.platform_update_business_settings(jsonb)',
    'public.platform_save_collection_account(uuid, text, text, text, text, boolean)',
    'public.platform_list_collection_accounts()',
    'public.platform_issue_saas_invoice(uuid, uuid, text, date, date, text, numeric, date, text)',
    'public.platform_void_saas_invoice(uuid, text)',
    'public.platform_record_saas_payment(uuid, numeric, text, date, text, text, uuid, text)',
    'public.platform_reverse_saas_payment(uuid, text)',
    'public.platform_list_saas_invoices(uuid, text, integer)',
    'public.platform_list_saas_payments(uuid)',
    'public.platform_billing_summary()'
  ] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end;
$$;
