import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// BDR: the scripts and workflows that produce backup evidence. Nothing here reaches a real
// database, bucket or cloud account; the workflows are checked as written and the scripts run
// against recorded inputs and stand-ins.
const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const load = async (path: string) => import(new URL(path, root).href);

const databaseBackup = read('.github/workflows/database-backup.yml');
const objectBackup = read('.github/workflows/object-storage-backup.yml');
const drill = read('.github/workflows/database-restore-drill.yml');

describe('object consistency between the database and R2', () => {
  it('counts verified, missing, mismatched and unreferenced objects without naming them', async () => {
    const { compare } = await load('scripts/backup/object-consistency.mjs');
    const references = [
      'payments/a\taaa',
      'payments/b\tbbb',
      'maintenance/c\t',
      'expenses/d\tddd',
    ].join('\n');
    const inventory = [
      'payments/a\taaa\t10',
      'payments/b\tXXX\t20',
      'maintenance/c\tccc\t30',
      'orphan/e\teee\t40',
      'exports/x/y.zip\tfff\t50',
    ].join('\n');
    const result = compare(references, inventory);
    expect(result).toEqual({
      objects: 5,
      bytes: 150,
      references: 4,
      verified_checksums: 1,
      without_recorded_checksum: 1,
      missing_objects: 1,
      checksum_mismatches: 1,
      unreferenced_objects: 1,
      transient_objects: 1,
    });
    expect(JSON.stringify(result)).not.toMatch(/payments\/|orphan|maintenance/);
  });

  it('refuses malformed inputs instead of reporting a clean bucket', async () => {
    const { compare } = await load('scripts/backup/object-consistency.mjs');
    expect(() => compare('a\tb', 'only-a-key')).toThrow('malformed line');
  });
});

describe('R2 retention check', () => {
  const rule = (prefix: string, days: number, enabled = true) => ({
    id: prefix || 'all',
    enabled,
    conditions: { prefix },
    deleteObjectsTransition: { condition: { type: 'Age', maxAge: days * 86_400 } },
  });

  it('accepts the declared daily and monthly retention', async () => {
    const { checkLifecycle } = await load('scripts/backup/r2-lifecycle-check.mjs');
    expect(
      checkLifecycle(
        { result: { rules: [rule('daily/', 30), rule('monthly/', 372), rule('objects/', 30)] } },
        30,
        12,
      ),
    ).toMatchObject({ ok: true, daily_days: 30, monthly_days: 372 });
  });

  it('flags missing, different, disabled and bucket-wide rules', async () => {
    const { checkLifecycle } = await load('scripts/backup/r2-lifecycle-check.mjs');
    expect(checkLifecycle({ result: { rules: [] } }, 30, 12).reason).toBe(
      'daily_rule_missing,monthly_rule_missing',
    );
    expect(
      checkLifecycle({ result: { rules: [rule('daily/', 7), rule('monthly/', 372)] } }, 30, 12)
        .reason,
    ).toBe('daily_retention_differs');
    expect(
      checkLifecycle(
        { result: { rules: [rule('daily/', 30, false), rule('monthly/', 372)] } },
        30,
        12,
      ).reason,
    ).toBe('daily_rule_missing');
    expect(
      checkLifecycle(
        { result: { rules: [rule('daily/', 30), rule('monthly/', 372), rule('', 30)] } },
        30,
        12,
      ).reason,
    ).toBe('bucket_wide_deletion_rule');
    expect(checkLifecycle(null, 30, 12)).toEqual({ ok: false, reason: 'lifecycle_unreadable' });
  });
});

const canRun =
  process.platform !== 'win32' && spawnSync('bash', ['-c', 'command -v jq']).status === 0;

describe.skipIf(!canRun)('recording a run', () => {
  const run = (env: Record<string, string>) => {
    const dir = mkdtempSync(join(tmpdir(), 'bdr-record-'));
    // psql stand-in: records its arguments and the SQL it received.
    writeFileSync(
      join(dir, 'psql'),
      '#!/usr/bin/env bash\nprintf "%s\\n" "$@" > "$STUB/args"\ncat > "$STUB/sql"\n',
    );
    chmodSync(join(dir, 'psql'), 0o755);
    const result = spawnSync('bash', [new URL('scripts/backup/record-run.sh', root).pathname], {
      env: {
        PATH: `${dir}:${process.env.PATH}`,
        STUB: dir,
        RECORD_DB_URL: 'postgresql://x@db.invalid/postgres',
        ...env,
      },
      encoding: 'utf8',
    });
    const file = (name: string) => {
      try {
        return readFileSync(join(dir, name), 'utf8');
      } catch {
        return '';
      }
    };
    return { status: result.status, stderr: result.stderr, args: file('args'), sql: file('sql') };
  };

  it('passes every value as a psql variable, never inside the SQL text', () => {
    const result = run({
      RUN_KIND: 'database',
      RUN_STATUS: 'succeeded',
      RUN_STARTED_AT: '2026-12-13T07:00:00Z',
      RUN_OBJECT_KEY: "daily/2026/12/13/x'; drop table x; --.tar.gz.enc",
      RUN_DETAILS: '{"auth_users":3}',
      GITHUB_REPOSITORY: 'aragondaniel91/Habitta-app',
      GITHUB_RUN_ID: '42',
    });
    expect(result.status).toBe(0);
    expect(result.sql).toContain('habitta_internal.record_backup_run(');
    expect(result.sql).not.toContain('drop table');
    expect(result.args).toContain("object_key=daily/2026/12/13/x'; drop table x; --.tar.gz.enc");
    expect(result.args).toContain(
      'run_reference=https://github.com/aragondaniel91/Habitta-app/actions/runs/42',
    );
  });

  it('refuses unknown kinds and details that are not a small JSON object', () => {
    expect(
      run({ RUN_KIND: 'everything', RUN_STATUS: 'succeeded', RUN_STARTED_AT: 'x' }).status,
    ).toBe(2);
    expect(
      run({
        RUN_KIND: 'database',
        RUN_STATUS: 'succeeded',
        RUN_STARTED_AT: 'x',
        RUN_DETAILS: '[1,2]',
      }).status,
    ).toBe(2);
    expect(
      run({
        RUN_KIND: 'database',
        RUN_STATUS: 'succeeded',
        RUN_STARTED_AT: 'x',
        RUN_DETAILS: `{"a":"${'x'.repeat(400)}"}`,
      }).status,
    ).toBe(2);
  });
});

describe('backup workflows record evidence instead of assuming it', () => {
  it('records the database backup only after the encrypted upload, and records failures too', () => {
    const upload = databaseBackup.indexOf('- name: Upload encrypted backup to private R2');
    const record = databaseBackup.indexOf('- name: Record backup evidence');
    expect(upload).toBeGreaterThan(0);
    expect(record).toBeGreaterThan(upload);
    const step = databaseBackup.slice(
      record,
      databaseBackup.indexOf('- name: Fail when the independent copy failed'),
    );
    expect(step).toContain('if: ${{ always() }}');
    expect(step).toContain('RUN_STATUS=succeeded');
    expect(step).toContain('RUN_STATUS=failed');
  });

  it('only counts an independent copy once its bytes are read back and match', () => {
    for (const workflow of [databaseBackup, objectBackup]) {
      const step = workflow.slice(workflow.indexOf('independent storage'));
      expect(step).toMatch(/sha256sum [^\n]*offsite-check\.enc/);
      expect(step).toContain('Not configured');
    }
  });

  it('keeps the monthly copy apart from the 30-day daily prefix', () => {
    expect(databaseBackup).toContain('MONTHLY_PREFIX="monthly/');
    expect(objectBackup).toContain('monthly/objects/');
  });

  it('checks the R2 lifecycle against the policy stored in the database', () => {
    expect(databaseBackup).toContain('node scripts/backup/r2-lifecycle-check.mjs');
    expect(databaseBackup).toContain('from habitta_internal.backup_settings');
  });

  it('archives files only encrypted and never backs up transient customer exports', () => {
    const encrypt = objectBackup.indexOf('openssl enc -aes-256-cbc');
    const upload = objectBackup.indexOf('- name: Upload encrypted archive');
    expect(encrypt).toBeGreaterThan(0);
    expect(upload).toBeGreaterThan(encrypt);
    expect(objectBackup.slice(encrypt, upload)).toContain('rm -rf .objects/archive');
    expect(objectBackup).toContain("--exclude 'exports/*'");
    expect(objectBackup).toContain('Remove local object material');
  });

  it('stops quietly without credentials so a missing setup is shown as not verifiable', () => {
    const check = objectBackup.slice(
      objectBackup.indexOf('- name: Check that file backups are configured'),
      objectBackup.indexOf('- uses: actions/checkout@v4'),
    );
    expect(check).toContain("echo 'ready=false'");
    expect(check).toContain('exit 0');
    expect(objectBackup).toContain('HABITTA_PROD_PROJECT_REF: kgsfaahixbcwcmykmhat');
  });

  it('compares stored files with database references, excluding proofs removed by retention', () => {
    expect(objectBackup).toContain('node scripts/backup/object-consistency.mjs');
    expect(objectBackup).toContain('payment_proof_storage_lifecycle');
    for (const table of [
      'payment_proofs',
      'expense_attachments',
      'announcement_attachments',
      'community_document_versions',
      'governance_attachments',
      'maintenance_attachments',
      'service_request_attachments',
    ])
      expect(objectBackup).toContain(`public.${table}`);
  });

  it('never prints secrets or traces commands', () => {
    for (const workflow of [databaseBackup, objectBackup, drill]) {
      expect(workflow).not.toMatch(/set -x|set -o xtrace/);
      expect(workflow).not.toMatch(
        /echo[^\n]*\$\{?(SUPABASE_DB_PASSWORD|BACKUP_ENCRYPTION_PASSPHRASE|AWS_SECRET_ACCESS_KEY|CLOUDFLARE_API_TOKEN)/,
      );
    }
  });

  it('records the restore drill with its duration and the backup it restored', () => {
    const step = drill.slice(
      drill.indexOf('- name: Record drill evidence'),
      drill.indexOf('- name: Upload encrypted rehearsal reports'),
    );
    expect(step).toContain('RUN_KIND=restore_drill');
    expect(step).toContain('RUN_BACKUP_CREATED_AT');
    expect(step).toContain('if: ${{ always() }}');
    expect(drill).toContain('DRILL_STARTED_AT=');
  });

  it('extracts a condominium only from the isolated copy and only encrypted', () => {
    const step = drill.slice(
      drill.indexOf('- name: Extract condominium recovery snapshot'),
      drill.indexOf('- name: Upload encrypted condominium snapshot'),
    );
    expect(step).toContain("DB_URL='postgresql://postgres:postgres@127.0.0.1:54322/postgres'");
    expect(step).toContain('condominium-snapshot.jsonl.enc');
    expect(read('scripts/recovery/condominium-recovery.sh')).toContain('openssl enc -aes-256-cbc');
  });
});

describe('recovery scripts are safe by default', () => {
  const objectScript = read('scripts/recovery/restore-object.sh');
  const condominiumScript = read('scripts/recovery/condominium-recovery.sh');

  it('verifies a recovered document against the recorded checksum before anything else', () => {
    expect(objectScript.indexOf('Checksum mismatch')).toBeLessThan(
      objectScript.indexOf('curl -sS -o "$work/result.json"'),
    );
    expect(objectScript).toContain('APPLY:-false');
    expect(objectScript).toContain('CONFIRM:-}" == "RESTORE-OBJECT"');
    expect(objectScript).toContain('REC-[A-Z0-9]{8}');
  });

  it('never writes to R2 directly: no GET-then-PUT, only the conditional, authorized route', () => {
    expect(objectScript).not.toMatch(/wrangler r2 object (put|get)/);
    expect(objectScript).toContain('SUPER_ADMIN_TOKEN');
    expect(objectScript).toContain('/v1/platform/recovery/objects/restore');
  });

  it('applies a condominium recovery in one transaction, with the reviewed fingerprint and confirmation', () => {
    expect(condominiumScript).toContain('CONFIRM:-}" == "RECOVER-CONDOMINIUM"');
    expect(condominiumScript).toContain('EXPECTED_FINGERPRINT');
    expect(condominiumScript).toMatch(
      /begin;\s+select habitta_internal\.condominium_recovery_apply/,
    );
  });

  it('keeps the R2 retention change behind an explicit confirmation', () => {
    const lifecycle = read('scripts/backup/configure-r2-lifecycle.sh');
    expect(lifecycle).toContain('APPLY:-false');
    expect(lifecycle).toContain('CONFIRM:-}" != "SET-BACKUP-RETENTION"');
    expect(lifecycle).not.toMatch(/echo[^\n]*CLOUDFLARE_API_TOKEN/);
  });
});
