-- Website & Marketing corrective (20261212130000): one monetary source shared by the website
-- catalogue and the checkout, and a CMS validator that rejects missing or null Spanish content.
begin;
select plan(35);

insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at) values
('5f000000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','platform@wmfix.test','x',now(),now()),
('5f000000-0000-4000-8000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','owner@wmfix.test','x',now(),now());
insert into public.platform_admins(user_id) values ('5f000000-0000-4000-8000-000000000001');
insert into public.organizations(id,name,created_by,account_type) values
('5f100000-0000-4000-8000-000000000001','WMFIX Cliente','5f000000-0000-4000-8000-000000000002','customer');
insert into public.organization_memberships(organization_id,user_id,role) values
('5f100000-0000-4000-8000-000000000001','5f000000-0000-4000-8000-000000000002','organization_owner');
insert into public.condominiums(id,organization_id,name,created_by) values
('5f200000-0000-4000-8000-000000000001','5f100000-0000-4000-8000-000000000001','WMFIX Condo','5f000000-0000-4000-8000-000000000002');
-- The case Codex reproduced: a USD 4.52 monthly catalogue price and a 12.5 % promotion.
update public.plans set catalog_monthly_usd = 4.52 where code = 'esencial';
insert into public.subscriptions(id,condominium_id,status,commercial_status,trial_starts_at,trial_ends_at,current_period_end,auto_bill_enabled) values
('5f300000-0000-4000-8000-000000000001','5f200000-0000-4000-8000-000000000001','trialing','not_yet_confirmed',now(),now() + interval '30 days',null,false);
insert into public.subscription_terms(subscription_id,plan_code,contracted_period_amount,currency,billing_period,
  contracted_unit_limit,unlimited_units,origin,catalog_reference_amount,authorized_by,effective_from,effective_to,note) values
('5f300000-0000-4000-8000-000000000001','esencial',4.52,'USD','monthly',30,false,'catalog',4.52,
 '5f000000-0000-4000-8000-000000000002',current_date,null,'WMFIX fixture');

create temporary table wmfix (key text primary key, value text) on commit drop;
grant all on wmfix to authenticated, anon;

create function pg_temp.offer_amount(p_kind text, p_value numeric, p_price numeric) returns numeric
language sql as $$
  select habitta_internal.commercial_offer_period_amount(
    jsonb_populate_record(null::public.commercial_offers, jsonb_build_object('kind', p_kind,
      case when p_kind = 'percentage' then 'percentage_off' else 'fixed_amount' end, p_value)),
    p_price);
$$;

-- ------------------------------------------------------------------ rounding of the one formula
select is(pg_temp.offer_amount('percentage', 12.5, 4.52), 3.96::numeric,
  'USD 4.52 at 12.5 % is 3.96 (half-up on 3.955; floating point gave 3.95)');
select is(pg_temp.offer_amount('percentage', 12.5, 4.51), 3.95::numeric, 'USD 4.51 at 12.5 % is 3.95 (3.94625)');
select is(pg_temp.offer_amount('percentage', 50, 0.05), 0.03::numeric, 'an exact half cent rounds up (0.025 -> 0.03)');
select is(pg_temp.offer_amount('percentage', 33.33, 29), 19.33::numeric, 'a decimal percentage rounds to cents (19.3343)');
select is(pg_temp.offer_amount('percentage', 0.01, 0.01), 0.01::numeric, 'the smallest discount on the smallest price keeps one cent');
select is(pg_temp.offer_amount('percentage', 15, 490), 416.50::numeric, 'an annual price is discounted the same way');
select is(pg_temp.offer_amount('percentage', 100, 49), 0.00::numeric, 'a 100 % promotion makes the period free');
select is(pg_temp.offer_amount('fixed', 1.25, 29), 27.75::numeric, 'a fixed discount subtracts exactly');
select is(pg_temp.offer_amount('fixed', 4.52, 4.52), 0::numeric, 'a fixed discount equal to the price makes it zero');
select is(pg_temp.offer_amount('fixed', 10, 4.52), 0::numeric, 'a fixed discount never makes the price negative');

-- -------------------------------------------------------------- website equals checkout, exactly
set local role authenticated;
select set_config('request.jwt.claim.sub','5f000000-0000-4000-8000-000000000001',true);
insert into wmfix(key, value) select 'dec', public.platform_save_promotion_v1(jsonb_build_object(
  'code','WMDEC','kind','percentage','value',12.5,'duration_months',2,
  'eligible_plan_codes',jsonb_build_array('esencial'),'eligible_billing_periods',jsonb_build_array('monthly'),
  'website_visible',true,'website_label_es','12,5 % de descuento'))->>'id';
insert into wmfix(key, value) select 'fixed', public.platform_save_promotion_v1(jsonb_build_object(
  'code','WMFIJO','kind','fixed','value',10,'duration_months',1,
  'website_visible',true,'website_label_es','10 USD de descuento'))->>'id';

create function pg_temp.catalog_amount(p_code text, p_plan text, p_period text) returns numeric
language sql as $$
  select (price->>'amount')::numeric
    from jsonb_array_elements(public.get_public_commercial_catalog_v1()->'promotions') o,
         jsonb_array_elements(o->'prices') price
   where o->>'code' = p_code and price->>'plan_code' = p_plan and price->>'billing_period' = p_period;
$$;

select is(pg_temp.catalog_amount('WMDEC', 'esencial', 'monthly'), 3.96::numeric,
  'the website catalogue publishes 3.96 for the reproduced case');
select is((select array_agg((p->>'plan_code') || '/' || (p->>'billing_period'))
  from jsonb_array_elements(public.get_public_commercial_catalog_v1()->'promotions') o, jsonb_array_elements(o->'prices') p
  where o->>'code' = 'WMDEC'), array['esencial/monthly'], 'prices are published only for eligible plans and periods');
select is(pg_temp.catalog_amount('WMFIJO', 'esencial', 'monthly'), 0::numeric,
  'a fixed promotion larger than the price is published as zero');
reset role;
select ok((select bool_and((price->>'amount')::numeric = habitta_internal.commercial_offer_period_amount(offer,
    case price->>'billing_period' when 'annual' then plan.catalog_annual_usd else plan.catalog_monthly_usd end))
  from jsonb_array_elements(public.get_public_commercial_catalog_v1()->'promotions') o
  cross join jsonb_array_elements(o->'prices') price
  join public.commercial_offers offer on offer.code = o->>'code'
  join public.plans plan on plan.code = price->>'plan_code'),
  'every published promotional price is the checkout function applied to the catalogue price');
set local role authenticated;

select set_config('request.jwt.claim.sub','5f000000-0000-4000-8000-000000000002',true);
select is((public.get_customer_commercial_checkout_preview_v1('5f200000-0000-4000-8000-000000000001','WMDEC')->>'first_period_amount')::numeric,
  pg_temp.catalog_amount('WMDEC', 'esencial', 'monthly'), 'the checkout charges exactly what the website announced (3.96)');
select is((public.get_customer_commercial_checkout_preview_v1('5f200000-0000-4000-8000-000000000001','WMFIJO')->>'first_period_amount')::numeric,
  pg_temp.catalog_amount('WMFIJO', 'esencial', 'monthly'), 'a zero promotional price is the same on both sides');

-- --------------------------------------------- terms changed between display and contracting
insert into wmfix(key, value) values ('shown_fingerprint',
  public.get_customer_commercial_checkout_preview_v1('5f200000-0000-4000-8000-000000000001','WMDEC')->>'terms_fingerprint');
select set_config('request.jwt.claim.sub','5f000000-0000-4000-8000-000000000001',true);
select is((public.platform_save_promotion_v1(jsonb_build_object('id',(select value from wmfix where key = 'dec'),
  'code','WMDEC','kind','percentage','value',15,'duration_months',2,
  'eligible_plan_codes',jsonb_build_array('esencial'),'eligible_billing_periods',jsonb_build_array('monthly'),
  'website_visible',true,'website_label_es','15 % de descuento'))->>'percentage_off')::numeric, 15::numeric,
  'the promotion changes before the customer confirms');
select set_config('request.jwt.claim.sub','5f000000-0000-4000-8000-000000000002',true);
select throws_ok($$ select public.record_customer_commercial_consent_v1('5f200000-0000-4000-8000-000000000001','WMDEC',
  (select value from wmfix where key = 'shown_fingerprint')) $$,
  '23514', 'commercial terms changed; refresh checkout preview', 'consent to the amount shown before the change is refused');
select is((public.get_customer_commercial_checkout_preview_v1('5f200000-0000-4000-8000-000000000001','WMDEC')->>'first_period_amount')::numeric,
  3.84::numeric, 'the refreshed checkout shows the updated amount (4.52 at 15 %)');
select is(pg_temp.catalog_amount('WMDEC', 'esencial', 'monthly'), 3.84::numeric, 'and the website shows the same updated amount');
select ok((public.record_customer_commercial_consent_v1('5f200000-0000-4000-8000-000000000001','WMDEC',
  public.get_customer_commercial_checkout_preview_v1('5f200000-0000-4000-8000-000000000001','WMDEC')->>'terms_fingerprint')) is not null,
  'consent to the updated amount is recorded');
reset role;
select is((select effective_period_amount from public.subscription_adjustments
  where subscription_id = '5f300000-0000-4000-8000-000000000001'), 3.84::numeric,
  'the redeemed adjustment records the amount the customer consented to');
select is((select contracted_period_amount from public.subscription_terms
  where subscription_id = '5f300000-0000-4000-8000-000000000001'), 4.52::numeric, 'the contracted term is not rewritten');

-- ------------------------------------------------------------------------ CMS: Spanish required
select ok('Spanish content is required' = any(habitta_internal.website_content_problems('{"schema":1}'::jsonb)),
  'content without locales is rejected');
select ok('Spanish content is required' = any(habitta_internal.website_content_problems('{"schema":1,"locales":null}'::jsonb)),
  'null locales are rejected');
select ok('Spanish content is required' = any(habitta_internal.website_content_problems('{"schema":1,"locales":{"en":{}}}'::jsonb)),
  'English without Spanish is rejected');
select ok('Spanish content is required' = any(habitta_internal.website_content_problems('{"schema":1,"locales":{"es":null}}'::jsonb)),
  'null Spanish content is rejected');
select ok('Spanish content is required' = any(habitta_internal.website_content_problems('{"schema":1,"locales":{"es":"hola"}}'::jsonb))
  and 'Spanish content is required' = any(habitta_internal.website_content_problems('{"schema":1,"locales":[{"es":{}}]}'::jsonb)),
  'Spanish content or locales of the wrong type are rejected');
select ok('language en must be an object' = any(habitta_internal.website_content_problems('{"schema":1,"locales":{"es":{},"en":"hi"}}'::jsonb)),
  'English of the wrong type is rejected');
select is(habitta_internal.website_content_problems('{"schema":1,"locales":{"es":{"hero":{"title":"Hola"}}}}'::jsonb), '{}'::text[],
  'Spanish alone is valid: English stays optional');
select is(habitta_internal.website_content_problems('{"schema":1,"locales":{"es":{"hero":{"title":"Hola"}},"en":{"hero":{"title":"Hi"}}}}'::jsonb),
  '{}'::text[], 'Spanish with English is valid');

-- Every path that writes or exposes content: save, publish, schedule and restore.
insert into public.website_content_versions (status, content) values ('draft', '{"schema":1,"locales":{"en":{}}}');
insert into wmfix(key, value) select 'bad_draft_at', updated_at::text from public.website_content_versions where status = 'draft';
insert into public.website_content_versions (status, content, published_at, publish_requested_at)
  values ('published', '{"schema":1}', now() - interval '2 days', now() - interval '2 days');
insert into wmfix(key, value) select 'bad_published', id::text from public.website_content_versions
  where status = 'published' order by version_number desc limit 1;

set local role authenticated;
select set_config('request.jwt.claim.sub','5f000000-0000-4000-8000-000000000001',true);
select throws_ok($$ select public.platform_save_website_draft_v1('{"schema":1,"locales":{"es":null}}'::jsonb, null,
  (select value from wmfix where key = 'bad_draft_at')::timestamptz) $$,
  '22023', 'invalid website content: Spanish content is required', 'saving a draft without Spanish is refused');
select throws_ok($$ select public.platform_publish_website_draft_v1((select value from wmfix where key = 'bad_draft_at')::timestamptz) $$,
  '22023', 'invalid website content: Spanish content is required', 'publishing a draft without Spanish is refused');
select throws_ok($$ select public.platform_publish_website_draft_v1((select value from wmfix where key = 'bad_draft_at')::timestamptz,
  now() + interval '1 day') $$,
  '22023', 'invalid website content: Spanish content is required', 'scheduling a draft without Spanish is refused');
select throws_ok($$ select public.platform_restore_website_version_v1((select value from wmfix where key = 'bad_published')::uuid,
  (select value from wmfix where key = 'bad_draft_at')::timestamptz) $$,
  '22023', 'invalid website content: Spanish content is required', 'restoring a version without Spanish is refused');

select * from finish();
rollback;
