begin;
select plan(18);

-- HAB-629 / #631: complements payment_independent_approval.sql (#630), which covers the
-- capability of a sole condominium_admin with and without a distinct payment_reviewer.
-- This suite covers what that one does not:
--   * the sole administrator's self-approval actually completes through approve_payment, with
--     exactly one ledger credit, one receipt, one approval event and the author as approver;
--   * a retried approval is idempotent;
--   * only a payment_reviewer of the SAME condominium blocks self-approval: a reviewer in a
--     sibling condominium of the same organization, or in another organization, neither blocks
--     it nor can approve the payment;
--   * the same user cannot hold condominium_admin and payment_reviewer in one condominium, so a
--     "self-reviewer" cannot exist.
-- Several administrators without a payment_reviewer is intentionally NOT asserted here: that
-- policy has not been decided (see #629).

insert into auth.users(
  id, instance_id, aud, role, email, encrypted_password, created_at, updated_at
) values
  ('86310000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'sole-admin@hab631.test', 'x', now(), now()),
  ('86310000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'sibling-reviewer@hab631.test', 'x', now(), now()),
  ('86310000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'foreign-reviewer@hab631.test', 'x', now(), now());

insert into public.organizations(id, name, created_by) values
  ('86320000-0000-0000-0000-000000000001', 'HAB-631 Organization',
   '86310000-0000-0000-0000-000000000001'),
  ('86320000-0000-0000-0000-000000000002', 'HAB-631 Foreign Organization',
   '86310000-0000-0000-0000-000000000003');

insert into public.condominiums(id, organization_id, name, created_by) values
  -- A: the sole-administrator condominium under test.
  ('86330000-0000-0000-0000-000000000001', '86320000-0000-0000-0000-000000000001',
   'HAB-631 Sole Admin', '86310000-0000-0000-0000-000000000001'),
  -- B: sibling condominium in the same organization, with its own payment_reviewer.
  ('86330000-0000-0000-0000-000000000002', '86320000-0000-0000-0000-000000000001',
   'HAB-631 Sibling', '86310000-0000-0000-0000-000000000001'),
  -- C: condominium in another organization, with its own payment_reviewer.
  ('86330000-0000-0000-0000-000000000003', '86320000-0000-0000-0000-000000000002',
   'HAB-631 Foreign', '86310000-0000-0000-0000-000000000003');

insert into public.condominium_memberships(condominium_id, user_id, role) values
  ('86330000-0000-0000-0000-000000000001', '86310000-0000-0000-0000-000000000001',
   'condominium_admin'),
  ('86330000-0000-0000-0000-000000000002', '86310000-0000-0000-0000-000000000002',
   'payment_reviewer'),
  ('86330000-0000-0000-0000-000000000003', '86310000-0000-0000-0000-000000000003',
   'payment_reviewer');

insert into public.units(id, condominium_id, code, type, created_by) values (
  '86340000-0000-0000-0000-000000000001', '86330000-0000-0000-0000-000000000001',
  'H631-1', 'apartment', '86310000-0000-0000-0000-000000000001'
);

insert into public.condominium_payment_methods(
  id, condominium_id, method_type, display_name, currency_code,
  instructions, requires_reference, requires_proof, is_active, created_by
) values (
  '86350000-0000-0000-0000-000000000001', '86330000-0000-0000-0000-000000000001',
  'cash', 'HAB-631 Cash USD', 'USD', 'Entregar en administración',
  false, false, true, '86310000-0000-0000-0000-000000000001'
);

insert into public.payments(
  id, condominium_id, unit_id, submitted_by_user_id, payment_method_id,
  status, payment_date, original_amount, original_currency_code, payer_name,
  idempotency_key, submitted_at
) values (
  '86360000-0000-0000-0000-000000000001', '86330000-0000-0000-0000-000000000001',
  '86340000-0000-0000-0000-000000000001', '86310000-0000-0000-0000-000000000001',
  '86350000-0000-0000-0000-000000000001', 'submitted', current_date, 25.00, 'USD',
  'HAB-631 Payer', 'hab631-sole-admin', now()
);

-- A user cannot be both condominium_admin and payment_reviewer of the same condominium.
select throws_ok(
  $$insert into public.condominium_memberships(condominium_id, user_id, role) values (
      '86330000-0000-0000-0000-000000000001', '86310000-0000-0000-0000-000000000001',
      'payment_reviewer')$$,
  '23505',
  null,
  'the sole administrator cannot also be registered as payment_reviewer of the condominium'
);

-- Reviewers outside condominium A neither block the sole administrator nor can approve.
set local role authenticated;
select set_config('request.jwt.claim.sub', '86310000-0000-0000-0000-000000000002', true);

select ok(
  not public.can_approve_payment(
    '86330000-0000-0000-0000-000000000001', '86360000-0000-0000-0000-000000000001'),
  'a payment_reviewer of a sibling condominium has no approval capability in condominium A'
);
select throws_ok(
  $$select public.approve_payment(
      '86330000-0000-0000-0000-000000000001', '86360000-0000-0000-0000-000000000001',
      '[]'::jsonb)$$,
  '42501',
  'approval denied',
  'a payment_reviewer of a sibling condominium cannot approve the payment'
);

select set_config('request.jwt.claim.sub', '86310000-0000-0000-0000-000000000003', true);
select throws_ok(
  $$select public.approve_payment(
      '86330000-0000-0000-0000-000000000001', '86360000-0000-0000-0000-000000000001',
      '[]'::jsonb)$$,
  '42501',
  'approval denied',
  'a payment_reviewer of another organization cannot approve the payment'
);

select set_config('request.jwt.claim.sub', '86310000-0000-0000-0000-000000000001', true);
select ok(
  public.can_approve_payment(
    '86330000-0000-0000-0000-000000000001', '86360000-0000-0000-0000-000000000001'),
  'reviewers of other condominiums or organizations do not block the sole administrator'
);

-- The sole administrator approves their own submission end to end.
select lives_ok(
  $$select public.approve_payment(
      '86330000-0000-0000-0000-000000000001', '86360000-0000-0000-0000-000000000001',
      '[]'::jsonb)$$,
  'the sole administrator approves the payment they registered'
);
select is(
  public.approve_payment(
    '86330000-0000-0000-0000-000000000001', '86360000-0000-0000-0000-000000000001',
    '[]'::jsonb) ->> 'idempotent',
  'true',
  'a retried approval is reported as idempotent'
);

reset role;

select is(
  (select status::text from public.payments
    where id = '86360000-0000-0000-0000-000000000001'),
  'approved',
  'the payment ends approved'
);
select is(
  (select approved_by from public.payments
    where id = '86360000-0000-0000-0000-000000000001'),
  '86310000-0000-0000-0000-000000000001'::uuid,
  'the approver recorded is the sole administrator'
);
select is(
  (select submitted_by_user_id from public.payments
    where id = '86360000-0000-0000-0000-000000000001'),
  '86310000-0000-0000-0000-000000000001'::uuid,
  'the registrar recorded is the same sole administrator'
);
select is(
  (select count(*) from public.receivable_ledger_entries
    where payment_id = '86360000-0000-0000-0000-000000000001'),
  1::bigint,
  'approval and its retry write exactly one ledger entry'
);
select is(
  (select direction || ':' || entry_type || ':' || amount::text
     from public.receivable_ledger_entries
    where payment_id = '86360000-0000-0000-0000-000000000001'),
  'credit:payment_credit:25.00',
  'the single ledger entry credits the full payment amount'
);
select is(
  (select count(*) from public.payment_receipts
    where payment_id = '86360000-0000-0000-0000-000000000001'),
  1::bigint,
  'approval and its retry issue exactly one receipt'
);
select is(
  (select snapshot -> 'approval' ->> 'approved_by' from public.payment_receipts
    where payment_id = '86360000-0000-0000-0000-000000000001'),
  '86310000-0000-0000-0000-000000000001',
  'the receipt snapshot names the sole administrator as approver'
);
select is(
  (select count(*) from public.payment_events
    where payment_id = '86360000-0000-0000-0000-000000000001' and event_type = 'approved'),
  1::bigint,
  'approval and its retry record exactly one approval event'
);

-- The rejected attempts by outside reviewers left nothing behind in the other condominiums.
select is(
  (select count(*) from public.receivable_ledger_entries
    where condominium_id in (
      '86330000-0000-0000-0000-000000000002', '86330000-0000-0000-0000-000000000003')),
  0::bigint,
  'no ledger entries were written in the sibling or foreign condominiums'
);
select is(
  (select count(*) from public.payment_receipts
    where condominium_id in (
      '86330000-0000-0000-0000-000000000002', '86330000-0000-0000-0000-000000000003')),
  0::bigint,
  'no receipts were issued in the sibling or foreign condominiums'
);
select is(
  (select count(*) from public.condominium_memberships
    where condominium_id = '86330000-0000-0000-0000-000000000001'
      and role = 'payment_reviewer'),
  0::bigint,
  'condominium A still has no payment_reviewer after the attempts'
);

select * from finish();
rollback;
