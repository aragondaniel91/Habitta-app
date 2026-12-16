#!/usr/bin/env bash
# Configures the retention of the private backup bucket in R2 (BDR). REQUIRES THE FOUNDER'S
# AUTHORIZATION: it changes production storage configuration. Dry run by default.
#
#   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... scripts/backup/configure-r2-lifecycle.sh
#   ... APPLY=true CONFIRM=SET-BACKUP-RETENTION scripts/backup/configure-r2-lifecycle.sh
#
# Rules (initial targets; keep them equal to Super Admin > Respaldo y recuperación > Política):
#   daily/     deleted after DAILY_DAYS days        (default 30)
#   monthly/   deleted after MONTHLY_MONTHS*31 days (default 12 -> 372)
#   objects/   deleted after OBJECT_DAYS days       (default 30, daily object archives)
# Abort incomplete multipart uploads after 7 days. No rule applies to the whole bucket.
#
# The token needs "Workers R2 Storage: Edit" on this account only. The script never prints it.
set -euo pipefail

BUCKET="${BUCKET:-habitta-database-backups-prod}"
DAILY_DAYS="${DAILY_DAYS:-30}"
MONTHLY_MONTHS="${MONTHLY_MONTHS:-12}"
OBJECT_DAYS="${OBJECT_DAYS:-30}"
: "${CLOUDFLARE_API_TOKEN:?CLOUDFLARE_API_TOKEN is required}"
: "${CLOUDFLARE_ACCOUNT_ID:?CLOUDFLARE_ACCOUNT_ID is required}"

day=86400
body="$(jq -n \
  --argjson daily $((DAILY_DAYS * day)) \
  --argjson monthly $((MONTHLY_MONTHS * 31 * day)) \
  --argjson objects $((OBJECT_DAYS * day)) \
  --argjson abort $((7 * day)) '{
  rules: [
    {id: "habitta-daily", enabled: true, conditions: {prefix: "daily/"},
     deleteObjectsTransition: {condition: {type: "Age", maxAge: $daily}},
     abortMultipartUploadsTransition: {condition: {type: "Age", maxAge: $abort}}},
    {id: "habitta-monthly", enabled: true, conditions: {prefix: "monthly/"},
     deleteObjectsTransition: {condition: {type: "Age", maxAge: $monthly}},
     abortMultipartUploadsTransition: {condition: {type: "Age", maxAge: $abort}}},
    {id: "habitta-objects", enabled: true, conditions: {prefix: "objects/"},
     deleteObjectsTransition: {condition: {type: "Age", maxAge: $objects}},
     abortMultipartUploadsTransition: {condition: {type: "Age", maxAge: $abort}}}
  ]}')"

url="https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID}/r2/buckets/${BUCKET}/lifecycle"
auth_header="$(mktemp)"
trap 'rm -f "$auth_header"' EXIT
printf 'Authorization: Bearer %s\n' "$CLOUDFLARE_API_TOKEN" > "$auth_header"

echo "Current lifecycle of ${BUCKET}:"
curl -fsS -H @"$auth_header" "$url" | jq '.result.rules // []'

echo "Rules to apply:"
printf '%s\n' "$body" | jq .

if [[ "${APPLY:-false}" != "true" || "${CONFIRM:-}" != "SET-BACKUP-RETENTION" ]]; then
  echo "Dry run. Re-run with APPLY=true CONFIRM=SET-BACKUP-RETENTION after the founder authorizes it."
  exit 0
fi

curl -fsS -X PUT -H @"$auth_header" -H 'Content-Type: application/json' --data "$body" "$url" | jq '.success'
echo "Applied. The next Production Database Backup run records the retention check."
