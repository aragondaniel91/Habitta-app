#!/usr/bin/env bash
# Records one backup / verification / drill run as evidence for Super Admin (BDR).
#
# Called by the backup workflows after the outcome is known. Writes one row through
# habitta_internal.record_backup_run (owner only). Every value travels as a psql variable, never
# interpolated into SQL, and the payload is counts and checksums only: no data, names or secrets.
#
# Required environment:
#   RECORD_DB_URL         libpq URL without password (the workflow's pooler URL)
#   PGPASSWORD            database password (never on the command line)
#   RUN_KIND              database | objects | offsite_copy | restore_drill | retention_check |
#                         condominium_recovery_plan
#   RUN_STATUS            succeeded | failed
#   RUN_STARTED_AT        ISO 8601 timestamp
# Optional: RUN_OBJECT_KEY, RUN_BYTE_SIZE, RUN_SHA256, RUN_BACKUP_CREATED_AT, RUN_DETAILS (JSON
# object), RUN_ERROR (short text), GITHUB_SERVER_URL/GITHUB_REPOSITORY/GITHUB_RUN_ID, GITHUB_SHA.
set -euo pipefail

: "${RECORD_DB_URL:?RECORD_DB_URL is required}"
: "${RUN_KIND:?RUN_KIND is required}"
: "${RUN_STATUS:?RUN_STATUS is required}"
: "${RUN_STARTED_AT:?RUN_STARTED_AT is required}"

case "$RUN_KIND" in
  database | objects | offsite_copy | restore_drill | retention_check | condominium_recovery_plan) ;;
  *) echo "record-run: invalid RUN_KIND" >&2; exit 2 ;;
esac
case "$RUN_STATUS" in succeeded | failed) ;; *) echo "record-run: invalid RUN_STATUS" >&2; exit 2 ;; esac

details="${RUN_DETAILS:-}"
[[ -n "$details" ]] || details='{}'
# The details must be a JSON object of plain values; anything else is refused before it is sent.
if ! printf '%s' "$details" | jq -e 'type == "object" and ([.. | strings | length] | all(. <= 300))' >/dev/null; then
  echo "record-run: RUN_DETAILS must be a small JSON object" >&2
  exit 2
fi

run_reference=''
if [[ -n "${GITHUB_RUN_ID:-}" && -n "${GITHUB_REPOSITORY:-}" ]]; then
  run_reference="${GITHUB_SERVER_URL:-https://github.com}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}"
fi

psql "$RECORD_DB_URL" -X -qAt -v ON_ERROR_STOP=1 \
  -v kind="$RUN_KIND" \
  -v status="$RUN_STATUS" \
  -v started_at="$RUN_STARTED_AT" \
  -v run_reference="$run_reference" \
  -v commit_sha="${GITHUB_SHA:-}" \
  -v object_key="${RUN_OBJECT_KEY:-}" \
  -v byte_size="${RUN_BYTE_SIZE:-}" \
  -v sha256="${RUN_SHA256:-}" \
  -v backup_created_at="${RUN_BACKUP_CREATED_AT:-}" \
  -v details="$details" \
  -v error_summary="$(printf '%s' "${RUN_ERROR:-}" | head -c 480)" <<'SQL'
select habitta_internal.record_backup_run(
  :'kind', :'status', :'started_at'::timestamptz, now(),
  :'run_reference', :'commit_sha', :'object_key',
  nullif(:'byte_size', '')::bigint, :'sha256',
  nullif(:'backup_created_at', '')::timestamptz,
  :'details'::jsonb, :'error_summary');
SQL
echo "Recorded ${RUN_KIND} run as ${RUN_STATUS}."
