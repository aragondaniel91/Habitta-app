import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  checkBaseline,
  checkConfig,
  checkCoverage,
  checkResult,
  readCoverage,
} from './check-release-a-coverage.mjs';

const coverage = readCoverage();
const fixture = JSON.parse(
  readFileSync(new URL('../fixtures/financial.fixture.json', import.meta.url), 'utf8'),
);
const readSpec = (file) => {
  try {
    return readFileSync(new URL(`../tests/${file}`, import.meta.url), 'utf8');
  } catch {
    return null;
  }
};
const env = {
  E2E_SUPABASE_URL: 'http://127.0.0.1:54321',
  E2E_SUPABASE_ANON_KEY: 'anon',
  E2E_FIXTURE_PASSWORD: 'synthetic-password',
  E2E_ADMIN_EMAIL: 'habitta-e2e-admin@example.invalid',
  E2E_ADMIN_PASSWORD: 'synthetic-password',
  E2E_API_BASE_URL: 'http://127.0.0.1:8787',
};
const entry = (
  { file, title },
  status = 'expected',
  last = 'passed',
  project = coverage.project,
) => ({
  title: file,
  file,
  suites: [
    {
      title: 'describe',
      specs: [
        { title, file, tests: [{ projectName: project, status, results: [{ status: last }] }] },
      ],
    },
  ],
});
const report = (entries) => ({ suites: entries, errors: [] });
const passing = () => coverage.required.map((item) => entry(item));

test('the declaration is consistent and points at real tests', () => {
  assert.equal(coverage.required.length, 16);
  assert.equal(coverage.excluded.length, 4);
  assert.deepEqual(checkCoverage(coverage), []);
  assert.deepEqual(checkConfig(coverage, env, readSpec, fixture), []);
});

test('any missing variable fails the configuration', () => {
  for (const name of Object.keys(env))
    assert.notDeepEqual(checkConfig(coverage, { ...env, [name]: '' }, readSpec, fixture), [], name);
});

test('non-local or non-synthetic configuration fails', () => {
  for (const change of [
    { E2E_SUPABASE_URL: 'https://kgsfaahixbcwcmykmhat.supabase.co' },
    { E2E_API_BASE_URL: 'https://habitta-api-prod.aragondaniel91.workers.dev' },
    { E2E_BASE_URL: 'https://app.mihabitta.com' },
    { E2E_ADMIN_EMAIL: 'someone@example.com' },
    { E2E_ADMIN_PASSWORD: 'other-password' },
  ])
    assert.notDeepEqual(checkConfig(coverage, { ...env, ...change }, readSpec, fixture), []);
});

test('a removed spec or a renamed test fails the configuration', () => {
  assert.ok(checkConfig(coverage, env, () => null, fixture).length >= 16);
  assert.ok(checkConfig(coverage, env, () => 'renamed', fixture).length >= 16);
});

test('only sixteen passed runs are accepted', () => {
  assert.deepEqual(checkResult(coverage, report(passing())), []);
  const [first, ...rest] = coverage.required;
  for (const [status, last] of [
    ['skipped', 'skipped'],
    ['unexpected', 'failed'],
    ['unexpected', 'timedOut'],
    ['expected', 'failed'],
    ['skipped', null],
  ])
    assert.equal(
      checkResult(
        coverage,
        report([entry(first, status, last), ...rest.map((item) => entry(item))]),
      ).length,
      1,
      status,
    );
  assert.equal(checkResult(coverage, report(passing().slice(1))).length, 1);
  assert.equal(checkResult(coverage, report([...passing(), passing()[0]])).length, 1);
  assert.equal(checkResult(coverage, report([])).length, 16);
  assert.equal(
    checkResult(
      coverage,
      report(
        coverage.required.map((item) => entry(item, 'expected', 'passed', 'financial-chromium')),
      ),
    ).length,
    16,
  );
  assert.equal(
    checkResult(coverage, { ...report(passing()), errors: [{ message: 'web server failed' }] })
      .length,
    1,
  );
});

test('an unclassified skip or a vanished exclusion fails the baseline', () => {
  const skipped = [...coverage.required, ...coverage.excluded].map((item) =>
    entry(item, 'skipped', 'skipped', 'financial-chromium'),
  );
  assert.deepEqual(checkBaseline(coverage, report(skipped)), []);
  const unknown = entry(
    { file: 'financial-new.spec.ts', title: 'nuevo' },
    'skipped',
    'skipped',
    'financial-chromium',
  );
  assert.equal(checkBaseline(coverage, report([...skipped, unknown])).length, 1);
  assert.equal(checkBaseline(coverage, report(skipped.slice(0, -1))).length, 1);
});

test('the command exits non-zero without configuration, report or mode', () => {
  const script = fileURLToPath(new URL('./check-release-a-coverage.mjs', import.meta.url));
  for (const args of [['config'], ['result', '/nonexistent.json'], ['baseline'], []])
    assert.equal(
      spawnSync(process.execPath, [script, ...args], { env: {} }).status,
      1,
      args.join(' '),
    );
});
