#!/usr/bin/env bash
# Epic #515 Release C3: emergency rollback rehearsal on the disposable CI database.
#
#   success   C3 migrations applied, no C3 data: the rollback must succeed, leave no C3 object or
#             reference behind, and the C3 migrations are re-applied; the rolled-back (C2) schema
#             must be a subset of the re-applied one, so C2 code keeps working on C3.
#   refusal   after C3 data exists (a capability grant): the rollback must refuse and change nothing.
set -euo pipefail

MODE="${1:?usage: hab515_c3_rollback_rehearsal.sh success|refusal}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
ROLLBACK="${ROOT}/scripts/release/release-c3-rollback.sql"
DB_CONTAINER="$(docker ps --format '{{.ID}} {{.Names}}' | awk '$2 ~ /^supabase_db_/ {print $1; exit}')"
[[ -n "${DB_CONTAINER}" ]] || { echo 'C3 rollback: database container not found' >&2; exit 1; }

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

c3_present() {
  psql_exec -c "select to_regclass('public.person_capability_grants') is not null;"
}

# Function bodies that still mention a C3 column or helper after the rollback.
c3_references() {
  psql_exec -c "select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace
    and (p.prosrc ~ '(represented_user_id|has_person_capability|person_holds_capability|person_unit_basis_is_current|condominium_local_date|sync_board_membership|caller_owns_unit_now|governance_owner_seat_for_caller|single_home|household_responsible)'
      or (p.proname in ('can_read_unit', 'can_read_financial_unit', 'has_active_owner_relationship') and p.prosrc ~ 'revoked_at'));"
}

if [[ "${MODE}" == "success" ]]; then
  [[ "$(c3_present)" == "t" ]] || { echo 'C3 rollback: C3 is not applied' >&2; exit 1; }
  [[ "$(psql_exec -c "select count(*) from public.person_capability_grants;")" == "0" ]] \
    || { echo 'C3 rollback: success rehearsal needs a database without C3 data' >&2; exit 1; }
  # The complete schema and migration catalog before the rollback: after re-applying, both must
  # be restored exactly, including every release recorded after C3 (e.g. Commercial Readiness).
  FULL_BEFORE="$(mktemp)"; CATALOG_BEFORE="$(mktemp)"
  { schema_surface | LC_ALL=C sort; } > "${FULL_BEFORE}"
  migration_catalog > "${CATALOG_BEFORE}"
  psql_exec < "${ROLLBACK}"
  [[ "$(c3_present)" == "f" ]] || { echo 'C3 rollback: C3 tables still present' >&2; exit 1; }
  REFS="$(c3_references)"
  [[ "${REFS}" == "0" ]] || { echo "C3 rollback: ${REFS} function(s) still reference C3 objects" >&2; exit 1; }
  [[ "$(psql_exec -c "select count(*) from supabase_migrations.schema_migrations where version like '20261209%';")" == "0" ]] \
    || { echo 'C3 rollback: C3 migration versions still recorded' >&2; exit 1; }
  C2_SURFACE="$(mktemp)"; C3_SURFACE="$(mktemp)"
  trap 'rm -f "${C2_SURFACE}" "${C3_SURFACE}" "${FULL_BEFORE}" "${CATALOG_BEFORE}"' EXIT
  schema_surface | LC_ALL=C sort > "${C2_SURFACE}"
  echo 'C3 rollback: succeeded, no function references a C3 object.'

  # Re-apply exactly the reverted migrations. Releases recorded after C3 (e.g. Commercial
  # Readiness) stay applied, so the reverted versions are older than the last recorded one and the
  # CLI only applies them with --include-all; it still applies nothing that was not reverted.
  (cd "${ROOT}" && supabase migration up --local --include-all)
  [[ "$(c3_present)" == "t" ]] || { echo 'C3 rollback: re-applying C3 failed' >&2; exit 1; }
  schema_surface | LC_ALL=C sort > "${C3_SURFACE}"
  MISSING="$(LC_ALL=C comm -23 "${C2_SURFACE}" "${C3_SURFACE}")"
  if [[ -n "${MISSING}" ]]; then
    echo 'C3 compatibility: these C2 signatures or columns are missing or changed on C3:' >&2
    echo "${MISSING}" >&2
    exit 1
  fi
  echo "C3 compatibility: every C2 function signature and column exists unchanged on C3 ($(wc -l < "${C2_SURFACE}") checked)."
  if ! diff <(migration_catalog) "${CATALOG_BEFORE}" >&2; then
    echo 'C3 rollback: the migration catalog was not restored exactly after re-applying' >&2; exit 1
  fi
  if ! diff <(schema_surface | LC_ALL=C sort) "${FULL_BEFORE}" >&2; then
    echo 'C3 rollback: the schema was not restored exactly after re-applying' >&2; exit 1
  fi
  echo "C3 rollback: schema ($(wc -l < "${FULL_BEFORE}") entries) and migration catalog ($(wc -l < "${CATALOG_BEFORE}") versions) restored exactly."
elif [[ "${MODE}" == "refusal" ]]; then
  [[ "$(c3_present)" == "t" ]] || { echo 'C3 rollback: C3 is not applied' >&2; exit 1; }
  # A tenant with one capability grant, complete enough for the later reset rehearsal to delete
  # it through the product path (organization owner present).
  psql_exec <<'SQL'
insert into auth.users (id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
values ('c3990000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'c3-rollback-refusal@example.invalid', 'x', now(), now());
insert into public.organizations (id, name, created_by)
values ('c3990000-0000-4000-8000-000000000002', 'C3 rollback refusal', 'c3990000-0000-4000-8000-000000000001');
insert into public.organization_memberships (organization_id, user_id, role)
values ('c3990000-0000-4000-8000-000000000002', 'c3990000-0000-4000-8000-000000000001', 'organization_owner');
insert into public.condominiums (id, organization_id, name, created_by)
values ('c3990000-0000-4000-8000-000000000003', 'c3990000-0000-4000-8000-000000000002', 'C3 rollback refusal', 'c3990000-0000-4000-8000-000000000001');
insert into public.condominium_memberships (condominium_id, user_id, role)
values ('c3990000-0000-4000-8000-000000000003', 'c3990000-0000-4000-8000-000000000001', 'condominium_admin');
insert into public.people (id, condominium_id, first_name, last_name, status, created_by)
values ('c3990000-0000-4000-8000-000000000004', 'c3990000-0000-4000-8000-000000000003', 'Refusal', 'Fixture', 'active', 'c3990000-0000-4000-8000-000000000001');
insert into public.person_capability_grants (condominium_id, person_id, capability_code, granted_by)
values ('c3990000-0000-4000-8000-000000000003', 'c3990000-0000-4000-8000-000000000004', 'board.reports_read', 'c3990000-0000-4000-8000-000000000001');
SQL
  GRANTS="$(psql_exec -c "select count(*) from public.person_capability_grants;")"
  if OUTPUT="$(psql_exec < "${ROLLBACK}" 2>&1)"; then
    echo 'C3 rollback: it ran although capabilities were granted' >&2; exit 1
  fi
  grep -q 'C3 rollback refused' <<< "${OUTPUT}" || { echo "C3 rollback: unexpected failure: ${OUTPUT}" >&2; exit 1; }
  [[ "$(c3_present)" == "t" ]] || { echo 'C3 rollback: the refused run changed the schema' >&2; exit 1; }
  [[ "$(psql_exec -c "select count(*) from public.person_capability_grants;")" == "${GRANTS}" ]] \
    || { echo 'C3 rollback: the refused run changed capability history' >&2; exit 1; }
  echo "C3 rollback: refused with ${GRANTS} capability grant(s); nothing changed."
else
  echo "unknown mode ${MODE}" >&2; exit 1
fi
