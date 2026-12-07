#!/usr/bin/env bash
set -euo pipefail
umask 077
root="$(git rev-parse --show-toplevel)"
legacy=9ae959d77f702f27cfa8ee52c6c095ad83744677
candidate="$(git rev-parse HEAD)"
db=postgresql://postgres:postgres@127.0.0.1:54322/postgres
test "$E2E_SUPABASE_URL" = http://127.0.0.1:54321
test "$SUPABASE_URL" = "$E2E_SUPABASE_URL"
command -v psql >/dev/null
work="$(mktemp -d "$RUNNER_TEMP/habitta-589.XXXXXXXX")"
api_pid=
web_pid=

stop_apps() {
  for pid in "$web_pid" "$api_pid"; do
    if [[ -n "$pid" ]]; then
      kill -TERM -- "-$pid" 2>/dev/null || true
      wait "$pid" 2>/dev/null || true
    fi
  done
  api_pid=
  web_pid=
}

cleanup() {
  stop_apps
  if [[ -f "$work/legacy/.git" ]]; then git worktree remove --force "$work/legacy"; fi
  rm -rf -- "$work"
}
trap cleanup EXIT

wait_local() {
  local url="$1"
  for _ in {1..90}; do
    if curl --noproxy '*' -fs --connect-timeout 2 --max-time 3 "$url" >/dev/null; then return; fi
    sleep 1
  done
  printf 'Servicio aislado no disponible en %s\n' "$url" >&2
  return 1
}

start_api() {
  local tree="$1" sha="$2"
  (
    cd "$tree"
    exec setsid pnpm --filter @habitta/api exec wrangler dev --local \
      --ip 127.0.0.1 --port 8787 --persist-to "$work/r2" \
      --var "BUILD_COMMIT:$sha" --var "SUPABASE_URL:$E2E_SUPABASE_URL" \
      --var "SUPABASE_ANON_KEY:$E2E_SUPABASE_ANON_KEY" \
      --var "CORS_ALLOWED_ORIGINS:http://127.0.0.1:4173" \
      --var "NOTIFICATIONS_EMAIL_MODE:disabled" --var "BILLING_PROVIDER:mock"
  ) >"$work/worker.log" 2>&1 &
  api_pid=$!
  wait_local http://127.0.0.1:8787/health
  curl --noproxy '*' -fs --max-time 5 http://127.0.0.1:8787/health |
    node -e 'const h=JSON.parse(require("node:fs").readFileSync(0)); if(h.commit!==process.argv[1] || h.notificationsEmailMode!=="disabled") process.exit(1)' "$sha"
}

snapshot() {
  psql "$db" -XqAt -v ON_ERROR_STOP=1 -f scripts/release/release-a-reconcile.sql
  psql "$db" -XqAt -v ON_ERROR_STOP=1 -c 'select version from supabase_migrations.schema_migrations order by version'
}

git -c core.hooksPath=/dev/null worktree add --detach "$work/legacy" "$legacy"
test "$(git -C "$work/legacy" rev-parse HEAD)" = "$legacy"
pnpm --dir "$work/legacy" install --frozen-lockfile
npm --prefix e2e run fixture:reset
npm --prefix e2e run fixture:provision

start_api "$work/legacy" "$legacy"
(
  cd "$work/legacy"
  export VITE_APP_ENV=e2e VITE_API_URL=http://127.0.0.1:8787
  export VITE_SUPABASE_URL="$E2E_SUPABASE_URL" VITE_SUPABASE_ANON_KEY="$E2E_SUPABASE_ANON_KEY"
  exec setsid pnpm --filter @habitta/web exec vite --host 127.0.0.1 --port 4173 --strictPort
) >"$work/web.log" 2>&1 &
web_pid=$!
wait_local http://127.0.0.1:4173/
CI= RELEASE_A_ROLLBACK_589=1 E2E_BASE_URL=http://127.0.0.1:4173 \
  E2E_API_BASE_URL=http://127.0.0.1:8787 \
  npm --prefix e2e run test:financial -- financial-resident-wizard.spec.ts \
    --grep 'crea una propuesta con cargos reales' --workers=1 --retries=0 --reporter=line

snapshot >"$work/before"
stop_apps
start_api "$root" "$candidate"
snapshot >"$work/after"
cmp -s "$work/before" "$work/after"
proof="$(psql "$db" -XqAt -v ON_ERROR_STOP=1 -c "
  select p.condominium_id, p.id, f.sha256
  from public.payments p join public.payment_proofs f on f.payment_id=p.id
  where p.reference like 'E2E-WIZARD-%' and f.superseded_at is null")"
[[ "$proof" =~ ^[0-9a-f-]{36}\|[0-9a-f-]{36}\|[0-9a-f]{64}$ ]]
node --input-type=module - "$proof" <<'JS'
import { createHash } from 'node:crypto';
const [condo, payment, sha256] = process.argv[2].split('|');
const auth = await fetch('http://127.0.0.1:54321/auth/v1/token?grant_type=password', {
  method: 'POST',
  redirect: 'error',
  headers: { apikey: process.env.E2E_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
  body: JSON.stringify({
    email: 'habitta-e2e-payer@example.invalid',
    password: process.env.E2E_FIXTURE_PASSWORD,
  }),
});
if (!auth.ok) throw new Error('No se pudo autenticar al residente sintético.');
const { access_token } = await auth.json();
const path = 'http://127.0.0.1:8787/v1/condominiums/' + condo + '/payments/' + payment + '/proof';
const options = { headers: { Authorization: 'Bearer ' + access_token }, redirect: 'error' };
const proof = await fetch(path, options);
if (
  !proof.ok ||
  createHash('sha256').update(Buffer.from(await proof.arrayBuffer())).digest('hex') !== sha256
) throw new Error('El candidato no recuperó el comprobante original.');
const history = await fetch(path + '/history', options);
if (!history.ok) throw new Error('El candidato no recuperó el historial.');
const versions = await history.json();
if (
  versions.length !== 1 ||
  versions[0].original_filename !== 'comprobante-piloto.png' ||
  versions[0].superseded_at !== null
) throw new Error('El candidato no conservó la versión original activa.');
JS
printf 'Rollback #589 conciliado y comprobante original recuperado por el candidato.\n'
