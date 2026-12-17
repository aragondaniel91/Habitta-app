import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RELEASE_E_FILE, RELEASE_E_REQUIRED, checkReleaseE } from './check-release-e-settings.mjs';

const report = (tests) => ({
  suites: [
    {
      file: RELEASE_E_FILE,
      specs: tests.map(({ title, status = 'expected', last = 'passed' }) => ({
        file: RELEASE_E_FILE,
        title,
        tests: [{ projectName: 'release-e-settings', status, results: [{ status: last }] }],
      })),
    },
  ],
});

test('accepts a report where every Release E journey passed', () => {
  const { problems, passed } = checkReleaseE(
    report(RELEASE_E_REQUIRED.map((title) => ({ title }))),
  );
  assert.deepEqual(problems, []);
  assert.equal(passed, RELEASE_E_REQUIRED.length);
});

test('rejects skipped, failed, missing and undeclared journeys', () => {
  const [first, second, third] = RELEASE_E_REQUIRED;
  const { problems } = checkReleaseE(
    report([
      { title: first, status: 'skipped', last: 'skipped' },
      { title: second, status: 'unexpected', last: 'failed' },
      { title: third },
      { title: 'otra prueba' },
    ]),
  );
  assert.ok(problems.includes(`skipped: ${first}`));
  assert.ok(
    problems.some((problem) => problem.startsWith('did not pass') && problem.endsWith(second)),
  );
  assert.ok(problems.includes(`not run: ${RELEASE_E_REQUIRED[3]}`));
  assert.ok(problems.includes('not declared: otra prueba'));
});

test('rejects an empty report', () => {
  assert.equal(checkReleaseE({ suites: [] }).problems.length, RELEASE_E_REQUIRED.length);
});
