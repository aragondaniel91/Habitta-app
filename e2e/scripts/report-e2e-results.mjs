// Publishes per-test evidence from a Playwright JSON report as job annotations, which can be read
// without access to the raw logs.
//   node report-e2e-results.mjs <report.json> <label> [file regex]
// With a file regex, one notice per matching test (status and final attempt) and a failure if any
// of them did not pass on its first attempt or is missing. Without one, a single summary notice.
import { readFileSync } from 'node:fs';
import { collectTests } from './check-release-a-coverage.mjs';

const [path, label, pattern] = process.argv.slice(2);
let report;
try {
  report = JSON.parse(readFileSync(path, 'utf8'));
} catch {
  console.log(`::error title=${label}::report missing or unreadable: ${path}`);
  process.exit(1);
}
const tests = collectTests(report);
const count = (status) => tests.filter((test) => test.status === status).length;
const summary =
  `${tests.length} tests: ${count('expected')} passed, ${count('flaky')} passed after a retry, ` +
  `${count('unexpected')} failed, ${count('skipped')} skipped`;

if (!pattern) {
  console.log(`::notice title=${label}::${summary}`);
  process.exit(0);
}

const selected = tests.filter((test) => new RegExp(pattern).test(test.file));
const lines = selected.map(
  (test) => `${test.file} › ${test.title} [${test.project}]: ${test.status}/${test.last}`,
);
console.log(`::notice title=${label}::${[summary, ...lines].join('%0A')}`);
const problems = selected.filter((test) => test.status !== 'expected' || test.last !== 'passed');
if (!selected.length) console.log(`::error title=${label}::no test matched ${pattern}`);
for (const test of problems)
  console.log(
    `::error title=${label}::not passed on the first attempt: ${test.file} › ${test.title}`,
  );
process.exit(selected.length && !problems.length ? 0 : 1);
