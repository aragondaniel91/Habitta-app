begin;
select plan(28);

-- HAB-629, Codex re-audit of #638 (2793a732): payments that were already pending approval when
-- payments.submitted_by_administrator was introduced must get the author's condition at
-- registration, from the team access history when it exists or from the role at migration time
-- otherwise. Later role changes must not alter the approval rule, and finalized payments,
-- receipts and ledger entries are never touched.
--
-- Cast in condominium C (no payment_reviewer):
--   K  condominium_admin, no history after registration          -> fallback: current role (admin)
--   M  condominium_admin at registration, later changed to accountant (history) -> admin
--   P  accountant at registration, later changed to condominium_admin (history) -> not admin
--   U  suspended at registration, reactivated later as condominium_admin (history) -> not admin
--   Q  condominium_admin at registration, removed later (history)              -> admin
--   S  resident (owner role), no history                                        -> not admin
-- Invitations create the membership without a team event (Codex re-audit mem_hV4ZPeScF7l9):
--   I  resident at registration, invited as condominium_admin later, still admin -> not admin
--   J  invited as condominium_admin after registering, later removed             -> not admin
--   V  removed before registering, re-invited later as condominium_admin         -> not admin
--   W  condominium_admin since before registering; a later invitation for the same role changed
--      nothing, so it is not taken as an incorporation                           -> admin
-- Every legacy payment is registered at T0 = now() - 10 days. Staff memberships that existed at T0
-- were created 30 days ago.

insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
select id::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       email, 'x', now(), now()
from (values
  ('86296000-0000-0000-0000-00000000000a', 'k-admin@hab629-init.test'),
  ('86296000-0000-0000-0000-00000000000b', 'm-demoted@hab629-init.test'),
  ('86296000-0000-0000-0000-00000000000c', 'p-promoted@hab629-init.test'),
  ('86296000-0000-0000-0000-00000000000d', 'u-reactivated@hab629-init.test'),
  ('86296000-0000-0000-0000-00000000000e', 'q-removed@hab629-init.test'),
  ('86296000-0000-0000-0000-00000000000f', 's-resident@hab629-init.test'),
  ('86296000-0000-0000-0000-000000000010', 'i-invited@hab629-init.test'),
  ('86296000-0000-0000-0000-000000000011', 'j-invited-removed@hab629-init.test'),
  ('86296000-0000-0000-0000-000000000012', 'v-reinvited@hab629-init.test'),
  ('86296000-0000-0000-0000-000000000013', 'w-same-role@hab629-init.test')
) as fixture_users(id, email);

insert into public.organizations(id, name, created_by) values
  ('86296100-0000-0000-0000-000000000001', 'HAB-629 init Org', '86296000-0000-0000-0000-00000000000a');
insert into public.condominiums(id, organization_id, name, created_by) values
  ('86296200-0000-0000-0000-000000000001', '86296100-0000-0000-0000-000000000001', 'HAB-629 init C', '86296000-0000-0000-0000-00000000000a');

-- Current memberships (the state at migration time) with their real creation dates.
insert into public.condominium_memberships(condominium_id, user_id, role, created_at) values
  ('86296200-0000-0000-0000-000000000001', '86296000-0000-0000-0000-00000000000a', 'condominium_admin', now() - interval '30 days'),
  ('86296200-0000-0000-0000-000000000001', '86296000-0000-0000-0000-00000000000b', 'accountant', now() - interval '30 days'),
  ('86296200-0000-0000-0000-000000000001', '86296000-0000-0000-0000-00000000000c', 'condominium_admin', now() - interval '30 days'),
  ('86296200-0000-0000-0000-000000000001', '86296000-0000-0000-0000-00000000000d', 'condominium_admin', now() - interval '30 days'),
  ('86296200-0000-0000-0000-000000000001', '86296000-0000-0000-0000-00000000000f', 'owner', now() - interval '30 days'),
  -- I: a resident since day -30 who accepted a condominium_admin invitation on day -5.
  ('86296200-0000-0000-0000-000000000001', '86296000-0000-0000-0000-000000000010', 'owner', now() - interval '30 days'),
  ('86296200-0000-0000-0000-000000000001', '86296000-0000-0000-0000-000000000010', 'condominium_admin', now() - interval '5 days'),
  -- V: re-invited on day -5 after a removal on day -20.
  ('86296200-0000-0000-0000-000000000001', '86296000-0000-0000-0000-000000000012', 'condominium_admin', now() - interval '5 days'),
  -- W: administrator since day -30.
  ('86296200-0000-0000-0000-000000000001', '86296000-0000-0000-0000-000000000013', 'condominium_admin', now() - interval '30 days');

-- J left no membership (removed). Its team state records when it first joined (day -5). V first
-- joined the team on day -40; the membership sync above kept that earlier date for it.
insert into public.condominium_team_access_states
  (condominium_id, user_id, role, status, first_joined_at, changed_at, removed_at)
values
  ('86296200-0000-0000-0000-000000000001', '86296000-0000-0000-0000-000000000011', 'condominium_admin',
   'removed', now() - interval '5 days', now() - interval '3 days', now() - interval '3 days')
on conflict (condominium_id, user_id) do nothing;
update public.condominium_team_access_states
set first_joined_at = now() - interval '40 days'
where condominium_id = '86296200-0000-0000-0000-000000000001'
  and user_id = '86296000-0000-0000-0000-000000000012';

-- Accepted invitations: they create or confirm a membership without any team event.
insert into public.admin_invitations
  (id, condominium_id, email, intended_role, token_hash, status, expires_at, accepted_at, invited_by, created_at)
values
  ('86296600-0000-0000-0000-000000000001', '86296200-0000-0000-0000-000000000001', 'i-invited@hab629-init.test',
   'condominium_admin', 'hab629-init-token-i', 'accepted', now() + interval '1 day', now() - interval '5 days',
   '86296000-0000-0000-0000-00000000000a', now() - interval '6 days'),
  ('86296600-0000-0000-0000-000000000002', '86296200-0000-0000-0000-000000000001', 'J-Invited-Removed@hab629-init.test',
   'condominium_admin', 'hab629-init-token-j', 'accepted', now() + interval '1 day', now() - interval '5 days',
   '86296000-0000-0000-0000-00000000000a', now() - interval '6 days'),
  ('86296600-0000-0000-0000-000000000003', '86296200-0000-0000-0000-000000000001', 'v-reinvited@hab629-init.test',
   'condominium_admin', 'hab629-init-token-v', 'accepted', now() + interval '1 day', now() - interval '5 days',
   '86296000-0000-0000-0000-00000000000a', now() - interval '6 days'),
  ('86296600-0000-0000-0000-000000000004', '86296200-0000-0000-0000-000000000001', 'w-same-role@hab629-init.test',
   'condominium_admin', 'hab629-init-token-w', 'accepted', now() + interval '1 day', now() - interval '5 days',
   '86296000-0000-0000-0000-00000000000a', now() - interval '6 days');

-- Audited history after the registration time T0.
insert into public.condominium_team_access_events
  (condominium_id, user_id, event_type, from_role, to_role, actor_user_id, occurred_at)
values
  ('86296200-0000-0000-0000-000000000001', '86296000-0000-0000-0000-00000000000b', 'role_changed',
   'condominium_admin', 'accountant', '86296000-0000-0000-0000-00000000000a', now() - interval '5 days'),
  ('86296200-0000-0000-0000-000000000001', '86296000-0000-0000-0000-00000000000c', 'role_changed',
   'accountant', 'condominium_admin', '86296000-0000-0000-0000-00000000000a', now() - interval '5 days'),
  ('86296200-0000-0000-0000-000000000001', '86296000-0000-0000-0000-00000000000d', 'suspended',
   'condominium_admin', null, '86296000-0000-0000-0000-00000000000a', now() - interval '20 days'),
  ('86296200-0000-0000-0000-000000000001', '86296000-0000-0000-0000-00000000000d', 'reactivated',
   'condominium_admin', 'condominium_admin', '86296000-0000-0000-0000-00000000000a', now() - interval '5 days'),
  ('86296200-0000-0000-0000-000000000001', '86296000-0000-0000-0000-00000000000e', 'removed',
   'condominium_admin', null, '86296000-0000-0000-0000-00000000000a', now() - interval '5 days'),
  ('86296200-0000-0000-0000-000000000001', '86296000-0000-0000-0000-000000000011', 'removed',
   'condominium_admin', null, '86296000-0000-0000-0000-00000000000a', now() - interval '3 days'),
  ('86296200-0000-0000-0000-000000000001', '86296000-0000-0000-0000-000000000012', 'removed',
   'condominium_admin', null, '86296000-0000-0000-0000-00000000000a', now() - interval '20 days');

insert into public.units(id, condominium_id, code, type, created_by) values
  ('86296300-0000-0000-0000-000000000001', '86296200-0000-0000-0000-000000000001', 'H629I-1', 'apartment', '86296000-0000-0000-0000-00000000000a');
insert into public.condominium_payment_methods(
  id, condominium_id, method_type, display_name, currency_code, instructions,
  requires_reference, requires_proof, is_active, created_by
) values
  ('86296400-0000-0000-0000-000000000001', '86296200-0000-0000-0000-000000000001', 'cash',
   'HAB-629 init Cash', 'USD', 'Caja', false, false, true, '86296000-0000-0000-0000-00000000000a');

-- The migration left no payment that can still be approved without the captured condition.
select is(
  (select count(*) from public.payments
   where submitted_by_administrator is null
     and status not in ('approved', 'rejected', 'reversed')),
  0::bigint,
  'no pending payment lacks the author condition after the migration'
);

-- Legacy rows: written as they existed before the column, i.e. without a captured value. The
-- capture trigger and the pending check are lifted only inside this rolled-back transaction.
alter table public.payments drop constraint payments_submitted_by_administrator_pending_check;
alter table public.payments disable trigger payments_capture_submitter_administrator;

insert into public.payments(
  id, condominium_id, unit_id, submitted_by_user_id, payment_method_id, status, payment_date,
  original_amount, original_currency_code, payer_name, idempotency_key, submitted_at, created_at,
  approved_by, approved_at, rejected_by, rejected_at, rejection_reason
) values
  ('86296500-0000-0000-0000-000000000001', '86296200-0000-0000-0000-000000000001', '86296300-0000-0000-0000-000000000001',
   '86296000-0000-0000-0000-00000000000a', '86296400-0000-0000-0000-000000000001', 'submitted', current_date, 11.00, 'USD',
   'K', 'h629i-k', now() - interval '10 days', now() - interval '10 days', null, null, null, null, null),
  ('86296500-0000-0000-0000-000000000002', '86296200-0000-0000-0000-000000000001', '86296300-0000-0000-0000-000000000001',
   '86296000-0000-0000-0000-00000000000b', '86296400-0000-0000-0000-000000000001', 'under_review', current_date, 12.00, 'USD',
   'M', 'h629i-m', now() - interval '10 days', now() - interval '10 days', null, null, null, null, null),
  ('86296500-0000-0000-0000-000000000003', '86296200-0000-0000-0000-000000000001', '86296300-0000-0000-0000-000000000001',
   '86296000-0000-0000-0000-00000000000c', '86296400-0000-0000-0000-000000000001', 'submitted', current_date, 13.00, 'USD',
   'P', 'h629i-p', now() - interval '10 days', now() - interval '10 days', null, null, null, null, null),
  ('86296500-0000-0000-0000-000000000004', '86296200-0000-0000-0000-000000000001', '86296300-0000-0000-0000-000000000001',
   '86296000-0000-0000-0000-00000000000d', '86296400-0000-0000-0000-000000000001', 'correction_requested', current_date, 14.00, 'USD',
   'U', 'h629i-u', now() - interval '10 days', now() - interval '10 days', null, null, null, null, null),
  ('86296500-0000-0000-0000-000000000005', '86296200-0000-0000-0000-000000000001', '86296300-0000-0000-0000-000000000001',
   '86296000-0000-0000-0000-00000000000e', '86296400-0000-0000-0000-000000000001', 'draft', current_date, 15.00, 'USD',
   'Q', 'h629i-q', null, now() - interval '10 days', null, null, null, null, null),
  ('86296500-0000-0000-0000-000000000006', '86296200-0000-0000-0000-000000000001', '86296300-0000-0000-0000-000000000001',
   '86296000-0000-0000-0000-00000000000f', '86296400-0000-0000-0000-000000000001', 'submitted', current_date, 16.00, 'USD',
   'S', 'h629i-s', now() - interval '10 days', now() - interval '10 days', null, null, null, null, null),
  ('86296500-0000-0000-0000-000000000009', '86296200-0000-0000-0000-000000000001', '86296300-0000-0000-0000-000000000001',
   '86296000-0000-0000-0000-000000000010', '86296400-0000-0000-0000-000000000001', 'submitted', current_date, 19.00, 'USD',
   'I', 'h629i-i', now() - interval '10 days', now() - interval '10 days', null, null, null, null, null),
  ('86296500-0000-0000-0000-00000000000a', '86296200-0000-0000-0000-000000000001', '86296300-0000-0000-0000-000000000001',
   '86296000-0000-0000-0000-000000000011', '86296400-0000-0000-0000-000000000001', 'submitted', current_date, 20.00, 'USD',
   'J', 'h629i-j', now() - interval '10 days', now() - interval '10 days', null, null, null, null, null),
  ('86296500-0000-0000-0000-00000000000b', '86296200-0000-0000-0000-000000000001', '86296300-0000-0000-0000-000000000001',
   '86296000-0000-0000-0000-000000000012', '86296400-0000-0000-0000-000000000001', 'submitted', current_date, 21.00, 'USD',
   'V', 'h629i-v', now() - interval '10 days', now() - interval '10 days', null, null, null, null, null),
  ('86296500-0000-0000-0000-00000000000c', '86296200-0000-0000-0000-000000000001', '86296300-0000-0000-0000-000000000001',
   '86296000-0000-0000-0000-000000000013', '86296400-0000-0000-0000-000000000001', 'submitted', current_date, 22.00, 'USD',
   'W', 'h629i-w', now() - interval '10 days', now() - interval '10 days', null, null, null, null, null),
  -- Finalized legacy payments by the admin K: they must stay exactly as they are.
  ('86296500-0000-0000-0000-000000000007', '86296200-0000-0000-0000-000000000001', '86296300-0000-0000-0000-000000000001',
   '86296000-0000-0000-0000-00000000000a', '86296400-0000-0000-0000-000000000001', 'approved', current_date, 17.00, 'USD',
   'K approved', 'h629i-k-approved', now() - interval '10 days', now() - interval '10 days',
   '86296000-0000-0000-0000-00000000000c', now() - interval '9 days', null, null, null),
  ('86296500-0000-0000-0000-000000000008', '86296200-0000-0000-0000-000000000001', '86296300-0000-0000-0000-000000000001',
   '86296000-0000-0000-0000-00000000000a', '86296400-0000-0000-0000-000000000001', 'rejected', current_date, 18.00, 'USD',
   'K rejected', 'h629i-k-rejected', now() - interval '10 days', now() - interval '10 days',
   null, null, '86296000-0000-0000-0000-00000000000c', now() - interval '9 days', 'duplicado');

alter table public.payments enable trigger payments_capture_submitter_administrator;

create temporary table h629i_before as
select
  (select count(*) from public.payment_receipts) as receipts,
  (select count(*) from public.receivable_ledger_entries) as ledger,
  (select count(*) from public.payment_events) as events,
  (select md5(string_agg(p::text, '|' order by p.id)) from public.payments p
   where p.id in ('86296500-0000-0000-0000-000000000007', '86296500-0000-0000-0000-000000000008')) as finalized;

-- ---------------------------------------------------------------- the migration's initialization
select is(
  public.initialize_pending_payment_submitter_administrator(),
  10,
  'the initialization updates exactly the ten pending legacy payments'
);
select is(
  (select submitted_by_administrator from public.payments where idempotency_key = 'h629i-k'),
  true,
  'no later history: the role at migration time is used (documented fallback)'
);
select is(
  (select submitted_by_administrator from public.payments where idempotency_key = 'h629i-m'),
  true,
  'history wins over the current role: M was an administrator when registering, now accountant'
);
select is(
  (select submitted_by_administrator from public.payments where idempotency_key = 'h629i-p'),
  false,
  'history wins over the current role: P was accountant when registering, now administrator'
);
select is(
  (select submitted_by_administrator from public.payments where idempotency_key = 'h629i-u'),
  false,
  'an author suspended at registration and reactivated later was not an active administrator'
);
select is(
  (select submitted_by_administrator from public.payments where idempotency_key = 'h629i-q'),
  true,
  'an author removed after registering is taken from the role recorded by the removal'
);
select is(
  (select submitted_by_administrator from public.payments where idempotency_key = 'h629i-s'),
  false,
  'a resident author is not an administrator'
);
-- Memberships created by an invitation (Codex re-audit mem_hV4ZPeScF7l9).
select is(
  (select submitted_by_administrator from public.payments where idempotency_key = 'h629i-i'),
  false,
  'a resident invited as administrator after registering was not an administrator, although admin at migration'
);
select is(
  (select submitted_by_administrator from public.payments where idempotency_key = 'h629i-j'),
  false,
  'an author who joined by invitation after registering and was later removed was not an administrator'
);
select is(
  (select submitted_by_administrator from public.payments where idempotency_key = 'h629i-v'),
  false,
  'an author removed before registering and re-invited later was not an administrator'
);
select is(
  (select submitted_by_administrator from public.payments where idempotency_key = 'h629i-w'),
  true,
  'an invitation that changed nothing for an existing administrator is not taken as an incorporation'
);
select is(
  (select count(*) from public.payments
   where id in ('86296500-0000-0000-0000-000000000007', '86296500-0000-0000-0000-000000000008')
     and submitted_by_administrator is null),
  2::bigint,
  'finalized payments (approved, rejected) are not initialized'
);
select is(
  (select md5(string_agg(p::text, '|' order by p.id)) from public.payments p
   where p.id in ('86296500-0000-0000-0000-000000000007', '86296500-0000-0000-0000-000000000008')),
  (select finalized from h629i_before),
  'finalized payments are byte-for-byte unchanged'
);
select is(
  (select count(*) from public.payment_receipts),
  (select receipts from h629i_before),
  'the initialization issues or changes no receipt'
);
select is(
  (select count(*) from public.receivable_ledger_entries),
  (select ledger from h629i_before),
  'the initialization writes no ledger entry'
);
select is(
  (select count(*) from public.payment_events),
  (select events from h629i_before),
  'the initialization adds nothing to the payment trail'
);
select is(
  public.initialize_pending_payment_submitter_administrator(),
  0,
  'running the initialization again is a no-op'
);

select lives_ok(
  $$alter table public.payments add constraint payments_submitted_by_administrator_pending_check check (
      submitted_by_administrator is not null or status in ('approved', 'rejected', 'reversed'))$$,
  'after the initialization every pending payment satisfies the pending check'
);

-- ---------------------------------------------------------------- later role changes
-- K is demoted after the migration. Its legacy payment keeps the captured condition.
update public.condominium_memberships
set role = 'accountant'
where condominium_id = '86296200-0000-0000-0000-000000000001'
  and user_id = '86296000-0000-0000-0000-00000000000a';
update public.payments
set submitted_by_administrator = false
where idempotency_key = 'h629i-k';
select is(
  (select submitted_by_administrator from public.payments where idempotency_key = 'h629i-k'),
  true,
  'the initialized value is write-once: neither a role change nor a direct write alters it'
);

-- Administrators now: P and U (no reviewer, none designated). M and K left the role after
-- registering as administrators, so rule 3 still applies to their legacy payments.
set local role authenticated;
select set_config('request.jwt.claim.sub', '86296000-0000-0000-0000-00000000000c', true);
select is(
  public.payment_approval_requirement('86296200-0000-0000-0000-000000000001', '86296500-0000-0000-0000-000000000002'),
  'designated payment approver required',
  'M legacy payment keeps rule 3 although M is now accountant'
);
select is(
  public.payment_approval_requirement('86296200-0000-0000-0000-000000000001', '86296500-0000-0000-0000-000000000001'),
  'designated payment approver required',
  'K legacy payment keeps rule 3 after K is demoted following the migration'
);
select throws_ok(
  $$select public.approve_payment('86296200-0000-0000-0000-000000000001', '86296500-0000-0000-0000-000000000002', '[]'::jsonb)$$,
  '42501',
  'designated payment approver required',
  'the database guard keeps rule 3 for the legacy payment'
);
select is(
  public.payment_approval_requirement('86296200-0000-0000-0000-000000000001', '86296500-0000-0000-0000-000000000006'),
  null,
  'a resident legacy payment keeps its path: an administrator may approve it'
);
reset role;

-- ---------------------------------------------------------------- fail closed
select throws_ok(
  $$update public.payments set status = 'submitted', submitted_by_administrator = null
     where idempotency_key = 'h629i-k-rejected'$$,
  '23514',
  null,
  'a payment cannot become pending again without the author condition'
);
select throws_ok(
  $$select public.payment_approval_block_reason(
      '86296200-0000-0000-0000-000000000001', '86296000-0000-0000-0000-00000000000a', null,
      '86296000-0000-0000-0000-00000000000c')$$,
  '42501',
  'payment approval context missing',
  'the rule fails closed if the author condition is missing; it never uses the current role'
);
select ok(
  not has_function_privilege('authenticated', 'public.initialize_pending_payment_submitter_administrator()', 'EXECUTE')
  and not has_function_privilege('service_role', 'public.initialize_pending_payment_submitter_administrator()', 'EXECUTE')
  and not has_function_privilege('anon', 'public.initialize_pending_payment_submitter_administrator()', 'EXECUTE'),
  'the initialization cannot be invoked by clients or the Worker'
);
select ok(
  not has_function_privilege('authenticated', 'public.payment_submitter_was_administrator_at(uuid,uuid,timestamptz)', 'EXECUTE')
  and not has_function_privilege('service_role', 'public.payment_submitter_was_administrator_at(uuid,uuid,timestamptz)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.payment_submitter_was_administrator_at(uuid,uuid,timestamptz)', 'EXECUTE'),
  'the history helper is not callable by clients or the Worker'
);

select * from finish();
rollback;
