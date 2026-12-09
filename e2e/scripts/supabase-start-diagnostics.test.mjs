import assert from 'node:assert/strict';
import { test } from 'node:test';
import { annotation, excerpt, sanitize } from './supabase-start-diagnostics.mjs';

const jwt =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.c2lnbmF0dXJlLXZhbHVlLWZvci10ZXN0';

test('removes tokens, keys, passwords, connection credentials and emails', () => {
  const raw = [
    `service_role key: ${jwt}`,
    'Publishable key: sb_publishable_ABCdef123_456',
    'Secret key: sb_secret_ZYXwvu987',
    'DB URL: postgresql://postgres:postgres@127.0.0.1:54322/postgres',
    'Authorization: Bearer abc.def.ghi',
    'JWT_SECRET=super-secret-jwt-token-with-at-least-32-characters-long',
    '{"password": "hunter22", "user": "x"}',
    'invited admin@example.invalid',
    'pulled sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  ].join('\n');
  const clean = sanitize(raw);
  for (const secret of [
    jwt,
    'sb_publishable_ABCdef123_456',
    'sb_secret_ZYXwvu987',
    'postgres:postgres@',
    'abc.def.ghi',
    'super-secret-jwt-token',
    'hunter22',
    'admin@example.invalid',
    '0123456789abcdef0123456789abcdef',
  ]) {
    assert.ok(!clean.includes(secret), `left in place: ${secret}\n${clean}`);
  }
  assert.match(clean, /127\.0\.0\.1:54322\/postgres/);
  assert.match(clean, /"user": "x"/);
});

test('keeps the lines that explain the failure, in order', () => {
  const log = [
    ...Array.from({ length: 50 }, (_, i) => `Pulling layer ${i}`),
    'Applying migration 20261209120300_hab515_c3_person_capabilities.sql...',
    ...Array.from({ length: 30 }, (_, i) => `Starting container ${i}`),
    'ERROR: something went wrong (SQLSTATE 42P01)',
    'At statement 12: create table x',
    'Try rerunning the command with --debug to troubleshoot the error.',
  ].join('\n');
  const lines = excerpt(log);
  const migration = lines.findIndex((line) => line.startsWith('Applying migration'));
  const error = lines.findIndex((line) => line.includes('SQLSTATE 42P01'));
  assert.ok(migration >= 0 && error > migration);
  assert.equal(lines.at(-1), 'Try rerunning the command with --debug to troubleshoot the error.');
  assert.ok(!lines.includes('Pulling layer 3'));
  assert.equal(lines[0], '…');
});

test('stays within the annotation budget and escapes workflow commands', () => {
  const lines = excerpt(
    Array.from({ length: 500 }, (_, i) => `error ${i} ${'x'.repeat(300)}`).join('\n'),
  );
  assert.ok(lines.join('\n').length <= 3600);
  const line = annotation('Supabase start', ['50% done', 'next']);
  assert.equal(line, '::error title=Supabase start::50%25 done%0Anext');
});
