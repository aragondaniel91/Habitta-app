import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { test } from 'node:test';
import {
  classifyResetFailure,
  migrationVersions,
  RESTART_MARK,
} from './reset-financial-fixture.mjs';

// The shape of `supabase db reset` output from CLI 2.84.2 (synthetic, no credentials).
const rebuilt = [
  'Resetting local database...',
  'Recreating database...',
  'Initialising schema...',
  'Applying migration 20261217120000_re_personal_account_profile.sql...',
  RESTART_MARK,
].join('\n');

test('recovers only a gateway failure after the database was rebuilt', () => {
  assert.equal(
    classifyResetFailure(
      `${rebuilt}\nError status 502: An invalid response was received from the upstream server`,
    ),
    'gateway',
  );
  assert.equal(
    classifyResetFailure(`${rebuilt}\nError status 503: no healthy upstream`),
    'gateway',
  );
  assert.equal(classifyResetFailure(`${rebuilt}\nError status 504: timeout`), 'gateway');
});

test('never recovers a migration or schema failure', () => {
  assert.equal(
    classifyResetFailure(
      [
        'Recreating database...',
        'Applying migration 20261217120000_re_personal_account_profile.sql...',
        'ERROR: column "phone" of relation "profiles" already exists (SQLSTATE 42701)',
      ].join('\n'),
    ),
    'other',
  );
});

test('never recovers a gateway status seen before the services were restarted', () => {
  assert.equal(
    classifyResetFailure(
      `Recreating database...\nError status 502: upstream\nfailed to apply migrations`,
    ),
    'other',
  );
  // Restarted, but the error is not a gateway status.
  assert.equal(classifyResetFailure(`${rebuilt}\nfailed to restart supabase_auth_x`), 'other');
  assert.equal(classifyResetFailure(`${rebuilt}\nError status 500: storage error`), 'other');
  assert.equal(classifyResetFailure(`${rebuilt}\nError status 401: unauthorized`), 'other');
});

test('treats empty or missing output as not recoverable', () => {
  assert.equal(classifyResetFailure(''), 'other');
  assert.equal(classifyResetFailure(undefined), 'other');
});

test('derives migration versions the way the CLI and the base suite do', () => {
  assert.deepEqual(
    migrationVersions(['20261217120000_b.sql', 'README.md', '20250101000000_a.sql']),
    ['20250101000000', '20261217120000'],
  );
  const files = readdirSync(new URL('../../supabase/migrations/', import.meta.url));
  const versions = migrationVersions(files);
  assert.ok(versions.length > 0);
  assert.equal(new Set(versions).size, versions.length, 'migration versions are unique');
});
