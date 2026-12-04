"""Run the pinned backup and restore steps against disposable synthetic Supabase only."""

import os
from pathlib import Path
import re
import subprocess
import tempfile
import time

REPO = Path(__file__).resolve().parents[2]
CANDIDATE = "a9cc9db1076015438f35557df0b3838212c3d70b"
SOURCE = "postgresql://postgres:postgres@127.0.0.1:54322/postgres"
TARGET = "postgresql://postgres:postgres@127.0.0.1:55322/postgres"
RECONCILE = REPO / "scripts/release/release-a-reconcile.sql"
ENV = {
    **{k: v for k, v in os.environ.items() if not k.startswith(("PG", "SUPABASE_"))},
    "GITHUB_SHA": CANDIDATE,
    "PGSSLMODE": "disable",
}


def workflow_step(workflow, name):
    path = ".github/workflows/" + workflow + ".yml"
    yaml = subprocess.check_output(
        ["git", "show", f"{CANDIDATE}:{path}"], cwd=REPO, text=True
    )
    pattern = rf"^      - name: {re.escape(name)}\n(.*?)(?=^      - |^      #|\Z)"
    match = re.search(pattern, yaml, re.M | re.S)
    if not match or "        run: |\n" not in match[1]:
        raise SystemExit(f"No se encontró el paso fijado: {name}")
    body = match[1].split("        run: |\n", 1)[1]
    return "\n".join(line[10:] for line in body.splitlines())


def bash(body, cwd):
    subprocess.run(["bash", "-euo", "pipefail", "-c", body], cwd=cwd, env=ENV, check=True)


def query(url, *args):
    return subprocess.check_output(
        ["psql", url, "-XqAt", "-v", "ON_ERROR_STOP=1", *args], env=ENV, text=True
    ).strip()


def restore_step(name):
    return workflow_step("database-restore-drill", name).replace(SOURCE, TARGET)


def main():
    if os.environ.get("RELEASE_A_ISOLATED_SYNTHETIC") != "1":
        raise SystemExit("Se requieren dos instancias desechables dedicadas al ensayo sintético.")
    if subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=REPO, text=True).strip() != CANDIDATE:
        raise SystemExit("HEAD debe coincidir con el candidato fijado.")

    identity = "select system_identifier from pg_control_system()"
    if query(SOURCE, "-c", identity) == query(TARGET, "-c", identity):
        raise SystemExit("Origen y destino deben usar clústeres PostgreSQL distintos.")
    for endpoint in (SOURCE, TARGET):
        if not query(endpoint, "-c", "show server_version_num").startswith("17"):
            raise SystemExit("El runbook requiere PostgreSQL 17.")
    if subprocess.check_output(["supabase", "--version"], env=ENV, text=True).strip() != "2.84.2":
        raise SystemExit("El ensayo requiere Supabase CLI 2.84.2.")
    versions = sorted(p.name.split("_", 1)[0] for p in (REPO / "supabase/migrations").glob("*.sql"))
    for endpoint in (SOURCE, TARGET):
        actual = query(endpoint, "-c", "select version from supabase_migrations.schema_migrations order by version")
        if actual.splitlines() != versions:
            raise SystemExit("Historial de migraciones distinto del candidato.")
    if query(SOURCE, "-c", """
        select count(*) > 0 and bool_and(coalesce(email ~ '^habitta-e2e-[^@]+@example[.]invalid$', false))
        from auth.users
    """) != "t":
        raise SystemExit("Origen sin usuarios o con usuarios ajenos al fixture sintético.")
    if query(SOURCE, "-c", """
        select
          exists (select 1 from public.payments where status = 'approved')
          and exists (select 1 from public.payment_allocations)
          and exists (select 1 from public.payment_receipts)
          and exists (select 1 from public.subscriptions)
    """) != "t":
        raise SystemExit("Faltan el pago aprobado, asignación, recibo o suscripción sintéticos.")
    if query(TARGET, "-c", """
        select not exists (select 1 from auth.users)
          and not exists (select 1 from public.condominiums)
          and not exists (select 1 from public.payments)
    """) != "t":
        raise SystemExit("El clúster de destino debe estar recién creado y sin fixture.")

    before = query(SOURCE, "-f", str(RECONCILE))
    with tempfile.TemporaryDirectory(prefix="habitta-release-a-") as directory:
        work = Path(directory)
        (work / ".backup/plain").mkdir(parents=True)
        (work / ".restore/encrypted").mkdir(parents=True)
        ENV["GITHUB_WORKSPACE"] = str(work)
        ENV["BACKUP_ENCRYPTION_PASSPHRASE"] = os.urandom(32).hex()
        # Use the candidate's dump allowlist, Auth separation, metrics and internal manifest.
        dump = workflow_step("database-backup", "Create production logical backup")
        dump = dump[dump.index("supabase db dump --linked --role-only") :]
        dump = dump.replace("--linked", f"--db-url {SOURCE}")
        start = dump.index("test -s supabase/.temp/pooler-url")
        end = dump.index(" -X -qAt", start)
        dump = dump[:start] + f'psql "{SOURCE}"' + dump[end:]
        bash(dump, work)
        bash(
            """
            encrypted=.restore/encrypted/synthetic.tar.gz.enc
            openssl enc -aes-256-cbc -salt -pbkdf2 -iter 250000 \
              -pass env:BACKUP_ENCRYPTION_PASSPHRASE \
              -in .backup/database-backup.tar.gz -out "$encrypted"
            sha256sum "$encrypted" > "$encrypted.sha256"
            rm -r .backup
            """,
            work,
        )
        started = time.monotonic()
        bash("sha256sum --check .restore/encrypted/synthetic.tar.gz.enc.sha256", work)
        checksum = (work / ".restore/encrypted/synthetic.tar.gz.enc.sha256").read_text().split()[0]
        print(f"SHA-256 del respaldo sintético cifrado: {checksum}", flush=True)
        ENV["BACKUP_OBJECT_KEY"] = "synthetic.tar.gz.enc"
        bash(restore_step("Decrypt and validate internal manifest"), work)
        bash(restore_step("Prepare clean restore target"), REPO)
        bash(restore_step("Restore Auth, schema and application data"), REPO)
        bash(restore_step("Verify restored Auth and financial invariants"), REPO)
        if query(TARGET, "-f", str(RECONCILE)) != before:
            raise SystemExit("Las huellas financieras del origen y de la restauración difieren.")
        if query(SOURCE, "-f", str(RECONCILE)) != before:
            raise SystemExit("El origen cambió durante el ensayo; repítelo sin escrituras concurrentes.")
        seconds = time.monotonic() - started
        if seconds > 4 * 3600:
            raise SystemExit(f"Restauración fuera de objetivo: {seconds:.1f} s")
        print(f"Restauración sintética conciliada en {seconds:.1f} s (objetivo: 4 h).")


if __name__ == "__main__":
    main()
