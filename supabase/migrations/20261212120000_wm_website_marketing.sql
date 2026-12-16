-- Website & Marketing (WM): mihabitta.com managed from Super Admin without code changes or deploys.
--
-- Reuse before building. Nothing here duplicates an existing commercial source:
--   * Plans and prices stay in public.plans (edited in Super Admin → Planes y precios). The website
--     reads them live, so the site, self-service contracting and subscriptions see one catalogue.
--     Contracting is in USD only (subscription_terms, checkout and billing are USD), so the public
--     catalogue states USD and never displays a currency that cannot be contracted.
--   * Trial length stays the global platform_business_settings.trial_days (Super Admin V2).
--   * Promotions ARE the HAB-424 commercial_offers. They gain plan/period eligibility, editing,
--     reactivation and an explicit website display. Redemption keeps going through the HAB-435
--     customer checkout, which writes an immutable subscription_adjustments snapshot: an existing
--     contract or price is never rewritten by creating, editing or ending a promotion.
--   * Prospects stay in public.support_requests (website sales_demo). The website now records the
--     campaign that brought the prospect; there is no second CRM.
--
-- New: a small, versioned commercial CMS (one JSON document per version, Spanish and English).
-- One working draft at a time; publishing is a Super Admin action, immediate or scheduled; every
-- published version stays immutable for history and can be restored as a new draft. The public
-- website can only read the version that is live now. Drafts are reachable only through
-- platform-admin RPCs, and the admin preview hands the draft to the site inside the browser.

-- ============================================================================ 1. promotions
alter table public.commercial_offers
  add column eligible_plan_codes text[],
  add column eligible_billing_periods text[],
  add column website_visible boolean not null default false,
  add column website_label_es text,
  add column website_label_en text,
  add column updated_at timestamptz,
  add column updated_by uuid references auth.users(id) on delete set null;

alter table public.commercial_offers
  add constraint commercial_offers_eligible_plans_shape check (
    eligible_plan_codes is null
    or (cardinality(eligible_plan_codes) between 1 and 20 and array_position(eligible_plan_codes, null) is null)
  ),
  add constraint commercial_offers_eligible_periods_shape check (
    eligible_billing_periods is null
    or (cardinality(eligible_billing_periods) between 1 and 2
        and eligible_billing_periods <@ array['monthly', 'annual']::text[])
  ),
  add constraint commercial_offers_website_label_shape check (
    (website_label_es is null or char_length(btrim(website_label_es)) between 3 and 120)
    and (website_label_en is null or char_length(btrim(website_label_en)) between 3 and 120)
  ),
  add constraint commercial_offers_website_visible_has_label check (
    not website_visible or website_label_es is not null
  );

-- Status as people read it. Disabled wins; then the redemption window; then the use limit.
create function habitta_internal.commercial_offer_status(
  p_offer public.commercial_offers,
  p_redemptions bigint
) returns text
language sql
stable
set search_path = ''
as $$
  select case
    when not p_offer.active then 'disabled'
    when current_date < p_offer.valid_from then 'scheduled'
    when p_offer.valid_until is not null and current_date > p_offer.valid_until then 'expired'
    when p_offer.max_redemptions is not null and p_redemptions >= p_offer.max_redemptions then 'exhausted'
    else 'active'
  end;
$$;

revoke all on function habitta_internal.commercial_offer_status(public.commercial_offers, bigint)
  from public, anon, authenticated;

create function habitta_internal.commercial_offer_json(p_offer public.commercial_offers)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with usage as (
    select count(*) as redemptions
    from public.subscription_adjustments a
    where a.offer_id = p_offer.id
  )
  select pg_catalog.jsonb_build_object(
    'id', p_offer.id,
    'code', p_offer.code,
    'kind', p_offer.kind,
    'percentage_off', p_offer.percentage_off,
    'fixed_amount', p_offer.fixed_amount,
    'currency', p_offer.currency,
    'duration_months', p_offer.duration_months,
    'valid_from', p_offer.valid_from,
    'valid_until', p_offer.valid_until,
    'max_redemptions', p_offer.max_redemptions,
    'redemption_count', usage.redemptions,
    'active', p_offer.active,
    'status', habitta_internal.commercial_offer_status(p_offer, usage.redemptions),
    'note', p_offer.note,
    'eligible_plan_codes', p_offer.eligible_plan_codes,
    'eligible_billing_periods', p_offer.eligible_billing_periods,
    'website_visible', p_offer.website_visible,
    'website_label_es', p_offer.website_label_es,
    'website_label_en', p_offer.website_label_en,
    'created_at', p_offer.created_at,
    'updated_at', p_offer.updated_at,
    'disabled_at', p_offer.disabled_at
  )
  from usage;
$$;

revoke all on function habitta_internal.commercial_offer_json(public.commercial_offers)
  from public, anon, authenticated;

create function public.platform_list_promotions_v1()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform habitta_internal.require_platform_admin();
  return coalesce(
    (select pg_catalog.jsonb_agg(habitta_internal.commercial_offer_json(o) order by o.created_at desc)
       from public.commercial_offers o),
    '[]'::jsonb);
end;
$$;

-- Create (no id) or edit (id) one promotion. Economic terms (code, kind, value, currency, duration)
-- are locked once the promotion has been redeemed; window, limits, eligibility, note and website
-- display stay editable. Customers who already redeemed keep their adjustment snapshot either way.
create function public.platform_save_promotion_v1(p_promotion jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  previous public.commercial_offers;
  saved public.commercial_offers;
  redemptions bigint := 0;
  offer_id uuid := nullif(p_promotion->>'id', '')::uuid;
  normalized_code text := upper(btrim(coalesce(p_promotion->>'code', '')));
  normalized_kind text := lower(btrim(coalesce(p_promotion->>'kind', '')));
  offer_value numeric := nullif(p_promotion->>'value', '')::numeric;
  offer_currency text := upper(btrim(coalesce(nullif(p_promotion->>'currency', ''), 'USD')));
  duration integer := coalesce(nullif(p_promotion->>'duration_months', '')::integer, 1);
  starts_on date := coalesce(nullif(p_promotion->>'valid_from', '')::date, current_date);
  ends_on date := nullif(p_promotion->>'valid_until', '')::date;
  max_uses integer := nullif(p_promotion->>'max_redemptions', '')::integer;
  plan_codes text[];
  periods text[];
  visible boolean := coalesce((p_promotion->>'website_visible')::boolean, false);
  label_es text := nullif(btrim(coalesce(p_promotion->>'website_label_es', '')), '');
  label_en text := nullif(btrim(coalesce(p_promotion->>'website_label_en', '')), '');
  note_text text := nullif(btrim(coalesce(p_promotion->>'note', '')), '');
begin
  perform habitta_internal.require_platform_admin();
  if p_promotion is null or pg_catalog.jsonb_typeof(p_promotion) <> 'object' then
    raise exception using errcode = '22023', message = 'promotion must be an object';
  end if;

  if pg_catalog.jsonb_typeof(p_promotion->'eligible_plan_codes') = 'array' then
    select array_agg(distinct lower(btrim(value)) order by lower(btrim(value)))
      into plan_codes
      from pg_catalog.jsonb_array_elements_text(p_promotion->'eligible_plan_codes') as value;
  end if;
  if pg_catalog.jsonb_typeof(p_promotion->'eligible_billing_periods') = 'array' then
    select array_agg(distinct lower(btrim(value)) order by lower(btrim(value)))
      into periods
      from pg_catalog.jsonb_array_elements_text(p_promotion->'eligible_billing_periods') as value;
  end if;
  -- An empty selection means "every plan" / "every period", the same as leaving it out.
  if cardinality(plan_codes) = 0 then plan_codes := null; end if;
  if cardinality(periods) = 0 or periods @> array['annual', 'monthly'] then periods := null; end if;

  if normalized_kind not in ('percentage', 'fixed') then
    raise exception using errcode = '22023', message = 'promotion kind must be percentage or fixed';
  end if;
  if offer_value is null or offer_value <= 0 or offer_value <> round(offer_value, 2)
     or (normalized_kind = 'percentage' and offer_value > 100) then
    raise exception using errcode = '22023', message = 'promotion value is out of range';
  end if;
  -- Contracts are in USD; a fixed discount in another currency could never be redeemed.
  if normalized_kind = 'fixed' and offer_currency <> 'USD'
     and not exists (select 1 from public.commercial_offers o
                     where o.id = offer_id and o.kind = 'fixed' and o.currency = offer_currency) then
    raise exception using errcode = '22023', message = 'fixed promotions must use the contract currency USD';
  end if;
  if plan_codes is not null and exists (
    select 1 from unnest(plan_codes) c(code)
    where not exists (select 1 from public.plans p where p.code = c.code)
  ) then
    raise exception using errcode = '22023', message = 'unknown plan in promotion eligibility';
  end if;
  if ends_on is not null and ends_on < starts_on then
    raise exception using errcode = '22023', message = 'promotion end date is before its start date';
  end if;
  if visible and label_es is null then
    raise exception using errcode = '22023', message = 'a promotion shown on the website needs a Spanish label';
  end if;

  if offer_id is not null then
    select * into previous from public.commercial_offers o where o.id = offer_id for update;
    if previous.id is null then
      raise exception using errcode = 'P0002', message = 'promotion not found';
    end if;
    select count(*) into redemptions from public.subscription_adjustments a where a.offer_id = previous.id;
    if redemptions > 0 and (
      previous.code <> normalized_code
      or previous.kind <> normalized_kind
      or coalesce(previous.percentage_off, previous.fixed_amount) <> offer_value
      or coalesce(previous.currency, '') <> case when normalized_kind = 'fixed' then offer_currency else '' end
      or previous.duration_months <> duration
    ) then
      raise exception using errcode = '23514',
        message = 'promotion already redeemed: code, discount and duration can no longer change';
    end if;
    if max_uses is not null and max_uses < redemptions then
      raise exception using errcode = '23514', message = 'maximum uses cannot be lower than the uses already recorded';
    end if;

    update public.commercial_offers o set
      code = normalized_code,
      kind = normalized_kind,
      percentage_off = case when normalized_kind = 'percentage' then offer_value end,
      fixed_amount = case when normalized_kind = 'fixed' then offer_value end,
      currency = case when normalized_kind = 'fixed' then offer_currency end,
      duration_months = duration,
      valid_from = starts_on,
      valid_until = ends_on,
      max_redemptions = max_uses,
      note = note_text,
      eligible_plan_codes = plan_codes,
      eligible_billing_periods = periods,
      website_visible = visible,
      website_label_es = label_es,
      website_label_en = label_en,
      updated_at = now(),
      updated_by = auth.uid()
    where o.id = previous.id
    returning * into saved;
  else
    insert into public.commercial_offers (
      code, kind, percentage_off, fixed_amount, currency, duration_months, valid_from, valid_until,
      max_redemptions, note, created_by, eligible_plan_codes, eligible_billing_periods,
      website_visible, website_label_es, website_label_en
    ) values (
      normalized_code, normalized_kind,
      case when normalized_kind = 'percentage' then offer_value end,
      case when normalized_kind = 'fixed' then offer_value end,
      case when normalized_kind = 'fixed' then offer_currency end,
      duration, starts_on, ends_on, max_uses, note_text, auth.uid(), plan_codes, periods,
      visible, label_es, label_en
    )
    returning * into saved;
  end if;

  perform habitta_internal.record_platform_audit(
    case when previous.id is null then 'promotions.created' else 'promotions.updated' end,
    'commercial_offer', saved.id::text, null, saved.code,
    pg_catalog.jsonb_build_object(
      'before', case when previous.id is null then null else to_jsonb(previous) - 'created_by' - 'updated_by' - 'disabled_by' end,
      'after', to_jsonb(saved) - 'created_by' - 'updated_by' - 'disabled_by'));

  return habitta_internal.commercial_offer_json(saved);
end;
$$;

-- Activation and deactivation, both reversible and audited. The HAB-424 disable RPC keeps working.
create function public.platform_set_promotion_active_v1(p_promotion_id uuid, p_active boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  previous public.commercial_offers;
  saved public.commercial_offers;
begin
  perform habitta_internal.require_platform_admin();
  if p_active is null then
    raise exception using errcode = '22023', message = 'active flag is required';
  end if;
  select * into previous from public.commercial_offers o where o.id = p_promotion_id for update;
  if previous.id is null then
    raise exception using errcode = 'P0002', message = 'promotion not found';
  end if;

  update public.commercial_offers o set
    active = p_active,
    disabled_at = case when p_active then null else coalesce(o.disabled_at, now()) end,
    disabled_by = case when p_active then null else coalesce(o.disabled_by, auth.uid()) end,
    updated_at = now(),
    updated_by = auth.uid()
  where o.id = previous.id
  returning * into saved;

  if previous.active is distinct from saved.active then
    perform habitta_internal.record_platform_audit(
      case when p_active then 'promotions.activated' else 'promotions.deactivated' end,
      'commercial_offer', saved.id::text, null, saved.code, '{}'::jsonb);
  end if;
  return habitta_internal.commercial_offer_json(saved);
end;
$$;

-- Checkout redemption (HAB-435) now honours plan and period eligibility. Re-created verbatim from
-- 20260903233000_hab435_customer_checkout_consent.sql; only the two eligibility checks are new.
-- record_customer_commercial_consent_v1 calls this same preview, so consent enforces them too.
create or replace function habitta_internal.commercial_checkout_preview_v1(
  p_condominium_id uuid,
  p_offer_code text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  current_sub public.subscriptions;
  current_term public.subscription_terms;
  current_plan public.plans;
  selected_offer public.commercial_offers;
  normalized_offer_code text := nullif(upper(btrim(coalesce(p_offer_code, ''))), '');
  catalog_period_amount numeric(10,2);
  effective_period_amount numeric(10,2);
  first_billing_date date;
  promotion_ends_on date;
  redemption_count bigint;
  promotion_payload jsonb := null;
  terms_payload jsonb;
  fingerprint text;
begin
  select s.*
    into current_sub
    from public.subscriptions s
   where s.condominium_id = p_condominium_id;

  if current_sub.id is null then
    raise exception using errcode = 'P0002', message = 'subscription not found';
  end if;
  if current_sub.status <> 'trialing'
    or current_sub.trial_ends_at is null
    or current_sub.trial_ends_at <= clock_timestamp()
  then
    raise exception using errcode = '23514', message = 'commercial checkout requires an active trial';
  end if;
  if current_sub.commercial_status <> 'not_yet_confirmed' or current_sub.billing_consent_at is not null then
    raise exception using errcode = '23514', message = 'commercial consent already recorded';
  end if;

  if not exists (
    select 1
      from public.condominiums c
      join public.organizations o on o.id = c.organization_id
     where c.id = p_condominium_id
       and o.account_type = 'customer'
  ) then
    raise exception using errcode = '23514', message = 'commercial checkout is only available for customer organizations';
  end if;

  select t.*
    into current_term
    from public.subscription_terms t
   where t.subscription_id = current_sub.id
     and t.effective_from <= current_date
     and (t.effective_to is null or t.effective_to > current_date)
   order by t.effective_from desc
   limit 1;

  if current_term.id is null then
    raise exception using errcode = 'P0002', message = 'active subscription term not found';
  end if;
  if current_term.plan_code not in ('esencial', 'comunidad') then
    raise exception using errcode = '23514', message = 'selected plan requires guided onboarding';
  end if;
  if current_term.billing_period not in ('monthly', 'annual') then
    raise exception using errcode = '23514', message = 'subscription billing period is not supported';
  end if;

  select p.*
    into current_plan
    from public.plans p
   where p.code = current_term.plan_code
     and p.is_public;

  if current_plan.code is null then
    raise exception using errcode = 'P0002', message = 'public plan not found';
  end if;

  catalog_period_amount := case
    when current_term.billing_period = 'annual' then current_plan.catalog_annual_usd
    else current_plan.catalog_monthly_usd
  end;
  effective_period_amount := current_term.contracted_period_amount;
  first_billing_date := current_sub.trial_ends_at::date;

  if normalized_offer_code is not null then
    select o.*
      into selected_offer
      from public.commercial_offers o
     where o.code = normalized_offer_code;

    if selected_offer.id is null then
      raise exception using errcode = '22023', message = 'promotion code is invalid';
    end if;
    if not selected_offer.active
      or current_date < selected_offer.valid_from
      or (selected_offer.valid_until is not null and current_date > selected_offer.valid_until)
    then
      raise exception using errcode = '22023', message = 'promotion code is not active';
    end if;
    -- Website & Marketing: a promotion may be limited to some plans and billing periods.
    if selected_offer.eligible_plan_codes is not null
      and not (current_term.plan_code = any(selected_offer.eligible_plan_codes))
    then
      raise exception using errcode = '22023', message = 'promotion code does not apply to this plan';
    end if;
    if selected_offer.eligible_billing_periods is not null
      and not (current_term.billing_period = any(selected_offer.eligible_billing_periods))
    then
      raise exception using errcode = '22023', message = 'promotion code does not apply to this billing period';
    end if;

    select count(*)
      into redemption_count
      from public.subscription_adjustments a
     where a.offer_id = selected_offer.id;

    if selected_offer.max_redemptions is not null
      and redemption_count >= selected_offer.max_redemptions
    then
      raise exception using errcode = '23514', message = 'promotion redemption limit reached';
    end if;
    if selected_offer.kind = 'fixed' and selected_offer.currency <> current_term.currency then
      raise exception using errcode = '23514', message = 'fixed offer currency does not match subscription currency';
    end if;

    promotion_ends_on := (
      first_billing_date + pg_catalog.make_interval(months => selected_offer.duration_months)
    )::date;

    if exists (
      select 1
        from public.subscription_adjustments a
       where a.subscription_id = current_sub.id
         and daterange(a.effective_from, a.effective_to, '[)')
             && daterange(first_billing_date, promotion_ends_on, '[)')
    ) then
      raise exception using errcode = '23514', message = 'promotion conflicts with an existing subscription adjustment';
    end if;

    effective_period_amount := case selected_offer.kind
      when 'percentage' then round(
        current_term.contracted_period_amount * (1 - selected_offer.percentage_off / 100),
        2
      )
      else greatest(current_term.contracted_period_amount - selected_offer.fixed_amount, 0)
    end;

    promotion_payload := pg_catalog.jsonb_build_object(
      'code', selected_offer.code,
      'kind', selected_offer.kind,
      'percentage_off', selected_offer.percentage_off,
      'fixed_amount', selected_offer.fixed_amount,
      'currency', selected_offer.currency,
      'duration_months', selected_offer.duration_months,
      'starts_on', first_billing_date,
      'ends_on', promotion_ends_on,
      'effective_period_amount', effective_period_amount
    );
  end if;

  terms_payload := pg_catalog.jsonb_build_object(
    'condominium_id', p_condominium_id,
    'subscription_id', current_sub.id,
    'status', current_sub.status,
    'commercial_status', current_sub.commercial_status,
    'plan_code', current_term.plan_code,
    'plan_name', current_plan.name,
    'billing_period', current_term.billing_period,
    'currency', current_term.currency,
    'catalog_period_amount', catalog_period_amount,
    'contracted_period_amount', current_term.contracted_period_amount,
    'amount_due_today', 0,
    'trial_ends_at', current_sub.trial_ends_at,
    'first_billing_at', current_sub.trial_ends_at,
    'first_billing_date', first_billing_date,
    'first_period_amount', effective_period_amount,
    'post_promotion_period_amount', current_term.contracted_period_amount,
    'promotion', promotion_payload,
    'billing_consent_recorded', false,
    'billing_method_ready', current_sub.billing_method_ready_at is not null,
    'auto_bill_enabled', false
  );

  fingerprint := encode(extensions.digest(terms_payload::text, 'sha256'), 'hex');
  return terms_payload || pg_catalog.jsonb_build_object('terms_fingerprint', fingerprint);
end;
$$;

revoke all on function habitta_internal.commercial_checkout_preview_v1(uuid, text)
  from public, anon, authenticated, service_role;

-- ======================================================================= 2. public catalogue
-- What the website needs to sell, in one read: the public plans, the trial length new customers
-- get, whether a plan can be contracted self-service, and the promotions the founder chose to show.
-- Never customer terms, redemption counts, internal notes or promotions not marked for the website.
create function public.get_public_commercial_catalog_v1()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'currency', 'USD',
    'trial_days', habitta_internal.trial_duration_days(),
    'plans', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'code', p.code,
        'name', p.name,
        'catalog_monthly_usd', p.catalog_monthly_usd,
        'catalog_annual_usd', p.catalog_annual_usd,
        'default_unit_limit', p.default_unit_limit,
        'sort_order', p.sort_order,
        -- Mirrors create_self_service_trial_workspace_v1 and the HAB-435 checkout, which accept
        -- only these two plans without guided onboarding.
        'self_service', p.code in ('esencial', 'comunidad'),
        'capabilities', coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'code', c.code, 'domain', c.domain, 'name', c.name) order by c.domain, c.name, c.code)
          from public.plan_capabilities pc
          join public.capabilities c on c.code = pc.capability
          where pc.plan_code = p.code and c.status = 'available'), '[]'::jsonb)
      ) order by p.sort_order, p.code)
      from public.plans p
      where p.is_public), '[]'::jsonb),
    'promotions', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'code', o.code,
        'kind', o.kind,
        'percentage_off', o.percentage_off,
        'fixed_amount', o.fixed_amount,
        'currency', o.currency,
        'duration_months', o.duration_months,
        'valid_until', o.valid_until,
        'eligible_plan_codes', o.eligible_plan_codes,
        'eligible_billing_periods', o.eligible_billing_periods,
        'label_es', o.website_label_es,
        'label_en', o.website_label_en
      ) order by o.valid_from desc, o.code)
      from public.commercial_offers o
      where o.website_visible
        and habitta_internal.commercial_offer_status(o,
          (select count(*) from public.subscription_adjustments a where a.offer_id = o.id)) = 'active'),
      '[]'::jsonb)
  );
$$;

-- ============================================================================ 3. content CMS
create table public.website_content_versions (
  id uuid primary key default gen_random_uuid(),
  version_number bigint generated always as identity unique,
  status text not null default 'draft'
    check (status in ('draft', 'published', 'cancelled', 'discarded')),
  content jsonb not null,
  note text check (note is null or char_length(note) <= 300),
  restored_from_version_id uuid references public.website_content_versions(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  -- The moment the version becomes the public website. In the future, the version is scheduled.
  published_at timestamptz,
  published_by uuid references auth.users(id) on delete set null,
  publish_requested_at timestamptz,
  cancelled_at timestamptz,
  cancelled_by uuid references auth.users(id) on delete set null,
  constraint website_content_is_object check (pg_catalog.jsonb_typeof(content) = 'object'),
  constraint website_content_size check (octet_length(content::text) <= 200000),
  constraint website_content_publication_shape check (
    (status in ('published', 'cancelled')) = (published_at is not null and publish_requested_at is not null)
  ),
  constraint website_content_cancel_shape check ((status = 'cancelled') = (cancelled_at is not null))
);

create unique index website_content_versions_single_draft
  on public.website_content_versions ((true)) where status = 'draft';
create index website_content_versions_live_idx
  on public.website_content_versions (published_at desc, version_number desc) where status = 'published';

alter table public.website_content_versions enable row level security;
revoke all on public.website_content_versions from public, anon, authenticated;

-- History cannot be rewritten: a draft is edited, published or discarded; a published version can
-- only be cancelled while it is still scheduled; nothing is ever deleted.
create function habitta_internal.website_content_versions_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  people constant text[] := array['created_by', 'updated_by', 'published_by', 'cancelled_by'];
begin
  if tg_op = 'DELETE' then
    raise exception 'website content versions are never deleted' using errcode = '42501';
  end if;
  -- An account deleted later only loses the link to its versions.
  if (to_jsonb(new) - people) = (to_jsonb(old) - people)
     and (new.created_by is null or new.created_by = old.created_by)
     and (new.updated_by is null or new.updated_by = old.updated_by)
     and (new.published_by is null or new.published_by = old.published_by)
     and (new.cancelled_by is null or new.cancelled_by = old.cancelled_by) then
    return new;
  end if;
  if old.status = 'draft' and new.status in ('draft', 'published', 'discarded') then
    return new;
  end if;
  if old.status = 'published' and new.status = 'cancelled'
     and old.published_at > now()
     and (to_jsonb(new) - array['status', 'cancelled_at', 'cancelled_by'])
       = (to_jsonb(old) - array['status', 'cancelled_at', 'cancelled_by']) then
    return new;
  end if;
  raise exception 'published website versions are immutable' using errcode = '42501';
end;
$$;

create trigger website_content_versions_guard
  before update or delete on public.website_content_versions
  for each row execute function habitta_internal.website_content_versions_guard();

-- Shape and safety of a content document. The site renders text with textContent only; links and
-- images are additionally restricted here so a typo cannot publish a javascript: or foreign URL.
create function habitta_internal.website_content_problems(p_content jsonb)
returns text[]
language plpgsql
stable
set search_path = ''
as $$
declare
  problems text[] := '{}';
  value jsonb;
  locale_key text;
begin
  if p_content is null or pg_catalog.jsonb_typeof(p_content) <> 'object' then
    return array['content must be an object'];
  end if;
  if octet_length(p_content::text) > 200000 then
    problems := array_append(problems, 'content is larger than 200 KB');
  end if;
  if (p_content->>'schema') is distinct from '1' then
    problems := array_append(problems, 'content schema must be 1');
  end if;
  if pg_catalog.jsonb_typeof(p_content->'locales') <> 'object'
     or pg_catalog.jsonb_typeof(p_content#>'{locales,es}') <> 'object' then
    problems := array_append(problems, 'Spanish content is required');
  else
    for locale_key in select pg_catalog.jsonb_object_keys(p_content->'locales') loop
      if locale_key not in ('es', 'en') then
        problems := array_append(problems, format('unsupported language %s', locale_key));
      elsif pg_catalog.jsonb_typeof(p_content->'locales'->locale_key) <> 'object' then
        problems := array_append(problems, format('language %s must be an object', locale_key));
      end if;
    end loop;
  end if;
  for value in select v from pg_catalog.jsonb_path_query(p_content, 'strict $.**') v
               where pg_catalog.jsonb_typeof(v) = 'string' loop
    if char_length(value #>> '{}') > 4000 then
      problems := array_append(problems, 'a text is longer than 4000 characters');
      exit;
    end if;
  end loop;
  -- Every link key (href, link_href). An empty link keeps the site's original target.
  for value in select v from pg_catalog.jsonb_path_query(p_content, 'lax $.**.href') v
               union all
               select v from pg_catalog.jsonb_path_query(p_content, 'lax $.**.link_href') v loop
    if pg_catalog.jsonb_typeof(value) <> 'string'
       or (value #>> '{}') <> '' and (value #>> '{}') !~ '^(https://[^\s"<>\\]+|/[^\s"<>\\]*|#[A-Za-z0-9_-]*|mailto:[^\s"<>\\]+|tel:\+?[0-9 ()-]{5,30})$' then
      problems := array_append(problems, format('link not allowed: %s', left(value #>> '{}', 80)));
    end if;
  end loop;
  for value in select v from pg_catalog.jsonb_path_query(p_content, 'lax $.**.src') v loop
    if pg_catalog.jsonb_typeof(value) <> 'string'
       or ((value #>> '{}') <> ''
           and (value #>> '{}') !~ '^(\./|/)[A-Za-z0-9._/-]+$'
           and (value #>> '{}') !~ '^https://[a-z0-9.-]+/storage/v1/object/public/website-assets/[A-Za-z0-9._/-]+$'
           and (value #>> '{}') !~ '^http://(127\.0\.0\.1|localhost)(:[0-9]+)?/storage/v1/object/public/website-assets/[A-Za-z0-9._/-]+$') then
      problems := array_append(problems, format('image not allowed: %s', left(value #>> '{}', 80)));
    end if;
  end loop;
  return problems;
end;
$$;

revoke all on function habitta_internal.website_content_problems(jsonb) from public, anon, authenticated;

create function habitta_internal.require_valid_website_content(p_content jsonb)
returns void
language plpgsql
stable
set search_path = ''
as $$
declare
  problems text[] := habitta_internal.website_content_problems(p_content);
begin
  if cardinality(problems) > 0 then
    raise exception using errcode = '22023', message = 'invalid website content: ' || problems[1],
      detail = array_to_string(problems, '; ');
  end if;
end;
$$;

revoke all on function habitta_internal.require_valid_website_content(jsonb) from public, anon, authenticated;

create function habitta_internal.website_live_version()
returns public.website_content_versions
language sql
stable
security definer
set search_path = ''
as $$
  select v.* from public.website_content_versions v
  where v.status = 'published' and v.published_at <= now()
  order by v.published_at desc, v.version_number desc
  limit 1;
$$;

revoke all on function habitta_internal.website_live_version() from public, anon, authenticated;

create function habitta_internal.website_version_summary(p_version public.website_content_versions)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'id', p_version.id,
    'version_number', p_version.version_number,
    'status', case
      when p_version.status = 'published' and p_version.published_at > now() then 'scheduled'
      when p_version.status = 'published' and p_version.id = (habitta_internal.website_live_version()).id then 'live'
      when p_version.status = 'published' then 'superseded'
      else p_version.status end,
    'note', p_version.note,
    'created_at', p_version.created_at,
    'created_by_email', (select u.email from auth.users u where u.id = p_version.created_by),
    'updated_at', p_version.updated_at,
    'updated_by_email', (select u.email from auth.users u where u.id = p_version.updated_by),
    'published_at', p_version.published_at,
    'publish_requested_at', p_version.publish_requested_at,
    'published_by_email', (select u.email from auth.users u where u.id = p_version.published_by),
    'cancelled_at', p_version.cancelled_at,
    'cancelled_by_email', (select u.email from auth.users u where u.id = p_version.cancelled_by),
    'restored_from_version_number', (select r.version_number from public.website_content_versions r
                                      where r.id = p_version.restored_from_version_id)
  );
$$;

revoke all on function habitta_internal.website_version_summary(public.website_content_versions)
  from public, anon, authenticated;

-- The only public read: the version that is live right now. Drafts, scheduled and old versions are
-- unreachable from anon.
create function public.get_published_website_content_v1()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case when live.id is null then null else pg_catalog.jsonb_build_object(
    'version_number', live.version_number,
    'published_at', live.published_at,
    'content', live.content) end
  from (select (habitta_internal.website_live_version()).*) live;
$$;

create function public.platform_get_website_overview_v1()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  live public.website_content_versions := habitta_internal.website_live_version();
  draft public.website_content_versions;
begin
  perform habitta_internal.require_platform_admin();
  select * into draft from public.website_content_versions v where v.status = 'draft';
  return pg_catalog.jsonb_build_object(
    'live', case when live.id is null then null
      else habitta_internal.website_version_summary(live) || pg_catalog.jsonb_build_object('content', live.content) end,
    'draft', case when draft.id is null then null
      else habitta_internal.website_version_summary(draft) || pg_catalog.jsonb_build_object('content', draft.content) end,
    'scheduled', coalesce((
      select pg_catalog.jsonb_agg(habitta_internal.website_version_summary(v) order by v.published_at)
      from public.website_content_versions v
      where v.status = 'published' and v.published_at > now()), '[]'::jsonb),
    'history', coalesce((
      select pg_catalog.jsonb_agg(habitta_internal.website_version_summary(h) order by h.version_number desc)
      from (select v.* from public.website_content_versions v
            where v.status <> 'draft' order by v.version_number desc limit 50) h), '[]'::jsonb)
  );
end;
$$;

create function public.platform_get_website_version_v1(p_version_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  found public.website_content_versions;
begin
  perform habitta_internal.require_platform_admin();
  select * into found from public.website_content_versions v where v.id = p_version_id;
  if found.id is null then
    raise exception using errcode = 'P0002', message = 'website version not found';
  end if;
  return habitta_internal.website_version_summary(found) || pg_catalog.jsonb_build_object('content', found.content);
end;
$$;

-- One working draft. p_expected_updated_at is the draft's updated_at the editor loaded (null when it
-- started without a draft); a mismatch means someone else changed it, and nothing is overwritten.
create function public.platform_save_website_draft_v1(
  p_content jsonb,
  p_note text default null,
  p_expected_updated_at timestamptz default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  draft public.website_content_versions;
  saved public.website_content_versions;
begin
  perform habitta_internal.require_platform_admin();
  perform habitta_internal.require_valid_website_content(p_content);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('website_content_draft', 0));

  select * into draft from public.website_content_versions v where v.status = 'draft' for update;
  if draft.id is not null and draft.updated_at is distinct from p_expected_updated_at then
    raise exception using errcode = '40001', message = 'the draft was changed by someone else; reload it';
  end if;
  if draft.id is null and p_expected_updated_at is not null then
    raise exception using errcode = '40001', message = 'the draft was published or discarded; reload it';
  end if;

  if draft.id is null then
    insert into public.website_content_versions (status, content, note, created_by, updated_by)
    values ('draft', p_content, nullif(btrim(coalesce(p_note, '')), ''), auth.uid(), auth.uid())
    returning * into saved;
  else
    update public.website_content_versions v
       set content = p_content,
           note = coalesce(nullif(btrim(coalesce(p_note, '')), ''), v.note),
           updated_by = auth.uid(),
           updated_at = greatest(clock_timestamp(), v.updated_at + interval '1 microsecond')
     where v.id = draft.id
    returning * into saved;
  end if;

  perform habitta_internal.record_platform_audit(
    'website.draft_saved', 'website_content_version', saved.id::text, null,
    format('Borrador v%s guardado', saved.version_number),
    pg_catalog.jsonb_build_object('version_number', saved.version_number));
  return habitta_internal.website_version_summary(saved);
end;
$$;

create function public.platform_discard_website_draft_v1(p_expected_updated_at timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  draft public.website_content_versions;
begin
  perform habitta_internal.require_platform_admin();
  select * into draft from public.website_content_versions v where v.status = 'draft' for update;
  if draft.id is null then
    raise exception using errcode = 'P0002', message = 'there is no draft';
  end if;
  if draft.updated_at is distinct from p_expected_updated_at then
    raise exception using errcode = '40001', message = 'the draft was changed by someone else; reload it';
  end if;
  update public.website_content_versions v
     set status = 'discarded', updated_by = auth.uid(), updated_at = clock_timestamp()
   where v.id = draft.id
  returning * into draft;
  perform habitta_internal.record_platform_audit(
    'website.draft_discarded', 'website_content_version', draft.id::text, null,
    format('Borrador v%s descartado', draft.version_number), '{}'::jsonb);
  return habitta_internal.website_version_summary(draft);
end;
$$;

-- Manual, authorized publication: now (p_publish_at null) or scheduled up to a year ahead.
create function public.platform_publish_website_draft_v1(
  p_expected_updated_at timestamptz,
  p_publish_at timestamptz default null,
  p_note text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  draft public.website_content_versions;
  goes_live timestamptz := coalesce(p_publish_at, now());
begin
  perform habitta_internal.require_platform_admin();
  if goes_live < now() - interval '1 minute' then
    raise exception using errcode = '22023', message = 'publication time is in the past';
  end if;
  if goes_live > now() + interval '366 days' then
    raise exception using errcode = '22023', message = 'publication can be scheduled up to one year ahead';
  end if;

  select * into draft from public.website_content_versions v where v.status = 'draft' for update;
  if draft.id is null then
    raise exception using errcode = 'P0002', message = 'there is no draft to publish';
  end if;
  if draft.updated_at is distinct from p_expected_updated_at then
    raise exception using errcode = '40001', message = 'the draft was changed by someone else; reload it';
  end if;
  perform habitta_internal.require_valid_website_content(draft.content);

  update public.website_content_versions v
     set status = 'published',
         published_at = greatest(goes_live, now()),
         published_by = auth.uid(),
         publish_requested_at = now(),
         note = coalesce(nullif(btrim(coalesce(p_note, '')), ''), v.note)
   where v.id = draft.id
  returning * into draft;

  perform habitta_internal.record_platform_audit(
    case when draft.published_at > now() then 'website.scheduled' else 'website.published' end,
    'website_content_version', draft.id::text, null,
    case when draft.published_at > now()
      then format('Versión v%s programada', draft.version_number)
      else format('Versión v%s publicada', draft.version_number) end,
    pg_catalog.jsonb_build_object('version_number', draft.version_number, 'published_at', draft.published_at,
      'note', draft.note));
  return habitta_internal.website_version_summary(draft);
end;
$$;

create function public.platform_cancel_website_schedule_v1(p_version_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  found public.website_content_versions;
begin
  perform habitta_internal.require_platform_admin();
  select * into found from public.website_content_versions v where v.id = p_version_id for update;
  if found.id is null then
    raise exception using errcode = 'P0002', message = 'website version not found';
  end if;
  if found.status <> 'published' or found.published_at <= now() then
    raise exception using errcode = '23514', message = 'only a scheduled publication can be cancelled';
  end if;
  update public.website_content_versions v
     set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid()
   where v.id = found.id
  returning * into found;
  perform habitta_internal.record_platform_audit(
    'website.schedule_cancelled', 'website_content_version', found.id::text, null,
    format('Programación de v%s cancelada', found.version_number), '{}'::jsonb);
  return habitta_internal.website_version_summary(found);
end;
$$;

-- Restoring never republishes by itself: it copies an old version into the working draft, which
-- then goes through preview and publication like any other change.
create function public.platform_restore_website_version_v1(
  p_version_id uuid,
  p_expected_updated_at timestamptz default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  source public.website_content_versions;
  draft public.website_content_versions;
  saved public.website_content_versions;
begin
  perform habitta_internal.require_platform_admin();
  select * into source from public.website_content_versions v where v.id = p_version_id;
  if source.id is null or source.status = 'draft' then
    raise exception using errcode = 'P0002', message = 'website version not found';
  end if;
  perform habitta_internal.require_valid_website_content(source.content);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('website_content_draft', 0));

  select * into draft from public.website_content_versions v where v.status = 'draft' for update;
  if draft.id is not null and draft.updated_at is distinct from p_expected_updated_at then
    raise exception using errcode = '40001', message = 'the draft was changed by someone else; reload it';
  end if;

  if draft.id is null then
    insert into public.website_content_versions
      (status, content, note, restored_from_version_id, created_by, updated_by)
    values ('draft', source.content, format('Restaurada desde v%s', source.version_number), source.id,
      auth.uid(), auth.uid())
    returning * into saved;
  else
    update public.website_content_versions v
       set content = source.content,
           note = format('Restaurada desde v%s', source.version_number),
           restored_from_version_id = source.id,
           updated_by = auth.uid(),
           updated_at = greatest(clock_timestamp(), v.updated_at + interval '1 microsecond')
     where v.id = draft.id
    returning * into saved;
  end if;

  perform habitta_internal.record_platform_audit(
    'website.version_restored', 'website_content_version', saved.id::text, null,
    format('v%s restaurada como borrador', source.version_number),
    pg_catalog.jsonb_build_object('source_version_number', source.version_number));
  return habitta_internal.website_version_summary(saved) || pg_catalog.jsonb_build_object('content', saved.content);
end;
$$;

-- ========================================================================== 4. website images
-- Images for the website live in a public bucket written only by Platform Admins. Raster formats
-- only (no SVG, which can carry script when opened directly), 2 MB each. Files are public as soon as
-- they are uploaded (random names), but nothing shows them until a version referencing them is live.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('website-assets', 'website-assets', true, 2097152,
  array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

create policy website_assets_platform_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'website-assets' and public.is_platform_admin());
create policy website_assets_platform_update on storage.objects
  for update to authenticated
  using (bucket_id = 'website-assets' and public.is_platform_admin())
  with check (bucket_id = 'website-assets' and public.is_platform_admin());
create policy website_assets_platform_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'website-assets' and public.is_platform_admin());

-- ===================================================================== 5. prospects (reuse)
-- The demo form already lands in the Super Admin support queue. It now also records which campaign
-- brought the prospect (utm_campaign, or the promotion code shown on the website).
alter table public.support_requests
  add column campaign text check (campaign is null or campaign ~ '^[A-Za-z0-9 _.:/-]{1,120}$');

drop function public.submit_demo_request(text, text, text, text, integer, text);

create function public.submit_demo_request(
  p_contact_name text,
  p_contact_email text,
  p_contact_phone text,
  p_company_name text,
  p_unit_count_estimate integer,
  p_message text,
  p_campaign text default null
) returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  request public.support_requests;
  email text := lower(btrim(p_contact_email));
  campaign_tag text := nullif(btrim(coalesce(p_campaign, '')), '');
begin
  if (select count(*) from public.support_requests r
      where r.source = 'website' and r.contact_email = email and r.created_at > now() - interval '1 day') >= 3 then
    raise exception 'too many requests' using errcode = '54000';
  end if;
  -- A malformed campaign tag is dropped rather than losing the prospect.
  if campaign_tag is not null and campaign_tag !~ '^[A-Za-z0-9 _.:/-]{1,120}$' then
    campaign_tag := null;
  end if;
  insert into public.support_requests (source, category, subject, description, contact_name,
    contact_email, contact_phone, company_name, unit_count_estimate, campaign)
  values ('website', 'sales_demo',
    'Solicitud de demostración' || coalesce(' · ' || nullif(btrim(p_company_name), ''), ''),
    coalesce(nullif(btrim(p_message), ''), 'Sin mensaje adicional.'),
    btrim(p_contact_name), email, nullif(btrim(p_contact_phone), ''), nullif(btrim(p_company_name), ''),
    p_unit_count_estimate, campaign_tag)
  returning * into request;
  return request.reference;
end;
$$;

-- Read model for Website & Marketing → Prospectos. The records stay in the support queue, where
-- they are worked; this is only the website-originated slice with its campaign.
create function public.platform_list_website_prospects_v1(p_limit integer default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform habitta_internal.require_platform_admin();
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', r.id, 'reference', r.reference, 'status', r.status, 'contact_name', r.contact_name,
      'contact_email', r.contact_email, 'company_name', r.company_name,
      'unit_count_estimate', r.unit_count_estimate, 'campaign', r.campaign, 'created_at', r.created_at)
      order by r.created_at desc)
    from (select * from public.support_requests s
          where s.source = 'website' and s.category = 'sales_demo'
          order by s.created_at desc
          limit least(greatest(coalesce(p_limit, 50), 1), 200)) r), '[]'::jsonb);
end;
$$;

-- ================================================================================ 6. grants
do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.platform_list_promotions_v1()',
    'public.platform_save_promotion_v1(jsonb)',
    'public.platform_set_promotion_active_v1(uuid, boolean)',
    'public.platform_get_website_overview_v1()',
    'public.platform_get_website_version_v1(uuid)',
    'public.platform_save_website_draft_v1(jsonb, text, timestamptz)',
    'public.platform_discard_website_draft_v1(timestamptz)',
    'public.platform_publish_website_draft_v1(timestamptz, timestamptz, text)',
    'public.platform_cancel_website_schedule_v1(uuid)',
    'public.platform_restore_website_version_v1(uuid, timestamptz)',
    'public.platform_list_website_prospects_v1(integer)'
  ] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end;
$$;

revoke all on function public.get_public_commercial_catalog_v1() from public;
grant execute on function public.get_public_commercial_catalog_v1() to anon, authenticated, service_role;
revoke all on function public.get_published_website_content_v1() from public;
grant execute on function public.get_published_website_content_v1() to anon, authenticated, service_role;

-- Same effective grants as the original CR-D definition (anon and service_role explicitly,
-- authenticated through the default privileges): the website form is anonymous by design, and
-- hab_sec_001 forbids a function reachable by anon but not by authenticated.
revoke all on function public.submit_demo_request(text, text, text, text, integer, text, text) from public;
grant execute on function public.submit_demo_request(text, text, text, text, integer, text, text)
  to anon, authenticated, service_role;

revoke all on function habitta_internal.website_content_versions_guard() from public, anon, authenticated;

comment on table public.website_content_versions is
  'Website & Marketing CMS: versioned commercial content of mihabitta.com. Only the live version is public.';
comment on function public.get_published_website_content_v1() is
  'Public by design: only the website content version that is live now; never drafts or scheduled versions.';
comment on function public.get_public_commercial_catalog_v1() is
  'Public by design: public plans, trial length and promotions explicitly marked for the website.';
