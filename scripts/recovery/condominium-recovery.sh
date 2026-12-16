#!/usr/bin/env bash
# Selective recovery of one condominium (BDR). See docs/runbooks/disaster-recovery.md.
#
#   extract  On the ISOLATED restored copy (Database Restore Drill or a local restore): writes the
#            condominium's rows as encrypted JSON lines. Read-only.
#   load     On the target: stages the snapshot in habitta_internal.recovery_snapshot_rows.
#   plan     On the target: per table, how many rows are missing, identical or diverged, and the
#            plan fingerprint the apply step must quote. Read-only.
#   apply    On the target: inserts only the missing rows, checks every foreign key and the
#            financial invariants, and rolls everything back if anything fails. Production needs an
#            AUTHORIZED recovery request for this condominium (Super Admin) and CONFIRM.
#
# Environment: DB_URL (libpq URL; password via PGPASSWORD), CONDOMINIUM_ID, BATCH_ID (uuid chosen
# for this recovery), SNAPSHOT (path of the .jsonl.enc file), BACKUP_ENCRYPTION_PASSPHRASE.
# For apply: EXPECTED_FINGERPRINT (from plan), RECOVERY_REQUEST_ID (uuid; omit on an isolated
# target) and CONFIRM=RECOVER-CONDOMINIUM.
set -euo pipefail

step="${1:-}"
: "${DB_URL:?DB_URL is required}"
: "${CONDOMINIUM_ID:?CONDOMINIUM_ID is required}"
[[ "$CONDOMINIUM_ID" =~ ^[0-9a-f-]{36}$ ]] || { echo "CONDOMINIUM_ID must be a uuid." >&2; exit 2; }
umask 077
psql_run() { psql "$DB_URL" -X -qAt -v ON_ERROR_STOP=1 "$@"; }

case "$step" in
  extract)
    : "${SNAPSHOT:?SNAPSHOT is required}"
    : "${BACKUP_ENCRYPTION_PASSPHRASE:?BACKUP_ENCRYPTION_PASSPHRASE is required}"
    psql_run -v condominium="$CONDOMINIUM_ID" <<'SQL' \
      | openssl enc -aes-256-cbc -salt -pbkdf2 -iter 250000 -pass env:BACKUP_ENCRYPTION_PASSPHRASE -out "$SNAPSHOT"
select json_build_object('table_name', e.table_name, 'table_order', e.table_order,
                         'row_key', e.row_key, 'row_data', e.row_data)
from habitta_internal.condominium_recovery_extract(:'condominium'::uuid) e;
SQL
    echo "Encrypted snapshot written to ${SNAPSHOT}."
    psql_run -v condominium="$CONDOMINIUM_ID" <<'SQL'
select table_name || ': ' || count(*) from habitta_internal.condominium_recovery_extract(:'condominium'::uuid)
group by table_name order by table_name;
SQL
    ;;
  load)
    : "${SNAPSHOT:?SNAPSHOT is required}"
    : "${BATCH_ID:?BATCH_ID is required}"
    : "${BACKUP_ENCRYPTION_PASSPHRASE:?BACKUP_ENCRYPTION_PASSPHRASE is required}"
    work="$(mktemp -d)"
    trap 'rm -rf "$work"' EXIT
    openssl enc -d -aes-256-cbc -pbkdf2 -iter 250000 -pass env:BACKUP_ENCRYPTION_PASSPHRASE \
      -in "$SNAPSHOT" -out "$work/snapshot.jsonl"
    # One JSON document per line, loaded verbatim (no CSV quoting games) and parsed in SQL.
    psql_run -v batch="$BATCH_ID" <<SQL
create temporary table recovery_lines (line text);
\\copy recovery_lines (line) from '$work/snapshot.jsonl' with (format csv, delimiter E'\\x01', quote E'\\x02')
insert into habitta_internal.recovery_snapshot_rows (batch_id, table_name, table_order, row_key, row_data)
select :'batch'::uuid, l.line::jsonb ->> 'table_name', (l.line::jsonb ->> 'table_order')::integer,
       l.line::jsonb ->> 'row_key', l.line::jsonb -> 'row_data'
from recovery_lines l;
select count(*) || ' rows staged' from habitta_internal.recovery_snapshot_rows where batch_id = :'batch'::uuid;
SQL
    ;;
  plan)
    : "${BATCH_ID:?BATCH_ID is required}"
    psql_run -v batch="$BATCH_ID" -v condominium="$CONDOMINIUM_ID" <<'SQL'
select table_name, snapshot_rows, missing, identical, diverged, outside_condominium
from habitta_internal.condominium_recovery_plan(:'batch'::uuid, :'condominium'::uuid)
where missing > 0 or diverged > 0 or outside_condominium > 0 or table_order is null
order by table_order nulls first;
select 'fingerprint ' || habitta_internal.condominium_recovery_plan_fingerprint(:'batch'::uuid, :'condominium'::uuid);
SQL
    echo "Diverged rows are reported only: the recovery never overwrites a row that exists."
    ;;
  apply)
    : "${BATCH_ID:?BATCH_ID is required}"
    : "${EXPECTED_FINGERPRINT:?EXPECTED_FINGERPRINT (from plan) is required}"
    [[ "${CONFIRM:-}" == "RECOVER-CONDOMINIUM" ]] || { echo "Set CONFIRM=RECOVER-CONDOMINIUM." >&2; exit 2; }
    # One transaction: any foreign key or invariant failure rolls back every insert.
    psql_run -v batch="$BATCH_ID" -v condominium="$CONDOMINIUM_ID" \
      -v fingerprint="$EXPECTED_FINGERPRINT" -v request="${RECOVERY_REQUEST_ID:-}" <<'SQL'
begin;
select habitta_internal.condominium_recovery_apply(:'batch'::uuid, :'condominium'::uuid,
  :'fingerprint', nullif(:'request', '')::uuid);
commit;
SQL
    echo "Applied. Run the financial invariants and record the execution in Super Admin."
    ;;
  *)
    echo "usage: $0 extract|load|plan|apply" >&2
    exit 2
    ;;
esac
