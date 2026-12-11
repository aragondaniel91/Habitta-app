-- Commercial Readiness: data contract of the Stripe Connect balance transaction (Codex NO-GO on
-- 326d7f50, F4). The real fee, net and balance transaction are recorded only when they are
-- complete and consistent with the confirmed charge: anything else is refused without being
-- recorded, so the reconciliation stays pending and Stripe's retry can complete it. The Worker
-- checks the same contract on Stripe's raw values (stripe-connect-adapter.ts); this is the
-- database's own defense.
begin;
select plan(40);

insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at) values
('cb000000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','admin@crb.test','x',now(),now()),
('cb000000-0000-4000-8000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','accountant@crb.test','x',now(),now()),
('cb000000-0000-4000-8000-000000000004','00000000-0000-0000-0000-000000000000','authenticated','authenticated','owner@crb.test','x',now(),now());
insert into public.organizations(id,name,created_by) values
('cb100000-0000-4000-8000-000000000001','CRB Org','cb000000-0000-4000-8000-000000000001');
insert into public.condominiums(id,organization_id,name,created_by) values
('cb200000-0000-4000-8000-000000000001','cb100000-0000-4000-8000-000000000001','CRB Condo','cb000000-0000-4000-8000-000000000001');
insert into public.condominium_memberships(condominium_id,user_id,role) values
('cb200000-0000-4000-8000-000000000001','cb000000-0000-4000-8000-000000000001','condominium_admin'),
('cb200000-0000-4000-8000-000000000001','cb000000-0000-4000-8000-000000000002','accountant'),
('cb200000-0000-4000-8000-000000000001','cb000000-0000-4000-8000-000000000004','owner');
insert into public.units(id,condominium_id,code,type,created_by) values
('cb300000-0000-4000-8000-000000000001','cb200000-0000-4000-8000-000000000001','B-1','apartment','cb000000-0000-4000-8000-000000000001');
insert into public.people(id,condominium_id,auth_user_id,first_name,last_name,created_by) values
('cb400000-0000-4000-8000-000000000004','cb200000-0000-4000-8000-000000000001','cb000000-0000-4000-8000-000000000004','Owner','B','cb000000-0000-4000-8000-000000000001');
insert into public.unit_owners(unit_id,person_id,starts_at,ends_at,created_by) values
('cb300000-0000-4000-8000-000000000001','cb400000-0000-4000-8000-000000000004',current_date,null,'cb000000-0000-4000-8000-000000000001');
insert into public.charge_concepts(id,condominium_id,code,name,category,created_by) values
('cb600000-0000-4000-8000-000000000001','cb200000-0000-4000-8000-000000000001','CRB','Cuota','regular_dues','cb000000-0000-4000-8000-000000000001');

-- Connected sandbox account with a resident-paid fee (USD 50 -> USD 51.80, estimated fee 1.80).
set local role authenticated;
select set_config('request.jwt.claim.sub','cb000000-0000-4000-8000-000000000001',true);
select public.begin_provider_connection('cb200000-0000-4000-8000-000000000001','stripe_connect','sandbox');
reset role;
create temporary table crb on commit drop as
  select id as connection_id from public.condominium_collection_provider_connections where condominium_id='cb200000-0000-4000-8000-000000000001';
grant select on crb to authenticated, service_role;
set local role service_role;
select public.service_attach_provider_account((select connection_id from crb),'acct_bal_A');
select public.service_sync_provider_account('stripe_connect','sandbox','acct_bal_A',false,'US','usd',array['usd'],true,true,true,'{"card_payments":"active","transfers":"active"}','[]',null);
set local role authenticated;
select set_config('request.jwt.claim.sub','cb000000-0000-4000-8000-000000000001',true);
select public.save_processing_fee_policy((select connection_id from crb),'USD','resident_pays',100,290,0.30,true,
  'Recargo permitido para esta cuenta, país y método según el contrato del proveedor.');
select public.activate_provider_payment_method((select connection_id from crb),'USD','Tarjeta (Stripe)');
select public.create_receivable_item('cb200000-0000-4000-8000-000000000001','cb300000-0000-4000-8000-000000000001','cb600000-0000-4000-8000-000000000001','Cuota CRB',50.00,'USD',current_date,current_date+10);
select set_config('request.jwt.claim.sub','cb000000-0000-4000-8000-000000000004',true);
select public.create_payment_draft('cb200000-0000-4000-8000-000000000001','cb300000-0000-4000-8000-000000000001',
  (select id from public.condominium_payment_methods where provider_connection_id=(select connection_id from crb)),
  null,current_date,50.00,'USD','Owner B',null,null,'crb-pay-1');
reset role;
create temporary table crb_pay on commit drop as select id as payment_id from public.payments where idempotency_key='crb-pay-1';
grant select on crb_pay to authenticated, service_role;
set local role authenticated;
select set_config('request.jwt.claim.sub','cb000000-0000-4000-8000-000000000004',true);
select public.prepare_provider_charge((select payment_id from crb_pay),'crb-charge-key-1');
reset role;
create temporary table crb_charge on commit drop as select id as charge_id from public.provider_payment_charges where payment_id=(select payment_id from crb_pay);
grant select on crb_charge to authenticated, service_role;
set local role service_role;
select public.service_record_provider_checkout((select charge_id from crb_charge),'cs_bal_1','pi_bal_1');


select is(public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_bal','payment.succeeded','acct_bal_A',now(),repeat('a',64),
  jsonb_build_object('charge_id',(select charge_id from crb_charge),'payment_intent_id','pi_bal_1','amount',51.80,'currency','usd','provider_charge_id','ch_bal_1')),
  'processed', 'the charge (USD 51.80, estimated fee 1.80) is confirmed');

-- Incomplete or invalid balance data: refused, nothing recorded, still pending.
select throws_ok($$ select public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_bal:balance','charge.balance','acct_bal_A',now(),repeat('a',64),
  jsonb_build_object('payment_intent_id','pi_bal_1','balance_transaction_id','txn_bal_1','currency','USD','amount','51.80','fee','NaN','net','49.70')) $$,
  '22023', null, 'refused before recording: fee NaN');
select throws_ok($$ select public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_bal:balance','charge.balance','acct_bal_A',now(),repeat('a',64),
  jsonb_build_object('payment_intent_id','pi_bal_1','balance_transaction_id','txn_bal_1','currency','USD','amount','51.80','fee','2.10','net','Infinity')) $$,
  '22023', null, 'refused before recording: net Infinity');
select throws_ok($$ select public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_bal:balance','charge.balance','acct_bal_A',now(),repeat('a',64),
  jsonb_build_object('payment_intent_id','pi_bal_1','balance_transaction_id','txn_bal_1','currency','USD','amount','51.80','fee','-Infinity','net','49.70')) $$,
  '22023', null, 'refused before recording: fee -Infinity');
select throws_ok($$ select public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_bal:balance','charge.balance','acct_bal_A',now(),repeat('a',64),
  jsonb_build_object('payment_intent_id','pi_bal_1','balance_transaction_id','txn_bal_1','currency','USD','amount','51.80','net','49.70')) $$,
  '22023', null, 'refused before recording: a missing fee');
select throws_ok($$ select public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_bal:balance','charge.balance','acct_bal_A',now(),repeat('a',64),
  jsonb_build_object('payment_intent_id','pi_bal_1','balance_transaction_id','txn_bal_1','currency','USD','amount','51.80','fee',null::jsonb,'net','49.70')) $$,
  '22023', null, 'refused before recording: a JSON null fee');
select throws_ok($$ select public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_bal:balance','charge.balance','acct_bal_A',now(),repeat('a',64),
  jsonb_build_object('payment_intent_id','pi_bal_1','balance_transaction_id','txn_bal_1','currency','USD','amount','51.80','fee','','net','49.70')) $$,
  '22023', null, 'refused before recording: an empty fee');
select throws_ok($$ select public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_bal:balance','charge.balance','acct_bal_A',now(),repeat('a',64),
  jsonb_build_object('payment_intent_id','pi_bal_1','balance_transaction_id','txn_bal_1','currency','USD','amount','51.80','fee','abc','net','49.70')) $$,
  '22023', null, 'refused before recording: a non-numeric fee');
select throws_ok($$ select public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_bal:balance','charge.balance','acct_bal_A',now(),repeat('a',64),
  jsonb_build_object('payment_intent_id','pi_bal_1','balance_transaction_id','txn_bal_1','currency','USD','amount','51.80','fee',true,'net','49.70')) $$,
  '22023', null, 'refused before recording: a boolean fee');
select throws_ok($$ select public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_bal:balance','charge.balance','acct_bal_A',now(),repeat('a',64),
  jsonb_build_object('payment_intent_id','pi_bal_1','balance_transaction_id','txn_bal_1','currency','USD','amount','51.80','fee','2.1e0','net','49.70')) $$,
  '22023', null, 'refused before recording: a fee in exponent notation');
select throws_ok($$ select public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_bal:balance','charge.balance','acct_bal_A',now(),repeat('a',64),
  jsonb_build_object('payment_intent_id','pi_bal_1','balance_transaction_id','txn_bal_1','currency','USD','amount','51.80','fee','2.105','net','49.695')) $$,
  '22023', null, 'refused before recording: a fee finer than the currency allows');
select throws_ok($$ select public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_bal:balance','charge.balance','acct_bal_A',now(),repeat('a',64),
  jsonb_build_object('payment_intent_id','pi_bal_1','balance_transaction_id','txn_bal_1','currency','USD','amount','51.80','fee','-0.10','net','51.90')) $$,
  '22023', null, 'refused before recording: a negative fee');
select throws_ok($$ select public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_bal:balance','charge.balance','acct_bal_A',now(),repeat('a',64),
  jsonb_build_object('payment_intent_id','pi_bal_1','balance_transaction_id','txn_bal_1','currency','USD','amount','51.80','fee','2.10')) $$,
  '22023', null, 'refused before recording: a missing net');
select throws_ok($$ select public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_bal:balance','charge.balance','acct_bal_A',now(),repeat('a',64),
  jsonb_build_object('payment_intent_id','pi_bal_1','balance_transaction_id','txn_bal_1','currency','USD','fee','2.10','net','49.70')) $$,
  '22023', null, 'refused before recording: a missing gross amount');
select throws_ok($$ select public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_bal:balance','charge.balance','acct_bal_A',now(),repeat('a',64),
  jsonb_build_object('payment_intent_id','pi_bal_1','balance_transaction_id','txn_bal_1','currency','USD','amount','50.00','fee','2.10','net','47.90')) $$,
  '22023', null, 'refused before recording: a gross different from the confirmed charge');
select throws_ok($$ select public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_bal:balance','charge.balance','acct_bal_A',now(),repeat('a',64),
  jsonb_build_object('payment_intent_id','pi_bal_1','balance_transaction_id','txn_bal_1','currency','USD','amount','51.80','fee','2.10','net','49.00')) $$,
  '22023', null, 'refused before recording: a net that is not gross minus fee');
select throws_ok($$ select public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_bal:balance','charge.balance','acct_bal_A',now(),repeat('a',64),
  jsonb_build_object('payment_intent_id','pi_bal_1','balance_transaction_id','txn_bal_1','currency','USD','amount','99999999999999999','fee','2.10','net','49.70')) $$,
  '22023', null, 'refused before recording: an amount out of range');
select throws_ok($$ select public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_bal:balance','charge.balance','acct_bal_A',now(),repeat('a',64),
  jsonb_build_object('payment_intent_id','pi_bal_1','balance_transaction_id','txn_bal_1','currency','EUR','amount','51.80','fee','2.10','net','49.70')) $$,
  '22023', null, 'refused before recording: another currency');
select throws_ok($$ select public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_bal:balance','charge.balance','acct_bal_A',now(),repeat('a',64),
  jsonb_build_object('payment_intent_id','pi_bal_1','balance_transaction_id','txn_bal_1','amount','51.80','fee','2.10','net','49.70')) $$,
  '22023', null, 'refused before recording: a missing currency');
select throws_ok($$ select public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_bal:balance','charge.balance','acct_bal_A',now(),repeat('a',64),
  jsonb_build_object('payment_intent_id','pi_bal_1','currency','USD','amount','51.80','fee','2.10','net','49.70')) $$,
  '22023', null, 'refused before recording: a missing balance transaction id');
select throws_ok($$ select public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_bal:balance','charge.balance','acct_bal_A',now(),repeat('a',64),
  jsonb_build_object('payment_intent_id','pi_bal_1','balance_transaction_id','ch_123','currency','USD','amount','51.80','fee','2.10','net','49.70')) $$,
  '22023', null, 'refused before recording: an invalid balance transaction id');
select is((select count(*)::int from public.payment_provider_events where provider_event_id='evt_bal:balance'), 0,
  'no refused balance left an event behind');
select ok((select provider_balance_transaction_id is null and actual_provider_fee is null and net_amount is null
    and reconciliation_difference is null from public.provider_payment_charges where id=(select charge_id from crb_charge)),
  'no fee, net, reference or difference was persisted from invalid data');
select is((select count(*)::int from public.payment_provider_alerts where charge_id=(select charge_id from crb_charge)), 0,
  'no alert was raised from invalid data');
select is(public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_bal','payment.succeeded','acct_bal_A',now(),repeat('a',64), '{}'::jsonb),
  'reconciliation_pending', 'the resent confirmation still resumes the reconciliation');

-- Complete data on the resend, with a legitimate zero fee: recorded once.
select is(public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_bal:balance','charge.balance','acct_bal_A',now(),repeat('a',64),
  jsonb_build_object('payment_intent_id','pi_bal_1','balance_transaction_id','txn_bal_1','currency','USD','amount','51.80','fee','0.00','net','51.80')),
  'processed', 'a zero fee is legitimate and recorded');
select ok((select provider_balance_transaction_id = 'txn_bal_1' and actual_provider_fee = 0 and net_amount = 51.80
    and reconciliation_difference = 1.80 from public.provider_payment_charges where id=(select charge_id from crb_charge)),
  'fee 0.00, net 51.80, reference and the difference against the estimate are recorded');
select is((select count(*)::int from public.payment_provider_alerts where charge_id=(select charge_id from crb_charge)), 0,
  'a fee lower than estimated raises no alert');
select is(public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_bal','payment.succeeded','acct_bal_A',now(),repeat('a',64), '{}'::jsonb),
  'duplicate', 'once reconciled, the confirmation is a duplicate');
select is(public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_bal:balance','charge.balance','acct_bal_A',now(),repeat('a',64),
  jsonb_build_object('payment_intent_id','pi_bal_1','balance_transaction_id','txn_bal_1','currency','USD','amount','51.80','fee','0.00','net','51.80')),
  'duplicate', 'the balance is applied once');

-- The recorded reconciliation is final: a later, different balance never overwrites it.
select is(public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_bal_late:balance','charge.balance','acct_bal_A',now(),repeat('a',64),
  jsonb_build_object('payment_intent_id','pi_bal_1','balance_transaction_id','txn_bal_2','currency','USD','amount','51.80','fee','2.10','net','49.70')),
  'out_of_order', 'a different balance transaction is not applied');
select throws_ok($$ select public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_bal_bad:balance','charge.balance','acct_bal_A',now(),repeat('a',64),
  jsonb_build_object('payment_intent_id','pi_bal_1','balance_transaction_id','txn_bal_1','currency','USD','amount','51.80','fee','NaN','net','49.70')) $$,
  '22023', null, 'invalid data for the same reference is refused too');
select ok((select provider_balance_transaction_id = 'txn_bal_1' and actual_provider_fee = 0 and net_amount = 51.80
  from public.provider_payment_charges where id=(select charge_id from crb_charge)),
  'the recorded reconciliation is unchanged');

-- No financial duplication; human approval unchanged.
select is((select count(*)::int from public.payment_provider_events where charge_id=(select charge_id from crb_charge) and processing_status='processed'), 2,
  'one processed confirmation and one processed balance');
select is((select count(*)::int from public.payments where idempotency_key='crb-pay-1'), 1, 'one payment');
select is((select status::text from public.payments where id=(select payment_id from crb_pay)), 'submitted',
  'the payment waits for human review');
select is((select count(*)::int from public.receivable_ledger_entries where payment_id=(select payment_id from crb_pay)), 0,
  'nothing reaches the ledger before approval');
set local role authenticated;
select set_config('request.jwt.claim.sub','cb000000-0000-4000-8000-000000000002',true);
select lives_ok($$
  select public.approve_payment('cb200000-0000-4000-8000-000000000001',(select payment_id from crb_pay),
    jsonb_build_array(jsonb_build_object('receivable_item_id',(select id from public.receivable_items where description='Cuota CRB'),'payment_amount','50.00','receivable_amount','50.00','payment_currency_code','USD','receivable_currency_code','USD')))
$$, 'the accountant approves through the normal review');
reset role;
select is((select count(*)::int from public.receivable_ledger_entries where payment_id=(select payment_id from crb_pay) and direction='credit'), 1,
  'one ledger credit');
select is((select sum(amount) from public.receivable_ledger_entries where payment_id=(select payment_id from crb_pay) and direction='credit'), 50.00::numeric,
  'the ledger holds the principal once, never the fee or the net');

select * from finish();
rollback;
