#!/usr/bin/env bash
# Epic #515 Release C2: emergency rollback rehearsal on the disposable CI database.
#
#   success   C2 migrations applied, no credit application posted: the rollback must succeed and
#             restore the previous functions; then the C2 migrations are re-applied and the schema
#             must be a superset of the rolled-back (C1) schema, so C1 code keeps working on C2.
#   refusal   after credit applications were posted: the rollback must refuse and change nothing.
set -euo pipefail

MODE="${1:?usage: hab515_c2_rollback_rehearsal.sh success|refusal}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
ROLLBACK="${ROOT}/scripts/release/release-c2-rollback.sql"
DB_CONTAINER="$(docker ps --format '{{.ID}} {{.Names}}' | awk '$2 ~ /^supabase_db_/ {print $1; exit}')"
[[ -n "${DB_CONTAINER}" ]] || { echo 'C2 rollback: database container not found' >&2; exit 1; }

psql_exec() {
  docker exec -i "${DB_CONTAINER}" psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d postgres "$@"
}

# Every public function signature with its result type, and every public column with its type.
schema_surface() {
  psql_exec <<'SQL'
select 'fn ' || p.oid::regprocedure::text || ' -> ' || pg_get_function_result(p.oid)
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
union all
select 'col ' || c.relname || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind in ('r', 'v') and a.attnum > 0 and not a.attisdropped;
SQL
}

# The applied-migration catalog, one version per line.
migration_catalog() {
  psql_exec -c "select version from supabase_migrations.schema_migrations order by version;"
}

c2_present() {
  psql_exec -c "select to_regclass('public.credit_applications') is not null;"
}

if [[ "${MODE}" == "success" ]]; then
  [[ "$(psql_exec -c "select count(*) from public.receivable_ledger_entries where credit_application_id is not null;")" == "0" ]] \
    || { echo 'C2 rollback: success rehearsal needs a database without posted applications' >&2; exit 1; }
  # Releases roll back newest first: with Release C3 applied on top, C3 is rolled back before C2,
  # and `supabase migration up --include-all` below re-applies both in order.
  # The complete schema and migration catalog before any rollback: after re-applying, both must
  # be restored exactly, including every release recorded after C2 (C3, Commercial Readiness).
  FULL_BEFORE="$(mktemp)"; CATALOG_BEFORE="$(mktemp)"
  { schema_surface | LC_ALL=C sort; } > "${FULL_BEFORE}"
  migration_catalog > "${CATALOG_BEFORE}"
  if [[ "$(psql_exec -c "select to_regclass('public.person_capability_grants') is not null;")" == "t" ]]; then
    psql_exec < "${ROOT}/scripts/release/release-c3-rollback.sql"
    echo 'C2 rollback: Release C3 rolled back first.'
  fi
  psql_exec < "${ROLLBACK}"
  [[ "$(c2_present)" == "f" ]] || { echo 'C2 rollback: C2 tables still present' >&2; exit 1; }
  if psql_exec -c "select pg_get_functiondef('public.reverse_payment(uuid,uuid,text)'::regprocedure);" | grep -q 'payment_credit_already_applied'; then
    echo 'C2 rollback: reverse_payment was not restored' >&2; exit 1
  fi
  if psql_exec -c "select pg_get_functiondef('public.close_treasury_reconciliation(uuid,uuid)'::regprocedure);" | grep -q 'target_account'; then
    echo 'C2 rollback: close_treasury_reconciliation was not restored' >&2; exit 1
  fi
  C1_SURFACE="$(mktemp)"; C2_SURFACE="$(mktemp)"
  trap 'rm -f "${C1_SURFACE}" "${C2_SURFACE}" "${FULL_BEFORE}" "${CATALOG_BEFORE}"' EXIT
  schema_surface | LC_ALL=C sort > "${C1_SURFACE}"
  echo 'C2 rollback: succeeded and restored the previous functions.'

  # Re-apply exactly the reverted migrations. Releases recorded after C2 (e.g. Commercial
  # Readiness) stay applied, so the reverted versions are older than the last recorded one and the
  # CLI only applies them with --include-all; it still applies nothing that was not reverted.
  (cd "${ROOT}" && supabase migration up --local --include-all)
  [[ "$(c2_present)" == "t" ]] || { echo 'C2 rollback: re-applying C2 failed' >&2; exit 1; }
  schema_surface | LC_ALL=C sort > "${C2_SURFACE}"
  MISSING="$(LC_ALL=C comm -23 "${C1_SURFACE}" "${C2_SURFACE}")"
  if [[ -n "${MISSING}" ]]; then
    echo 'C2 compatibility: these C1 signatures or columns are missing or changed on C2:' >&2
    echo "${MISSING}" >&2
    exit 1
  fi
  echo "C2 compatibility: every C1 function signature and column exists unchanged on C2 ($(wc -l < "${C1_SURFACE}") checked)."
  if ! diff <(migration_catalog) "${CATALOG_BEFORE}" >&2; then
    echo 'C2 rollback: the migration catalog was not restored exactly after re-applying' >&2; exit 1
  fi
  if ! diff <(schema_surface | LC_ALL=C sort) "${FULL_BEFORE}" >&2; then
    echo 'C2 rollback: the schema was not restored exactly after re-applying' >&2; exit 1
  fi
  echo "C2 rollback: schema ($(wc -l < "${FULL_BEFORE}") entries) and migration catalog ($(wc -l < "${CATALOG_BEFORE}") versions) restored exactly."
elif [[ "${MODE}" == "refusal" ]]; then
  POSTED="$(psql_exec -c "select count(*) from public.receivable_ledger_entries where credit_application_id is not null;")"
  [[ "${POSTED}" -gt 0 ]] || { echo 'C2 rollback: refusal rehearsal needs posted applications' >&2; exit 1; }
  if OUTPUT="$(psql_exec < "${ROLLBACK}" 2>&1)"; then
    echo 'C2 rollback: it ran although credit applications were posted' >&2; exit 1
  fi
  grep -q 'C2 rollback refused' <<< "${OUTPUT}" || { echo "C2 rollback: unexpected failure: ${OUTPUT}" >&2; exit 1; }
  [[ "$(c2_present)" == "t" ]] || { echo 'C2 rollback: the refused run changed the schema' >&2; exit 1; }
  [[ "$(psql_exec -c "select count(*) from public.receivable_ledger_entries where credit_application_id is not null;")" == "${POSTED}" ]] \
    || { echo 'C2 rollback: the refused run changed financial history' >&2; exit 1; }
  echo "C2 rollback: refused with ${POSTED} posted application entries; nothing changed."
else
  echo "unknown mode ${MODE}" >&2; exit 1
fi
