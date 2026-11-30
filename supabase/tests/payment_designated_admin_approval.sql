begin;
select plan(61);

-- HAB-629 founder decision, rule 3: with several administrators and no payment_reviewer, a
-- payment registered by an administrator needs another administrator authorized by the principal
-- (organization owner). Also checks rules 1, 2/4 and 5 and the Codex audit of #638:
--   * the owner manages designations without a local role but has no automatic approval right;
--   * the author's administrator condition is fixed at registration, a later role change of the
--     author does not move the payment to another rule;
--   * with an eligible payment_reviewer, an administrator's registration is approved by a
--     reviewer, never by another administrator.
--
-- Cast:
--   O  principal: organization_owner of org 1 and condominium_admin of C1 (the normal onboarding)
--   A  condominium_admin of C1, author of the payments under test
--   D  condominium_admin of C1, designated by O during the test
--   N  condominium_admin of C1, never designated
--   R  payment_reviewer added to C1 late, to check rule 4
--   S  resident (owner) of C1
--   X  designated condominium_admin of C3, a condominium of another organization (rule 5)
-- C2 is another condominium of org 1 whose only administrator is O (owner + admin = one person).
-- C4 is a condominium of org 1 where O is NOT a member: its only condominium_admin is G. The owner
-- keeps the authority to designate there, but is not counted as one of its administrators
-- (founder clarification, 30-nov-2026). H joins C4 as a second condominium_admin late in the test.

insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
select id::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       email, 'x', now(), now()
from (values
  ('86290000-0000-0000-0000-00000000000a', 'principal@hab629.test'),
  ('86290000-0000-0000-0000-00000000000b', 'author@hab629.test'),
  ('86290000-0000-0000-0000-00000000000c', 'designated@hab629.test'),
  ('86290000-0000-0000-0000-00000000000d', 'not-designated@hab629.test'),
  ('86290000-0000-0000-0000-00000000000e', 'reviewer@hab629.test'),
  ('86290000-0000-0000-0000-00000000000f', 'resident@hab629.test'),
  ('86290000-0000-0000-0000-000000000010', 'foreign-admin@hab629.test'),
  ('86290000-0000-0000-0000-000000000011', 'c4-admin@hab629.test'),
  ('86290000-0000-0000-0000-000000000012', 'c4-second-admin@hab629.test')
) as fixture_users(id, email);

insert into public.organizations(id, name, created_by) values
  ('86291000-0000-0000-0000-000000000001', 'HAB-629 Org', '86290000-0000-0000-0000-00000000000a'),
  ('86291000-0000-0000-0000-000000000002', 'HAB-629 Foreign Org', '86290000-0000-0000-0000-000000000010');

insert into public.organization_memberships(organization_id, user_id, role) values
  ('86291000-0000-0000-0000-000000000001', '86290000-0000-0000-0000-00000000000a', 'organization_owner');

insert into public.condominiums(id, organization_id, name, created_by) values
  ('86292000-0000-0000-0000-000000000001', '86291000-0000-0000-0000-000000000001', 'HAB-629 C1', '86290000-0000-0000-0000-00000000000a'),
  ('86292000-0000-0000-0000-000000000002', '86291000-0000-0000-0000-000000000001', 'HAB-629 C2', '86290000-0000-0000-0000-00000000000a'),
  ('86292000-0000-0000-0000-000000000003', '86291000-0000-0000-0000-000000000002', 'HAB-629 C3', '86290000-0000-0000-0000-000000000010'),
  ('86292000-0000-0000-0000-000000000004', '86291000-0000-0000-0000-000000000001', 'HAB-629 C4', '86290000-0000-0000-0000-00000000000a');

insert into public.condominium_memberships(condominium_id, user_id, role) values
  ('86292000-0000-0000-0000-000000000001', '86290000-0000-0000-0000-00000000000a', 'condominium_admin'),
  ('86292000-0000-0000-0000-000000000001', '86290000-0000-0000-0000-00000000000b', 'condominium_admin'),
  ('86292000-0000-0000-0000-000000000001', '86290000-0000-0000-0000-00000000000c', 'condominium_admin'),
  ('86292000-0000-0000-0000-000000000001', '86290000-0000-0000-0000-00000000000d', 'condominium_admin'),
  ('86292000-0000-0000-0000-000000000001', '86290000-0000-0000-0000-00000000000f', 'owner'),
  ('86292000-0000-0000-0000-000000000002', '86290000-0000-0000-0000-00000000000a', 'condominium_admin'),
  ('86292000-0000-0000-0000-000000000003', '86290000-0000-0000-0000-000000000010', 'condominium_admin'),
  ('86292000-0000-0000-0000-000000000004', '86290000-0000-0000-0000-000000000011', 'condominium_admin');

-- X is designated in C3 (set directly: the fixture is not testing the designation RPC here).
update public.condominium_memberships
set payment_approval_designated_at = now(),
    payment_approval_designated_by = '86290000-0000-0000-0000-000000000010'
where condominium_id = '86292000-0000-0000-0000-000000000003'
  and user_id = '86290000-0000-0000-0000-000000000010';

insert into public.units(id, condominium_id, code, type, created_by) values
  ('86293000-0000-0000-0000-000000000001', '86292000-0000-0000-0000-000000000001', 'H629-1', 'apartment', '86290000-0000-0000-0000-00000000000a'),
  ('86293000-0000-0000-0000-000000000002', '86292000-0000-0000-0000-000000000002', 'H629-2', 'apartment', '86290000-0000-0000-0000-00000000000a'),
  ('86293000-0000-0000-0000-000000000004', '86292000-0000-0000-0000-000000000004', 'H629-4', 'apartment', '86290000-0000-0000-0000-000000000011');

insert into public.condominium_payment_methods(
  id, condominium_id, method_type, display_name, currency_code, instructions,
  requires_reference, requires_proof, is_active, created_by
) values
  ('86294000-0000-0000-0000-000000000001', '86292000-0000-0000-0000-000000000001', 'cash',
   'HAB-629 Cash C1', 'USD', 'Caja', false, false, true, '86290000-0000-0000-0000-00000000000a'),
  ('86294000-0000-0000-0000-000000000002', '86292000-0000-0000-0000-000000000002', 'cash',
   'HAB-629 Cash C2', 'USD', 'Caja', false, false, true, '86290000-0000-0000-0000-00000000000a'),
  ('86294000-0000-0000-0000-000000000004', '86292000-0000-0000-0000-000000000004', 'cash',
   'HAB-629 Cash C4', 'USD', 'Caja', false, false, true, '86290000-0000-0000-0000-000000000011');

-- P1, P2: registered by A. P3: by the resident S. P4: by the principal O. P5: by O in C2.
-- P6: by G in C4.
insert into public.payments(
  id, condominium_id, unit_id, submitted_by_user_id, payment_method_id, status, payment_date,
  original_amount, original_currency_code, payer_name, idempotency_key, submitted_at
) values
  ('86295000-0000-0000-0000-000000000001', '86292000-0000-0000-0000-000000000001', '86293000-0000-0000-0000-000000000001',
   '86290000-0000-0000-0000-00000000000b', '86294000-0000-0000-0000-000000000001', 'submitted', current_date, 10.00, 'USD', 'P1', 'hab629-p1', now()),
  ('86295000-0000-0000-0000-000000000002', '86292000-0000-0000-0000-000000000001', '86293000-0000-0000-0000-000000000001',
   '86290000-0000-0000-0000-00000000000b', '86294000-0000-0000-0000-000000000001', 'submitted', current_date, 20.00, 'USD', 'P2', 'hab629-p2', now()),
  ('86295000-0000-0000-0000-000000000003', '86292000-0000-0000-0000-000000000001', '86293000-0000-0000-0000-000000000001',
   '86290000-0000-0000-0000-00000000000f', '86294000-0000-0000-0000-000000000001', 'submitted', current_date, 30.00, 'USD', 'P3', 'hab629-p3', now()),
  ('86295000-0000-0000-0000-000000000004', '86292000-0000-0000-0000-000000000001', '86293000-0000-0000-0000-000000000001',
   '86290000-0000-0000-0000-00000000000a', '86294000-0000-0000-0000-000000000001', 'submitted', current_date, 40.00, 'USD', 'P4', 'hab629-p4', now()),
  ('86295000-0000-0000-0000-000000000005', '86292000-0000-0000-0000-000000000002', '86293000-0000-0000-0000-000000000002',
   '86290000-0000-0000-0000-00000000000a', '86294000-0000-0000-0000-000000000002', 'submitted', current_date, 50.00, 'USD', 'P5', 'hab629-p5', now()),
  ('86295000-0000-0000-0000-000000000006', '86292000-0000-0000-0000-000000000004', '86293000-0000-0000-0000-000000000004',
   '86290000-0000-0000-0000-000000000011', '86294000-0000-0000-0000-000000000004', 'submitted', current_date, 60.00, 'USD', 'P6', 'hab629-p6', now());

-- ---------------------------------------------------------------- policy read model
set local role authenticated;
select set_config('request.jwt.claim.sub', '86290000-0000-0000-0000-00000000000b', true);

select is(
  public.get_payment_approval_policy('86292000-0000-0000-0000-000000000001') ->> 'mode',
  'designated_administrators',
  'C1 (four administrators, no reviewer) applies rule 3'
);
select is(
  (public.get_payment_approval_policy('86292000-0000-0000-0000-000000000001') ->> 'administrator_count')::int,
  4,
  'the principal who is also condominium_admin is counted once'
);
select is(
  (public.get_payment_approval_policy('86292000-0000-0000-0000-000000000001') ->> 'can_designate')::boolean,
  false,
  'a condominium_admin who is not the principal cannot designate'
);

-- ---------------------------------------------------------------- rule 3 before any designation
select is(
  public.payment_approval_requirement('86292000-0000-0000-0000-000000000001', '86295000-0000-0000-0000-000000000001'),
  'designated payment approver required',
  'the author cannot self-approve with several administrators and no reviewer'
);
select throws_ok(
  $$select public.approve_payment('86292000-0000-0000-0000-000000000001', '86295000-0000-0000-0000-000000000001', '[]'::jsonb)$$,
  '42501',
  'designated payment approver required',
  'the database guard rejects the author self-approval'
);
select throws_ok(
  $$select public.set_payment_approval_designation('86292000-0000-0000-0000-000000000001', '86290000-0000-0000-0000-00000000000c', true)$$,
  '42501',
  'organization owner required',
  'a condominium_admin who is not the principal cannot designate approvers'
);

select set_config('request.jwt.claim.sub', '86290000-0000-0000-0000-00000000000d', true);
select is(
  public.payment_approval_requirement('86292000-0000-0000-0000-000000000001', '86295000-0000-0000-0000-000000000001'),
  'designated payment approver required',
  'another administrator who is not designated cannot approve it either'
);
select throws_ok(
  $$select public.approve_payment('86292000-0000-0000-0000-000000000001', '86295000-0000-0000-0000-000000000001', '[]'::jsonb)$$,
  '42501',
  'designated payment approver required',
  'the database guard rejects a non-designated administrator'
);
select is(
  public.payment_approval_requirement('86292000-0000-0000-0000-000000000001', '86295000-0000-0000-0000-000000000003'),
  null,
  'payments registered by a resident keep their path: any administrator may approve'
);

-- ---------------------------------------------------------------- the principal designates D
select set_config('request.jwt.claim.sub', '86290000-0000-0000-0000-00000000000a', true);
select is(
  (public.get_payment_approval_policy('86292000-0000-0000-0000-000000000001') ->> 'can_designate')::boolean,
  true,
  'the principal (organization owner) can designate'
);
select is(
  public.payment_approval_requirement('86292000-0000-0000-0000-000000000001', '86295000-0000-0000-0000-000000000002'),
  'designated payment approver required',
  'the principal gets no automatic approval right: undesignated, it cannot approve P2'
);
select throws_ok(
  $$select public.approve_payment('86292000-0000-0000-0000-000000000001', '86295000-0000-0000-0000-000000000002', '[]'::jsonb)$$,
  '42501',
  'designated payment approver required',
  'the database guard rejects the undesignated principal'
);
select is(
  public.set_payment_approval_designation('86292000-0000-0000-0000-000000000001', '86290000-0000-0000-0000-00000000000c', true) ->> 'changed',
  'true',
  'the principal designates D'
);
select is(
  public.set_payment_approval_designation('86292000-0000-0000-0000-000000000001', '86290000-0000-0000-0000-00000000000c', true) ->> 'changed',
  'false',
  'designating again is an idempotent no-op'
);
select throws_ok(
  $$select public.set_payment_approval_designation('86292000-0000-0000-0000-000000000001', '86290000-0000-0000-0000-00000000000f', true)$$,
  'P0001',
  'condominium administrator membership required',
  'only condominium administrators can be designated'
);
select throws_ok(
  $$select public.set_payment_approval_designation('86292000-0000-0000-0000-000000000003', '86290000-0000-0000-0000-000000000010', false)$$,
  '42501',
  'organization owner required',
  'the principal cannot designate in a condominium of another organization'
);
select is(
  public.payment_approval_requirement('86292000-0000-0000-0000-000000000001', '86295000-0000-0000-0000-000000000004'),
  'designated payment approver required',
  'the principal cannot self-approve their own registration either'
);
select is(
  (select payment_approval_designated from public.list_condominium_team_access('86292000-0000-0000-0000-000000000001')
   where user_id = '86290000-0000-0000-0000-00000000000c'),
  true,
  'the team read model shows D as designated'
);

-- ---------------------------------------------------------------- the designated D approves
select set_config('request.jwt.claim.sub', '86290000-0000-0000-0000-00000000000c', true);
select is(
  public.payment_approval_requirement('86292000-0000-0000-0000-000000000001', '86295000-0000-0000-0000-000000000001'),
  null,
  'the designated administrator may approve another administrator registration'
);
select ok(
  public.can_approve_payment('86292000-0000-0000-0000-000000000001', '86295000-0000-0000-0000-000000000004'),
  'the designated administrator may approve the principal registration'
);
select lives_ok(
  $$select public.approve_payment('86292000-0000-0000-0000-000000000001', '86295000-0000-0000-0000-000000000001', '[]'::jsonb)$$,
  'the designated administrator approves P1'
);

-- ---------------------------------------------------------------- rule 5: other condominiums
select set_config('request.jwt.claim.sub', '86290000-0000-0000-0000-000000000010', true);
select ok(
  not public.can_approve_payment('86292000-0000-0000-0000-000000000001', '86295000-0000-0000-0000-000000000002'),
  'an administrator designated in another condominium has no capability in C1'
);
select throws_ok(
  $$select public.approve_payment('86292000-0000-0000-0000-000000000001', '86295000-0000-0000-0000-000000000002', '[]'::jsonb)$$,
  '42501',
  'approval denied',
  'an administrator designated in another condominium cannot approve in C1'
);

-- ---------------------------------------------------------------- rule 1 regression in C2
select set_config('request.jwt.claim.sub', '86290000-0000-0000-0000-00000000000a', true);
select is(
  public.get_payment_approval_policy('86292000-0000-0000-0000-000000000002') ->> 'mode',
  'sole_administrator',
  'C2, whose owner is also its only condominium_admin, has a sole administrator'
);
select is(
  public.payment_approval_requirement('86292000-0000-0000-0000-000000000002', '86295000-0000-0000-0000-000000000005'),
  null,
  'the sole administrator may still approve their own registration (rule 1)'
);

-- ---------------------------------------------------------------- owner without the role in C4
select is(
  (public.get_payment_approval_policy('86292000-0000-0000-0000-000000000004') ->> 'can_designate')::boolean,
  true,
  'the owner keeps the authority to designate where it is not a condominium_admin'
);
select lives_ok(
  $$select public.set_payment_approval_designation('86292000-0000-0000-0000-000000000004', '86290000-0000-0000-0000-000000000011', true)$$,
  'the owner can designate the administrator of a condominium where it holds no role'
);

select set_config('request.jwt.claim.sub', '86290000-0000-0000-0000-000000000011', true);
select is(
  public.get_payment_approval_policy('86292000-0000-0000-0000-000000000004') ->> 'mode',
  'sole_administrator',
  'an owner without condominium_admin in C4 does not turn G into one of several administrators'
);
select is(
  (public.get_payment_approval_policy('86292000-0000-0000-0000-000000000004') ->> 'administrator_count')::int,
  1,
  'only members exercising condominium_admin are counted as administrators'
);
select is(
  public.payment_approval_requirement('86292000-0000-0000-0000-000000000004', '86295000-0000-0000-0000-000000000006'),
  null,
  'the sole condominium_admin of C4 may approve their own registration (rule 1)'
);

-- H joins C4: rule 3 now applies there. P7 is registered by H afterwards.
reset role;
insert into public.condominium_memberships(condominium_id, user_id, role) values
  ('86292000-0000-0000-0000-000000000004', '86290000-0000-0000-0000-000000000012', 'condominium_admin');
insert into public.payments(
  id, condominium_id, unit_id, submitted_by_user_id, payment_method_id, status, payment_date,
  original_amount, original_currency_code, payer_name, idempotency_key, submitted_at
) values
  ('86295000-0000-0000-0000-000000000007', '86292000-0000-0000-0000-000000000004', '86293000-0000-0000-0000-000000000004',
   '86290000-0000-0000-0000-000000000012', '86294000-0000-0000-0000-000000000004', 'submitted', current_date, 70.00, 'USD', 'P7', 'hab629-p7', now());
set local role authenticated;

select set_config('request.jwt.claim.sub', '86290000-0000-0000-0000-00000000000a', true);
select is(
  public.payment_approval_requirement('86292000-0000-0000-0000-000000000004', '86295000-0000-0000-0000-000000000007'),
  'designated payment approver required',
  'the owner without a role in C4 has no automatic approval right under rule 3'
);
select throws_ok(
  $$select public.approve_payment('86292000-0000-0000-0000-000000000004', '86295000-0000-0000-0000-000000000007', '[]'::jsonb)$$,
  '42501',
  'designated payment approver required',
  'the database guard rejects the owner without a role in C4'
);
select set_config('request.jwt.claim.sub', '86290000-0000-0000-0000-000000000011', true);
select is(
  public.payment_approval_requirement('86292000-0000-0000-0000-000000000004', '86295000-0000-0000-0000-000000000007'),
  null,
  'G, designated by the owner who holds no role in C4, may approve the H registration'
);

-- In C1 the owner does exercise condominium_admin, so it is counted there. Read as O: under RLS a
-- member only sees its own memberships.
select set_config('request.jwt.claim.sub', '86290000-0000-0000-0000-00000000000a', true);
select is(
  (select count(*) from public.condominium_memberships
   where condominium_id = '86292000-0000-0000-0000-000000000001'
     and user_id = '86290000-0000-0000-0000-00000000000a'
     and role = 'condominium_admin'),
  1::bigint,
  'the C1 count of four includes the owner only through its own condominium_admin membership'
);

-- ---------------------------------------------------------------- the author stays excluded
select lives_ok(
  $$select public.set_payment_approval_designation('86292000-0000-0000-0000-000000000001', '86290000-0000-0000-0000-00000000000b', true)$$,
  'the principal designates the author A as well'
);
select lives_ok(
  $$select public.set_payment_approval_designation('86292000-0000-0000-0000-000000000001', '86290000-0000-0000-0000-00000000000a', true)$$,
  'the principal, a condominium_admin of C1, designates itself explicitly'
);
select is(
  public.payment_approval_requirement('86292000-0000-0000-0000-000000000001', '86295000-0000-0000-0000-000000000002'),
  null,
  'once designated like any administrator, the principal may approve P2'
);
select set_config('request.jwt.claim.sub', '86290000-0000-0000-0000-00000000000b', true);
select is(
  public.payment_approval_requirement('86292000-0000-0000-0000-000000000001', '86295000-0000-0000-0000-000000000002'),
  'designated payment approver required',
  'a designated administrator still cannot approve their own registration'
);

-- ---------------------------------------------------------------- revocation
select set_config('request.jwt.claim.sub', '86290000-0000-0000-0000-00000000000a', true);
select is(
  public.set_payment_approval_designation('86292000-0000-0000-0000-000000000001', '86290000-0000-0000-0000-00000000000c', false) ->> 'changed',
  'true',
  'the principal revokes D'
);
select set_config('request.jwt.claim.sub', '86290000-0000-0000-0000-00000000000c', true);
select is(
  public.payment_approval_requirement('86292000-0000-0000-0000-000000000001', '86295000-0000-0000-0000-000000000002'),
  'designated payment approver required',
  'after revocation D can no longer approve an administrator registration'
);

-- A role change away from condominium_admin also revokes the designation.
select set_config('request.jwt.claim.sub', '86290000-0000-0000-0000-00000000000a', true);
select lives_ok(
  $$select public.manage_condominium_team_member('86292000-0000-0000-0000-000000000001', '86290000-0000-0000-0000-00000000000b', 'change_role', 'accountant')$$,
  'the designated author A is changed to accountant through the team RPC'
);

reset role;

select is(
  (select payment_approval_designated_at from public.condominium_memberships
   where condominium_id = '86292000-0000-0000-0000-000000000001'
     and user_id = '86290000-0000-0000-0000-00000000000b'),
  null,
  'the role change cleared the designation'
);
select is(
  (select array_agg(event_type order by occurred_at, event_type)::text
   from public.condominium_team_access_events
   where condominium_id = '86292000-0000-0000-0000-000000000001'
     and event_type like 'payment_approver_%'),
  '{payment_approver_designated,payment_approver_designated,payment_approver_designated,payment_approver_revoked,payment_approver_revoked}',
  'every designation and revocation is audited in the team events'
);
-- The author condition is fixed at registration (Codex audit of #638).
select is(
  (select array_agg(submitted_by_administrator order by idempotency_key)::text
   from public.payments
   where id in ('86295000-0000-0000-0000-000000000002', '86295000-0000-0000-0000-000000000003')),
  '{t,f}',
  'P2 keeps that its author was an administrator although A is now accountant; P3 was a resident'
);
update public.payments
set submitted_by_administrator = false
where id = '86295000-0000-0000-0000-000000000002';
select is(
  (select submitted_by_administrator from public.payments where id = '86295000-0000-0000-0000-000000000002'),
  true,
  'the captured author condition cannot be rewritten afterwards'
);
select is(
  (select actor_user_id from public.condominium_team_access_events
   where condominium_id = '86292000-0000-0000-0000-000000000001'
     and user_id = '86290000-0000-0000-0000-00000000000c'
     and event_type = 'payment_approver_designated'),
  '86290000-0000-0000-0000-00000000000a'::uuid,
  'the audit event records the principal as actor'
);
select throws_ok(
  $$update public.condominium_memberships
      set payment_approval_designated_at = now(),
          payment_approval_designated_by = '86290000-0000-0000-0000-00000000000a'
    where condominium_id = '86292000-0000-0000-0000-000000000001'
      and user_id = '86290000-0000-0000-0000-00000000000f'$$,
  '23514',
  null,
  'a non-administrator membership can never carry a designation'
);
set local role authenticated;
select set_config('request.jwt.claim.sub', '86290000-0000-0000-0000-00000000000d', true);
select is(
  public.payment_approval_requirement('86292000-0000-0000-0000-000000000001', '86295000-0000-0000-0000-000000000002'),
  'designated payment approver required',
  'after the author left the administrator role, rule 3 still applies to P2 for a non-designated administrator'
);
select throws_ok(
  $$select public.approve_payment('86292000-0000-0000-0000-000000000001', '86295000-0000-0000-0000-000000000002', '[]'::jsonb)$$,
  '42501',
  'designated payment approver required',
  'the database guard keeps rule 3 for P2 after the author role change'
);
reset role;

select is(
  (select approved_by from public.payments where id = '86295000-0000-0000-0000-000000000001'),
  '86290000-0000-0000-0000-00000000000c'::uuid,
  'P1 was approved by the designated administrator'
);
select is(
  (select count(*) from public.receivable_ledger_entries
   where payment_id in ('86295000-0000-0000-0000-000000000002', '86295000-0000-0000-0000-000000000004')),
  0::bigint,
  'rejected approval attempts left no ledger entries'
);

-- ---------------------------------------------------------------- rule 4: a reviewer appears
insert into public.condominium_memberships(condominium_id, user_id, role) values
  ('86292000-0000-0000-0000-000000000001', '86290000-0000-0000-0000-00000000000e', 'payment_reviewer');

set local role authenticated;
select set_config('request.jwt.claim.sub', '86290000-0000-0000-0000-00000000000d', true);
select is(
  public.get_payment_approval_policy('86292000-0000-0000-0000-000000000001') ->> 'mode',
  'independent_reviewer',
  'with a payment_reviewer C1 applies rules 2/4'
);
select is(
  public.payment_approval_requirement('86292000-0000-0000-0000-000000000001', '86295000-0000-0000-0000-000000000004'),
  'independent payment approval required',
  'rules 2/4: with an eligible reviewer another administrator cannot approve an administrator registration'
);
select throws_ok(
  $$select public.approve_payment('86292000-0000-0000-0000-000000000001', '86295000-0000-0000-0000-000000000004', '[]'::jsonb)$$,
  '42501',
  'independent payment approval required',
  'the database guard rejects another administrator while a reviewer exists'
);
select is(
  public.payment_approval_requirement('86292000-0000-0000-0000-000000000001', '86295000-0000-0000-0000-000000000003'),
  null,
  'a resident registration keeps the HAB-455 path: an administrator may approve it'
);
select set_config('request.jwt.claim.sub', '86290000-0000-0000-0000-00000000000a', true);
select is(
  public.payment_approval_requirement('86292000-0000-0000-0000-000000000001', '86295000-0000-0000-0000-000000000002'),
  'independent payment approval required',
  'a designated administrator does not replace the reviewer either'
);
select is(
  public.payment_approval_requirement('86292000-0000-0000-0000-000000000001', '86295000-0000-0000-0000-000000000004'),
  'independent payment approval required',
  'with a reviewer the author is blocked by the independent-review rule'
);
select set_config('request.jwt.claim.sub', '86290000-0000-0000-0000-00000000000e', true);
select is(
  public.payment_approval_requirement('86292000-0000-0000-0000-000000000001', '86295000-0000-0000-0000-000000000002'),
  null,
  'the reviewer may approve P2, registered by a former administrator'
);
select lives_ok(
  $$select public.approve_payment('86292000-0000-0000-0000-000000000001', '86295000-0000-0000-0000-000000000004', '[]'::jsonb)$$,
  'the reviewer approves P4, registered by the principal'
);

reset role;

-- ---------------------------------------------------------------- privileges
select ok(
  not has_function_privilege('anon', 'public.set_payment_approval_designation(uuid,uuid,boolean)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.get_payment_approval_policy(uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.payment_approval_requirement(uuid,uuid)', 'EXECUTE'),
  'anonymous callers cannot reach the new RPCs'
);
select ok(
  not has_function_privilege('authenticated', 'public.payment_approval_block_reason(uuid,uuid,boolean,uuid)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.is_authorized_payment_approver(uuid,uuid)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.capture_payment_submitter_administrator()', 'EXECUTE'),
  'internal rule helpers are not callable by clients'
);

select * from finish();
rollback;
