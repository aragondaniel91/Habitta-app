-- Website & Marketing: promotions (HAB-424 offers with eligibility, editing and activation),
-- the versioned website CMS (draft, publication, schedule, history, restore) and the public reads.
begin;
select plan(60);

insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at) values
('5e000000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','platform@wm.test','x',now(),now()),
('5e000000-0000-4000-8000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','owner@wm.test','x',now(),now());
insert into public.platform_admins(user_id) values ('5e000000-0000-4000-8000-000000000001');
insert into public.organizations(id,name,created_by,account_type) values
('5e100000-0000-4000-8000-000000000001','WM Cliente','5e000000-0000-4000-8000-000000000002','customer');
insert into public.organization_memberships(organization_id,user_id,role) values
('5e100000-0000-4000-8000-000000000001','5e000000-0000-4000-8000-000000000002','organization_owner');
insert into public.condominiums(id,organization_id,name,created_by) values
('5e200000-0000-4000-8000-000000000001','5e100000-0000-4000-8000-000000000001','WM Condo','5e000000-0000-4000-8000-000000000002');
insert into public.subscriptions(id,condominium_id,status,commercial_status,trial_starts_at,trial_ends_at,current_period_end,auto_bill_enabled) values
('5e300000-0000-4000-8000-000000000001','5e200000-0000-4000-8000-000000000001','trialing','not_yet_confirmed',now(),now() + interval '30 days',null,false);
insert into public.subscription_terms(subscription_id,plan_code,contracted_period_amount,currency,billing_period,
  contracted_unit_limit,unlimited_units,origin,catalog_reference_amount,authorized_by,effective_from,effective_to,note) values
('5e300000-0000-4000-8000-000000000001','esencial',29.00,'USD','monthly',30,false,'catalog',29.00,
 '5e000000-0000-4000-8000-000000000002',current_date,null,'WM fixture');

create temporary table wm_ids (key text primary key, id uuid, at timestamptz) on commit drop;
grant all on wm_ids to authenticated, anon;

-- ------------------------------------------------------------------------------ permissions
select ok(has_function_privilege('anon', 'public.get_public_commercial_catalog_v1()', 'EXECUTE')
  and has_function_privilege('anon', 'public.get_published_website_content_v1()', 'EXECUTE'),
  'the website reads the catalogue and the live content anonymously');
select ok(not has_function_privilege('anon', 'public.platform_save_website_draft_v1(jsonb,text,timestamptz)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.platform_get_website_overview_v1()', 'EXECUTE')
  and not has_function_privilege('anon', 'public.platform_save_promotion_v1(jsonb)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.platform_list_website_prospects_v1(integer)', 'EXECUTE'),
  'anonymous callers cannot reach drafts, promotions or prospects');
select ok(has_function_privilege('authenticated', 'public.submit_demo_request(text,text,text,text,integer,text,text)', 'EXECUTE')
  and has_function_privilege('anon', 'public.submit_demo_request(text,text,text,text,integer,text,text)', 'EXECUTE'),
  'the demo form keeps its original effective grants');
select is((select count(*)::integer from pg_proc where proname = 'submit_demo_request'), 1,
  'the demo form keeps a single overload');

set local role authenticated;
select set_config('request.jwt.claim.sub','5e000000-0000-4000-8000-000000000002',true);
select throws_ok($$ select public.platform_list_promotions_v1() $$, '42501', null, 'a customer cannot list promotions');
select throws_ok($$ select public.platform_save_promotion_v1('{"code":"HACK10","kind":"percentage","value":10}') $$,
  '42501', null, 'a customer cannot create promotions');
select throws_ok($$ select public.platform_save_website_draft_v1('{"schema":1,"locales":{"es":{}}}'::jsonb) $$,
  '42501', null, 'a customer cannot write website content');
select throws_ok($$ select public.platform_get_website_overview_v1() $$, '42501', null, 'a customer cannot read drafts');
select throws_ok($$ select public.platform_list_website_prospects_v1(10) $$, '42501', null, 'a customer cannot read prospects');

-- ------------------------------------------------------------------------------- promotions
select set_config('request.jwt.claim.sub','5e000000-0000-4000-8000-000000000001',true);
insert into wm_ids(key, id) select 'annual_comunidad', (public.platform_save_promotion_v1(jsonb_build_object(
  'code','wm-anual','kind','percentage','value',20,'duration_months',12,
  'eligible_plan_codes',jsonb_build_array('comunidad'),'eligible_billing_periods',jsonb_build_array('annual'),
  'website_visible',true,'website_label_es','20% el primer año','website_label_en','20% off the first year',
  'note','interno: no publicar'))->>'id')::uuid;
select is((select (o->>'status') || '/' || (o->>'code') from jsonb_array_elements(public.platform_list_promotions_v1()) o
  where o->>'id' = (select id::text from wm_ids where key = 'annual_comunidad')), 'active/WM-ANUAL',
  'a promotion is created active with a normalised code');
insert into wm_ids(key, id) select 'open', (public.platform_save_promotion_v1(jsonb_build_object(
  'code','WMABIERTA','kind','fixed','value',5,'duration_months',2))->>'id')::uuid;
insert into wm_ids(key, id) select 'hidden_annual', (public.platform_save_promotion_v1(jsonb_build_object(
  'code','WMSOLOANUAL','kind','percentage','value',10,'eligible_billing_periods',jsonb_build_array('annual')))->>'id')::uuid;
insert into wm_ids(key, id) select 'future', (public.platform_save_promotion_v1(jsonb_build_object(
  'code','WMFUTURA','kind','percentage','value',15,'valid_from',current_date + 10,'valid_until',current_date + 40,
  'website_visible',true,'website_label_es','Próximamente'))->>'id')::uuid;
select is((select o->>'status' from jsonb_array_elements(public.platform_list_promotions_v1()) o where o->>'code' = 'WMFUTURA'),
  'scheduled', 'a promotion with a future start is scheduled');
select throws_ok($$ select public.platform_save_promotion_v1('{"code":"WMX","kind":"percentage","value":10,"eligible_plan_codes":["no_existe"]}') $$,
  '22023', 'unknown plan in promotion eligibility', 'eligibility only names real plans');
select throws_ok($$ select public.platform_save_promotion_v1('{"code":"WMEUR","kind":"fixed","value":10,"currency":"EUR"}') $$,
  '22023', 'fixed promotions must use the contract currency USD', 'a fixed discount is in the contract currency');
select throws_ok($$ select public.platform_save_promotion_v1('{"code":"WMWEB","kind":"percentage","value":10,"website_visible":true}') $$,
  '22023', null, 'a promotion shown on the website needs a label');
select throws_ok($$ select public.platform_save_promotion_v1('{"code":"WMPCT","kind":"percentage","value":120}') $$,
  '22023', 'promotion value is out of range', 'a percentage above 100 is refused');
reset role;
insert into public.commercial_offers(id,code,kind,fixed_amount,currency,duration_months,created_by)
values ('5e400000-0000-4000-8000-000000000001','WMLEGADOMXN','fixed',100,'MXN',1,'5e000000-0000-4000-8000-000000000001');
set local role authenticated;
select is(public.platform_save_promotion_v1('{"id":"5e400000-0000-4000-8000-000000000001","code":"WMLEGADOMXN","kind":"fixed","value":100,"currency":"MXN","duration_months":1,"max_redemptions":5}')->>'currency',
  'MXN', 'an older fixed offer keeps its own currency when edited');
select ok(exists (select 1 from public.platform_list_audit_events('commercial_offer', null, 50, null) where action = 'promotions.created'),
  'promotion changes are audited');

-- Checkout enforces eligibility (customer on Esencial monthly).
select set_config('request.jwt.claim.sub','5e000000-0000-4000-8000-000000000002',true);
select throws_ok($$ select public.get_customer_commercial_checkout_preview_v1('5e200000-0000-4000-8000-000000000001','WM-ANUAL') $$,
  '22023', 'promotion code does not apply to this plan', 'a promotion limited to other plans is refused at checkout');
select throws_ok($$ select public.get_customer_commercial_checkout_preview_v1('5e200000-0000-4000-8000-000000000001','WMSOLOANUAL') $$,
  '22023', 'promotion code does not apply to this billing period', 'a promotion limited to annual billing is refused for monthly');
select throws_ok($$ select public.record_customer_commercial_consent_v1('5e200000-0000-4000-8000-000000000001','WM-ANUAL',repeat('a',64)) $$,
  '22023', 'promotion code does not apply to this plan', 'consent cannot redeem an ineligible promotion either');
select is((public.get_customer_commercial_checkout_preview_v1('5e200000-0000-4000-8000-000000000001','WMABIERTA')->>'first_period_amount')::numeric,
  24.00, 'an unrestricted promotion still applies at checkout');
select ok((public.record_customer_commercial_consent_v1('5e200000-0000-4000-8000-000000000001','WMABIERTA',
  public.get_customer_commercial_checkout_preview_v1('5e200000-0000-4000-8000-000000000001','WMABIERTA')->>'terms_fingerprint')) is not null,
  'the customer redeems the promotion through the existing checkout');

select set_config('request.jwt.claim.sub','5e000000-0000-4000-8000-000000000001',true);
select throws_ok(format($$ select public.platform_save_promotion_v1(jsonb_build_object('id','%s','code','WMABIERTA','kind','fixed','value',9,'duration_months',2)) $$,
  (select id from wm_ids where key = 'open')),
  '23514', null, 'a redeemed promotion keeps its discount');
select is((public.platform_save_promotion_v1(jsonb_build_object('id',(select id from wm_ids where key = 'open'),'code','WMABIERTA',
  'kind','fixed','value',5,'duration_months',2,'valid_until',current_date + 5,'max_redemptions',3))->>'max_redemptions')::integer,
  3, 'its window and limits remain editable');
select throws_ok(format($$ select public.platform_save_promotion_v1(jsonb_build_object('id','%s','code','WMABIERTA','kind','fixed','value',5,'duration_months',2,'max_redemptions',0)) $$,
  (select id from wm_ids where key = 'open')),
  '23514', null, 'a use limit below the uses already recorded is refused');
reset role;
select is((select effective_period_amount from public.subscription_adjustments
  where subscription_id = '5e300000-0000-4000-8000-000000000001'), 24.00::numeric,
  'the customer keeps the adjustment snapshot they redeemed');
select is((select contracted_period_amount from public.subscription_terms
  where subscription_id = '5e300000-0000-4000-8000-000000000001'), 29.00::numeric,
  'the contracted term is never rewritten');
set local role authenticated;
select set_config('request.jwt.claim.sub','5e000000-0000-4000-8000-000000000001',true);
select is(public.platform_set_promotion_active_v1((select id from wm_ids where key = 'annual_comunidad'), false)->>'status',
  'disabled', 'a promotion is deactivated');
select is(public.platform_set_promotion_active_v1((select id from wm_ids where key = 'annual_comunidad'), true)->>'status',
  'active', 'and reactivated');
select ok((select count(*) = 2 from public.platform_list_audit_events('commercial_offer', null, 50, null)
  where action in ('promotions.deactivated', 'promotions.activated')), 'activation changes are audited');

-- ------------------------------------------------------------------------- public catalogue
set local role anon;
select set_config('request.jwt.claim.sub','',true);
select is((select array_agg(p->>'code' order by p->>'code') from jsonb_array_elements(public.get_public_commercial_catalog_v1()->'promotions') p),
  array['WM-ANUAL'], 'only active promotions marked for the website are public');
select ok(not (public.get_public_commercial_catalog_v1()::text ~ '(interno: no publicar|redemption_count|max_redemptions|"note")'),
  'internal notes and usage never reach the website');
select ok((select bool_and((p->>'self_service')::boolean = (p->>'code' in ('esencial','comunidad')))
  from jsonb_array_elements(public.get_public_commercial_catalog_v1()->'plans') p),
  'self-service plans match what contracting accepts');
select is((public.get_public_commercial_catalog_v1()->>'currency'), 'USD', 'the catalogue states the contract currency');
select ok((public.get_public_commercial_catalog_v1()->>'trial_days')::integer between 7 and 90, 'the catalogue states the trial length');

-- --------------------------------------------------------------------------------------- CMS
select is(public.get_published_website_content_v1(), null, 'nothing is public before the first publication');
set local role authenticated;
select set_config('request.jwt.claim.sub','5e000000-0000-4000-8000-000000000001',true);
select throws_ok($$ select public.platform_save_website_draft_v1('{"locales":{"es":{}}}'::jsonb) $$,
  '22023', null, 'content without schema is refused');
select throws_ok($$ select public.platform_save_website_draft_v1('{"schema":1,"locales":{"es":{"hero":{"primary_cta":{"label":"x","href":"javascript:alert(1)"}}}}}'::jsonb) $$,
  '22023', null, 'a javascript: link is refused');
select throws_ok($$ select public.platform_save_website_draft_v1('{"schema":1,"locales":{"es":{"banner":{"enabled":true,"text":"x","link_href":"javascript:alert(1)"}}}}'::jsonb) $$,
  '22023', null, 'the banner link is validated too');
reset role;
select is(habitta_internal.website_content_problems('{"schema":1,"locales":{"es":{"hero":{"primary_cta":{"label":"","href":""}}}}}'::jsonb),
  '{}'::text[], 'an empty link keeps the original target and is accepted');
set local role authenticated;
select set_config('request.jwt.claim.sub','5e000000-0000-4000-8000-000000000001',true);
select throws_ok($$ select public.platform_save_website_draft_v1('{"schema":1,"locales":{"es":{"hero":{"image":{"src":"https://evil.example/x.png"}}}}}'::jsonb) $$,
  '22023', null, 'a foreign image is refused');
select throws_ok($$ select public.platform_save_website_draft_v1('{"schema":1,"locales":{"es":{},"fr":{}}}'::jsonb) $$,
  '22023', null, 'only Spanish and English are accepted');

insert into wm_ids(key, id, at) select 'v1', (d->>'id')::uuid, (d->>'updated_at')::timestamptz
  from public.platform_save_website_draft_v1('{"schema":1,"locales":{"es":{"hero":{"title":"Hola v1","primary_cta":{"label":"Demo","href":"#demo"},"image":{"src":"/storage/x.png"}}}}}'::jsonb, 'primera') d;
select is(public.platform_get_website_overview_v1()->'draft'->>'status', 'draft', 'the draft is visible to the platform admin');
set local role anon;
select is(public.get_published_website_content_v1(), null, 'a draft is never public');
set local role authenticated;
select throws_ok($$ select public.platform_save_website_draft_v1('{"schema":1,"locales":{"es":{}}}'::jsonb, null, now() - interval '1 day') $$,
  '40001', null, 'a stale editor cannot overwrite the draft');
select is(public.platform_publish_website_draft_v1((select at from wm_ids where key = 'v1'))->>'status', 'live',
  'the platform admin publishes the draft');
set local role anon;
select is(public.get_published_website_content_v1()#>>'{content,locales,es,hero,title}', 'Hola v1', 'the published version is public');

set local role authenticated;
insert into wm_ids(key, id, at) select 'v2', (d->>'id')::uuid, (d->>'updated_at')::timestamptz
  from public.platform_save_website_draft_v1('{"schema":1,"locales":{"es":{"hero":{"title":"Campaña v2"}},"en":{"hero":{"title":"Campaign v2"}}}}'::jsonb) d;
select is(public.platform_publish_website_draft_v1((select at from wm_ids where key = 'v2'), now() + interval '1 day', 'campaña')->>'status',
  'scheduled', 'a publication can be scheduled');
set local role anon;
select is(public.get_published_website_content_v1()#>>'{content,locales,es,hero,title}', 'Hola v1',
  'a scheduled version is not public before its time');
set local role authenticated;
select is(jsonb_array_length(public.platform_get_website_overview_v1()->'scheduled'), 1, 'the schedule is listed');
select throws_ok($$ select public.platform_cancel_website_schedule_v1((select id from wm_ids where key = 'v1')) $$,
  '23514', null, 'the live version cannot be cancelled');
select is(public.platform_cancel_website_schedule_v1((select id from wm_ids where key = 'v2'))->>'status', 'cancelled',
  'a scheduled publication can be cancelled');
select ok(exists (select 1 from public.platform_list_audit_events('website_content_version', null, 50, null)
  where action = 'website.published' and actor_user_id = '5e000000-0000-4000-8000-000000000001'),
  'the audit trail records who published');

reset role;
select throws_ok($$ update public.website_content_versions set content = '{"schema":1,"locales":{"es":{}}}' where id = (select id from wm_ids where key = 'v1') $$,
  '42501', null, 'a published version cannot be edited, even directly');
select throws_ok($$ delete from public.website_content_versions where id = (select id from wm_ids where key = 'v1') $$,
  '42501', null, 'versions are never deleted');

set local role authenticated;
select set_config('request.jwt.claim.sub','5e000000-0000-4000-8000-000000000001',true);
select is(public.platform_restore_website_version_v1((select id from wm_ids where key = 'v1'))#>>'{content,locales,es,hero,title}',
  'Hola v1', 'an old version is restored as the working draft');
select is((public.platform_get_website_overview_v1()->'draft'->>'restored_from_version_number')::bigint,
  (public.platform_get_website_version_v1((select id from wm_ids where key = 'v1'))->>'version_number')::bigint,
  'the draft remembers which version it was restored from');

-- ---------------------------------------------------------------------------------- prospects
set local role anon;
select set_config('request.jwt.claim.sub','',true);
select matches(public.submit_demo_request('Ana WM','ana@wm.test',null,'Torre WM',30,'Hola','lanzamiento-2027'), '^SR-',
  'the website form still creates a demo request');
select ok(public.submit_demo_request('Luis WM','luis@wm.test',null,null,null,null,'<script>') is not null,
  'a malformed campaign never loses the prospect');
set local role authenticated;
select set_config('request.jwt.claim.sub','5e000000-0000-4000-8000-000000000001',true);
select is((select array_agg(coalesce(p->>'campaign','—') order by p->>'contact_email')
  from jsonb_array_elements(public.platform_list_website_prospects_v1(50)) p where p->>'contact_email' like '%@wm.test'),
  array['lanzamiento-2027','—'], 'prospects carry their campaign; malformed tags are dropped');

select * from finish();
rollback;
