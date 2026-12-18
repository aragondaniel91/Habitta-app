#!/usr/bin/env bash
# Operational backward compatibility of a schema change (Epic #515 Release C2, Codex finding 6).
#
# Runs the base branch's own Worker, web app, fixture scripts and financial specs against the
# database as migrated by this pull request: exactly what production runs if the edge (Worker and
# Pages) is rolled back while the new schema stays. A base that already serves the Worker through
# e2e/scripts/start-local-worker.mjs (Release C2 on) runs exactly as committed. Only an older base,
# whose launcher is the `wrangler dev` watcher that exits mid-suite in CI, gets this branch's
# launcher and its Worker command line swapped; the Worker served is still the base code, bundled
# from the base checkout. Any other difference from the base commit stops the run.
#
# The database is reset by this branch's reset script (this branch's migrations) and checked
# before and after the run to carry exactly this branch's migrations; the base reset script would
# rebuild it from the base migrations, which is what an earlier version of this script did.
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

# The base runs exactly as committed when it already serves the Worker through the launcher (every
# base from Release C2 on). An older base gets this branch's launcher and its Worker command line
# swapped, and nothing else.
WORKER_COMMAND="'node e2e/scripts/start-local-worker.mjs',"
if grep -qF "${WORKER_COMMAND}" "${BASE_ROOT}/e2e/playwright.config.ts" \
  && [[ -f "${BASE_ROOT}/e2e/scripts/start-local-worker.mjs" ]]; then
  ALLOWED_CHANGES=''
  echo "Base ${BASE_SHA:0:12} already uses the Worker launcher: base checkout run unmodified"
else
  cp "${HEAD_ROOT}/e2e/scripts/start-local-worker.mjs" "${BASE_ROOT}/e2e/scripts/start-local-worker.mjs"
  sed -i "s#'pnpm --filter @habitta/api exec wrangler dev --local --port 8787',#${WORKER_COMMAND}#" \
    "${BASE_ROOT}/e2e/playwright.config.ts"
  grep -qF "${WORKER_COMMAND}" "${BASE_ROOT}/e2e/playwright.config.ts" \
    || { echo 'base config: Worker command not found, refusing to run with an unknown harness' >&2; exit 1; }
  ALLOWED_CHANGES='?? e2e/scripts/start-local-worker.mjs|M e2e/playwright.config.ts'
  echo "Base ${BASE_SHA:0:12} predates the Worker launcher: only its Worker command line is swapped"
fi
# Tracked and untracked changes alike: the checkout differs from the base commit by exactly the
# allowed changes, or by nothing at all.
CHANGES="$(git -C "${BASE_ROOT}" status --porcelain --untracked-files=all | sed -E 's/^ ?([A-Z?]+) +/\1 /' | LC_ALL=C sort | paste -sd '|' -)"
if [[ "${CHANGES}" != "${ALLOWED_CHANGES}" ]]; then
  echo "::error title=Base suite::base checkout differs from ${BASE_SHA:0:12} beyond the Worker command: ${CHANGES:-none} (allowed: ${ALLOWED_CHANGES:-none})"
  exit 1
fi

HEAD_SHA="$(git -C "${HEAD_ROOT}" rev-parse HEAD)"
echo "Base code ${BASE_SHA} (Worker, web, fixture, specs) on the schema of ${HEAD_SHA}"
DB_URL='postgresql://postgres:postgres@127.0.0.1:54322/postgres'

# Every local service the suite uses answers, or the run stops here with the one that did not.
# This waits for readiness after a container restart; it never repeats a reset or a test.
wait_for_services() {
  bash "${HEAD_ROOT}/e2e/scripts/wait-for-local-supabase.sh" 'Base suite'
}

# The applied migrations must be exactly this branch's files: the base code runs on the new
# schema, never on a database rebuilt from the base migrations.
assert_head_schema() {
  local applied expected
  applied="$(psql "${DB_URL}" -XAtq -c 'select version from supabase_migrations.schema_migrations order by 1')"
  expected="$(find "${HEAD_ROOT}/supabase/migrations" -maxdepth 1 -name '*.sql' -printf '%f\n' | sed 's/_.*//' | LC_ALL=C sort)"
  if [[ "${applied}" != "${expected}" ]]; then
    echo "::error title=Base suite::the database does not carry this branch's migrations ($1)"
    diff <(echo "${expected}") <(echo "${applied}") || true
    exit 1
  fi
  echo "::notice title=Base suite schema check ($1)::$(wc -l <<< "${applied}") migrations applied, exactly those of ${HEAD_SHA:0:12}"
}

wait_for_services

cd "${BASE_ROOT}"
pnpm install --frozen-lockfile
npm ci --prefix e2e --ignore-scripts --no-audit --no-fund

# Fresh database from THIS branch's migrations (the head reset script runs `supabase db reset`
# from the head checkout), then the fixture written by the base provisioning script.
npm --prefix "${HEAD_ROOT}/e2e" run fixture:reset
wait_for_services
assert_head_schema 'before the suite'
NEW_VERSIONS="$(comm -13 \
  <(find "${BASE_ROOT}/supabase/migrations" -maxdepth 1 -name '*.sql' -printf '%f\n' | sed 's/_.*//' | LC_ALL=C sort) \
  <(find "${HEAD_ROOT}/supabase/migrations" -maxdepth 1 -name '*.sql' -printf '%f\n' | sed 's/_.*//' | LC_ALL=C sort) | paste -sd ' ' -)"
[[ -n "${NEW_VERSIONS}" ]] || { echo '::error title=Base suite::no migration is newer than the base'; exit 1; }
echo "::notice title=Base suite schema::base ${BASE_SHA:0:8} code on ${HEAD_SHA:0:8} schema; migrations not in the base: ${NEW_VERSIONS}"
npm --prefix e2e run fixture:provision

status=0
(cd e2e && npx playwright test --project=financial-chromium tests/financial- --reporter=github,json) || status=$?
# Skips must be the ones the base suite itself classifies.
npm --prefix e2e run release-a:check -- baseline "${PLAYWRIGHT_JSON_OUTPUT_FILE}" || status=1

# Rollback rehearsals: this branch's e2e/rollback/*.spec.ts, run AFTER the base suite (and after
# its checkout was checked) with the base web app and Worker on this schema. Each is copied in as a
# financial-rollback-* spec so the base config serves it; every test in it must run and pass.
ROLLBACK_SPECS=("${HEAD_ROOT}"/e2e/rollback/*.spec.ts)
if [[ -e "${ROLLBACK_SPECS[0]}" ]]; then
  ROLLBACK_REPORT="${PLAYWRIGHT_JSON_OUTPUT_FILE%.json}-rollback.json"
  ROLLBACK_FILES=()
  for spec in "${ROLLBACK_SPECS[@]}"; do
    target="financial-rollback-$(basename "${spec}")"
    cp "${spec}" "e2e/tests/${target}"
    ROLLBACK_FILES+=("tests/${target}")
  done
  (cd e2e && PLAYWRIGHT_JSON_OUTPUT_FILE="${ROLLBACK_REPORT}" \
    npx playwright test --project=financial-chromium "${ROLLBACK_FILES[@]}" --reporter=github,json) || status=$?
  node --input-type=module - "${ROLLBACK_REPORT}" "${HEAD_ROOT}/e2e/scripts/check-release-a-coverage.mjs" <<'JS' || status=1
import { readFileSync } from 'node:fs';
const [report, helper] = process.argv.slice(2);
const { collectTests } = await import(helper);
const tests = collectTests(JSON.parse(readFileSync(report, 'utf8'))).filter(({ file }) =>
  file.startsWith('financial-rollback-'),
);
const failed = tests.filter(({ status, last }) => status !== 'expected' || last !== 'passed');
if (!tests.length || failed.length) {
  for (const test of failed) console.error(`::error title=Rollback rehearsal::${test.file}: ${test.title} (${test.status}/${test.last})`);
  if (!tests.length) console.error('::error title=Rollback rehearsal::no rollback test ran');
  process.exit(1);
}
console.log(`::notice title=Rollback rehearsal::${tests.length}/${tests.length} passed with the base web app on this schema`);
JS
fi
# Nothing during the run rebuilt the database from other migrations.
assert_head_schema 'after the suite'
exit "${status}"
