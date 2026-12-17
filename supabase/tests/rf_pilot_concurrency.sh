#!/usr/bin/env bash
# Release F (Codex NO-GO on 465128c9, point 3): the free pilot activation and decisions under
# concurrent requests, with two real PostgreSQL sessions.
#
#   1. Two activations of the same pilot at once. Session A starts it and holds its transaction
#      open; session B must wait on the invitation lock and then get the pilot A started
#      (already_started), writing nothing: one pilot, one gift, one subscription, one audit record.
#   2. Two conversions of the same pilot at once, built on the same view of it. A converts and
#      holds; B waits and is refused (already decided). One conversion, one audit record.
#
# Runs after pgTAP against the local Supabase database (PG* variables, defaults for the CI stack),
# on synthetic data of its own. No provider is called.
set -euo pipefail

export PGHOST="${PGHOST:-127.0.0.1}" PGPORT="${PGPORT:-54322}" PGUSER="${PGUSER:-postgres}"
export PGPASSWORD="${PGPASSWORD:-postgres}" PGDATABASE="${PGDATABASE:-postgres}"

psql_exec() { psql -X -qAt -v ON_ERROR_STOP=1 "$@"; }

ADMIN='f2000000-0000-4000-8000-000000000001'
CUSTOMER='f2000000-0000-4000-8000-000000000002'
EMAIL='rf-concurrency@example.com'

LOG_DIR="$(mktemp -d)"
PIDS=()
cleanup() {
  for pid in "${PIDS[@]:-}"; do [[ -n "${pid}" ]] && kill "${pid}" 2>/dev/null || true; done
  rm -rf "${LOG_DIR}"
}
trap cleanup EXIT

fail() {
  echo "RF pilot concurrency FAILED: $*" >&2
  for file in "${LOG_DIR}"/*.log; do [[ -f "${file}" ]] && { echo "--- ${file##*/}" >&2; cat "${file}" >&2; }; done
  exit 1
}
ok() { echo "ok - $*"; }
scalar() { psql_exec -c "$1"; }

# One platform-admin call in its own transaction, in the background, holding before commit. A
# refused call is reported as outcome=error:<message> so the script can assert it. The rf_call_
# marker sits inside the DO block, the statement that runs the RPC: pg_stat_activity shows that
# statement while the session waits on a lock (a marker on a later statement is never visible).
start_session() {
  local name="$1" sql="$2" hold="${3:-0}"
  (
    psql_exec <<SQL
begin;
set local role authenticated;
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claim.sub', '${ADMIN}', true);
do \$\$ /* rf_call_${name} */
declare result text;
begin
  begin
    result := (${sql})::text;
  exception when others then
    result := 'error:' || sqlerrm;
  end;
  perform set_config('rf.outcome', result, true);
end
\$\$;
select 'outcome=' || current_setting('rf.outcome') /* rf_outcome_${name} */;
select pg_sleep(${hold}) /* rf_hold_${name} */;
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
finish() {
  local name="$1" pid_var="PID_$1"
  wait "${!pid_var}" || fail "session ${name} failed"
}
outcome_of() { sed -n 's/^outcome=//p' "${LOG_DIR}/$1.log"; }

# ------------------------------------------------------------------------------- synthetic tenant
psql_exec <<SQL >/dev/null
begin;
insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at) values
  ('${ADMIN}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'rf-operator@example.com', 'x', now(), now()),
  ('${CUSTOMER}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', '${EMAIL}', 'x', now(), now());
insert into public.platform_admins(user_id) values ('${ADMIN}');
set local role authenticated;
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claim.sub', '${ADMIN}', true);
select set_config('rf.token', issued->>'token', true)
  from (select public.create_customer_invitation_v3('${EMAIL}', 'esencial', 'monthly', 'RF-CONC', null, null, 'free_pilot', 4) issued) i;
select set_config('request.jwt.claim.sub', '${CUSTOMER}', true);
select public.accept_customer_invitation_v2(current_setting('rf.token'));
select public.create_admin_workspace_v2(
  organization_name => 'RF Concurrency Org', organization_type => 'independent',
  condominium_name => 'RF Concurrency Condo', country_code => 'VE', address_line1 => 'Av Concurrencia',
  city => 'Caracas', timezone => 'America/Caracas', primary_currency_code => 'USD',
  property_topology => 'house_community'::public.condominium_property_topology, declared_unit_count => 9);
commit;
SQL
CONDO="$(scalar "select onboarding_condominium_id from public.customer_invitations where email = '${EMAIL}'")"
[[ -n "${CONDO}" ]] || fail 'the synthetic customer did not complete its onboarding'
ok "synthetic pilot customer onboarded (${CONDO})"

# ------------------------------------------------------------------------------- 1. activation
start_session a "public.platform_start_free_pilot('${CONDO}', 4, null, 'Sesión A')" 3
wait_for 'session A did not reach its hold' "query like '%rf_hold_a%'"
start_session b "public.platform_start_free_pilot('${CONDO}', 4, null, 'Sesión B')" 0
wait_for 'session B did not wait on the invitation lock' "query like '%rf_call_b%' and wait_event_type = 'Lock'"
ok 'session B waits for session A on the invitation lock'
finish a
finish b
[[ "$(outcome_of a)" == *'"already_started": false'* ]] || fail "session A did not start the pilot: $(outcome_of a)"
[[ "$(outcome_of b)" == *'"already_started": true'* ]] || fail "session B did not return the started pilot: $(outcome_of b)"
ok 'session A started the pilot; session B got the same pilot (idempotent)'

COUNTS="$(scalar "select (select count(*) from public.subscription_pilots where condominium_id = '${CONDO}')
  || ':' || (select count(*) from public.subscriptions where condominium_id = '${CONDO}')
  || ':' || (select count(*) from public.subscription_adjustments a join public.subscriptions s on s.id = a.subscription_id
             where s.condominium_id = '${CONDO}')
  || ':' || (select count(*) from public.platform_admin_audit_events
             where action = 'subscriptions.free_pilot_started' and target_id = '${CONDO}')")"
[[ "${COUNTS}" == '1:1:1:1' ]] || fail "duplicate writes after concurrent activation (pilot:subscription:gift:audit = ${COUNTS})"
ok 'one pilot, one subscription, one gift and one audit record'

# ------------------------------------------------------------------------------- 2. conversion
ENDS_ON="$(scalar "select ends_on from public.subscription_pilots where condominium_id = '${CONDO}'")"
CONVERT="public.platform_convert_free_pilot('${CONDO}', '${ENDS_ON}'::date, '${ENDS_ON}'::date, now(), 'Correo de aceptación', 'Pasa a pago')"
start_session c "${CONVERT}" 3
wait_for 'session C did not reach its hold' "query like '%rf_hold_c%'"
start_session d "${CONVERT}" 0
wait_for 'session D did not wait on the pilot lock' "query like '%rf_call_d%' and wait_event_type = 'Lock'"
ok 'session D waits for session C on the pilot lock'
finish c
finish d
[[ "$(outcome_of c)" == *'"pilot_status": "converted"'* ]] || fail "session C did not convert: $(outcome_of c)"
[[ "$(outcome_of d)" == 'error:the free pilot was already converted or closed' ]] \
  || fail "session D was not refused: $(outcome_of d)"
ok 'session C converted the pilot; session D was refused'
CONVERSIONS="$(scalar "select count(*) from public.platform_admin_audit_events
  where action = 'subscriptions.free_pilot_converted' and target_id = '${CONDO}'")"
[[ "${CONVERSIONS}" == '1' ]] || fail "conversion audited ${CONVERSIONS} times"
ok 'one conversion and one audit record'
echo 'RF pilot concurrency: all cases passed'
