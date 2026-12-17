import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { annotation, excerpt } from './supabase-start-diagnostics.mjs';

/*
 * Rebuilds the local Supabase database from this checkout's migrations (`supabase db reset`).
 *
 * Recovery from one known lab failure (PR #656, run 49989927207, both attempts). Supabase CLI
 * 2.84.2 resets in this order (internal/db/reset/reset.go):
 *   1. recreate the database container and apply every migration;
 *   2. print "Restarting containers..." and restart Storage, Auth, Realtime and the pooler;
 *   3. seed `[storage.buckets]`, which first lists the buckets through the Kong gateway
 *      (GET /storage/v1/bucket).
 * When the gateway still routes to the containers as they were before step 2, step 3 fails with
 * "Error status 502" and the gateway keeps failing for Auth too (the base suite then waited 180 s
 * for /auth/v1/health). The database itself is already rebuilt at that point.
 *
 * Only that failure is recovered, and only once. The gateway is restarted, every service must
 * answer through it, the failed step (`supabase seed buckets`) is run again and must succeed, and
 * the database must carry exactly this checkout's migrations. Any other failure, or any failure
 * during the recovery, stops the run as before. Nothing here repeats a test or provisioning.
 */

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

export const RESTART_MARK = 'Restarting containers...';
const GATEWAY_STATUS = /Error status 50[234]\b/;

/**
 * 'gateway' only when the CLI got past the database rebuild and the restart of the services and
 * then failed on a 502/503/504 from the local gateway. Everything else is 'other'.
 */
export function classifyResetFailure(output) {
  const text = String(output ?? '');
  const restartAt = text.lastIndexOf(RESTART_MARK);
  if (restartAt < 0) return 'other';
  return GATEWAY_STATUS.test(text.slice(restartAt)) ? 'gateway' : 'other';
}

/** Migration versions as the CLI derives them from the file names (`<version>_<name>.sql`). */
export function migrationVersions(fileNames) {
  return fileNames
    .filter((name) => name.endsWith('.sql'))
    .map((name) => name.replace(/_.*$/, ''))
    .sort();
}

const fail = (message) => {
  throw new Error(`Financial E2E reset refused: ${message}`);
};

const run = (command, args, options = {}) =>
  spawnSync(command, args, { cwd: ROOT, encoding: 'utf8', ...options });

/** Runs the CLI with its output shown as before, and kept for the classification. */
function runShown(command, args) {
  const result = run(command, args, { stdio: ['inherit', 'pipe', 'pipe'] });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  return { ...result, output: `${result.stdout ?? ''}\n${result.stderr ?? ''}` };
}

/** The one running container whose name starts with `prefix` (this project's stack), or null. */
function containerNamed(prefix) {
  const listed = run('docker', ['ps', '--filter', `name=${prefix}`, '--format', '{{.Names}}']);
  const names = (listed.stdout ?? '').split('\n').filter((name) => name.startsWith(prefix));
  return names.length === 1 ? names[0] : null;
}

/** Names, states and the tail of every container that is not up and healthy; sanitized. */
function publishContainerState(title) {
  const listed = run('docker', [
    'ps',
    '-a',
    '--filter',
    'name=supabase_',
    '--format',
    '{{.Names}}  {{.Status}}',
  ]);
  const lines = [listed.stdout ?? ''];
  for (const row of (listed.stdout ?? '').split('\n').filter(Boolean)) {
    if (/ Up .*\(healthy\)| Up [^(]*$/.test(row)) continue;
    const name = row.split(/\s+/)[0];
    const logs = run('docker', ['logs', '--tail', '30', name]);
    lines.push(`--- ${name} (last 30 lines)`, logs.stdout ?? '', logs.stderr ?? '');
  }
  console.log(annotation(title, excerpt(lines.join('\n'), 60)));
}

// The same local-only connection the base suite uses to check the schema.
const LOCAL_DB_URL = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

function assertMigrations() {
  const applied = run('psql', [
    LOCAL_DB_URL,
    '-XAtq',
    '-c',
    'select version from supabase_migrations.schema_migrations order by 1',
  ]);
  if (applied.status !== 0) fail('could not read the applied migrations');
  const actual = (applied.stdout ?? '').split('\n').filter(Boolean).sort();
  const expected = migrationVersions(readdirSync(join(ROOT, 'supabase', 'migrations')));
  if (actual.join('\n') !== expected.join('\n')) {
    fail(`the database carries ${actual.length} migrations, this checkout has ${expected.length}`);
  }
  console.log(`local database carries exactly this checkout's ${expected.length} migrations`);
}

function recoverGateway(resetOutput) {
  console.log(
    annotation('Supabase reset', [
      'the reset stopped at the gateway after rebuilding the database; recovering once',
      ...excerpt(resetOutput, 20),
    ]).replace(/^::error/, '::warning'),
  );
  const gateway = containerNamed('supabase_kong_');
  if (!gateway) fail('the local gateway container was not found');
  if (run('docker', ['restart', gateway], { stdio: 'inherit' }).status !== 0) {
    fail(`could not restart ${gateway}`);
  }
  const ready = run('bash', ['e2e/scripts/wait-for-local-supabase.sh', 'Supabase reset recovery'], {
    stdio: 'inherit',
  });
  if (ready.status !== 0) {
    publishContainerState('Supabase reset recovery containers');
    fail('the local services did not answer after restarting the gateway');
  }
  // The step that failed, run again: it must succeed now.
  const seed = runShown('supabase', ['seed', 'buckets', '--local']);
  if (seed.status !== 0) {
    publishContainerState('Supabase reset recovery containers');
    fail(`supabase seed buckets exited with status ${seed.status} after the gateway restart`);
  }
  assertMigrations();
  console.log(
    '::notice title=Supabase reset::recovered: gateway restarted, buckets seeded, schema checked',
  );
}

function main() {
  const fixture = JSON.parse(
    readFileSync(new URL('../fixtures/financial.fixture.json', import.meta.url), 'utf8'),
  );
  const supabaseUrl = process.env.SUPABASE_URL;
  const confirmation = process.env.E2E_CONFIRM_RESET;

  if (!supabaseUrl) fail('SUPABASE_URL is required');

  const target = new URL(supabaseUrl);
  const localHosts = new Set(['127.0.0.1', 'localhost']);
  if (!localHosts.has(target.hostname) || target.port !== '54321') {
    fail(`only the local Supabase API at localhost:54321 is allowed, received ${target.host}`);
  }

  if (confirmation !== fixture.fixtureId) {
    fail(`E2E_CONFIRM_RESET must exactly equal ${fixture.fixtureId}`);
  }

  const result = spawnSync('supabase', ['db', 'reset', '--local'], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['inherit', 'pipe', 'pipe'],
  });
  // Shown as before, and kept to tell a gateway failure from any other.
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;

  if (result.error) {
    fail(`could not start the Supabase CLI: ${result.error.message}`);
  }

  if (result.status !== 0) {
    if (classifyResetFailure(output) !== 'gateway') {
      console.log(annotation('Supabase reset', excerpt(output, 30)));
      fail(`supabase db reset exited with status ${result.status}`);
    }
    recoverGateway(output);
  }

  console.log(`local Supabase reset completed for ${fixture.fixtureId}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
