begin;
select plan(35);

/*
 * Release A #571 / #569: can_manage_payment_draft without a subject.
 *
 * With auth.uid() NULL the helper used to return NULL, and every caller that gates with
 * `if ... not public.can_manage_payment_draft(...) then raise` skipped the RAISE (`not NULL` is NULL):
 * update_payment_draft and submit_payment reached their UPDATE (and the audit trigger would have
 * attributed it to the draft author), save_payment_allocation_intent and record_payment_proof
 * reached their writes and were stopped only by NOT NULL constraints, and
 * get_payment_allocation_intent returned the draft's intent. Migration 20261204120000 makes the
 * helper strictly boolean. This file proves, per caller: refusal without a subject, refusal across
 * condominiums, the legitimate author and staff paths, and that refused calls leave nothing behind.
 */

insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at) values
('57170000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','pdn-admin-a@test.local','x',now(),now()),
('57170000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','pdn-owner-a@test.local','x',now(),now()),
('57170000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000000','authenticated','authenticated','pdn-accountant-a@test.local','x',now(),now()),
('57170000-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000000','authenticated','authenticated','pdn-admin-b@test.local','x',now(),now());

insert into public.organizations(id,name,created_by) values
('57171000-0000-0000-0000-00000000000a','PDN Org A','57170000-0000-0000-0000-000000000001'),
('57171000-0000-0000-0000-00000000000b','PDN Org B','57170000-0000-0000-0000-000000000004');
insert into public.condominiums(id,organization_id,name,created_by) values
('57172000-0000-0000-0000-00000000000a','57171000-0000-0000-0000-00000000000a','PDN Condo A','57170000-0000-0000-0000-000000000001'),
('57172000-0000-0000-0000-00000000000b','57171000-0000-0000-0000-00000000000b','PDN Condo B','57170000-0000-0000-0000-000000000004');
insert into public.condominium_memberships(condominium_id,user_id,role) values
('57172000-0000-0000-0000-00000000000a','57170000-0000-0000-0000-000000000001','condominium_admin'),
('57172000-0000-0000-0000-00000000000a','57170000-0000-0000-0000-000000000002','owner'),
('57172000-0000-0000-0000-00000000000a','57170000-0000-0000-0000-000000000003','accountant'),
('57172000-0000-0000-0000-00000000000b','57170000-0000-0000-0000-000000000004','condominium_admin');

insert into public.units(id,condominium_id,code,type,created_by) values
('57173000-0000-0000-0000-000000000001','57172000-0000-0000-0000-00000000000a','PDN-A1','apartment','57170000-0000-0000-0000-000000000001');
insert into public.people(id,condominium_id,auth_user_id,first_name,last_name,created_by) values
('57174000-0000-0000-0000-000000000002','57172000-0000-0000-0000-00000000000a','57170000-0000-0000-0000-000000000002','Owner','A1','57170000-0000-0000-0000-000000000001');
insert into public.unit_owners(unit_id,person_id,starts_at,ends_at,created_by) values
('57173000-0000-0000-0000-000000000001','57174000-0000-0000-0000-000000000002',current_date,null,'57170000-0000-0000-0000-000000000001');

-- No reference and no proof required: without the fix, a subject-less submit_payment would succeed.
insert into public.condominium_payment_methods(
 id,condominium_id,method_type,display_name,currency_code,requires_reference,requires_proof,is_active,created_by
) values
('57175000-0000-0000-0000-000000000001','57172000-0000-0000-0000-00000000000a','bank_transfer','PDN Bank USD','USD',false,false,true,'57170000-0000-0000-0000-000000000001');

insert into public.charge_concepts(id,condominium_id,code,name,category,created_by) values
('57176000-0000-0000-0000-000000000001','57172000-0000-0000-0000-00000000000a','PDN-DUE','PDN Cuota','regular_dues','57170000-0000-0000-0000-000000000001');
insert into public.receivable_items(id,condominium_id,unit_id,concept_id,item_type,description,issue_date,due_date,currency_code,original_amount,lifecycle_status,created_by) values
('57177000-0000-0000-0000-000000000001','57172000-0000-0000-0000-00000000000a','57173000-0000-0000-0000-000000000001','57176000-0000-0000-0000-000000000001','charge','PDN Cuota',current_date,current_date,'USD',100.00,'active','57170000-0000-0000-0000-000000000001');
insert into public.receivable_ledger_entries(condominium_id,unit_id,receivable_item_id,entry_type,direction,amount,currency_code,effective_date,description,created_by) values
('57172000-0000-0000-0000-00000000000a','57173000-0000-0000-0000-000000000001','57177000-0000-0000-0000-000000000001','charge','debit',100.00,'USD',current_date,'PDN Cuota','57170000-0000-0000-0000-000000000001');

-- A resident's private draft and a staff-registered draft in condominium A.
insert into public.payments(id,condominium_id,unit_id,submitted_by_user_id,payment_method_id,status,payment_date,original_amount,original_currency_code,payer_name,idempotency_key) values
('57178000-0000-0000-0000-000000000001','57172000-0000-0000-0000-00000000000a','57173000-0000-0000-0000-000000000001','57170000-0000-0000-0000-000000000002','57175000-0000-0000-0000-000000000001','draft',current_date,25.00,'USD','Owner A1','pdn-owner-draft'),
('57178000-0000-0000-0000-000000000002','57172000-0000-0000-0000-00000000000a','57173000-0000-0000-0000-000000000001','57170000-0000-0000-0000-000000000001','57175000-0000-0000-0000-000000000001','draft',current_date,40.00,'USD','Staff A','pdn-staff-draft');

/* 1. The migration changed the body only: signature, owner, ACL and configuration are preserved. */

select ok(
  (select p.prosecdef and p.provolatile = 's' and p.prorettype = 'boolean'::regtype
   from pg_proc p where p.oid = 'public.can_manage_payment_draft(uuid,uuid)'::regprocedure),
  'can_manage_payment_draft keeps its signature, SECURITY DEFINER, STABLE and boolean result'
);
select ok(
  (select 'search_path=public' = any(p.proconfig) and 'row_security=off' = any(p.proconfig)
   from pg_proc p where p.oid = 'public.can_manage_payment_draft(uuid,uuid)'::regprocedure),
  'can_manage_payment_draft keeps search_path=public and row_security=off'
);
select is(
  (select proowner from pg_proc where oid = 'public.can_manage_payment_draft(uuid,uuid)'::regprocedure),
  (select proowner from pg_proc where oid = 'public.can_manage_payment_draft_by_id(uuid,uuid)'::regprocedure),
  'can_manage_payment_draft keeps the owner of the payment draft helpers'
);
select ok(
  not has_function_privilege('anon', 'public.can_manage_payment_draft(uuid,uuid)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.can_manage_payment_draft(uuid,uuid)', 'EXECUTE')
  and has_function_privilege('service_role', 'public.can_manage_payment_draft(uuid,uuid)', 'EXECUTE'),
  'can_manage_payment_draft stays executable by service_role only'
);

/* 2. The helper is strictly boolean; legitimate answers are unchanged. */

set local role service_role;
select set_config('request.jwt.claim.sub','',true);
select is(
  public.can_manage_payment_draft('57172000-0000-0000-0000-00000000000a','57170000-0000-0000-0000-000000000002'),
  false,
  'without a subject the helper answers false, not NULL'
);
select set_config('request.jwt.claim.sub','57170000-0000-0000-0000-000000000002',true);
select is(
  public.can_manage_payment_draft('57172000-0000-0000-0000-00000000000a','57170000-0000-0000-0000-000000000002'),
  true,
  'the draft author still manages its own draft'
);
select set_config('request.jwt.claim.sub','57170000-0000-0000-0000-000000000003',true);
select is(
  public.can_manage_payment_draft('57172000-0000-0000-0000-00000000000a','57170000-0000-0000-0000-000000000001'),
  true,
  'payment staff still collaborate on a staff-registered draft'
);
select set_config('request.jwt.claim.sub','57170000-0000-0000-0000-000000000001',true);
select is(
  public.can_manage_payment_draft('57172000-0000-0000-0000-00000000000a','57170000-0000-0000-0000-000000000002'),
  false,
  'staff still cannot manage a resident''s private draft'
);
select set_config('request.jwt.claim.sub','57170000-0000-0000-0000-000000000004',true);
select is(
  public.can_manage_payment_draft('57172000-0000-0000-0000-00000000000a','57170000-0000-0000-0000-000000000001'),
  false,
  'another condominium''s administrator cannot manage condominium A drafts'
);
reset role;

/* 3. The author records an allocation intent: the state every refused call must leave intact. */

set local role authenticated;
select set_config('request.jwt.claim.sub','57170000-0000-0000-0000-000000000002',true);
select lives_ok(
  $$select public.save_payment_allocation_intent('57172000-0000-0000-0000-00000000000a','57178000-0000-0000-0000-000000000001',
    '[{"receivable_item_id":"57177000-0000-0000-0000-000000000001","payment_amount":"25.00","receivable_amount":"25.00","payment_currency_code":"USD","receivable_currency_code":"USD"}]'::jsonb)$$,
  'the author saves an allocation intent on its own draft'
);
reset role;

create temporary table pdn_before on commit drop as
select p.status, p.payment_date, p.original_amount, p.payer_name, p.reference, p.notes, p.submitted_at,
  (select count(*) from public.payment_events e where e.payment_id = p.id) as events,
  (select count(*) from public.payment_proofs f where f.payment_id = p.id) as proofs,
  (select i.proposals from public.payment_allocation_intents i where i.payment_id = p.id) as proposals,
  (select i.created_by from public.payment_allocation_intents i where i.payment_id = p.id) as intent_by
from public.payments p where p.id = '57178000-0000-0000-0000-000000000001';

/* 4. An authenticated role without a subject is refused by every caller. */

set local role authenticated;
select set_config('request.jwt.claim.sub','',true);
select throws_ok(
  $$select public.update_payment_draft('57172000-0000-0000-0000-00000000000a','57178000-0000-0000-0000-000000000001','57175000-0000-0000-0000-000000000001',current_date,99,'USD','Intruder','ref-x',null)$$,
  '42501', 'payment update denied',
  'update_payment_draft refuses a caller without a subject'
);
select throws_ok(
  $$select public.submit_payment('57172000-0000-0000-0000-00000000000a','57178000-0000-0000-0000-000000000001')$$,
  '42501', 'payment submission denied',
  'submit_payment refuses a caller without a subject'
);
select throws_ok(
  $$select public.save_payment_allocation_intent('57172000-0000-0000-0000-00000000000a','57178000-0000-0000-0000-000000000001',
    '[{"receivable_item_id":"57177000-0000-0000-0000-000000000001","payment_amount":"10.00","receivable_amount":"10.00","payment_currency_code":"USD","receivable_currency_code":"USD"}]'::jsonb)$$,
  '42501', 'payment update denied',
  'save_payment_allocation_intent refuses a caller without a subject'
);
select throws_ok(
  $$select public.get_payment_allocation_intent('57172000-0000-0000-0000-00000000000a','57178000-0000-0000-0000-000000000001')$$,
  '42501', 'payment allocation intent read denied',
  'get_payment_allocation_intent does not disclose a draft intent to a caller without a subject'
);
select throws_ok(
  $$select public.record_payment_proof('57172000-0000-0000-0000-00000000000a','57178000-0000-0000-0000-000000000001','57179000-0000-0000-0000-000000000001','payments/57179000-0000-0000-0000-000000000001','x.pdf','application/pdf',10,'h')$$,
  'P0001', 'proof upload denied',
  'record_payment_proof refuses a caller without a subject before writing'
);

/* 5. Another condominium's administrator is refused, naming either condominium. */

select set_config('request.jwt.claim.sub','57170000-0000-0000-0000-000000000004',true);
select throws_ok(
  $$select public.update_payment_draft('57172000-0000-0000-0000-00000000000a','57178000-0000-0000-0000-000000000001','57175000-0000-0000-0000-000000000001',current_date,99,'USD','Intruder','ref-x',null)$$,
  '42501', 'payment update denied',
  'update_payment_draft refuses another condominium''s administrator'
);
select throws_ok(
  $$select public.update_payment_draft('57172000-0000-0000-0000-00000000000b','57178000-0000-0000-0000-000000000001','57175000-0000-0000-0000-000000000001',current_date,99,'USD','Intruder','ref-x',null)$$,
  'P0001', 'payment update denied',
  'naming its own condominium does not reach the condominium A draft'
);
select throws_ok(
  $$select public.submit_payment('57172000-0000-0000-0000-00000000000a','57178000-0000-0000-0000-000000000001')$$,
  '42501', 'payment submission denied',
  'submit_payment refuses another condominium''s administrator'
);
select throws_ok(
  $$select public.submit_payment('57172000-0000-0000-0000-00000000000b','57178000-0000-0000-0000-000000000001')$$,
  'P0001', 'payment cannot be submitted',
  'submit_payment naming its own condominium does not reach the condominium A draft'
);
select throws_ok(
  $$select public.save_payment_allocation_intent('57172000-0000-0000-0000-00000000000a','57178000-0000-0000-0000-000000000001',
    '[{"receivable_item_id":"57177000-0000-0000-0000-000000000001","payment_amount":"10.00","receivable_amount":"10.00","payment_currency_code":"USD","receivable_currency_code":"USD"}]'::jsonb)$$,
  '42501', 'payment update denied',
  'save_payment_allocation_intent refuses another condominium''s administrator'
);
select throws_ok(
  $$select public.get_payment_allocation_intent('57172000-0000-0000-0000-00000000000a','57178000-0000-0000-0000-000000000001')$$,
  '42501', 'payment allocation intent read denied',
  'get_payment_allocation_intent refuses another condominium''s administrator'
);
select throws_ok(
  $$select public.record_payment_proof('57172000-0000-0000-0000-00000000000a','57178000-0000-0000-0000-000000000001','57179000-0000-0000-0000-000000000002','payments/57179000-0000-0000-0000-000000000002','x.pdf','application/pdf',10,'h')$$,
  'P0001', 'proof upload denied',
  'record_payment_proof refuses another condominium''s administrator'
);
reset role;

/* 6. Refused calls left nothing behind. */

select ok(
  (select b.status = p.status and b.payment_date = p.payment_date and b.original_amount = p.original_amount
     and b.payer_name = p.payer_name and b.reference is not distinct from p.reference
     and b.notes is not distinct from p.notes and b.submitted_at is not distinct from p.submitted_at
   from pdn_before b, public.payments p where p.id = '57178000-0000-0000-0000-000000000001'),
  'the draft is unchanged after every refused update and submission'
);
select is(
  (select p.status::text from public.payments p where p.id = '57178000-0000-0000-0000-000000000001'),
  'draft',
  'the draft was not submitted'
);
select is(
  (select count(*) from public.payment_events e where e.payment_id = '57178000-0000-0000-0000-000000000001'),
  (select events from pdn_before),
  'no audit event was written, so nothing was attributed to the draft author'
);
select is(
  (select count(*) from public.payment_proofs f where f.payment_id = '57178000-0000-0000-0000-000000000001'),
  0::bigint,
  'no proof row was written'
);
select ok(
  (select i.proposals = b.proposals and i.created_by = b.intent_by
     and i.created_by = '57170000-0000-0000-0000-000000000002'
   from pdn_before b, public.payment_allocation_intents i
   where i.payment_id = '57178000-0000-0000-0000-000000000001'),
  'the author''s allocation intent was neither replaced nor reassigned'
);

/* 7. Legitimate operations still work. */

set local role authenticated;
select set_config('request.jwt.claim.sub','57170000-0000-0000-0000-000000000002',true);
select is(
  (public.get_payment_allocation_intent('57172000-0000-0000-0000-00000000000a','57178000-0000-0000-0000-000000000001')).payment_id,
  '57178000-0000-0000-0000-000000000001'::uuid,
  'the author reads its own draft intent'
);
select lives_ok(
  $$select public.record_payment_proof('57172000-0000-0000-0000-00000000000a','57178000-0000-0000-0000-000000000001','57179000-0000-0000-0000-000000000009','payments/57179000-0000-0000-0000-000000000009','own.pdf','application/pdf',10,'h')$$,
  'the author records a proof on its own draft'
);
select lives_ok(
  $$select public.update_payment_draft('57172000-0000-0000-0000-00000000000a','57178000-0000-0000-0000-000000000001','57175000-0000-0000-0000-000000000001',current_date,30,'USD','Owner A1','ref-own',null)$$,
  'the author updates its own draft'
);
select lives_ok(
  $$select public.submit_payment('57172000-0000-0000-0000-00000000000a','57178000-0000-0000-0000-000000000001')$$,
  'the author submits its own draft'
);
select set_config('request.jwt.claim.sub','57170000-0000-0000-0000-000000000003',true);
select lives_ok(
  $$select public.update_payment_draft('57172000-0000-0000-0000-00000000000a','57178000-0000-0000-0000-000000000002','57175000-0000-0000-0000-000000000001',current_date,45,'USD','Staff A','ref-staff',null)$$,
  'payment staff update a staff-registered draft'
);
reset role;

select ok(
  (select p.status = 'submitted' and p.original_amount = 30 and p.reference = 'ref-own'
   from public.payments p where p.id = '57178000-0000-0000-0000-000000000001'),
  'the author''s update and submission took effect'
);
select is(
  (select count(*) from public.payment_proofs f where f.payment_id = '57178000-0000-0000-0000-000000000001'),
  1::bigint,
  'exactly the author''s proof exists'
);
select is(
  (select p.original_amount from public.payments p where p.id = '57178000-0000-0000-0000-000000000002'),
  45.00::numeric,
  'the staff update took effect'
);

select * from finish();
rollback;
