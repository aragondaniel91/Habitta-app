#!/usr/bin/env bash
# Habitta — isolated functional preview of the three platforms (site, Web App, Super Admin) on VM1.
#
#   preview.sh up        prepare and start the preview of the CI-validated candidate
#   preview.sh status    show state and URLs
#   preview.sh down      stop everything, keep the preview data
#   preview.sh stop-worker  stop only the preview's Worker and static servers (frees 8787)
#   preview.sh destroy   stop everything and delete ONLY the preview's synthetic data
#
# Isolation: a brand-new local Supabase (Docker, project habitta-preview), no production
# credential, auth email captured by Mailpit, Worker email disabled, Stripe off unless an explicit
# sk_test_ key is given. Nothing is published to the Internet.
#
# PREVIEW_REF picks the candidate (default origin/feat/commercial-readiness); it is resolved to a
# commit SHA and that exact commit is archived. Use only a commit whose CI is green.
set -euo pipefail

REPO="${HABITTA_REPO:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"
PREVIEW_REF="${PREVIEW_REF:-origin/feat/commercial-readiness}"
HOST="${PREVIEW_HOST:-192.168.59.134}"
DIR="${PREVIEW_DIR:-$HOME/habitta-preview}"
KIT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC="${DIR}/src"; LOGS="${DIR}/logs"; RUN="${DIR}/run"
PORT_SITE=4180; PORT_APP=4181; PORT_ADMIN=4182; PORT_API=8787; PORT_SUPA=54321; PORT_MAIL=54324
SUPABASE_CLI="npx --yes supabase@2.84.2"
PNPM="npx --yes pnpm@10.12.1"
# PV_* names on purpose: `supabase status -o env` defines API_URL (the Supabase API), and loading it
# once overwrote the Worker URL, so the console and the Web App called the database as if it were
# the Worker ("Failed to fetch", "Worker no responde en 127.0.0.1:54321"). Only the two keys we
# need are read from that file now.
PV_SITE_URL="http://${HOST}:${PORT_SITE}"; PV_APP_URL="http://${HOST}:${PORT_APP}"
PV_ADMIN_URL="http://${HOST}:${PORT_ADMIN}"; PV_API_URL="http://${HOST}:${PORT_API}"
PV_SUPA_URL="http://${HOST}:${PORT_SUPA}"; PV_MAIL_URL="http://${HOST}:${PORT_MAIL}"

say() { printf '\n== %s\n' "$*"; }
die() { printf '\nVISTA PREVIA DETENIDA: %s\n' "$*" >&2; exit 1; }

read_keys() {
  [[ -f "${RUN}/supabase.env" ]] || die "Faltan las claves locales de Supabase (${RUN}/supabase.env)."
  PV_ANON_KEY="$(sed -n 's/^ANON_KEY="\{0,1\}\([^"]*\)"\{0,1\}$/\1/p' "${RUN}/supabase.env")"
  PV_SERVICE_KEY="$(sed -n 's/^SERVICE_ROLE_KEY="\{0,1\}\([^"]*\)"\{0,1\}$/\1/p' "${RUN}/supabase.env")"
  [[ -n "${PV_ANON_KEY}" && -n "${PV_SERVICE_KEY}" ]] || die "Supabase no devolvió sus claves locales."
}

# Every process the preview starts (node, wrangler, workerd, the static servers) inherits this
# marker, so `down` can tell them apart from any other Worker or server on the machine and never
# stops one that is not the preview's.
PV_MARK="HABITTA_PREVIEW_DIR=${DIR}"

is_preview_process() {
  local pid="$1"
  [[ -r "/proc/${pid}/environ" ]] && tr '\0' '\n' < "/proc/${pid}/environ" 2>/dev/null | grep -qxF "${PV_MARK}"
}

preview_pids() {
  local pid
  for pid in $(ls /proc | grep -E '^[0-9]+$'); do
    if is_preview_process "${pid}"; then echo "${pid}"; fi
  done
  return 0
}


# Stops the preview's processes and verifies that its ports are free: TERM to the recorded
# process groups, then TERM/KILL to whatever still carries the marker (wrangler's workerd can
# outlive its parent), and finally checks 8787 and the static ports. A port held by a process
# without the marker is reported, never killed.
stop_processes() {
  local name pidfile pid
  for name in api static scheduler; do
    pidfile="${RUN}/${name}.pid"
    if [[ -f "${pidfile}" ]]; then
      pid="$(cat "${pidfile}")"
      if [[ "${pid}" =~ ^[0-9]+$ ]] && is_preview_process "${pid}"; then
        kill -TERM -- "-${pid}" 2>/dev/null || kill -TERM "${pid}" 2>/dev/null || true
      fi
      rm -f "${pidfile}"
    fi
  done
  local left i
  for i in $(seq 1 20); do
    left="$(preview_pids)"; [[ -z "${left}" ]] && break
    [[ "${i}" == 10 ]] && kill -TERM ${left} 2>/dev/null
    sleep 0.5
  done
  left="$(preview_pids)"
  if [[ -n "${left}" ]]; then
    kill -KILL ${left} 2>/dev/null || true
    sleep 0.5
  fi
  local port busy=0 foreign
  left="$(preview_pids)"
  if [[ -n "${left}" ]]; then
    echo "AVISO: procesos de la vista previa que no se pudieron detener: ${left//$'\n'/ }." >&2
    busy=1
  fi
  local listing pids
  for port in ${PORT_API} ${PORT_SITE} ${PORT_APP} ${PORT_ADMIN}; do
    # If ss itself fails the port cannot be verified: that is not "free".
    if ! listing="$(ss -ltnpH "sport = :${port}" 2>&1)"; then
      echo "AVISO: no se pudo verificar el puerto ${port} (ss falló: ${listing//$'\n'/ })." >&2
      busy=1
      continue
    fi
    [[ -z "${listing}" ]] && continue
    foreign=""
    pids="$(grep -o 'pid=[0-9]*' <<<"${listing}" | cut -d= -f2 | sort -u || true)"
    for pid in ${pids}; do is_preview_process "${pid}" || foreign+=" ${pid}"; done
    if [[ -n "${foreign}" ]]; then
      echo "AVISO: el puerto ${port} lo usa otro proceso (pid${foreign}) que no es de la vista previa; no se detiene." >&2
    elif [[ -z "${pids}" ]]; then
      echo "AVISO: el puerto ${port} sigue ocupado por un proceso que este usuario no puede identificar." >&2
    else
      echo "AVISO: el puerto ${port} sigue ocupado por la vista previa (pid ${pids//$'\n'/ })." >&2
    fi
    busy=1
  done
  if [[ "${busy}" != 0 ]]; then return 1; fi
  echo "Worker y servidores de la vista previa detenidos; puertos ${PORT_API}, ${PORT_SITE}-${PORT_ADMIN} libres."
}

# Stops the preview's own Supabase (project habitta-preview) and checks that none of its
# containers is left running. Returns non-zero when it could not be stopped.
stop_supabase() {
  local flags=("$@") left
  if [[ ! -d "${SRC}/supabase" ]]; then
    echo 'Supabase de vista previa: no preparado, nada que detener.'
    return 0
  fi
  if ! (cd "${SRC}" && ${SUPABASE_CLI} stop "${flags[@]}"); then
    echo 'AVISO: no se pudo detener el Supabase de la vista previa (ver el mensaje anterior).' >&2
    return 1
  fi
  # If docker ps fails the stop cannot be verified: that is not "no containers".
  local listing
  if ! listing="$(docker ps --format '{{.Names}}' 2>&1)"; then
    echo "AVISO: no se pudo verificar la parada de Supabase (docker ps falló: ${listing//$'\n'/ })." >&2
    return 1
  fi
  left="$(grep '_habitta-preview$' <<<"${listing}" || true)"
  if [[ -n "${left}" ]]; then
    echo "AVISO: contenedores de la vista previa aún en marcha: ${left//$'\n'/, }." >&2
    return 1
  fi
}

resolve_candidate() {
  git -C "${REPO}" fetch -q origin 2>/dev/null || true
  CANDIDATE_SHA="$(git -C "${REPO}" rev-parse --verify "${PREVIEW_REF}^{commit}" 2>/dev/null)" \
    || die "No se encuentra ${PREVIEW_REF}."
}

preflight() {
  say "Comprobaciones previas"
  command -v docker >/dev/null || die "Docker no está instalado."
  docker info >/dev/null 2>&1 || die "Docker no responde para este usuario (¿pertenece al grupo docker?)."
  command -v node >/dev/null || die "Node.js no está en el PATH."
  [[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 20 ]] || die "Se necesita Node.js 20 o superior."
  command -v python3 >/dev/null || die "python3 no está disponible."
  if [[ -n "${STRIPE_TEST_SECRET_KEY:-}" && ! "${STRIPE_TEST_SECRET_KEY}" =~ ^(sk|rk)_test_ ]]; then
    die "STRIPE_TEST_SECRET_KEY no es una clave de modo prueba (sk_test_/rk_test_). No se usa."
  fi
  for p in ${PORT_SITE} ${PORT_APP} ${PORT_ADMIN} ${PORT_API}; do
    if ss -ltnH "sport = :${p}" | grep -q .; then die "El puerto ${p} ya está en uso (¿vista previa en marcha? usa down)."; fi
  done
  local others
  others="$(docker ps --format '{{.Names}}' | grep -E '^supabase_' | grep -v '_habitta-preview$' || true)"
  [[ -z "${others}" ]] || die "Hay otro Supabase local en marcha (${others//$'\n'/, }). Detenlo antes."
  resolve_candidate
  echo "Candidato: ${PREVIEW_REF} → ${CANDIDATE_SHA}"
}

prepare_source() {
  say "Copia del candidato ${CANDIDATE_SHA:0:8} en ${SRC}"
  rm -rf "${SRC}"; mkdir -p "${SRC}" "${LOGS}" "${RUN}"
  git -C "${REPO}" archive "${CANDIDATE_SHA}" | tar -x -C "${SRC}"
  echo "${CANDIDATE_SHA}" > "${SRC}/.preview-sha"
  rm -f "${SRC}/apps/platform-admin/config.example.js"

  # Preview copy only: production addresses -> local services.
  HOST="${HOST}" SRC="${SRC}" python3 - <<'PY'
import glob, os, re
src, host = os.environ["SRC"], os.environ["HOST"]
site, app, admin, api = (f"http://{host}:{p}" for p in (4180, 4181, 4182, 8787))
def sub(rel, pairs):
    path = os.path.join(src, rel); text = open(path).read()
    for old, new in pairs:
        if old not in text: raise SystemExit(f"preview rewrite: '{old}' not found in {rel}")
        text = text.replace(old, new)
    open(path, "w").write(text)
prod_api = "https://habitta-api-prod.aragondaniel91.workers.dev"
dev_api = "https://habitta-api-dev.aragondaniel91.workers.dev"
sub("apps/site/site.js", [(prod_api, api), ("https://app.mihabitta.com/", app + "/"),
    # Website y Marketing: the site trusts draft previews only from the preview's console.
    ("'https://admin.mihabitta.com',", f"'{admin}',"), ("'https://admin-preview.mihabitta.com',", f"'{admin}',")])
# Website y Marketing: the console's default draft links to the app. An empty link keeps the site's
# own target (the preview app); an http:// preview address would be refused by the database.
sub("apps/platform-admin/website.js", [("href: 'https://app.mihabitta.com'", "href: ''")])
sub("apps/site/legal.js", [(prod_api, api)])
sub("apps/platform-admin/admin-core.js", [(prod_api, api), (dev_api, api)])
sub("apps/platform-admin/onboarding.js", [(prod_api, api), (dev_api, api)])
sub("apps/web/src/lib/legal.ts", [("https://mihabitta.com/", site + "/")])
sub("apps/web/src/lib/platform-handoff.ts", [("https://admin.mihabitta.com", admin), ("https://admin-preview.mihabitta.com", admin)])
for page in glob.glob(os.path.join(src, "apps/site/*.html")) + glob.glob(os.path.join(src, "apps/platform-admin/*.html")):
    text = open(page).read()
    if "https://app.mihabitta.com" in text:
        open(page, "w").write(text.replace("https://app.mihabitta.com", app))
cfg = os.path.join(src, "supabase/config.toml"); t = open(cfg).read()
t, n1 = re.subn(r'(?m)^project_id = ".*"$', 'project_id = "habitta-preview"', t)
t, n2 = re.subn(r'(?m)^site_url = ".*"$', f'site_url = "{app}"', t)
t, n3 = re.subn(r'(?m)^additional_redirect_urls = \[$', f'additional_redirect_urls = [\n  "{app}/**",', t)
if (n1, n2, n3) != (1, 1, 1): raise SystemExit("preview rewrite: supabase/config.toml no tiene la forma esperada")
open(cfg, "w").write(t)
PY
}

start_supabase() {
  say "Base de datos aislada (Supabase local, migraciones del candidato)"
  (cd "${SRC}" && ${SUPABASE_CLI} start -x studio,imgproxy,vector,logflare) 2>&1 | tee "${LOGS}/supabase-start.log" | tail -n 5
  (umask 077; cd "${SRC}" && ${SUPABASE_CLI} status -o env > "${RUN}/supabase.env")
  read_keys
}

install_and_build() {
  say "Dependencias (pnpm, versión fijada por el repositorio)"
  (cd "${SRC}" && ${PNPM} install --frozen-lockfile) > "${LOGS}/install.log" 2>&1 || die "Falló la instalación; ver ${LOGS}/install.log"
  (cd "${SRC}" && npm ci --prefix e2e --ignore-scripts --no-audit --no-fund) >> "${LOGS}/install.log" 2>&1
  say "Compilación de la Web App"
  (cd "${SRC}" && VITE_SUPABASE_URL="${PV_SUPA_URL}" VITE_SUPABASE_ANON_KEY="${PV_ANON_KEY}" \
     VITE_API_BASE_URL="${PV_API_URL}" VITE_APP_ENV=development ${PNPM} --filter @habitta/web build) \
     > "${LOGS}/web-build.log" 2>&1 || die "Falló la compilación; ver ${LOGS}/web-build.log"
  [[ -f "${SRC}/apps/web/dist/index.html" ]] || die "La compilación de la Web App no produjo dist/index.html."
  cat > "${SRC}/apps/platform-admin/config.js" <<EOF
window.HABITTA_ADMIN_CONFIG = { supabaseUrl: '${PV_SUPA_URL}', supabaseAnonKey: '${PV_ANON_KEY}', apiBaseUrl: '${PV_API_URL}', siteUrl: '${PV_SITE_URL}' };
EOF
  # Fail closed: nothing served may point at production, and both clients must point at the Worker.
  if grep -rIlE 'habitta-api-(prod|dev)\.aragondaniel91|kgsfaahixbcwcmykmhat\.supabase\.co|//(app|admin|admin-preview)\.mihabitta\.com' \
       "${SRC}/apps/site" "${SRC}/apps/platform-admin" "${SRC}/apps/web/dist" \
       --exclude='*.md' --exclude='*.test.*' --exclude=_headers --exclude=_redirects; then
    die "Hay referencias a producción en los archivos servidos (listados arriba)."
  fi
  grep -q "apiBaseUrl: '${PV_API_URL}'" "${SRC}/apps/platform-admin/config.js" || die "La consola no apunta al Worker."
  # Website y Marketing: the draft preview must frame the preview site, never mihabitta.com.
  if [[ -f "${SRC}/apps/platform-admin/website.js" ]]; then
    grep -q "siteUrl: '${PV_SITE_URL}'" "${SRC}/apps/platform-admin/config.js" || die "La consola no enmarca el sitio de la vista previa."
  fi
  grep -rqF "${PV_API_URL}" "${SRC}/apps/web/dist/assets" || die "La Web App no apunta al Worker."
}

seed() {
  if [[ -f "${RUN}/seeded" ]]; then say "Datos sintéticos ya cargados"; return; fi
  say "Datos sintéticos y cuentas de prueba por rol"
  local password; password="$(node -e "process.stdout.write(require('crypto').randomBytes(12).toString('base64url'))")-Hb1"
  (umask 077; printf '%s\n' "${password}" > "${RUN}/password")
  (cd "${SRC}" && SUPABASE_URL="http://127.0.0.1:${PORT_SUPA}" SUPABASE_SERVICE_ROLE_KEY="${PV_SERVICE_KEY}" \
     E2E_FIXTURE_PASSWORD="${password}" npm --prefix e2e run fixture:provision) > "${LOGS}/seed.log" 2>&1 \
     || die "Falló la carga del fixture; ver ${LOGS}/seed.log"
  SUPABASE_URL="http://127.0.0.1:${PORT_SUPA}" SUPABASE_SERVICE_ROLE_KEY="${PV_SERVICE_KEY}" SUPABASE_ANON_KEY="${PV_ANON_KEY}" \
    PREVIEW_PASSWORD="${password}" PREVIEW_APP_URL="${PV_APP_URL}" PREVIEW_PILOT_LINK_FILE="${RUN}/pilot-invitation-link" \
    node "${KIT}/seed-preview.mjs" >> "${LOGS}/seed.log" 2>&1 \
    || die "Falló la carga de datos de la vista previa; ver ${LOGS}/seed.log"
  if [[ -f "${SRC}/apps/platform-admin/website.js" ]]; then
    SUPABASE_URL="http://127.0.0.1:${PORT_SUPA}" SUPABASE_ANON_KEY="${PV_ANON_KEY}" PREVIEW_PASSWORD="${password}" \
      WEBSITE_JS="${SRC}/apps/platform-admin/website.js" node "${KIT}/seed-website-marketing.mjs" >> "${LOGS}/seed.log" 2>&1 \
      || die "Falló la carga de datos de Website y Marketing; ver ${LOGS}/seed.log"
  fi
  # BDR: synthetic backup evidence for Super Admin (record_backup_run is owner-only, so it goes
  # straight to the local preview database container; never anything else).
  if [[ -f "${KIT}/seed-backup-recovery.sql" ]] \
     && compgen -G "${SRC}/supabase/migrations/*_bdr_data_export_backup_recovery.sql" >/dev/null; then
    docker exec -i supabase_db_habitta-preview psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q \
      < "${KIT}/seed-backup-recovery.sql" >> "${LOGS}/seed.log" 2>&1 \
      || die "Falló la carga de evidencia sintética de respaldos; ver ${LOGS}/seed.log"
  fi
  touch "${RUN}/seeded"
}

start_services() {
  say "Worker (API) y servidores de las tres plataformas"
  {
    echo "SUPABASE_ANON_KEY=${PV_ANON_KEY}"
    echo "SUPABASE_SERVICE_ROLE_KEY=${PV_SERVICE_KEY}"
    echo "APP_BASE_URL=${PV_APP_URL}"
    echo "CORS_ALLOWED_ORIGINS=${PV_SITE_URL},${PV_APP_URL},${PV_ADMIN_URL}"
    echo "NOTIFICATIONS_EMAIL_MODE=disabled"
    echo "BILLING_PROVIDER=mock"
    echo "LEGAL_ACCEPTANCE_MODE=enforced"
    echo "BUILD_COMMIT=${CANDIDATE_SHA}"
    if [[ -n "${STRIPE_TEST_SECRET_KEY:-}" ]]; then echo "STRIPE_CONNECT_SECRET_KEY=${STRIPE_TEST_SECRET_KEY}"; fi
    if [[ -n "${STRIPE_TEST_CONNECT_WEBHOOK_SECRET:-}" ]]; then echo "STRIPE_CONNECT_WEBHOOK_SECRET=${STRIPE_TEST_CONNECT_WEBHOOK_SECRET}"; fi
  } > "${SRC}/apps/api/.dev.vars"; chmod 600 "${SRC}/apps/api/.dev.vars"
  (cd "${SRC}" && env "${PV_MARK}" setsid nohup node "${KIT}/preview-worker.mjs" "${SRC}/apps/api/.dev.vars" 0.0.0.0 "${PORT_API}" \
     > "${LOGS}/api.log" 2>&1 & echo $! > "${RUN}/api.pid")
  (env "${PV_MARK}" setsid nohup node "${KIT}/serve.mjs" \
     "${SRC}/apps/site:${PORT_SITE}:site" "${SRC}/apps/web/dist:${PORT_APP}:spa" "${SRC}/apps/platform-admin:${PORT_ADMIN}:static" \
     > "${LOGS}/static.log" 2>&1 & echo $! > "${RUN}/static.pid")
  for i in $(seq 1 90); do
    curl -fsS "http://127.0.0.1:${PORT_API}/health" >/dev/null 2>&1 && break
    [[ "${i}" == 90 ]] && die "El Worker no respondió; ver ${LOGS}/api.log"
    sleep 2
  done
  # BDR: the Cron Trigger that generates customer exports, every minute instead of every five, on
  # the local Worker only. wrangler 4 serves the test trigger at /cdn-cgi/handler/scheduled; the old
  # /__scheduled answers 404, which silently kept every export "En cola". Each call is logged.
  local trigger="http://127.0.0.1:${PORT_API}/cdn-cgi/handler/scheduled?cron=*/5+*+*+*+*"
  local first
  first="$(curl -sS -o /dev/null -w '%{http_code}' "${trigger}" || true)"
  [[ "${first}" == 200 ]] \
    || die "La tarea programada del Worker respondió ${first:-sin respuesta}: las exportaciones no avanzarían; ver ${LOGS}/api.log"
  (env "${PV_MARK}" TRIGGER="${trigger}" setsid nohup bash -c \
     'while sleep 60; do echo "$(date -u +%FT%TZ) scheduled http=$(curl -sS -o /dev/null -w "%{http_code}" "${TRIGGER}" || echo none)"; done' \
     > "${LOGS}/scheduler.log" 2>&1 & echo $! > "${RUN}/scheduler.pid")
  for p in ${PORT_SITE} ${PORT_APP} ${PORT_ADMIN}; do
    curl -fsS "http://127.0.0.1:${p}/" >/dev/null || die "El servidor del puerto ${p} no responde; ver ${LOGS}/static.log"
  done
  # The Worker must accept the console's origin, or Altas and Salud fail in the browser.
  curl -fsS -o /dev/null -H "Origin: ${PV_ADMIN_URL}" "http://127.0.0.1:${PORT_API}/health" \
    || die "El Worker rechaza el origen de la consola; ver ${LOGS}/api.log"
}

access_card() {
  local password; password="$(cat "${RUN}/password" 2>/dev/null || echo '(ver run/password)')"
  cat > "${DIR}/ACCESO.txt" <<EOF
HABITTA — VISTA PREVIA AISLADA (candidato ${CANDIDATE_SHA:0:8}, datos sintéticos)

  Sitio comercial   ${PV_SITE_URL}/
  Web App           ${PV_APP_URL}/
  Super Admin       ${PV_ADMIN_URL}/
  Correo capturado  ${PV_MAIL_URL}/      (ningún correo sale a Internet)
  Worker (salud)    ${PV_API_URL}/health

Contraseña de TODAS las cuentas: ${password}

  Super Admin                       habitta-preview-superadmin@example.invalid   -> Super Admin
  Propietario de organización       habitta-e2e-multi-owner@example.invalid      -> Web App
  Administrador de condominio       habitta-e2e-admin@example.invalid            -> Web App
  Revisor de pagos                  habitta-e2e-reviewer@example.invalid         -> Web App
  Propietario residente (A-101)     habitta-e2e-payer@example.invalid            -> Web App
  Familiar (A-102)                  habitta-e2e-family@example.invalid           -> Web App
  Ocupante autorizado (A-102)       habitta-e2e-authorized@example.invalid       -> Web App
  Administrador de otra organización habitta-e2e-cross-org@example.invalid       -> Web App (aislamiento)

Stripe: ${STRIPE_TEST_SECRET_KEY:+modo prueba con la clave indicada}${STRIPE_TEST_SECRET_KEY:-apagado (sin clave de prueba): el panel de pagos con tarjeta lo muestra como no disponible}
EOF
  chmod 600 "${DIR}/ACCESO.txt"
  echo; cat "${DIR}/ACCESO.txt"
}

case "${1:-}" in
  up)
    preflight
    mkdir -p "${DIR}/kit" "${LOGS}" "${RUN}"
    [[ "${KIT}" == "${DIR}/kit" ]] || cp "${KIT}"/preview.sh "${KIT}"/*.mjs "${KIT}"/LEEME.md "${DIR}/kit/" 2>/dev/null || true
    if [[ -f "${SRC}/.preview-sha" && "$(cat "${SRC}/.preview-sha")" == "${CANDIDATE_SHA}" && -f "${RUN}/seeded" ]]; then
      say "Reanudando la vista previa existente"
      (cd "${SRC}" && ${SUPABASE_CLI} start -x studio,imgproxy,vector,logflare) > "${LOGS}/supabase-start.log" 2>&1
      read_keys
    else
      if [[ -d "${SRC}/supabase" ]]; then
        say "Candidato nuevo: se reemplaza la base sintética de la vista previa anterior"
        (cd "${SRC}" && ${SUPABASE_CLI} stop --no-backup) >/dev/null 2>&1 || true
        rm -f "${RUN}/seeded" "${RUN}/supabase.env" "${RUN}/password"
      fi
      prepare_source; start_supabase; install_and_build; seed
    fi
    start_services; access_card ;;
  status)
    docker ps --format '{{.Names}}\t{{.Status}}' | grep '_habitta-preview' || echo 'Supabase de vista previa detenido.'
    for n in api static; do [[ -f "${RUN}/${n}.pid" ]] && kill -0 "$(cat "${RUN}/${n}.pid")" 2>/dev/null && echo "${n}: en marcha" || echo "${n}: detenido"; done
    [[ -f "${DIR}/ACCESO.txt" ]] && cat "${DIR}/ACCESO.txt" ;;
  # The exit status is the real result: non-zero if a port stays busy or Supabase did not stop.
  down)
    rc=0
    stop_processes || rc=1
    stop_supabase || rc=1
    if [[ "${rc}" == 0 ]]; then echo 'Vista previa detenida; los datos se conservan.'
    else echo 'VISTA PREVIA NO DETENIDA POR COMPLETO: revisa los avisos anteriores.' >&2; fi
    exit "${rc}" ;;
  stop-worker)
    if stop_processes; then exit 0; fi
    echo 'WORKER NO DETENIDO POR COMPLETO: revisa los avisos anteriores.' >&2
    exit 1 ;;
  destroy)
    rc=0
    stop_processes || rc=1
    if stop_supabase --no-backup; then
      rm -f "${RUN}/seeded" "${RUN}/supabase.env" "${RUN}/password" "${DIR}/ACCESO.txt"
    else
      rc=1
    fi
    if [[ "${rc}" == 0 ]]; then echo 'Vista previa detenida y sus datos sintéticos borrados. Producción no se toca.'
    else echo 'VISTA PREVIA NO DESTRUIDA POR COMPLETO: revisa los avisos anteriores; los datos que no se pudieron detener se conservan.' >&2; fi
    exit "${rc}" ;;
  *) echo "uso: $0 up|status|down|stop-worker|destroy" >&2; exit 2 ;;
esac
