-- Commercial Readiness: Super Admin V2. Configurable trial length, recurring billing documents from
-- subscriptions (idempotent, never for automatic billing, trials, demo or internal accounts) and
-- the read models of the dashboard, Customer 360 and operations center (staff only, residents
-- counted, never listed).
begin;
select plan(27);

insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at) values
('ca000000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','platform@v2.test','x',now(),now()),
('ca000000-0000-4000-8000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','owner@v2.test','x',now(),now()),
('ca000000-0000-4000-8000-000000000003','00000000-0000-0000-0000-000000000000','authenticated','authenticated','admin@v2.test','x',now(),now()),
('ca000000-0000-4000-8000-000000000004','00000000-0000-0000-0000-000000000000','authenticated','authenticated','resident@v2.test','x',now(),now());
insert into public.platform_admins(user_id) values ('ca000000-0000-4000-8000-000000000001');
insert into public.organizations(id,name,created_by,account_type) values
('ca100000-0000-4000-8000-000000000001','V2 Cliente','ca000000-0000-4000-8000-000000000002','customer'),
('ca100000-0000-4000-8000-000000000002','V2 Demo','ca000000-0000-4000-8000-000000000002','demo');
insert into public.organization_memberships(organization_id,user_id,role) values
('ca100000-0000-4000-8000-000000000001','ca000000-0000-4000-8000-000000000002','organization_owner');
insert into public.condominiums(id,organization_id,name,created_by) values
('ca200000-0000-4000-8000-000000000001','ca100000-0000-4000-8000-000000000001','V2 Mensual','ca000000-0000-4000-8000-000000000002'),
('ca200000-0000-4000-8000-000000000002','ca100000-0000-4000-8000-000000000001','V2 Automático','ca000000-0000-4000-8000-000000000002'),
('ca200000-0000-4000-8000-000000000003','ca100000-0000-4000-8000-000000000001','V2 Prueba','ca000000-0000-4000-8000-000000000002'),
('ca200000-0000-4000-8000-000000000004','ca100000-0000-4000-8000-000000000002','V2 Demo Condo','ca000000-0000-4000-8000-000000000002');
insert into public.condominium_memberships(condominium_id,user_id,role) values
('ca200000-0000-4000-8000-000000000001','ca000000-0000-4000-8000-000000000003','condominium_admin'),
('ca200000-0000-4000-8000-000000000001','ca000000-0000-4000-8000-000000000004','owner');

insert into public.subscriptions(id,condominium_id,status,commercial_status,trial_ends_at,auto_bill_enabled,billing_consent_at,billing_method_ready_at,trial_starts_at) values
('ca300000-0000-4000-8000-000000000001','ca200000-0000-4000-8000-000000000001','active','confirmed',null,false,null,null,null),
('ca300000-0000-4000-8000-000000000002','ca200000-0000-4000-8000-000000000002','active','confirmed',null,true,now(),now(),null),
('ca300000-0000-4000-8000-000000000003','ca200000-0000-4000-8000-000000000003','trialing','not_yet_confirmed',now() + interval '5 days',false,null,null,now() - interval '25 days')
on conflict (condominium_id) do update set status = excluded.status, commercial_status = excluded.commercial_status,
  trial_ends_at = excluded.trial_ends_at, auto_bill_enabled = excluded.auto_bill_enabled,
  billing_consent_at = excluded.billing_consent_at, billing_method_ready_at = excluded.billing_method_ready_at, trial_starts_at = excluded.trial_starts_at;
insert into public.subscription_terms(subscription_id,plan_code,contracted_period_amount,currency,billing_period,origin,catalog_reference_amount,effective_from)
select s.id, 'esencial', 49.00, 'USD', 'monthly', 'catalog', 49.00, date_trunc('month', current_date)::date - 60
from public.subscriptions s where s.condominium_id in (
  'ca200000-0000-4000-8000-000000000001','ca200000-0000-4000-8000-000000000002',
  'ca200000-0000-4000-8000-000000000003');

create temporary table v2_ids on commit drop as
select (select id from public.subscriptions where condominium_id = 'ca200000-0000-4000-8000-000000000001') as monthly_sub;
grant select on v2_ids to authenticated;

set local role authenticated;

-- ------------------------------------------------------------------------------- trial length
select set_config('request.jwt.claim.sub','ca000000-0000-4000-8000-000000000003',true);
select throws_ok($$ select public.platform_set_trial_days(14) $$, '42501', null, 'a customer admin cannot change the trial length');
select throws_ok($$ select public.platform_dashboard_summary() $$, '42501', null, 'a customer admin cannot read the executive dashboard');
select throws_ok($$ select public.platform_get_customer_workspace('ca100000-0000-4000-8000-000000000001') $$, '42501', null,
  'a customer admin cannot read Customer 360');
select throws_ok($$ select public.platform_get_operations_health() $$, '42501', null, 'a customer admin cannot read the operations center');
select throws_ok($$ select * from public.platform_generate_subscription_invoices(current_date, true) $$, '42501', null,
  'a customer admin cannot generate billing documents');

select set_config('request.jwt.claim.sub','ca000000-0000-4000-8000-000000000001',true);
select is((select trial_days from public.platform_get_business_settings()), 30, 'the trial length starts at the existing 30 days');
select throws_ok($$ select public.platform_set_trial_days(3) $$, '22023', null, 'a trial shorter than 7 days is refused');
select throws_ok($$ select public.platform_set_trial_days(120) $$, '22023', null, 'a trial longer than 90 days is refused');
select is(public.platform_set_trial_days(14), 14, 'the platform admin sets a 14-day trial');
select is((select trial_days from public.platform_get_business_settings()), 14, 'the setting is stored');
select ok((select count(*) = 1 from public.platform_list_audit_events(null, null, 20, null) where action = 'settings.trial_days_changed'),
  'the change is audited');
select ok(exists (select 1 from pg_proc p where p.proname = 'platform_start_30_day_trial'
  and pg_get_functiondef(p.oid) like '%habitta_internal.trial_duration_days()%'
  and pg_get_functiondef(p.oid) not like '%interval ''30 days''%'), 'the platform trial uses the setting');
select ok(exists (select 1 from pg_proc p where p.proname = 'create_self_service_trial_workspace_v1'
  and pg_get_functiondef(p.oid) like '%habitta_internal.trial_duration_days()%'), 'the self-service trial uses the setting');
select ok(exists (select 1 from pg_proc p where p.proname = 'platform_start_30_day_trial'), 'the existing RPC name is kept');

-- ---------------------------------------------------------------- recurring billing documents
select is((select outcome from public.platform_generate_subscription_invoices(current_date, true)
  where condominium_id = 'ca200000-0000-4000-8000-000000000001'), 'would_issue', 'a dry run proposes the monthly subscription');
select is((select count(*)::integer from public.saas_invoices where subscription_id = (select monthly_sub from v2_ids)), 0,
  'a dry run issues nothing');
select is((select outcome from public.platform_generate_subscription_invoices(current_date, true)
  where condominium_id = 'ca200000-0000-4000-8000-000000000002'), 'skipped_automatic_billing',
  'a subscription billed automatically by the provider is never billed twice');
select is((select outcome from public.platform_generate_subscription_invoices(current_date, true)
  where condominium_id = 'ca200000-0000-4000-8000-000000000003'), 'skipped_status', 'a trial is not billed');
select is((public.platform_dashboard_summary() -> 'mrr' -> 0 ->> 'amount')::numeric, 98.00::numeric,
  'MRR counts only confirmed active subscriptions, not trials');
select is((select outcome from public.platform_generate_subscription_invoices(current_date, false)
  where condominium_id = 'ca200000-0000-4000-8000-000000000001'), 'issued', 'the run issues the monthly document');
select is((select outcome from public.platform_generate_subscription_invoices(current_date, false)
  where condominium_id = 'ca200000-0000-4000-8000-000000000001'), 'already_issued', 'running it again issues nothing new');
select is((select count(*)::integer from public.saas_invoices where subscription_id = (select monthly_sub from v2_ids)), 1,
  'exactly one document per subscription and period');
select is((select amount from public.saas_invoices where subscription_id = (select monthly_sub from v2_ids)), 49.00::numeric,
  'the amount is the contracted period amount');

-- ----------------------------------------------------------------------------- read models
select is((public.platform_dashboard_summary() -> 'trials_ending' -> 0 ->> 'condominium_name'), 'V2 Prueba',
  'the dashboard lists trials ending soon');
select is((public.platform_get_customer_workspace('ca100000-0000-4000-8000-000000000001') ->> 'resident_count')::integer, 1,
  'Customer 360 counts residents');
select ok(not (public.platform_get_customer_workspace('ca100000-0000-4000-8000-000000000001') -> 'staff')::text like '%resident@v2.test%',
  'Customer 360 never lists a resident identity');
select ok((public.platform_get_operations_health() ? 'stripe_connect') and (public.platform_get_operations_health() ? 'database'),
  'the operations center adds Stripe Connect signals to the existing health');

select * from finish();
rollback;
