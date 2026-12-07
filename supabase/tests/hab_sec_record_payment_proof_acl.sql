begin;
select plan(12);

/*
 * Release A #571 / #569: record_payment_proof turns RLS off and writes the proof row of a payment.
 * The founder kept it without a new migration on the condition that every unauthorized caller is
 * rejected. This file proves the effective behaviour, not the presence of auth.uid() in its body:
 * anonymous callers cannot execute it at all, and every authenticated caller other than the draft's
 * own author (or payment staff for a staff-owned draft) is refused before anything is written,
 * including a different condominium's administrator, a board member, another unit's owner and the
 * condominium's own administrator on a resident's private draft.
 */

insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at) values
('57100000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','rpp-admin-a@test.local','x',now(),now()),
('57100000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','rpp-owner-a@test.local','x',now(),now()),
('57100000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000000','authenticated','authenticated','rpp-board-a@test.local','x',now(),now()),
('57100000-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000000','authenticated','authenticated','rpp-admin-b@test.local','x',now(),now()),
('57100000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000000','authenticated','authenticated','rpp-other-owner-a@test.local','x',now(),now());

insert into public.organizations(id,name,created_by) values
('57110000-0000-0000-0000-00000000000a','RPP Org A','57100000-0000-0000-0000-000000000001'),
('57110000-0000-0000-0000-00000000000b','RPP Org B','57100000-0000-0000-0000-000000000004');
insert into public.condominiums(id,organization_id,name,created_by) values
('57120000-0000-0000-0000-00000000000a','57110000-0000-0000-0000-00000000000a','RPP Condo A','57100000-0000-0000-0000-000000000001'),
('57120000-0000-0000-0000-00000000000b','57110000-0000-0000-0000-00000000000b','RPP Condo B','57100000-0000-0000-0000-000000000004');
insert into public.condominium_memberships(condominium_id,user_id,role) values
('57120000-0000-0000-0000-00000000000a','57100000-0000-0000-0000-000000000001','condominium_admin'),
('57120000-0000-0000-0000-00000000000a','57100000-0000-0000-0000-000000000002','owner'),
('57120000-0000-0000-0000-00000000000a','57100000-0000-0000-0000-000000000003','board_member'),
('57120000-0000-0000-0000-00000000000a','57100000-0000-0000-0000-000000000005','owner'),
('57120000-0000-0000-0000-00000000000b','57100000-0000-0000-0000-000000000004','condominium_admin');

insert into public.units(id,condominium_id,code,type,created_by) values
('57130000-0000-0000-0000-000000000001','57120000-0000-0000-0000-00000000000a','RPP-A1','apartment','57100000-0000-0000-0000-000000000001'),
('57130000-0000-0000-0000-000000000002','57120000-0000-0000-0000-00000000000a','RPP-A2','apartment','57100000-0000-0000-0000-000000000001');
insert into public.people(id,condominium_id,auth_user_id,first_name,last_name,created_by) values
('57140000-0000-0000-0000-000000000002','57120000-0000-0000-0000-00000000000a','57100000-0000-0000-0000-000000000002','Owner','A1','57100000-0000-0000-0000-000000000001'),
('57140000-0000-0000-0000-000000000005','57120000-0000-0000-0000-00000000000a','57100000-0000-0000-0000-000000000005','Owner','A2','57100000-0000-0000-0000-000000000001');
insert into public.unit_owners(unit_id,person_id,starts_at,ends_at,created_by) values
('57130000-0000-0000-0000-000000000001','57140000-0000-0000-0000-000000000002',current_date,null,'57100000-0000-0000-0000-000000000001'),
('57130000-0000-0000-0000-000000000002','57140000-0000-0000-0000-000000000005',current_date,null,'57100000-0000-0000-0000-000000000001');
insert into public.condominium_payment_methods(
 id,condominium_id,method_type,display_name,currency_code,requires_reference,requires_proof,is_active,created_by
) values
('57150000-0000-0000-0000-000000000001','57120000-0000-0000-0000-00000000000a','bank_transfer','RPP Bank USD','USD',true,true,true,'57100000-0000-0000-0000-000000000001');

-- The owner of A1 opens a private draft: the target every other caller tries to write into.
set local role authenticated;
select set_config('request.jwt.claim.sub','57100000-0000-0000-0000-000000000002',true);
select public.create_payment_draft('57120000-0000-0000-0000-00000000000a','57130000-0000-0000-0000-000000000001','57150000-0000-0000-0000-000000000001',null,current_date,25,'USD','Owner A1',null,null,'rpp-owner-draft');
reset role;
create temporary table rpp_fixture on commit drop as
select id as payment_id from public.payments where idempotency_key = 'rpp-owner-draft';
grant select on rpp_fixture to anon, authenticated;

select ok(
  (select count(*) = 1 from rpp_fixture),
  'the resident draft exists before the unauthorized attempts'
);

-- 1. Anonymous callers have no EXECUTE at all.
select ok(
  not has_function_privilege('anon','public.record_payment_proof(uuid,uuid,uuid,text,text,text,bigint,text)','EXECUTE'),
  'anon has no EXECUTE on record_payment_proof'
);
set local role anon;
select throws_ok(
  $$select public.record_payment_proof('57120000-0000-0000-0000-00000000000a',(select payment_id from rpp_fixture),'57160000-0000-0000-0000-000000000001','payments/57160000-0000-0000-0000-000000000001','x.pdf','application/pdf',10,'h')$$,
  '42501', null,
  'an anonymous call is refused by the database privilege itself'
);
reset role;

-- 2. Another condominium's administrator, naming condominium A and naming its own condominium.
set local role authenticated;
select set_config('request.jwt.claim.sub','57100000-0000-0000-0000-000000000004',true);
select throws_ok(
  $$select public.record_payment_proof('57120000-0000-0000-0000-00000000000a',(select payment_id from rpp_fixture),'57160000-0000-0000-0000-000000000002','payments/57160000-0000-0000-0000-000000000002','x.pdf','application/pdf',10,'h')$$,
  'P0001', 'proof upload denied',
  'an administrator of another condominium cannot attach a proof to this payment'
);
select throws_ok(
  $$select public.record_payment_proof('57120000-0000-0000-0000-00000000000b',(select payment_id from rpp_fixture),'57160000-0000-0000-0000-000000000003','payments/57160000-0000-0000-0000-000000000003','x.pdf','application/pdf',10,'h')$$,
  'P0001', 'proof upload denied',
  'naming its own condominium does not let another tenant reach this payment'
);

-- 3. Same condominium, but not the author and not payment staff for a staff-owned draft.
select set_config('request.jwt.claim.sub','57100000-0000-0000-0000-000000000003',true);
select throws_ok(
  $$select public.record_payment_proof('57120000-0000-0000-0000-00000000000a',(select payment_id from rpp_fixture),'57160000-0000-0000-0000-000000000004','payments/57160000-0000-0000-0000-000000000004','x.pdf','application/pdf',10,'h')$$,
  'P0001', 'proof upload denied',
  'a board member cannot attach a proof to a resident draft'
);
select set_config('request.jwt.claim.sub','57100000-0000-0000-0000-000000000005',true);
select throws_ok(
  $$select public.record_payment_proof('57120000-0000-0000-0000-00000000000a',(select payment_id from rpp_fixture),'57160000-0000-0000-0000-000000000005','payments/57160000-0000-0000-0000-000000000005','x.pdf','application/pdf',10,'h')$$,
  'P0001', 'proof upload denied',
  'the owner of another unit cannot attach a proof to this draft'
);
select set_config('request.jwt.claim.sub','57100000-0000-0000-0000-000000000001',true);
select throws_ok(
  $$select public.record_payment_proof('57120000-0000-0000-0000-00000000000a',(select payment_id from rpp_fixture),'57160000-0000-0000-0000-000000000006','payments/57160000-0000-0000-0000-000000000006','x.pdf','application/pdf',10,'h')$$,
  'P0001', 'proof upload denied',
  'the condominium administrator cannot write into a resident''s private draft'
);

-- 4. A signed request without an identity.
select set_config('request.jwt.claim.sub','',true);
select throws_ok(
  $$select public.record_payment_proof('57120000-0000-0000-0000-00000000000a',(select payment_id from rpp_fixture),'57160000-0000-0000-0000-000000000007','payments/57160000-0000-0000-0000-000000000007','x.pdf','application/pdf',10,'h')$$,
  'P0001', 'proof upload denied',
  'an authenticated role without a subject is refused'
);

-- 5. The author cannot point the proof at an object key that is not its own proof id.
select set_config('request.jwt.claim.sub','57100000-0000-0000-0000-000000000002',true);
select throws_ok(
  $$select public.record_payment_proof('57120000-0000-0000-0000-00000000000a',(select payment_id from rpp_fixture),'57160000-0000-0000-0000-000000000008','payments/57160000-0000-0000-0000-000000000001','x.pdf','application/pdf',10,'h')$$,
  'P0001', 'proof upload denied',
  'the object key must be payments/<the proof id being recorded>'
);

-- 6. Positive control: the author on its own draft succeeds, so the refusals above are real.
select lives_ok(
  $$select public.record_payment_proof('57120000-0000-0000-0000-00000000000a',(select payment_id from rpp_fixture),'57160000-0000-0000-0000-000000000009','payments/57160000-0000-0000-0000-000000000009','own.pdf','application/pdf',10,'h')$$,
  'the draft author records its own proof'
);
reset role;

select is(
  (select count(*) from public.payment_proofs where payment_id = (select payment_id from rpp_fixture)),
  1::bigint,
  'only the authorized proof was written; every refused attempt left nothing behind'
);

select * from finish();
rollback;
