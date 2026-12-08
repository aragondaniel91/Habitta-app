#!/usr/bin/env bash
# Operational backward compatibility of a schema change (Epic #515 Release C2, Codex finding 6).
#
# Runs the base branch's own Worker, web app, fixture scripts and financial specs against the
# database as migrated by this pull request: exactly what production runs if the edge (Worker and
# Pages) is rolled back while the new schema stays. Only the Worker launcher is taken from this
# branch, because the base launcher is the `wrangler dev` watcher that exits mid-suite in CI; the
# Worker it serves is still the base code, bundled from the base checkout.
#
# The operational specs are the `financial-*` files. The `public-*` files only read source text
# (workflow and config contracts) and never touch the database, so they say nothing about it.
#
#   BASE_SHA                    commit to check out (the pull request base)
#   PLAYWRIGHT_JSON_OUTPUT_FILE report path
set -euo pipefail

: "${BASE_SHA:?BASE_SHA is required}"
: "${PLAYWRIGHT_JSON_OUTPUT_FILE:?PLAYWRIGHT_JSON_OUTPUT_FILE is required}"
HEAD_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BASE_ROOT="${RUNNER_TEMP:-$(mktemp -d)}/habitta-base-${BASE_SHA:0:12}"

git -C "${HEAD_ROOT}" worktree add --detach "${BASE_ROOT}" "${BASE_SHA}"
trap 'git -C "${HEAD_ROOT}" worktree remove --force "${BASE_ROOT}" >/dev/null 2>&1 || true' EXIT

# Same launcher as this branch; the command line in the base config is swapped and nothing else.
cp "${HEAD_ROOT}/e2e/scripts/start-local-worker.mjs" "${BASE_ROOT}/e2e/scripts/start-local-worker.mjs"
sed -i "s#'pnpm --filter @habitta/api exec wrangler dev --local --port 8787',#'node e2e/scripts/start-local-worker.mjs',#" \
  "${BASE_ROOT}/e2e/playwright.config.ts"
grep -q "'node e2e/scripts/start-local-worker.mjs'," "${BASE_ROOT}/e2e/playwright.config.ts" \
  || { echo 'base config: Worker command not found, refusing to run with an unknown harness' >&2; exit 1; }
[[ "$(git -C "${BASE_ROOT}" status --porcelain | grep -v '^??' | awk '{print $2}' | sort | tr '\n' ' ')" \
  == 'e2e/playwright.config.ts ' ]] \
  || { echo 'base checkout: only the Worker command may differ from the base commit' >&2; exit 1; }

echo "Base code ${BASE_SHA} (Worker, web, fixture, specs) on the schema of $(git -C "${HEAD_ROOT}" rev-parse HEAD)"
cd "${BASE_ROOT}"
pnpm install --frozen-lockfile
npm ci --prefix e2e --ignore-scripts --no-audit --no-fund

# Fresh fixture written by the base scripts, on the migrated schema.
npm --prefix e2e run fixture:reset
npm --prefix e2e run fixture:provision

status=0
(cd e2e && npx playwright test --project=financial-chromium tests/financial- --reporter=github,json) || status=$?
# Skips must be the ones the base suite itself classifies.
npm --prefix e2e run release-a:check -- baseline "${PLAYWRIGHT_JSON_OUTPUT_FILE}" || status=1
npm --prefix e2e run fixture:reset || true
exit "${status}"
