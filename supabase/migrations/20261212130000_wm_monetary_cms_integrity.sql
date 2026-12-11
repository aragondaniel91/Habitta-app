-- Website & Marketing, corrective (Codex review of PR #654 at 5606c0ab).
--
-- 1. One monetary source. The website rounded percentage discounts in binary floating point
--    (USD 4.52 at 12.5 % showed 3.95) while the checkout rounds in numeric (3.96). The discount is
--    now one SQL function, used by the checkout preview (and therefore by consent) and by the public
--    catalogue, which publishes the resulting price per plan and period. The formula is unchanged:
--    round(amount * (1 - pct / 100), 2) and greatest(amount - fixed, 0), so no checkout amount,
--    fingerprint or existing contract changes.
-- 2. CMS integrity. The content validator skipped the Spanish check when locales or locales.es was
--    missing (SQL NULL). Saving, publishing, scheduling and restoring all go through it.
--
-- Functions are re-created verbatim from 20261212120000_wm_website_marketing.sql except for the
-- lines marked above. Privileges are kept by CREATE OR REPLACE.

-- ========================================================================== 1. monetary source
create function habitta_internal.commercial_offer_period_amount(
  p_offer public.commercial_offers,
  p_amount numeric
) returns numeric
language sql
stable
set search_path = ''
as $$
  select case p_offer.kind
    when 'percentage' then round(p_amount * (1 - p_offer.percentage_off / 100), 2)
    else greatest(p_amount - p_offer.fixed_amount, 0)
  end;
$$;

revoke all on function habitta_internal.commercial_offer_period_amount(public.commercial_offers, numeric)
  from public, anon, authenticated, service_role;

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

    effective_period_amount := habitta_internal.commercial_offer_period_amount(
      selected_offer, current_term.contracted_period_amount);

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

create or replace function public.get_public_commercial_catalog_v1()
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
        'label_en', o.website_label_en,
        -- The promotional price of every plan and period it applies to, computed by the same
        -- function the checkout uses: the website never derives an amount on its own.
        'prices', coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'plan_code', p.code,
            'billing_period', period.code,
            'amount', habitta_internal.commercial_offer_period_amount(o,
              case period.code when 'annual' then p.catalog_annual_usd else p.catalog_monthly_usd end)
          ) order by p.sort_order, p.code, period.code)
          from public.plans p
          cross join (values ('monthly'), ('annual')) as period(code)
          where p.is_public
            and p.code in ('esencial', 'comunidad')
            and (o.eligible_plan_codes is null or p.code = any(o.eligible_plan_codes))
            and (o.eligible_billing_periods is null or period.code = any(o.eligible_billing_periods))),
          '[]'::jsonb)
      ) order by o.valid_from desc, o.code)
      from public.commercial_offers o
      where o.website_visible
        and habitta_internal.commercial_offer_status(o,
          (select count(*) from public.subscription_adjustments a where a.offer_id = o.id)) = 'active'),
      '[]'::jsonb)
  );
$$;

-- ========================================================================== 2. CMS integrity
create or replace function habitta_internal.website_content_problems(p_content jsonb)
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
  -- IS DISTINCT FROM, not <>: jsonb_typeof of a missing key is SQL NULL, and NULL <> 'object' is
  -- NULL, which skipped this check when locales or locales.es was absent.
  if pg_catalog.jsonb_typeof(p_content->'locales') is distinct from 'object'
     or pg_catalog.jsonb_typeof(p_content#>'{locales,es}') is distinct from 'object' then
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
