-- Epic #515 Release C2: credit application (point 13), receivables workspace (point 30) and
-- treasury closed periods / auxiliary book (point 25).
begin;
select plan(45);

-- Users: admin (also co-owner of unit X), accountant, payment reviewer, owner X, owner Y, board,
-- and the admin of another condominium.
insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at) values
('95000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','admin@c2.test','x',now(),now()),
('95000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','accountant@c2.test','x',now(),now()),
('95000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000000','authenticated','authenticated','reviewer@c2.test','x',now(),now()),
('95000000-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000000','authenticated','authenticated','ownerx@c2.test','x',now(),now()),
('95000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000000','authenticated','authenticated','ownery@c2.test','x',now(),now()),
('95000000-0000-0000-0000-000000000006','00000000-0000-0000-0000-000000000000','authenticated','authenticated','board@c2.test','x',now(),now()),
('95000000-0000-0000-0000-000000000007','00000000-0000-0000-0000-000000000000','authenticated','authenticated','outsider@c2.test','x',now(),now());

insert into public.organizations(id,name,created_by) values
('95100000-0000-0000-0000-000000000001','C2 Org A','95000000-0000-0000-0000-000000000001'),
('95100000-0000-0000-0000-000000000002','C2 Org B','95000000-0000-0000-0000-000000000007');
insert into public.condominiums(id,organization_id,name,created_by) values
('95200000-0000-0000-0000-000000000001','95100000-0000-0000-0000-000000000001','C2 Condo A','95000000-0000-0000-0000-000000000001'),
('95200000-0000-0000-0000-000000000002','95100000-0000-0000-0000-000000000002','C2 Condo B','95000000-0000-0000-0000-000000000007');
insert into public.condominium_memberships(condominium_id,user_id,role) values
('95200000-0000-0000-0000-000000000001','95000000-0000-0000-0000-000000000001','condominium_admin'),
('95200000-0000-0000-0000-000000000001','95000000-0000-0000-0000-000000000002','accountant'),
('95200000-0000-0000-0000-000000000001','95000000-0000-0000-0000-000000000003','payment_reviewer'),
('95200000-0000-0000-0000-000000000001','95000000-0000-0000-0000-000000000004','owner'),
('95200000-0000-0000-0000-000000000001','95000000-0000-0000-0000-000000000005','owner'),
('95200000-0000-0000-0000-000000000001','95000000-0000-0000-0000-000000000006','board_member'),
('95200000-0000-0000-0000-000000000002','95000000-0000-0000-0000-000000000007','condominium_admin');

insert into public.units(id,condominium_id,code,type,created_by) values
('95300000-0000-0000-0000-000000000001','95200000-0000-0000-0000-000000000001','X-1','apartment','95000000-0000-0000-0000-000000000001'),
('95300000-0000-0000-0000-000000000002','95200000-0000-0000-0000-000000000001','Y-1','apartment','95000000-0000-0000-0000-000000000001');
insert into public.people(id,condominium_id,auth_user_id,first_name,last_name,created_by) values
('95400000-0000-0000-0000-000000000004','95200000-0000-0000-0000-000000000001','95000000-0000-0000-0000-000000000004','Owner','X','95000000-0000-0000-0000-000000000001'),
('95400000-0000-0000-0000-000000000005','95200000-0000-0000-0000-000000000001','95000000-0000-0000-0000-000000000005','Owner','Y','95000000-0000-0000-0000-000000000001'),
('95400000-0000-0000-0000-000000000001','95200000-0000-0000-0000-000000000001','95000000-0000-0000-0000-000000000001','Admin','CoOwner','95000000-0000-0000-0000-000000000001');
insert into public.unit_owners(unit_id,person_id,starts_at,ends_at,created_by) values
('95300000-0000-0000-0000-000000000001','95400000-0000-0000-0000-000000000004',current_date,null,'95000000-0000-0000-0000-000000000001'),
('95300000-0000-0000-0000-000000000002','95400000-0000-0000-0000-000000000005',current_date,null,'95000000-0000-0000-0000-000000000001');

insert into public.condominium_payment_methods(
  id,condominium_id,method_type,display_name,currency_code,requires_reference,requires_proof,is_active,created_by
) values
('95500000-0000-0000-0000-000000000001','95200000-0000-0000-0000-000000000001','cash','Cash USD','USD',false,false,true,'95000000-0000-0000-0000-000000000001');
insert into public.charge_concepts(id,condominium_id,code,name,category,created_by) values
('95600000-0000-0000-0000-000000000001','95200000-0000-0000-0000-000000000001','C2','C2 charge','regular_dues','95000000-0000-0000-0000-000000000001');

set local role authenticated;
select set_config('request.jwt.claim.sub','95000000-0000-0000-0000-000000000001',true);
select has_function('public','propose_credit_application',array['uuid','uuid','text','jsonb','text','uuid'],'credit application proposal RPC exists');

-- Unit X: an overdue $12 charge, a $30 charge not yet due, and a $4.50 charge paid with $5.
select public.create_receivable_item('95200000-0000-0000-0000-000000000001','95300000-0000-0000-0000-000000000001','95600000-0000-0000-0000-000000000001','C2 old 12',12.00,'USD',current_date-40,current_date-30);
select public.create_receivable_item('95200000-0000-0000-0000-000000000001','95300000-0000-0000-0000-000000000001','95600000-0000-0000-0000-000000000001','C2 new 30',30.00,'USD',current_date,current_date+10);
select public.create_receivable_item('95200000-0000-0000-0000-000000000001','95300000-0000-0000-0000-000000000001','95600000-0000-0000-0000-000000000001','C2 small 4.50',4.50,'USD',current_date-5,current_date+5);

select set_config('request.jwt.claim.sub','95000000-0000-0000-0000-000000000004',true);
select public.create_payment_draft('95200000-0000-0000-0000-000000000001','95300000-0000-0000-0000-000000000001','95500000-0000-0000-0000-000000000001',null,current_date,5.00,'USD','Owner X',null,null,'c2-pay-5');
select public.submit_payment('95200000-0000-0000-0000-000000000001',(select id from public.payments where idempotency_key='c2-pay-5'));
select public.create_payment_draft('95200000-0000-0000-0000-000000000001','95300000-0000-0000-0000-000000000001','95500000-0000-0000-0000-000000000001',null,current_date,16.50,'USD','Owner X',null,null,'c2-pay-16.50');
select public.submit_payment('95200000-0000-0000-0000-000000000001',(select id from public.payments where idempotency_key='c2-pay-16.50'));

select set_config('request.jwt.claim.sub','95000000-0000-0000-0000-000000000002',true);
-- Point 13's example: $5 for a $4.50 charge = $4.50 applied + $0.50 unapplied credit.
select public.approve_payment('95200000-0000-0000-0000-000000000001',(select id from public.payments where idempotency_key='c2-pay-5'),jsonb_build_array(jsonb_build_object('receivable_item_id',(select id from public.receivable_items where description='C2 small 4.50'),'payment_amount','4.50','receivable_amount','4.50','payment_currency_code','USD','receivable_currency_code','USD')));
select public.approve_payment('95200000-0000-0000-0000-000000000001',(select id from public.payments where idempotency_key='c2-pay-16.50'),'[]'::jsonb);

select is(
  (select credit_balance from public.get_unit_credit_balances('95200000-0000-0000-0000-000000000001') where unit_id='95300000-0000-0000-0000-000000000001' and currency_code='USD'),
  '17.00', 'unit X holds $0.50 + $16.50 = $17.00 of unapplied credit');

create temporary table c2_baseline on commit drop as
select (select total_debits from public.get_receivables_summary('95200000-0000-0000-0000-000000000001') where currency_code='USD') as debits;
reset role;
create temporary table c2_counts on commit drop as
select (select count(*) from public.payments where condominium_id='95200000-0000-0000-0000-000000000001') as payments,
  (select count(*) from public.payment_receipts where condominium_id='95200000-0000-0000-0000-000000000001') as receipts;
set local role authenticated;

-- Suggestion: oldest debt first, capped by the available credit.
select set_config('request.jwt.claim.sub','95000000-0000-0000-0000-000000000004',true);
select is(
  (select jsonb_path_query_array(public.suggest_credit_application('95200000-0000-0000-0000-000000000001','95300000-0000-0000-0000-000000000001','USD'),'$.items[*].suggested_amount')),
  '["12.00", "5.00"]'::jsonb,
  'suggestion covers the overdue $12 first and puts the remaining $5 on the next charge');

-- Resident request; another unit's owner cannot request for X; residents cannot propose.
select lives_ok($$select public.request_credit_application('95200000-0000-0000-0000-000000000001','95300000-0000-0000-0000-000000000001','USD','Aplicar a la cuota vencida')$$,'owner X requests the application of their credit');
select throws_ok($$select public.propose_credit_application('95200000-0000-0000-0000-000000000001','95300000-0000-0000-0000-000000000001','USD','[{"receivable_item_id":"95300000-0000-0000-0000-000000000001","receivable_amount":"1.00"}]'::jsonb,'c2-resident-try')$$,'42501','credit application denied','a resident cannot propose an application');
select set_config('request.jwt.claim.sub','95000000-0000-0000-0000-000000000005',true);
select throws_ok($$select public.request_credit_application('95200000-0000-0000-0000-000000000001','95300000-0000-0000-0000-000000000001','USD',null)$$,'42501','credit request denied','owner Y cannot request on unit X');

-- Accounting proposes $12 on the overdue charge, linked to the request.
select set_config('request.jwt.claim.sub','95000000-0000-0000-0000-000000000002',true);
select lives_ok(format($$select public.propose_credit_application('95200000-0000-0000-0000-000000000001','95300000-0000-0000-0000-000000000001','USD',jsonb_build_array(jsonb_build_object('receivable_item_id',%L,'receivable_amount','12.00')),'c2-proposal-1',%L)$$,
  (select id from public.receivable_items where description='C2 old 12'),
  (select id from public.credit_application_requests where unit_id='95300000-0000-0000-0000-000000000001' and status='open')),
  'accountant proposes applying $12 to the overdue charge');
select is((select count(*) from public.credit_applications where idempotency_key='c2-proposal-1' and status='pending_approval'),1::bigint,'the proposal waits for approval');
select is(
  (select credit_balance from public.get_unit_credit_balances('95200000-0000-0000-0000-000000000001') where unit_id='95300000-0000-0000-0000-000000000001' and currency_code='USD'),
  '17.00', 'a proposal moves no money');
select throws_ok(format($$select public.propose_credit_application('95200000-0000-0000-0000-000000000001','95300000-0000-0000-0000-000000000001','USD',jsonb_build_array(jsonb_build_object('receivable_item_id',%L,'receivable_amount','30.00')),'c2-proposal-too-much')$$,
  (select id from public.receivable_items where description='C2 new 30')),
  'P0001','credit exceeds available balance','proposals can never commit more than the available credit (17 - 12 pending < 30)');
select lives_ok($$select public.propose_credit_application('95200000-0000-0000-0000-000000000001','95300000-0000-0000-0000-000000000001','USD','[{"receivable_item_id":"00000000-0000-0000-0000-000000000000","receivable_amount":"1.00"}]'::jsonb,'c2-proposal-1')$$,'repeating an idempotency key returns the existing proposal');

-- Independent approval (C4): the proposer cannot approve; a beneficiary cannot approve.
select throws_ok($$select public.approve_credit_application('95200000-0000-0000-0000-000000000001',(select proposal_id from public.credit_applications where idempotency_key='c2-proposal-1' limit 1))$$,
  '42501','independent payment approval required','the proposer cannot approve their own proposal while a reviewer exists');

reset role;
insert into public.unit_owners(unit_id,person_id,starts_at,ends_at,created_by) values
('95300000-0000-0000-0000-000000000001','95400000-0000-0000-0000-000000000001',current_date,null,'95000000-0000-0000-0000-000000000001');
set local role authenticated;
select set_config('request.jwt.claim.sub','95000000-0000-0000-0000-000000000001',true);
select throws_ok($$select public.approve_credit_application('95200000-0000-0000-0000-000000000001',(select proposal_id from public.credit_applications where idempotency_key='c2-proposal-1' limit 1))$$,
  '42501','self-benefit approval forbidden','an administrator who co-owns the unit cannot approve its credit application');

select set_config('request.jwt.claim.sub','95000000-0000-0000-0000-000000000003',true);
select lives_ok($$select public.approve_credit_application('95200000-0000-0000-0000-000000000001',(select proposal_id from public.credit_applications where idempotency_key='c2-proposal-1' limit 1))$$,'the payment reviewer approves the application');
select is(
  (select credit_balance from public.get_unit_credit_balances('95200000-0000-0000-0000-000000000001') where unit_id='95300000-0000-0000-0000-000000000001' and currency_code='USD'),
  '5.00', 'the credit pool drops by exactly the applied $12');
select is((select status from public.receivable_balances where description='C2 old 12'),'settled','the overdue charge is settled by the credit');
select is((select status from public.credit_application_requests where unit_id='95300000-0000-0000-0000-000000000001' order by requested_at desc limit 1),'resolved','the resident request is resolved');
reset role;
select is(
  (select count(*) from public.payments where condominium_id='95200000-0000-0000-0000-000000000001'),
  (select payments from c2_counts), 'applying credit creates no payment');
select is(
  (select count(*) from public.payment_receipts where condominium_id='95200000-0000-0000-0000-000000000001'),
  (select receipts from c2_counts), 'applying credit issues no receipt');
select is(
  (select count(*) from public.treasury_movements where condominium_id='95200000-0000-0000-0000-000000000001'),
  0::bigint, 'applying credit records no bank movement (no new income)');
set local role authenticated;
select is(
  (select total_debits from public.get_receivables_summary('95200000-0000-0000-0000-000000000001') where currency_code='USD'),
  (select debits from c2_baseline), 'gross debits are not inflated by the reclassification');
select is(
  (select count(*) from public.receivable_ledger_entries where credit_application_id is not null and entry_type='credit_application'),
  2::bigint, 'one pool debit and one charge credit, both traceable to the application');

-- C3: the credit cannot be consumed twice and the funding records cannot disappear underneath it.
select throws_ok($$select public.reverse_payment('95200000-0000-0000-0000-000000000001',(select id from public.payments where idempotency_key='c2-pay-16.50'),'test')$$,
  'P0001','payment_credit_already_applied','a payment whose credit was applied cannot be reversed first');
select set_config('request.jwt.claim.sub','95000000-0000-0000-0000-000000000002',true);
select throws_ok($$select public.reverse_receivable_item('95200000-0000-0000-0000-000000000001',(select id from public.receivable_items where description='C2 old 12'),'test')$$,
  'P0001','receivable_has_active_credit_application','a charge that received credit cannot be reversed first');

-- Compensating reversal returns the credit.
select set_config('request.jwt.claim.sub','95000000-0000-0000-0000-000000000003',true);
select lives_ok($$select public.reverse_credit_application('95200000-0000-0000-0000-000000000001',(select proposal_id from public.credit_applications where idempotency_key='c2-proposal-1' limit 1),'Aplicada por error')$$,'the reviewer reverses the application');
select is(
  (select credit_balance from public.get_unit_credit_balances('95200000-0000-0000-0000-000000000001') where unit_id='95300000-0000-0000-0000-000000000001' and currency_code='USD'),
  '17.00', 'the credit returns to the pool');
select is((select outstanding_amount from public.receivable_balances where description='C2 old 12'),'12.00','the charge is owed again');
select is(
  (public.reverse_credit_application('95200000-0000-0000-0000-000000000001',(select proposal_id from public.credit_applications where idempotency_key='c2-proposal-1' limit 1),'again')->>'idempotent'),
  'true', 'reversing twice is idempotent and posts nothing new');

-- Immutability of the application record.
reset role;
select throws_ok($$update public.credit_applications set credit_amount=1 where idempotency_key='c2-proposal-1'$$,
  'P0001','credit application financial data is immutable','financial data of an application never changes');
set local role authenticated;

-- Point 30: detail for administration/accounting, aggregates only for the board (X1).
select set_config('request.jwt.claim.sub','95000000-0000-0000-0000-000000000002',true);
select is(
  (select available_credit || '|' || outstanding || '|' || overdue || '|' || gross_debt from public.get_receivables_portfolio('95200000-0000-0000-0000-000000000001') where unit_id='95300000-0000-0000-0000-000000000001' and currency_code='USD'),
  '17.00|42.00|12.00|46.50', 'portfolio separates credit, outstanding, overdue and gross debt for unit X');
select is(
  (select applied from public.get_receivables_portfolio('95200000-0000-0000-0000-000000000001') where unit_id='95300000-0000-0000-0000-000000000001' and currency_code='USD'),
  '4.50', 'applications are what settled part of the gross debt');
select is(
  (select units from public.get_receivables_portfolio_people('95200000-0000-0000-0000-000000000001') where person_id='95400000-0000-0000-0000-000000000004' and currency_code='USD'),
  1::bigint, 'the owner of unit X appears with their unit');
select set_config('request.jwt.claim.sub','95000000-0000-0000-0000-000000000006',true);
select is((select count(*) from public.get_receivables_portfolio('95200000-0000-0000-0000-000000000001')),0::bigint,'the board cannot list units');
select is((select outstanding from public.get_receivables_overview('95200000-0000-0000-0000-000000000001') where currency_code='USD'),'42.00','the board sees the aggregate');
select set_config('request.jwt.claim.sub','95000000-0000-0000-0000-000000000004',true);
select throws_ok($$select * from public.get_receivables_overview('95200000-0000-0000-0000-000000000001')$$,'42501','receivables access denied','an owner gets no condominium aggregate');
select set_config('request.jwt.claim.sub','95000000-0000-0000-0000-000000000007',true);
select is((select count(*) from public.get_receivables_portfolio('95200000-0000-0000-0000-000000000001')),0::bigint,'another condominium''s admin sees nothing');
select throws_ok($$select public.send_receivable_reminders('95200000-0000-0000-0000-000000000001','95300000-0000-0000-0000-000000000001')$$,'42501','reminder denied','and cannot send reminders there');

-- X3: a manual reminder goes through the notification pipeline once per charge and day.
select set_config('request.jwt.claim.sub','95000000-0000-0000-0000-000000000002',true);
select is((public.send_receivable_reminders('95200000-0000-0000-0000-000000000001','95300000-0000-0000-0000-000000000001')->>'reminders')::integer,2,'one reminder per open charge');
select is((public.send_receivable_reminders('95200000-0000-0000-0000-000000000001','95300000-0000-0000-0000-000000000001')->>'reminders')::integer,0,'repeating it the same day sends nothing new');

-- Point 25: a closed period is immutable and the auxiliary book carries the running balance.
select set_config('request.jwt.claim.sub','95000000-0000-0000-0000-000000000001',true);
create temporary table c2_account on commit drop as
select (public.create_treasury_account('95200000-0000-0000-0000-000000000001','Banco C2','bank','USD','Banco Demo',null,null)).id as id;
grant select on c2_account to authenticated;
select public.record_treasury_movement('95200000-0000-0000-0000-000000000001',(select id from c2_account),'credit','deposit',100.00,current_date-10,'Depósito inicial',null,'manual',null,'c2-mov-1');
select public.create_treasury_reconciliation('95200000-0000-0000-0000-000000000001',(select id from c2_account),current_date-15,current_date-5,0,100);
select public.close_treasury_reconciliation('95200000-0000-0000-0000-000000000001',(select id from public.treasury_reconciliations where account_id=(select id from c2_account)));
select throws_ok($$select public.record_treasury_movement('95200000-0000-0000-0000-000000000001',(select id from c2_account),'debit','withdrawal',5.00,current_date-7,'Ajuste tardío',null,'manual',null,'c2-mov-late')$$,
  'P0001','treasury period is closed','a manual movement cannot be dated inside a closed period');
select lives_ok($$select public.record_treasury_movement('95200000-0000-0000-0000-000000000001',(select id from c2_account),'debit','withdrawal',5.00,current_date,'Ajuste compensatorio',null,'manual',null,'c2-mov-2')$$,'the correction is recorded in the current period');
select is(
  (public.get_treasury_account_ledger('95200000-0000-0000-0000-000000000001',(select id from c2_account),current_date-30,current_date)->>'closing_balance'),
  '95.00','the auxiliary book closes at 100 - 5');
select is(
  (public.get_treasury_account_ledger('95200000-0000-0000-0000-000000000001',(select id from c2_account),current_date-30,current_date)->'rows'->0->>'reconciliation_status'),
  null,'an unmatched movement shows no reconciliation');
reset role;
select throws_ok($$update public.treasury_reconciliations set notes='x' where account_id=(select id from c2_account)$$,
  'P0001','closed reconciliation is immutable','a closed reconciliation cannot be edited');

-- Grants: anonymous callers never reach these RPCs.
set local role anon;
select throws_ok($$select public.propose_credit_application('95200000-0000-0000-0000-000000000001','95300000-0000-0000-0000-000000000001','USD','[]'::jsonb,'anon-key-1')$$,'42501',null,'anon cannot propose credit applications');

select * from finish();
rollback;
