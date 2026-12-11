#!/usr/bin/env bash
# Commercial Readiness: concurrent Stripe Connect retries with two real PostgreSQL sessions (Codex
# NO-GO on 09116695, F4). Stripe can deliver the same event twice at once. Session A applies it and
# holds its transaction open; session B delivers the same event and must wait on A's lock, then see
# what A recorded: no second confirmation, submission, event, alert or balance.
#
# Runs after pgTAP against the local Supabase database (PG* variables, defaults for the CI stack),
# on synthetic data of its own. No provider is called.
set -euo pipefail

export PGHOST="${PGHOST:-127.0.0.1}" PGPORT="${PGPORT:-54322}" PGUSER="${PGUSER:-postgres}"
export PGPASSWORD="${PGPASSWORD:-postgres}" PGDATABASE="${PGDATABASE:-postgres}"

psql_exec() { psql -X -qAt -v ON_ERROR_STOP=1 "$@"; }

ADMIN='ca000000-0000-4000-8000-000000000001'
OWNER='ca000000-0000-4000-8000-000000000004'
ORG='ca100000-0000-4000-8000-000000000001'
CONDO='ca200000-0000-4000-8000-000000000001'
UNIT='ca300000-0000-4000-8000-000000000001'
PERSON='ca400000-0000-4000-8000-000000000004'
CONCEPT='ca600000-0000-4000-8000-000000000001'
ACCOUNT='acct_rec_concurrency'
EVENT='evt_rec_concurrency'

LOG_DIR="$(mktemp -d)"
PIDS=()
cleanup() {
  for pid in "${PIDS[@]:-}"; do [[ -n "${pid}" ]] && kill "${pid}" 2>/dev/null || true; done
  rm -rf "${LOG_DIR}"
}
trap cleanup EXIT

fail() {
  echo "CR reconciliation concurrency FAILED: $*" >&2
  for file in "${LOG_DIR}"/*.log; do [[ -f "${file}" ]] && { echo "--- ${file##*/}" >&2; cat "${file}" >&2; }; done
  exit 1
}
ok() { echo "ok - $*"; }

# One service-role call in its own transaction, in the background, holding before commit.
start_session() {
  local name="$1" sql="$2" hold="${3:-0}"
  (
    psql_exec <<SQL
begin;
set local role service_role;
select 'outcome=' || (${sql}) /* crr_call_${name} */;
select pg_sleep(${hold}) /* crr_hold_${name} */;
commit;
SQL
  ) >"${LOG_DIR}/${name}.log" 2>&1 &
  PIDS+=("$!")
  eval "PID_${name}=$!"
}

wait_for() {
  local what="$1" condition="$2"
  for _ in $(seq 1 150); do
    [[ "$(psql_exec -c "select count(*) from pg_stat_activity where pid <> pg_backend_pid() and ${condition};")" -gt 0 ]] && return 0
    sleep 0.1
  done
  fail "${what}"
}

# Waits in this shell (a command substitution could not wait for its parent's job).
finish() {
  local name="$1" pid_var="PID_$1"
  wait "${!pid_var}" || fail "session ${name} failed"
}
outcome_of() { sed -n 's/^outcome=//p' "${LOG_DIR}/$1.log"; }

scalar() { psql_exec -c "$1"; }

# ------------------------------------------------------------------------------- synthetic tenant
psql_exec <<SQL >/dev/null
begin;
insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at) values
  ('${ADMIN}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'crr-admin@example.com', 'x', now(), now()),
  ('${OWNER}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'crr-owner@example.com', 'x', now(), now());
insert into public.organizations(id, name, created_by) values ('${ORG}', 'CRR Concurrency Org', '${ADMIN}');
insert into public.condominiums(id, organization_id, name, created_by) values ('${CONDO}', '${ORG}', 'CRR Concurrency Condo', '${ADMIN}');
insert into public.condominium_memberships(condominium_id, user_id, role) values
  ('${CONDO}', '${ADMIN}', 'condominium_admin'), ('${CONDO}', '${OWNER}', 'owner');
insert into public.units(id, condominium_id, code, type, created_by) values ('${UNIT}', '${CONDO}', 'C-1', 'apartment', '${ADMIN}');
insert into public.people(id, condominium_id, auth_user_id, first_name, last_name, created_by)
  values ('${PERSON}', '${CONDO}', '${OWNER}', 'Owner', 'C', '${ADMIN}');
insert into public.unit_owners(unit_id, person_id, starts_at, ends_at, created_by)
  values ('${UNIT}', '${PERSON}', current_date, null, '${ADMIN}');
insert into public.charge_concepts(id, condominium_id, code, name, category, created_by)
  values ('${CONCEPT}', '${CONDO}', 'CRC', 'Cuota', 'regular_dues', '${ADMIN}');

set local role authenticated;
select set_config('request.jwt.claim.sub', '${ADMIN}', true);
select public.begin_provider_connection('${CONDO}', 'stripe_connect', 'sandbox');
set local role service_role;
select public.service_attach_provider_account(
  (select id from public.condominium_collection_provider_connections where condominium_id = '${CONDO}'), '${ACCOUNT}');
select public.service_sync_provider_account('stripe_connect', 'sandbox', '${ACCOUNT}', false, 'US', 'usd', array['usd'],
  true, true, true, '{"card_payments":"active","transfers":"active"}', '[]', null);
set local role authenticated;
select set_config('request.jwt.claim.sub', '${ADMIN}', true);
select public.save_processing_fee_policy(
  (select id from public.condominium_collection_provider_connections where condominium_id = '${CONDO}'),
  'USD', 'resident_pays', 100, 290, 0.30, true,
  'Recargo permitido para esta cuenta, país y método según el contrato del proveedor.');
select public.activate_provider_payment_method(
  (select id from public.condominium_collection_provider_connections where condominium_id = '${CONDO}'), 'USD', 'Tarjeta (Stripe)');
select public.create_receivable_item('${CONDO}', '${UNIT}', '${CONCEPT}', 'Cuota CRC', 50.00, 'USD', current_date, current_date + 10);
-- Resolved as the database owner: the resident cannot read the provider connection.
reset role;
create temporary table crc_method on commit drop as
  select m.id from public.condominium_payment_methods m join public.condominium_collection_provider_connections c
    on c.id = m.provider_connection_id where c.condominium_id = '${CONDO}';
grant select on crc_method to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub', '${OWNER}', true);
select public.create_payment_draft('${CONDO}', '${UNIT}', (select id from crc_method),
  null, current_date, 50.00, 'USD', 'Owner C', null, null, 'crr-concurrency-pay');
select public.prepare_provider_charge(
  (select id from public.payments where idempotency_key = 'crr-concurrency-pay'), 'crr-concurrency-charge');
set local role service_role;
select public.service_record_provider_checkout(
  (select id from public.provider_payment_charges where idempotency_key = 'crr-concurrency-charge'), 'cs_rec_conc', 'pi_rec_conc');
commit;
SQL

CHARGE="$(scalar "select id from public.provider_payment_charges where idempotency_key = 'crr-concurrency-charge';")"
PAYMENT="$(scalar "select id from public.payments where idempotency_key = 'crr-concurrency-pay';")"
[[ -n "${CHARGE}" && -n "${PAYMENT}" ]] || fail 'synthetic charge not created'

CONFIRM="public.service_apply_provider_event('stripe_connect', 'sandbox', false, '${EVENT}', 'payment.succeeded', '${ACCOUNT}', now(), repeat('c', 64),
  jsonb_build_object('charge_id', '${CHARGE}', 'payment_intent_id', 'pi_rec_conc', 'amount', 51.80, 'currency', 'usd'))"
BALANCE="public.service_apply_provider_event('stripe_connect', 'sandbox', false, '${EVENT}:balance', 'charge.balance', '${ACCOUNT}', now(), repeat('c', 64),
  jsonb_build_object('currency', 'USD', 'amount', '51.80', 'payment_intent_id', 'pi_rec_conc', 'balance_transaction_id', 'txn_rec_conc', 'fee', '2.10', 'net', '49.70'))"

# ------------------------------------------------- case 1: the same confirmation delivered twice
start_session A1 "${CONFIRM}" 3
wait_for 'session A1 never reached its hold point' "state = 'active' and query like '%crr_hold_A1 */%'"
start_session B1 "${CONFIRM}" 0
wait_for 'session B1 did not wait on the lock held by A1' "wait_event_type = 'Lock' and query like '%crr_call_B1 */%'"
ok 'a concurrent delivery of the same confirmation waits for the first one'
finish A1; finish B1
A1="$(outcome_of A1)"; B1="$(outcome_of B1)"
[[ "${A1}" == 'processed' ]] || fail "first delivery: ${A1}"
[[ "${B1}" == 'reconciliation_pending' ]] || fail "second delivery: expected reconciliation_pending, got ${B1}"
ok 'the first delivery confirms the charge; the concurrent one only resumes the pending reconciliation'

# ------------------------------------------------- case 2: both retries record the balance at once
start_session A2 "${BALANCE}" 3
wait_for 'session A2 never reached its hold point' "state = 'active' and query like '%crr_hold_A2 */%'"
start_session B2 "${BALANCE}" 0
wait_for 'session B2 did not wait on the lock held by A2' "wait_event_type = 'Lock' and query like '%crr_call_B2 */%'"
ok 'a concurrent balance for the same event waits for the first one'
finish A2; finish B2
A2="$(outcome_of A2)"; B2="$(outcome_of B2)"
[[ "${A2}" == 'processed' && "${B2}" == 'duplicate' ]] || fail "balance: ${A2} / ${B2}"
ok 'the balance is recorded once; the concurrent retry sees it as a duplicate'

# ------------------------------------------------------------------------ no financial duplication
[[ "$(scalar "select count(*) from public.payment_provider_events where provider_event_id in ('${EVENT}', '${EVENT}:balance');")" == 2 ]] \
  || fail 'events recorded more than once'
[[ "$(scalar "select status from public.payments where id = '${PAYMENT}';")" == 'submitted' ]] || fail 'payment not in review'
[[ "$(scalar "select count(*) from public.payments where idempotency_key = 'crr-concurrency-pay';")" == 1 ]] || fail 'payment duplicated'
[[ "$(scalar "select count(*) from public.receivable_ledger_entries where payment_id = '${PAYMENT}';")" == 0 ]] \
  || fail 'ledger touched before approval'
[[ "$(scalar "select count(*) from public.payment_provider_alerts where charge_id = '${CHARGE}' and kind = 'reconciliation_difference';")" == 1 ]] \
  || fail 'difference alerted more than once'
[[ "$(scalar "select provider_balance_transaction_id || '|' || actual_provider_fee || '|' || net_amount from public.provider_payment_charges where id = '${CHARGE}';")" == 'txn_rec_conc|2.10|49.70' ]] \
  || fail 'reconciliation values not recorded'
ok 'one confirmation, one balance, one alert, payment in review, nothing in the ledger'

# A later resend, now that everything is recorded, is a plain duplicate.
[[ "$(psql_exec -c "set role service_role; select ${CONFIRM};" | tail -n 1)" == 'duplicate' ]] || fail 'resend after completion'
ok 'a resend after the reconciliation is complete is a duplicate'
echo 'CR reconciliation concurrency: all cases passed'
