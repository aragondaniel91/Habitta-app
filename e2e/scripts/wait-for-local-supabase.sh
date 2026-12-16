#!/usr/bin/env bash
# Waits until every local Supabase service the financial suites use answers through Kong, or stops
# with the one that did not. `supabase db reset` recreates the database and restarts Auth, Storage
# and PostgREST; the CLI returns before they answer again, and a fixture written in that window
# fails with Kong's "invalid response from the upstream server".
#
# It only waits for readiness: it never repeats a reset, a provisioning step or a test.
set -euo pipefail

: "${E2E_SUPABASE_URL:?E2E_SUPABASE_URL is required}"
: "${E2E_SUPABASE_ANON_KEY:?E2E_SUPABASE_ANON_KEY is required}"
: "${SUPABASE_SERVICE_ROLE_KEY:?SUPABASE_SERVICE_ROLE_KEY is required}"
LABEL="${1:-Local Supabase}"

for check in \
  "rest|${E2E_SUPABASE_URL}/rest/v1/|${E2E_SUPABASE_ANON_KEY}" \
  "auth|${E2E_SUPABASE_URL}/auth/v1/health|${E2E_SUPABASE_ANON_KEY}" \
  "storage|${E2E_SUPABASE_URL}/storage/v1/bucket|${SUPABASE_SERVICE_ROLE_KEY}"; do
  IFS='|' read -r name url key <<< "${check}"
  for _ in $(seq 1 90); do
    if curl -fsS -o /dev/null --max-time 5 -H "apikey: ${key}" -H "Authorization: Bearer ${key}" "${url}"; then
      echo "local ${name} ready"
      continue 2
    fi
    sleep 2
  done
  # Names and states only: container logs stay off the job output (HAB-528).
  docker ps -a --filter name=supabase_ --format '{{.Names}}  {{.Status}}' || true
  echo "::error title=${LABEL}::local ${name} not ready after 180 s (${url})"
  exit 1
done
