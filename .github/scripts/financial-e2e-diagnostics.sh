#!/usr/bin/env bash
# TEMPORARY Release A diagnostic (PR #645). Runs only after a Financial E2E step has already
# failed and never changes the job result. HAB-528: the job log is public, so nothing raw is
# printed. Each source is reduced to allowlisted lines, redacted, truncated and capped; a final
# gate suppresses the whole report if anything that looks sensitive survives the redaction.
#
# Usage: financial-e2e-diagnostics.sh worker|supabase
set -uo pipefail

mode="${1:-}"
case "$mode" in worker | supabase) ;; *)
  echo "usage: $0 worker|supabase" >&2
  exit 2
  ;;
esac

report="$(mktemp)"
trap 'rm -f "$report"' EXIT
workspace="${GITHUB_WORKSPACE:-$PWD}"
marker="${RUNNER_TEMP:-/tmp}/financial-e2e-diagnostic-start"
max_line=240

# Exact values known to this job. They are never printed; they only feed redaction and the gate.
known_values=()
for name in SUPABASE_SERVICE_ROLE_KEY E2E_SUPABASE_ANON_KEY E2E_FIXTURE_PASSWORD E2E_ADMIN_PASSWORD; do
  value="${!name:-}"
  if [ "${#value}" -ge 8 ]; then known_values+=("$value"); fi
done

redact() {
  local line value
  while IFS= read -r line; do
    for value in "${known_values[@]}"; do line="${line//"$value"/[redacted]}"; done
    printf '%s\n' "$line"
  done | sed -E \
    -e 's/\x1b\[[0-9;]*[A-Za-z]//g' \
    -e 's/eyJ[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]*){0,2}/[jwt]/g' \
    -e 's/sb_(secret|publishable)_[A-Za-z0-9_-]+/[key]/g' \
    -e 's/([Bb]earer|[Bb]asic)[[:space:]]+[^[:space:]"'"'"',}]+/\1 [redacted]/g' \
    -e 's/((api[-_]?key|apikey|access_token|refresh_token|token|secret|password|passwd|authorization|cookie|signature|code_verifier)["'"'"']?[[:space:]]*[:=][[:space:]]*["'"'"']?)[^[:space:]"'"'"'&,;}]+/\1[redacted]/Ig' \
    -e 's/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/[email]/g' \
    -e 's/\b[A-Fa-f0-9]{32,}\b/[hex]/g' \
    -e "s/^(.{$max_line}).+$/\1 [truncated]/"
}

# Allowlist + cap: only lines that match $1, at most $2 of them (the last ones).
pick() { grep -E -i -- "$1" | tail -n "$2" | redact; }

section() { printf '\n## %s\n' "$1" >>"$report"; }

if [ "$mode" = worker ]; then
  section 'Wrangler logs (allowlisted lines only)'
  shopt -s nullglob
  logs=("$HOME"/.config/.wrangler/logs/wrangler-*.log)
  if [ "${#logs[@]}" -eq 0 ]; then
    echo 'no wrangler log found' >>"$report"
  fi
  for log in "${logs[@]}"; do
    printf -- '--- %s (%s lines)\n' "$(basename "$log")" "$(wc -l <"$log")" >>"$report"
    pick '✘|\[error\]|error:|exception|uncaught|unhandled|fatal|panic|deadlock|esbuild|rebuild|reload|watch|detected|change|bundl|build (fail|error)|exit(ed)? |code [0-9]+|signal|SIG[A-Z]+|EMFILE|ENOSPC|ENOMEM|EADDRINUSE|ECONNRESET|broken pipe|disconnected|workerd|miniflare|shutting|teardown|^ *at ' 120 <"$log" >>"$report"
  done

  section 'Files and directories changed under the workspace since the suite started'
  if [ -f "$marker" ]; then
    # Paths only, never contents. Directory mtimes matter: esbuild's watcher also reacts to
    # changes in the directory listings it read while resolving modules.
    find "$workspace" \( -name node_modules -o -name .git \) -prune -o -newer "$marker" -print 2>/dev/null |
      sed -E "s#^$workspace/?#./#" |
      awk '/^\.\/e2e\/(test-results|playwright-report)\// { results++; next } { print } END { if (results) print "(+" results " entries under e2e/test-results or e2e/playwright-report)" }' |
      head -n 80 | redact >>"$report"
    echo "inotify max_user_watches=$(cat /proc/sys/fs/inotify/max_user_watches 2>/dev/null) max_user_instances=$(cat /proc/sys/fs/inotify/max_user_instances 2>/dev/null)" >>"$report"
  else
    echo 'start marker missing' >>"$report"
  fi

  section 'Resources (process names only, no arguments)'
  free -m 2>/dev/null | redact >>"$report"
  ps -eo comm=,rss= --sort=-rss 2>/dev/null | head -n 12 | redact >>"$report"
  sudo -n dmesg 2>/dev/null | pick 'out of memory|oom-kill|oom_reaper|killed process' 10 >>"$report"
fi

if [ "$mode" = supabase ]; then
  section 'Supabase containers (state, health, image registry)'
  for id in $(docker ps -aq --filter 'name=supabase_' 2>/dev/null); do
    docker inspect -f '{{.Name}} image={{.Config.Image}} status={{.State.Status}} health={{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}} oom={{.State.OOMKilled}} exit={{.State.ExitCode}} restarts={{.RestartCount}} started={{.State.StartedAt}} finished={{.State.FinishedAt}}' "$id" 2>/dev/null | redact >>"$report"
  done

  section 'Supabase service logs, last 15 min (allowlisted lines only)'
  for service in kong storage auth rest realtime db; do
    for name in $(docker ps -a --format '{{.Names}}' --filter "name=supabase_${service}_" 2>/dev/null); do
      printf -- '--- %s\n' "$name" >>"$report"
      docker logs --since 15m "$name" 2>&1 | pick '502|50[034]|upstream|refused|reset by peer|timed? ?out|unhealthy|no live upstreams|connect\(\)|fatal|panic|could not|failed|error' 15 >>"$report"
    done
  done

  section 'Resources'
  free -m 2>/dev/null | redact >>"$report"
  df -h / 2>/dev/null | redact >>"$report"
  sudo -n dmesg 2>/dev/null | pick 'out of memory|oom-kill|oom_reaper|killed process' 10 >>"$report"
fi

# Final gate: anything still resembling a credential, token or personal datum suppresses everything.
leak=0
for value in "${known_values[@]}"; do
  if grep -qF -- "$value" "$report"; then leak=1; fi
done
if grep -Eqi 'eyJ[A-Za-z0-9_-]{8,}|sb_(secret|publishable)_|(bearer|basic) +[^[ ]|service_role[^ ]*[:=] *[A-Za-z0-9]|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|-----BEGIN|ghp_|github_pat_|gh[osu]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}' "$report"; then
  leak=1
fi

echo "::group::Financial E2E diagnostic ($mode) — filtered, HAB-528"
if [ "$leak" -ne 0 ]; then
  echo 'DIAGNOSTIC SUPPRESSED: the filter found residual sensitive-looking content; nothing was printed.'
else
  cat "$report"
fi
echo '::endgroup::'
exit 0
