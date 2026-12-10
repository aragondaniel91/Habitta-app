-- Commercial Readiness: recovery of Stripe Connect reconciliation (Codex NO-GO on 09116695, F4).
-- The Worker confirms a charge (payment.succeeded) and then records the real fee, net and balance
-- transaction as <event id>:balance. If that second step fails, Stripe's retry of the same event
-- must resume it, without applying the confirmation again. Provider calls are simulated with the
-- service-role entry point the Worker uses after verifying signatures.
begin;
select plan(37);

insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at) values
('c9000000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','admin@crr.test','x',now(),now()),
('c9000000-0000-4000-8000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','accountant@crr.test','x',now(),now()),
('c9000000-0000-4000-8000-000000000004','00000000-0000-0000-0000-000000000000','authenticated','authenticated','owner@crr.test','x',now(),now());
insert into public.organizations(id,name,created_by) values
('c9100000-0000-4000-8000-000000000001','CRR Org','c9000000-0000-4000-8000-000000000001');
insert into public.condominiums(id,organization_id,name,created_by) values
('c9200000-0000-4000-8000-000000000001','c9100000-0000-4000-8000-000000000001','CRR Condo','c9000000-0000-4000-8000-000000000001');
insert into public.condominium_memberships(condominium_id,user_id,role) values
('c9200000-0000-4000-8000-000000000001','c9000000-0000-4000-8000-000000000001','condominium_admin'),
('c9200000-0000-4000-8000-000000000001','c9000000-0000-4000-8000-000000000002','accountant'),
('c9200000-0000-4000-8000-000000000001','c9000000-0000-4000-8000-000000000004','owner');
insert into public.units(id,condominium_id,code,type,created_by) values
('c9300000-0000-4000-8000-000000000001','c9200000-0000-4000-8000-000000000001','R-1','apartment','c9000000-0000-4000-8000-000000000001');
insert into public.people(id,condominium_id,auth_user_id,first_name,last_name,created_by) values
('c9400000-0000-4000-8000-000000000004','c9200000-0000-4000-8000-000000000001','c9000000-0000-4000-8000-000000000004','Owner','R','c9000000-0000-4000-8000-000000000001');
insert into public.unit_owners(unit_id,person_id,starts_at,ends_at,created_by) values
('c9300000-0000-4000-8000-000000000001','c9400000-0000-4000-8000-000000000004',current_date,null,'c9000000-0000-4000-8000-000000000001');
insert into public.charge_concepts(id,condominium_id,code,name,category,created_by) values
('c9600000-0000-4000-8000-000000000001','c9200000-0000-4000-8000-000000000001','CRR','Cuota','regular_dues','c9000000-0000-4000-8000-000000000001');

-- Connected sandbox account with a resident-paid fee (USD 50 -> USD 51.80, estimated fee 1.80).
set local role authenticated;
select set_config('request.jwt.claim.sub','c9000000-0000-4000-8000-000000000001',true);
select public.begin_provider_connection('c9200000-0000-4000-8000-000000000001','stripe_connect','sandbox');
reset role;
create temporary table crr on commit drop as
  select id as connection_id from public.condominium_collection_provider_connections where condominium_id='c9200000-0000-4000-8000-000000000001';
grant select on crr to authenticated, service_role;
set local role service_role;
select public.service_attach_provider_account((select connection_id from crr),'acct_rec_A');
select public.service_sync_provider_account('stripe_connect','sandbox','acct_rec_A',false,'US','usd',array['usd'],true,true,true,'{"card_payments":"active","transfers":"active"}','[]',null);
set local role authenticated;
select set_config('request.jwt.claim.sub','c9000000-0000-4000-8000-000000000001',true);
select public.save_processing_fee_policy((select connection_id from crr),'USD','resident_pays',100,290,0.30,true,
  'Recargo permitido para esta cuenta, país y método según el contrato del proveedor.');
select public.activate_provider_payment_method((select connection_id from crr),'USD','Tarjeta (Stripe)');
select public.create_receivable_item('c9200000-0000-4000-8000-000000000001','c9300000-0000-4000-8000-000000000001','c9600000-0000-4000-8000-000000000001','Cuota CRR',50.00,'USD',current_date,current_date+10);
select set_config('request.jwt.claim.sub','c9000000-0000-4000-8000-000000000004',true);
select public.create_payment_draft('c9200000-0000-4000-8000-000000000001','c9300000-0000-4000-8000-000000000001',
  (select id from public.condominium_payment_methods where provider_connection_id=(select connection_id from crr)),
  null,current_date,50.00,'USD','Owner R',null,null,'crr-pay-1');
reset role;
create temporary table crr_pay on commit drop as select id as payment_id from public.payments where idempotency_key='crr-pay-1';
grant select on crr_pay to authenticated, service_role;
set local role authenticated;
select set_config('request.jwt.claim.sub','c9000000-0000-4000-8000-000000000004',true);
select public.prepare_provider_charge((select payment_id from crr_pay),'crr-charge-key-1');
reset role;
create temporary table crr_charge on commit drop as select id as charge_id from public.provider_payment_charges where payment_id=(select payment_id from crr_pay);
grant select on crr_charge to authenticated, service_role;
set local role service_role;
select public.service_record_provider_checkout((select charge_id from crr_charge),'cs_rec_1','pi_rec_1');

-- 1. Charge confirmed; the Worker then fails to get the fee from Stripe (nothing else recorded).
select is(public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_rec','payment.succeeded','acct_rec_A',now(),repeat('a',64),
  jsonb_build_object('charge_id',(select charge_id from crr_charge),'payment_intent_id','pi_rec_1','amount',51.80,'currency','usd','provider_charge_id','ch_rec_1')),
  'processed', 'the confirmation is applied');
select is((select status::text from public.payments where id=(select payment_id from crr_pay)), 'submitted',
  'the confirmed charge enters the review cycle');

-- 2. Stripe resends the same event: the reconciliation is pending, not done.
select is(public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_rec','payment.succeeded','acct_rec_A',now(),repeat('a',64),
  jsonb_build_object('charge_id',(select charge_id from crr_charge),'payment_intent_id','pi_rec_1','amount',51.80,'currency','usd','provider_charge_id','ch_rec_1')),
  'reconciliation_pending', 'a resent confirmation with no balance recorded resumes the reconciliation');
-- 5. Persistent failure: every resend stays pending, and nothing of the confirmation is repeated.
select is(public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_rec','payment.succeeded','acct_rec_A',now(),repeat('a',64), '{}'::jsonb),
  'reconciliation_pending', 'it stays pending while the balance step keeps failing');
select is((select count(*)::int from public.payment_provider_events where provider_event_id='evt_rec'), 1,
  'the confirmation event is recorded once');
select is((select count(*)::int from public.payments where idempotency_key='crr-pay-1'), 1, 'one payment');
select is((select status::text from public.payments where id=(select payment_id from crr_pay)), 'submitted',
  'the payment is not submitted again or moved by the resends');
select is((select count(*)::int from public.provider_payment_charges where payment_id=(select payment_id from crr_pay)), 1, 'one charge');
select is((select count(*)::int from public.receivable_ledger_entries where payment_id=(select payment_id from crr_pay)), 0,
  'nothing reaches the ledger before human approval');
select ok((select provider_balance_transaction_id is null and actual_provider_fee is null and net_amount is null
  from public.provider_payment_charges where id=(select charge_id from crr_charge)),
  'no fee, net or balance transaction is invented while pending');

-- Incomplete balance data is an error, not a recorded event (a retry can still complete it).
select throws_ok($$ select public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_rec:balance','charge.balance','acct_rec_A',now(),repeat('a',64),
  jsonb_build_object('currency','USD','amount','51.80','payment_intent_id','pi_rec_1','balance_transaction_id','txn_rec_1','net','49.70')) $$,
  '22023', null, 'a balance without the fee is refused');
select throws_ok($$ select public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_rec:balance','charge.balance','acct_rec_A',now(),repeat('a',64),
  jsonb_build_object('currency','USD','amount','51.80','payment_intent_id','pi_rec_1','fee','2.10','net','49.70')) $$,
  '22023', null, 'a balance without its transaction id is refused');
select is((select count(*)::int from public.payment_provider_events where provider_event_id='evt_rec:balance'), 0,
  'a refused balance leaves no event behind');
select is(public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_rec','payment.succeeded','acct_rec_A',now(),repeat('a',64), '{}'::jsonb),
  'reconciliation_pending', 'still pending after refused balance data');

-- Isolation: only the original environment and connected account resume it.
select is(public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_rec','payment.succeeded','acct_rec_B',now(),repeat('a',64), '{}'::jsonb),
  'duplicate', 'the same event id from another connected account resumes nothing');
select is(public.service_apply_provider_event('stripe_connect','production',true,'evt_rec','payment.succeeded','acct_rec_A',now(),repeat('a',64), '{}'::jsonb),
  'duplicate', 'the same event id in another environment resumes nothing');
select is(public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_foreign:balance','charge.balance','acct_rec_B',now(),repeat('a',64),
  jsonb_build_object('currency','USD','amount','51.80','payment_intent_id','pi_rec_1','balance_transaction_id','txn_other','fee','9.99','net','41.81')),
  'rejected', 'a balance from another account never reaches this charge');
select ok((select provider_balance_transaction_id is null from public.provider_payment_charges where id=(select charge_id from crr_charge)),
  'the charge is untouched by the foreign balance');
select is(public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_foreign:balance','charge.balance','acct_rec_B',now(),repeat('a',64),
  jsonb_build_object('currency','USD','amount','51.80','payment_intent_id','pi_rec_1','balance_transaction_id','txn_other','fee','9.99','net','41.81')),
  'rejected', 'the resend of a refused balance stays refused, never a duplicate taken as recorded');

-- 2. Recovery: the balance step finally succeeds (real fee 2.10 against the 1.80 estimated).
select is(public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_rec:balance','charge.balance','acct_rec_A',now(),repeat('a',64),
  jsonb_build_object('currency','USD','amount','51.80','payment_intent_id','pi_rec_1','balance_transaction_id','txn_rec_1','fee','2.10','net','49.70')),
  'processed', 'the real fee, net and balance transaction are recorded on retry');
select is((select provider_balance_transaction_id from public.provider_payment_charges where id=(select charge_id from crr_charge)), 'txn_rec_1',
  'the balance transaction reference is recorded');
select is((select actual_provider_fee from public.provider_payment_charges where id=(select charge_id from crr_charge)), 2.10::numeric,
  'the real fee is recorded');
select is((select net_amount from public.provider_payment_charges where id=(select charge_id from crr_charge)), 49.70::numeric,
  'the real net is recorded');
select is((select reconciliation_difference from public.provider_payment_charges where id=(select charge_id from crr_charge)), -0.30::numeric,
  'the difference against the estimate is recorded, never charged to anyone');

-- 3. Resends after the reconciliation is complete are plain duplicates.
select is(public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_rec','payment.succeeded','acct_rec_A',now(),repeat('a',64), '{}'::jsonb),
  'duplicate', 'once reconciled, the confirmation is a duplicate');
select is(public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_rec:balance','charge.balance','acct_rec_A',now(),repeat('a',64),
  jsonb_build_object('currency','USD','amount','51.80','payment_intent_id','pi_rec_1','balance_transaction_id','txn_rec_1','fee','2.10','net','49.70')),
  'duplicate', 'the balance event is applied once');
select is(public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_rec_late:balance','charge.balance','acct_rec_A',now(),repeat('a',64),
  jsonb_build_object('currency','USD','amount','51.80','payment_intent_id','pi_rec_1','balance_transaction_id','txn_rec_2','fee','5.00','net','46.80')),
  'out_of_order', 'a different balance transaction never overwrites the recorded one');
select ok((select provider_balance_transaction_id = 'txn_rec_1' and actual_provider_fee = 2.10 and net_amount = 49.70
  from public.provider_payment_charges where id=(select charge_id from crr_charge)),
  'the recorded reconciliation is unchanged');

-- 4. No financial duplication.
select is((select count(*)::int from public.payment_provider_alerts where charge_id=(select charge_id from crr_charge) and kind='reconciliation_difference'), 1,
  'the fee difference is alerted once');
select is((select count(*)::int from public.payment_provider_events where charge_id=(select charge_id from crr_charge) and processing_status='processed'), 2,
  'exactly one processed confirmation and one processed balance');
select is((select count(*)::int from public.receivable_ledger_entries where payment_id=(select payment_id from crr_pay)), 0,
  'still nothing in the ledger before approval');

-- Human approval is unchanged; resends after approval add nothing to the ledger.
set local role authenticated;
select set_config('request.jwt.claim.sub','c9000000-0000-4000-8000-000000000002',true);
select lives_ok($$
  select public.approve_payment('c9200000-0000-4000-8000-000000000001',(select payment_id from crr_pay),
    jsonb_build_array(jsonb_build_object('receivable_item_id',(select id from public.receivable_items where description='Cuota CRR'),'payment_amount','50.00','receivable_amount','50.00','payment_currency_code','USD','receivable_currency_code','USD')))
$$, 'the accountant approves through the normal review');
set local role service_role;
select is(public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_rec','payment.succeeded','acct_rec_A',now(),repeat('a',64), '{}'::jsonb),
  'duplicate', 'a resend after approval is a duplicate');
reset role;
select is((select count(*)::int from public.receivable_ledger_entries where payment_id=(select payment_id from crr_pay) and direction='credit'), 1,
  'one ledger credit');
select is((select sum(amount) from public.receivable_ledger_entries where payment_id=(select payment_id from crr_pay) and direction='credit'), 50.00::numeric,
  'the ledger holds the principal once');

-- A rejected confirmation is never "pending": its resend is a plain duplicate.
set local role service_role;
select is(public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_rec_bad','payment.succeeded','acct_rec_A',now(),repeat('b',64),
  jsonb_build_object('charge_id',(select charge_id from crr_charge),'payment_intent_id','pi_rec_1','amount',10.00,'currency','usd')),
  'rejected', 'a mismatched confirmation is rejected');
select is(public.service_apply_provider_event('stripe_connect','sandbox',false,'evt_rec_bad','payment.succeeded','acct_rec_A',now(),repeat('b',64), '{}'::jsonb),
  'duplicate', 'and its resend is a duplicate, not a pending reconciliation');

select * from finish();
rollback;
