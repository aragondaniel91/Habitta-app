-- Commercial Readiness CR-P: Stripe Connect direct charges on the Payment Connector Hub.
-- Founder decisions STR-01..STR-06 (2026-12-09). Provider calls are simulated with the service-role
-- entry points the Worker uses after verifying signatures; no network and no real provider here.
begin;
select plan(53);

insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at) values
('c8000000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','admin@crp.test','x',now(),now()),
('c8000000-0000-4000-8000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','accountant@crp.test','x',now(),now()),
('c8000000-0000-4000-8000-000000000004','00000000-0000-0000-0000-000000000000','authenticated','authenticated','owner@crp.test','x',now(),now()),
('c8000000-0000-4000-8000-000000000007','00000000-0000-0000-0000-000000000000','authenticated','authenticated','other@crp.test','x',now(),now());
insert into public.organizations(id,name,created_by) values
('c8100000-0000-4000-8000-000000000001','CRP Org A','c8000000-0000-4000-8000-000000000001'),
('c8100000-0000-4000-8000-000000000002','CRP Org B','c8000000-0000-4000-8000-000000000007');
insert into public.condominiums(id,organization_id,name,created_by) values
('c8200000-0000-4000-8000-000000000001','c8100000-0000-4000-8000-000000000001','CRP Condo A','c8000000-0000-4000-8000-000000000001'),
('c8200000-0000-4000-8000-000000000002','c8100000-0000-4000-8000-000000000002','CRP Condo B','c8000000-0000-4000-8000-000000000007');
insert into public.condominium_memberships(condominium_id,user_id,role) values
('c8200000-0000-4000-8000-000000000001','c8000000-0000-4000-8000-000000000001','condominium_admin'),
('c8200000-0000-4000-8000-000000000001','c8000000-0000-4000-8000-000000000002','accountant'),
('c8200000-0000-4000-8000-000000000001','c8000000-0000-4000-8000-000000000004','owner'),
('c8200000-0000-4000-8000-000000000002','c8000000-0000-4000-8000-000000000007','condominium_admin');
insert into public.units(id,condominium_id,code,type,created_by) values
('c8300000-0000-4000-8000-000000000001','c8200000-0000-4000-8000-000000000001','A-1','apartment','c8000000-0000-4000-8000-000000000001');
insert into public.people(id,condominium_id,auth_user_id,first_name,last_name,created_by) values
('c8400000-0000-4000-8000-000000000004','c8200000-0000-4000-8000-000000000001','c8000000-0000-4000-8000-000000000004','Owner','A','c8000000-0000-4000-8000-000000000001');
insert into public.unit_owners(unit_id,person_id,starts_at,ends_at,created_by) values
('c8300000-0000-4000-8000-000000000001','c8400000-0000-4000-8000-000000000004',current_date,null,'c8000000-0000-4000-8000-000000000001');
insert into public.charge_concepts(id,condominium_id,code,name,category,created_by) values
('c8600000-0000-4000-8000-000000000001','c8200000-0000-4000-8000-000000000001','CRP','Cuota','regular_dues','c8000000-0000-4000-8000-000000000001');

-- ------------------------------------------------------------------ STR-03 surcharge maths
select is((select surcharge from public.calculate_processing_surcharge(50.00,'USD','resident_pays',100,290,0.30)), 1.80::numeric,
  'founder example: USD 50 with 2.9% + 0.30 charged to the resident adds USD 1.80');
select is((select gross from public.calculate_processing_surcharge(50.00,'USD','resident_pays',100,290,0.30)), 51.80::numeric,
  'founder example: the resident pays USD 51.80');
select is((select estimated_net from public.calculate_processing_surcharge(50.00,'USD','resident_pays',100,290,0.30)), 50.00::numeric,
  'founder example: the fee is applied on the total and the condominium still nets USD 50.00');
select is((select surcharge from public.calculate_processing_surcharge(50.00,'USD','shared',50,290,0.30)), 0.90::numeric,
  'shared 50%: the resident pays half of the grossed-up fee');
select is((select surcharge from public.calculate_processing_surcharge(50.00,'USD','condominium_absorbs',0,290,0.30)), 0::numeric,
  'absorbed: no surcharge');
select is((select surcharge from public.calculate_processing_surcharge(5000,'JPY','resident_pays',100,360,0)), 187::numeric,
  'zero-decimal currencies round to whole units');
select throws_ok($$ select * from public.calculate_processing_surcharge(50.005,'USD','resident_pays',100,290,0.30) $$,
  '22023', null, 'amounts below the currency minor unit are refused');

-- ------------------------------------------------------------------- STR-01 connections
set local role authenticated;
select set_config('request.jwt.claim.sub','c8000000-0000-4000-8000-000000000004',true);
select throws_ok($$ select public.begin_provider_connection('c8200000-0000-4000-8000-000000000001','stripe_connect','sandbox') $$,
  '42501', null, 'a resident cannot connect a provider');
select set_config('request.jwt.claim.sub','c8000000-0000-4000-8000-000000000007',true);
select throws_ok($$ select public.begin_provider_connection('c8200000-0000-4000-8000-000000000001','stripe_connect','sandbox') $$,
  '42501', null, 'another condominium''s admin cannot connect a provider here');

select set_config('request.jwt.claim.sub','c8000000-0000-4000-8000-000000000001',true);
select throws_ok($$ select public.begin_provider_connection('c8200000-0000-4000-8000-000000000001','stripe_connect','production') $$,
  '55000', null, 'live mode stays unavailable until the provider is enabled for production (F5)');
select lives_ok($$ select public.begin_provider_connection('c8200000-0000-4000-8000-000000000001','stripe_connect','sandbox') $$,
  'the condominium admin starts a sandbox Stripe connection');
select is((select count(*)::int from public.begin_provider_connection('c8200000-0000-4000-8000-000000000001','stripe_connect','sandbox')), 1,
  'starting again resumes the unfinished connection instead of creating another');
select is((select count(*)::int from public.condominium_collection_provider_connections where condominium_id='c8200000-0000-4000-8000-000000000001'), 1,
  'still one connection');

reset role;
create temporary table crp on commit drop as
  select id as connection_id from public.condominium_collection_provider_connections where condominium_id='c8200000-0000-4000-8000-000000000001';
grant select on crp to authenticated, service_role;

set local role service_role;
select is((select connection_status from public.service_attach_provider_account((select connection_id from crp),'acct_test_A')), 'onboarding',
  'the Worker attaches the provider account id; the connection is onboarding');
select throws_ok($$
  select public.service_sync_provider_account('stripe_connect','sandbox','acct_test_A',true,'US','usd',array['usd'],true,true,true,'{"card_payments":"active"}','[]',null)
$$, '22023', null, 'live-mode account data is refused for a sandbox connection');
select is((select connection_status from public.service_sync_provider_account('stripe_connect','sandbox','acct_test_A',false,'US','usd',array['usd'],false,false,true,'{"card_payments":"pending"}','["external_account"]',null)),
  'verifying', 'details submitted but not enabled: verifying, not connected');
select is((select connection_status from public.service_sync_provider_account('stripe_connect','sandbox','acct_test_A',false,'US','usd',array['usd','eur'],true,true,true,'{"card_payments":"active","transfers":"active"}','[]',null)),
  'connected', 'charges enabled, card_payments active and nothing due: connected');
select is((select account_country_code from public.condominium_collection_provider_connections where id=(select connection_id from crp)), 'US',
  'the account country is the one reported by the provider, independent of the condominium');

-- The same account cannot be connected to a second condominium.
reset role;
insert into public.condominium_collection_provider_connections
  (id, organization_id, condominium_id, provider_key, display_label, environment, connection_status, created_by)
values ('c8700000-0000-4000-8000-000000000002','c8100000-0000-4000-8000-000000000002','c8200000-0000-4000-8000-000000000002',
  'stripe_connect','B sandbox','sandbox','pending','c8000000-0000-4000-8000-000000000007');
select throws_ok($$
  update public.condominium_collection_provider_connections set provider_account_reference='acct_test_A', connection_status='onboarding'
  where id='c8700000-0000-4000-8000-000000000002'
$$, '23505', null, 'one Stripe account cannot serve two condominiums');

-- ------------------------------------------------------------------- STR-03 fee policy
set local role authenticated;
select set_config('request.jwt.claim.sub','c8000000-0000-4000-8000-000000000001',true);
select throws_ok($$ select public.save_processing_fee_policy((select connection_id from crp),'USD','resident_pays',100,290,0.30,false,null) $$,
  '55000', null, 'charging the resident requires confirming it is allowed');
select throws_ok($$ select public.activate_provider_payment_method((select connection_id from crp),'USD','Tarjeta') $$,
  '55000', null, 'the card method needs a fee policy first');
select lives_ok($$ select public.save_processing_fee_policy((select connection_id from crp),'USD','resident_pays',100,290,0.30,true,
  'Recargo permitido para esta cuenta, país y método según el contrato del proveedor.') $$,
  'resident-paid fee with an attributable confirmation');
select is((select eligibility_confirmed_by from public.payment_processing_fee_policies where connection_id=(select connection_id from crp)),
  'c8000000-0000-4000-8000-000000000001'::uuid, 'the confirmation records who confirmed it');
select throws_ok($$ select public.activate_provider_payment_method((select connection_id from crp),'MXN','Tarjeta MXN') $$,
  '22023', null, 'a currency the account does not support is refused');
select lives_ok($$ select public.activate_provider_payment_method((select connection_id from crp),'USD','Tarjeta (Stripe)') $$,
  'the card payment method is activated');

reset role;
create temporary table crp_method on commit drop as
  select id as method_id from public.condominium_payment_methods where provider_connection_id=(select connection_id from crp);
grant select on crp_method to authenticated, service_role;
set local role authenticated;

-- -------------------------------------------------------------- charge + review cycle
select set_config('request.jwt.claim.sub','c8000000-0000-4000-8000-000000000001',true);
select public.create_receivable_item('c8200000-0000-4000-8000-000000000001','c8300000-0000-4000-8000-000000000001','c8600000-0000-4000-8000-000000000001','Cuota diciembre',50.00,'USD',current_date,current_date+10);

select set_config('request.jwt.claim.sub','c8000000-0000-4000-8000-000000000004',true);
select public.create_payment_draft('c8200000-0000-4000-8000-000000000001','c8300000-0000-4000-8000-000000000001',(select method_id from crp_method),null,current_date,50.00,'USD','Owner A',null,null,'crp-pay-1');
reset role;
create temporary table crp_pay on commit drop as select id as payment_id from public.payments where idempotency_key='crp-pay-1';
grant select on crp_pay to authenticated, service_role;
set local role authenticated;
select set_config('request.jwt.claim.sub','c8000000-0000-4000-8000-000000000004',true);

select is((select gross from public.preview_provider_charge((select payment_id from crp_pay))), 51.80::numeric,
  'the resident sees the total with the processing fee before paying');
select is((select principal_amount from public.prepare_provider_charge((select payment_id from crp_pay),'crp-charge-key-1')), 50.00::numeric,
  'the charge keeps the obligation principal');
select is((select surcharge_amount from public.prepare_provider_charge((select payment_id from crp_pay),'crp-charge-key-1')), 1.80::numeric,
  'the surcharge is recorded apart, computed by the database (same key, same charge)');
select is((select count(*)::int from public.provider_payment_charges where payment_id=(select payment_id from crp_pay)), 1,
  'repeating the request with the same idempotency key creates nothing new');
select is((select id from public.prepare_provider_charge((select payment_id from crp_pay),'crp-charge-key-2')),
  (select id from public.provider_payment_charges where idempotency_key='crp-charge-key-1'),
  'retrying with another key reuses the open attempt; never two open charges for one payment');

reset role;
create temporary table crp_charge on commit drop as select id as charge_id from public.provider_payment_charges where payment_id=(select payment_id from crp_pay);
grant select on crp_charge to authenticated, service_role;

set local role service_role;
select is((select status from public.service_record_provider_checkout((select charge_id from crp_charge),'cs_test_1','pi_test_1')), 'processing',
  'the checkout session is bound to the charge');
select is(public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_wrong_amount','payment.succeeded','acct_test_A',now(),repeat('a',64),
  jsonb_build_object('charge_id',(select charge_id from crp_charge),'payment_intent_id','pi_test_1','amount',50.00,'currency','usd')),
  'rejected', 'a confirmation with a different amount is rejected');
select is((select status::text from public.payments where id=(select payment_id from crp_pay)), 'draft',
  'after a mismatched confirmation the payment does not move');
select is(public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_other_account','payment.succeeded','acct_test_B',now(),repeat('b',64),
  jsonb_build_object('charge_id',(select charge_id from crp_charge),'payment_intent_id','pi_test_1','amount',51.80,'currency','usd')),
  'rejected', 'an event from an unknown account never reaches this condominium');
select is(public.service_apply_provider_event('stripe_connect','sandbox',true,'evt_live','payment.succeeded','acct_test_A',now(),repeat('c',64),
  jsonb_build_object('charge_id',(select charge_id from crp_charge),'payment_intent_id','pi_test_1','amount',51.80,'currency','usd')),
  'rejected', 'a live-mode event is never applied to a sandbox connection');
select is(public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_ok','payment.succeeded','acct_test_A',now(),repeat('d',64),
  jsonb_build_object('charge_id',(select charge_id from crp_charge),'payment_intent_id','pi_test_1','amount',51.80,'currency','usd','provider_charge_id','ch_test_1')),
  'processed', 'the matching confirmation is applied');
select is(public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_ok','payment.succeeded','acct_test_A',now(),repeat('d',64), '{}'::jsonb),
  'reconciliation_pending', 'the same provider event twice is applied once; before the real fee is recorded it resumes the reconciliation');
select is((select status::text from public.payments where id=(select payment_id from crp_pay)), 'submitted',
  'STR-02: the confirmed charge puts the payment in the existing review cycle, not approved');
select is((select reference from public.payments where id=(select payment_id from crp_pay)), 'pi_test_1',
  'the provider reference is kept on the payment for traceability');
select is((select original_amount from public.payments where id=(select payment_id from crp_pay)), 50.00::numeric,
  'the payment amount stays the obligation principal; the surcharge never becomes resident credit');
select is((select count(*)::int from public.receivable_ledger_entries where payment_id=(select payment_id from crp_pay)), 0,
  'nothing reaches the ledger before human approval');

-- F4: real fee from the provider, recorded next to the estimate.
select is(public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_balance','charge.balance','acct_test_A',now(),repeat('e',64),
  jsonb_build_object('currency','USD','amount','51.80','charge_id',(select charge_id from crp_charge),'balance_transaction_id','txn_1','fee','1.80','net','50.00')),
  'processed', 'the real fee and net are recorded from the provider');
select is(public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_ok','payment.succeeded','acct_test_A',now(),repeat('d',64), '{}'::jsonb),
  'duplicate', 'once the real fee is recorded, the same provider event is a plain duplicate');
select is((select reconciliation_difference from public.provider_payment_charges where id=(select charge_id from crp_charge)), 0::numeric,
  'no difference when the real fee matches the estimate');
select is(public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_payout_transit','payout.created','acct_test_A',now(),repeat('f',64),
  jsonb_build_object('payout_id','po_1','arrival_date',current_date+2,'balance_transaction_ids',jsonb_build_array('txn_1'))),
  'processed', 'a payout in transit is tracked');
select is((select payout_status from public.provider_payment_charges where id=(select charge_id from crp_charge)), 'in_transit',
  'settlement is not credited before the provider reports it paid');

-- Human approval by the accountant, through the unchanged approve_payment.
set local role authenticated;
select set_config('request.jwt.claim.sub','c8000000-0000-4000-8000-000000000002',true);
select lives_ok($$
  select public.approve_payment('c8200000-0000-4000-8000-000000000001',(select payment_id from crp_pay),
    jsonb_build_array(jsonb_build_object('receivable_item_id',(select id from public.receivable_items where description='Cuota diciembre'),'payment_amount','50.00','receivable_amount','50.00','payment_currency_code','USD','receivable_currency_code','USD')))
$$, 'the accountant approves the provider-confirmed payment through the normal review');
select is((select sum(amount) from public.receivable_ledger_entries where payment_id=(select payment_id from crp_pay) and direction='credit'), 50.00::numeric,
  'the ledger is credited with the principal only, once');

-- A refunded charge blocks approval of a pending payment.
select set_config('request.jwt.claim.sub','c8000000-0000-4000-8000-000000000004',true);
select public.create_payment_draft('c8200000-0000-4000-8000-000000000001','c8300000-0000-4000-8000-000000000001',(select method_id from crp_method),null,current_date,20.00,'USD','Owner A',null,null,'crp-pay-2');
select public.prepare_provider_charge((select id from public.payments where idempotency_key='crp-pay-2'),'crp-charge-key-3');
set local role service_role;
select public.service_record_provider_checkout((select id from public.provider_payment_charges where idempotency_key='crp-charge-key-3'),'cs_test_2','pi_test_2');
select public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_ok_2','payment.succeeded','acct_test_A',now(),repeat('1',64),
  jsonb_build_object('payment_intent_id','pi_test_2','amount',(select gross_amount from public.provider_payment_charges where idempotency_key='crp-charge-key-3'),'currency','usd'));
select is(public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_refund_2','charge.refunded','acct_test_A',now(),repeat('2',64),
  jsonb_build_object('payment_intent_id','pi_test_2','amount_refunded',(select gross_amount from public.provider_payment_charges where idempotency_key='crp-charge-key-3'))),
  'processed', 'a refund is recorded');
set local role authenticated;
select set_config('request.jwt.claim.sub','c8000000-0000-4000-8000-000000000002',true);
select throws_ok($$
  select public.approve_payment('c8200000-0000-4000-8000-000000000001',(select id from public.payments where idempotency_key='crp-pay-2'),'[]'::jsonb)
$$, '55000', null, 'a refunded charge cannot be approved as if it were still valid');
select ok((select count(*) > 0 from public.list_payment_provider_alerts('c8200000-0000-4000-8000-000000000001') where kind='refund'),
  'finance staff get an alert for the refund');

-- STR-01 replacement keeps history.
select set_config('request.jwt.claim.sub','c8000000-0000-4000-8000-000000000001',true);
select lives_ok($$ select public.begin_provider_connection('c8200000-0000-4000-8000-000000000001','stripe_connect','sandbox',true) $$,
  'replacing the connection is explicit');
select is((select connection_status from public.condominium_collection_provider_connections where id=(select connection_id from crp)), 'replaced',
  'the old connection is kept as replaced, with its charges');

select * from finish();
rollback;
