#!/usr/bin/env bash
# Epic #515 Release C2: concurrency with two real PostgreSQL sessions (Codex C2 findings 1 and 3).
#
# Each case opens session A, lets it reach a hold point inside its transaction (observed through a
# marker in pg_stat_activity), starts session B, proves that B is blocked on a lock while A holds
# it, then lets A commit and checks the outcome. Runs against the local Supabase database after
# pgTAP, on synthetic data of its own.
set -euo pipefail

DB_CONTAINER="$(docker ps --format '{{.ID}} {{.Names}}' | awk '$2 ~ /^supabase_db_/ {print $1; exit}')"
if [[ -z "${DB_CONTAINER}" ]]; then
  echo 'C2 concurrency: local Supabase database container not found' >&2
  exit 1
fi

psql_exec() {
  docker exec -i "${DB_CONTAINER}" psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d postgres "$@"
}

ORG='51510000-0000-4000-8000-000000000001'
CONDO='51520000-0000-4000-8000-000000000001'
UNIT='51530000-0000-4000-8000-000000000001'
# Two more units of the same condominium for the cross-unit idempotency race (case 2b).
UNIT2='51530000-0000-4000-8000-000000000002'
UNIT3='51530000-0000-4000-8000-000000000003'
METHOD='51540000-0000-4000-8000-000000000001'
CONCEPT='51550000-0000-4000-8000-000000000001'
PERSON='51560000-0000-4000-8000-000000000001'
ADMIN='51500000-0000-4000-8000-000000000001'
ACCOUNTANT='51500000-0000-4000-8000-000000000002'
REVIEWER='51500000-0000-4000-8000-000000000003'
OWNER='51500000-0000-4000-8000-000000000004'

LOG_DIR="$(mktemp -d)"
PIDS=()
cleanup() {
  for pid in "${PIDS[@]:-}"; do
    [[ -n "${pid}" ]] && kill "${pid}" 2>/dev/null || true
  done
  rm -rf "${LOG_DIR}"
}
trap cleanup EXIT

fail() {
  echo "C2 concurrency FAILED: $*" >&2
  for file in "${LOG_DIR}"/*.log; do
    [[ -f "${file}" ]] && { echo "--- ${file##*/}" >&2; cat "${file}" >&2; }
  done
  exit 1
}

claims() {
  printf "select set_config('request.jwt.claims', json_build_object('sub','%s','role','authenticated')::text, true);" "$1"
}

# Runs SQL as a user in one transaction, in the foreground.
as_user() {
  local user="$1" sql="$2"
  psql_exec <<SQL
begin;
set local role authenticated;
$(claims "${user}")
${sql}
commit;
SQL
}

# Starts a session in the background: work, then an optional hold before commit.
start_session() {
  local name="$1" user="$2" sql="$3" hold="${4:-0}"
  (
    psql_exec <<SQL
begin;
set local role authenticated;
$(claims "${user}")
${sql}
select pg_sleep(${hold}) /* c2_hold_${name} */;
commit;
SQL
  ) >"${LOG_DIR}/${name}.log" 2>&1 &
  PIDS+=("$!")
  eval "PID_${name}=$!"
}

wait_for_hold() {
  local name="$1"
  for _ in $(seq 1 150); do
    local active
    active="$(psql_exec -c "select count(*) from pg_stat_activity where pid <> pg_backend_pid() and state = 'active' and query like '%c2_hold_${name} */%';")"
    [[ "${active}" -gt 0 ]] && return 0
    sleep 0.1
  done
  fail "session ${name} never reached its hold point"
}

# B must be waiting on a lock held by A, which proves the operations are serialized.
wait_for_lock_wait() {
  local marker="$1"
  for _ in $(seq 1 150); do
    local waiting
    waiting="$(psql_exec -c "select count(*) from pg_stat_activity where pid <> pg_backend_pid() and wait_event_type = 'Lock' and query like '%${marker}%';")"
    [[ "${waiting}" -gt 0 ]] && return 0
    sleep 0.1
  done
  fail "session ${marker} did not wait on the lock held by the first session"
}

finish() {
  local name="$1" pid_var="PID_$1"
  wait "${!pid_var}" || true
}

# ------------------------------------------------------------------------------- synthetic tenant
psql_exec <<SQL
insert into auth.users(id, email) values
  ('${ADMIN}', 'c2-admin@example.com'),
  ('${ACCOUNTANT}', 'c2-accountant@example.com'),
  ('${REVIEWER}', 'c2-reviewer@example.com'),
  ('${OWNER}', 'c2-owner@example.com');
insert into public.organizations(id, name, created_by) values ('${ORG}', 'C2 Concurrency Org', '${ADMIN}');
insert into public.condominiums(id, organization_id, name, created_by)
  values ('${CONDO}', '${ORG}', 'C2 Concurrency Condo', '${ADMIN}');
-- A valid tenant: its organization has an owner, like every real one (and like HAB-322's fixture).
-- The data is left in place on purpose: the C2 rollback refusal step needs the posted
-- applications, and the pre-launch reset rehearsal then deletes this tenant through the product's
-- own deletion path (request_condominium_deletion as this owner), which proves the purge covers C2.
insert into public.organization_memberships(organization_id, user_id, role)
  values ('${ORG}', '${ADMIN}', 'organization_owner');
insert into public.condominium_memberships(condominium_id, user_id, role) values
  ('${CONDO}', '${ADMIN}', 'condominium_admin'),
  ('${CONDO}', '${ACCOUNTANT}', 'accountant'),
  ('${CONDO}', '${REVIEWER}', 'payment_reviewer'),
  ('${CONDO}', '${OWNER}', 'owner');
insert into public.units(id, condominium_id, code, type, created_by) values
  ('${UNIT}', '${CONDO}', 'C2-1', 'apartment', '${ADMIN}'),
  ('${UNIT2}', '${CONDO}', 'C2-2', 'apartment', '${ADMIN}'),
  ('${UNIT3}', '${CONDO}', 'C2-3', 'apartment', '${ADMIN}');
insert into public.people(id, condominium_id, auth_user_id, first_name, last_name, created_by)
  values ('${PERSON}', '${CONDO}', '${OWNER}', 'Owner', 'C2', '${ADMIN}');
insert into public.unit_owners(unit_id, person_id, starts_at, ends_at, created_by) values
  ('${UNIT}', '${PERSON}', current_date, null, '${ADMIN}'),
  ('${UNIT2}', '${PERSON}', current_date, null, '${ADMIN}'),
  ('${UNIT3}', '${PERSON}', current_date, null, '${ADMIN}');
insert into public.condominium_payment_methods(
  id, condominium_id, method_type, display_name, currency_code, requires_reference, requires_proof, is_active, created_by
) values ('${METHOD}', '${CONDO}', 'cash', 'Cash USD', 'USD', false, false, true, '${ADMIN}');
insert into public.charge_concepts(id, condominium_id, code, name, category, created_by)
  values ('${CONCEPT}', '${CONDO}', 'C2CC', 'C2 concurrency', 'regular_dues', '${ADMIN}');
SQL

as_user "${ADMIN}" "
select public.create_receivable_item('${CONDO}','${UNIT}','${CONCEPT}','C2C charge 1',20.00,'USD',current_date-30,current_date-20);
select public.create_receivable_item('${CONDO}','${UNIT}','${CONCEPT}','C2C charge 2',20.00,'USD',current_date,current_date+10);
select public.create_receivable_item('${CONDO}','${UNIT2}','${CONCEPT}','C2C unit 2 charge',10.00,'USD',current_date,current_date+10);
select public.create_receivable_item('${CONDO}','${UNIT3}','${CONCEPT}','C2C unit 3 charge',10.00,'USD',current_date,current_date+10);" >/dev/null
as_user "${OWNER}" "
select public.create_payment_draft('${CONDO}','${UNIT}','${METHOD}',null,current_date,30.00,'USD','Owner C2',null,null,'c2c-pay-30');
select public.submit_payment('${CONDO}',(select id from public.payments where idempotency_key='c2c-pay-30'));
select public.create_payment_draft('${CONDO}','${UNIT2}','${METHOD}',null,current_date,10.00,'USD','Owner C2',null,null,'c2c-pay-u2-10');
select public.submit_payment('${CONDO}',(select id from public.payments where idempotency_key='c2c-pay-u2-10'));
select public.create_payment_draft('${CONDO}','${UNIT3}','${METHOD}',null,current_date,10.00,'USD','Owner C2',null,null,'c2c-pay-u3-10');
select public.submit_payment('${CONDO}',(select id from public.payments where idempotency_key='c2c-pay-u3-10'));" >/dev/null
as_user "${ACCOUNTANT}" "
select public.approve_payment('${CONDO}',(select id from public.payments where idempotency_key='c2c-pay-30'),'[]'::jsonb);
select public.approve_payment('${CONDO}',(select id from public.payments where idempotency_key='c2c-pay-u2-10'),'[]'::jsonb);
select public.approve_payment('${CONDO}',(select id from public.payments where idempotency_key='c2c-pay-u3-10'),'[]'::jsonb);" >/dev/null

[[ "$(psql_exec -c "select count(*) from public.condominiums c join public.organization_memberships om on om.organization_id = c.organization_id where c.id = '${CONDO}' and om.role = 'organization_owner';")" == "1" ]] \
  || fail 'the synthetic tenant must have exactly one organization owner'

ITEM1="$(psql_exec -c "select id from public.receivable_items where description='C2C charge 1';")"
ITEM2="$(psql_exec -c "select id from public.receivable_items where description='C2C charge 2';")"
ITEM_U2="$(psql_exec -c "select id from public.receivable_items where description='C2C unit 2 charge';")"
ITEM_U3="$(psql_exec -c "select id from public.receivable_items where description='C2C unit 3 charge';")"
POOL="$(psql_exec -c "select public.unit_available_credit('${UNIT}','USD');")"
[[ "${POOL}" == "30.00" ]] || fail "expected 30.00 of credit, found ${POOL}"
# proposal ITEM AMOUNT KEY [UNIT]
proposal() {
  printf "select public.propose_credit_application('%s','%s','USD',jsonb_build_array(jsonb_build_object('receivable_item_id','%s','receivable_amount','%s')),'%s')" \
    "${CONDO}" "${4:-${UNIT}}" "$1" "$2" "$3"
}
for unit in "${UNIT2}" "${UNIT3}"; do
  [[ "$(psql_exec -c "select public.unit_available_credit('${unit}','USD');")" == "10.00" ]] \
    || fail "expected 10.00 of credit on unit ${unit}"
done

# ----------------------------------------- 1. two proposals cannot commit the same credit twice
start_session a1 "${ACCOUNTANT}" "$(proposal "${ITEM1}" 20.00 c2c-key-a);" 6
wait_for_hold a1
start_session b1 "${ACCOUNTANT}" "$(proposal "${ITEM2}" 20.00 c2c-key-b) /* c2_probe_b1 */;"
wait_for_lock_wait c2_probe_b1
finish a1; finish b1
grep -q 'ERROR' "${LOG_DIR}/a1.log" && fail 'first proposal should have succeeded'
grep -q 'credit exceeds available balance' "${LOG_DIR}/b1.log" || fail 'second proposal should be refused after the first commits'
[[ "$(psql_exec -c "select count(*) from public.credit_application_proposals where condominium_id='${CONDO}';")" == "1" ]] \
  || fail 'exactly one proposal must exist after case 1'
echo 'case 1 ok: concurrent proposals serialized; 20 + 20 > 30 refused'

# --------------------------------- 2. the same idempotency key from two sessions: one proposal
start_session a2 "${ACCOUNTANT}" "$(proposal "${ITEM2}" 5.00 c2c-key-same);" 6
wait_for_hold a2
start_session b2 "${ACCOUNTANT}" "$(proposal "${ITEM2}" 5.00 c2c-key-same) /* c2_probe_b2 */;"
wait_for_lock_wait c2_probe_b2
finish a2; finish b2
grep -q 'ERROR' "${LOG_DIR}/a2.log" && fail 'first keyed proposal should have succeeded'
grep -q '"idempotent": true' "${LOG_DIR}/b2.log" || fail 'the repeated key must return the existing proposal'
SAME_ID="$(psql_exec -c "select id from public.credit_application_proposals where idempotency_key='c2c-key-same';")"
grep -q "${SAME_ID}" "${LOG_DIR}/b2.log" || fail 'the repeated key returned another proposal id'
if as_user "${ACCOUNTANT}" "$(proposal "${ITEM2}" 6.00 c2c-key-same);" >"${LOG_DIR}/c2.log" 2>&1; then
  fail 'a different request under the same key must be refused'
fi
grep -q 'idempotency key reused with different request' "${LOG_DIR}/c2.log" || fail 'wrong refusal for a reused key'
[[ "$(psql_exec -c "select count(*) from public.credit_application_proposals where idempotency_key='c2c-key-same';")" == "1" ]] \
  || fail 'the key must map to exactly one proposal'
echo 'case 2 ok: one proposal per key; same request returned, different request refused'

# ------------- 2b. the same key from two sessions on two different units of the same condominium
# The unit locks do not serialize these two (different rows): the unique (condominium, key) index
# does. B must wait on A's uncommitted proposal, then be refused as a different request.
start_session a2b "${ACCOUNTANT}" "$(proposal "${ITEM_U2}" 10.00 c2c-key-cross "${UNIT2}");" 6
wait_for_hold a2b
start_session b2b "${ACCOUNTANT}" "$(proposal "${ITEM_U3}" 10.00 c2c-key-cross "${UNIT3}") /* c2_probe_b2b */;"
wait_for_lock_wait c2_probe_b2b
finish a2b; finish b2b
grep -q 'ERROR' "${LOG_DIR}/a2b.log" && fail 'the first cross-unit proposal should have succeeded'
grep -q 'idempotency key reused with different request' "${LOG_DIR}/b2b.log" \
  || fail 'the same key on another unit must be refused as a different request'
[[ "$(psql_exec -c "select count(*) || ':' || min(unit_id::text) from public.credit_application_proposals where condominium_id='${CONDO}' and idempotency_key='c2c-key-cross';")" == "1:${UNIT2}" ]] \
  || fail 'the key must map to exactly one proposal, on the first unit'
[[ "$(psql_exec -c "select count(*) from public.credit_applications where unit_id='${UNIT3}';")" == "0" ]] \
  || fail 'the refused request must leave nothing on the second unit'
[[ "$(psql_exec -c "select count(*) from public.credit_application_proposals where unit_id='${UNIT3}';")" == "0" ]] \
  || fail 'the refused request must not create a proposal on the second unit'
# The refusal is the key alone: the same request under its own key is accepted.
as_user "${ACCOUNTANT}" "$(proposal "${ITEM_U3}" 10.00 c2c-key-cross-u3 "${UNIT3}");" >"${LOG_DIR}/d2b.log" 2>&1 \
  || fail 'the second unit request under its own key should be accepted'
echo 'case 2b ok: same key on two units at once; one proposal, the incompatible request refused'

# ------------------------------- 3. approving twice at once consumes the credit only once
PROPOSAL_A="$(psql_exec -c "select id from public.credit_application_proposals where idempotency_key='c2c-key-a';")"
start_session a3 "${REVIEWER}" "select public.approve_credit_application('${CONDO}','${PROPOSAL_A}');" 6
wait_for_hold a3
start_session b3 "${REVIEWER}" "select public.approve_credit_application('${CONDO}','${PROPOSAL_A}') /* c2_probe_b3 */;"
wait_for_lock_wait c2_probe_b3
finish a3; finish b3
grep -q 'ERROR' "${LOG_DIR}/a3.log" && fail 'first approval should have succeeded'
grep -q '"idempotent": true' "${LOG_DIR}/b3.log" || fail 'the concurrent approval must be a no-op'
[[ "$(psql_exec -c "select count(*) from public.receivable_ledger_entries where source_id='${PROPOSAL_A}' and entry_type='credit_application';")" == "2" ]] \
  || fail 'the credit must be posted exactly once (two legs)'
[[ "$(psql_exec -c "select public.unit_available_credit('${UNIT}','USD');")" == "10.00" ]] || fail 'credit must be 30 - 20'
echo 'case 3 ok: concurrent approvals post once'

# ------------------ 4. a payment cannot be reversed while its credit is being applied
PROPOSAL_SAME="${SAME_ID}"
PAYMENT="$(psql_exec -c "select id from public.payments where idempotency_key='c2c-pay-30';")"
start_session a4 "${REVIEWER}" "select public.approve_credit_application('${CONDO}','${PROPOSAL_SAME}');" 6
wait_for_hold a4
start_session b4 "${ADMIN}" "select public.reverse_payment('${CONDO}','${PAYMENT}','prueba de concurrencia') /* c2_probe_b4 */;"
wait_for_lock_wait c2_probe_b4
finish a4; finish b4
grep -q 'ERROR' "${LOG_DIR}/a4.log" && fail 'the approval should have succeeded'
grep -q 'payment_credit_already_applied' "${LOG_DIR}/b4.log" || fail 'the reversal must be refused once the credit is applied'
[[ "$(psql_exec -c "select status from public.payments where id='${PAYMENT}';")" == "approved" ]] || fail 'the payment must remain approved'
[[ "$(psql_exec -c "select public.unit_available_credit('${UNIT}','USD');")" == "5.00" ]] || fail 'credit must be 30 - 20 - 5'
echo 'case 4 ok: payment reversal refused after the concurrent application'

# ------------------------------------------------------------------ 5. treasury, both orders
ACCOUNT="$(as_user "${ADMIN}" "select (public.create_treasury_account('${CONDO}','Banco C2C','bank','USD','Banco',null,null)).id;" | tail -n1)"
as_user "${ADMIN}" "
select public.create_treasury_reconciliation('${CONDO}','${ACCOUNT}',current_date-20,current_date-10,0,50);
select public.create_treasury_reconciliation('${CONDO}','${ACCOUNT}',current_date-9,current_date-5,50,50);" >/dev/null
REC1="$(psql_exec -c "select id from public.treasury_reconciliations where account_id='${ACCOUNT}' and period_end=current_date-10;")"
REC2="$(psql_exec -c "select id from public.treasury_reconciliations where account_id='${ACCOUNT}' and period_end=current_date-5;")"
movement() {
  printf "select public.record_treasury_movement('%s','%s','credit','deposit',%s,current_date-%s,'%s',null,'manual',null,'%s')" \
    "${CONDO}" "${ACCOUNT}" "$1" "$2" "$3" "$4"
}

# 5a. The movement commits first: the close waits and includes it.
start_session a5 "${ADMIN}" "$(movement 50.00 15 'Deposito en periodo' c2c-mov-1);" 6
wait_for_hold a5
start_session b5 "${ADMIN}" "select public.close_treasury_reconciliation('${CONDO}','${REC1}') /* c2_probe_b5 */;"
wait_for_lock_wait c2_probe_b5
finish a5; finish b5
grep -q 'ERROR' "${LOG_DIR}/a5.log" && fail 'the earlier movement should have been recorded'
grep -q 'ERROR' "${LOG_DIR}/b5.log" && fail 'the close should have succeeded'
[[ "$(psql_exec -c "select status || ':' || book_closing_balance from public.treasury_reconciliations where id='${REC1}';")" == "closed:50.00" ]] \
  || fail 'the close must include the movement committed before it'
echo 'case 5a ok: movement before the close is included'

# 5b. The close commits first: a movement dated inside the closed period is refused.
start_session a6 "${ADMIN}" "select public.close_treasury_reconciliation('${CONDO}','${REC2}');" 6
wait_for_hold a6
start_session b6 "${ADMIN}" "$(movement 7.00 7 'Deposito tardio' c2c-mov-2) /* c2_probe_b6 */;"
wait_for_lock_wait c2_probe_b6
finish a6; finish b6
grep -q 'ERROR' "${LOG_DIR}/a6.log" && fail 'the second close should have succeeded'
grep -q 'treasury period is closed' "${LOG_DIR}/b6.log" || fail 'a movement after the close, dated in the period, must be refused'
[[ "$(psql_exec -c "select count(*) from public.treasury_movements where account_id='${ACCOUNT}' and idempotency_key='c2c-mov-2';")" == "0" ]] \
  || fail 'the refused movement must not exist'
echo 'case 5b ok: movement after the close, dated in the closed period, refused'

if grep -l 'deadlock detected' "${LOG_DIR}"/*.log >/dev/null 2>&1; then
  fail 'a deadlock was detected'
fi
echo 'C2 concurrency: all cases passed with two real sessions and no deadlock.'
