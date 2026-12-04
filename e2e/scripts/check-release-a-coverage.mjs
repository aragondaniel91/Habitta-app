// Gate for the Release A required E2E tests. A skipped, missing, renamed or duplicated required test
// is a failure, never a pass.
//   config            environment and specs are ready (before running)
//   baseline <json>   every test skipped by the general run is classified in coverage.json
//   result <json>     every required test ran and passed
import { appendFileSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const key = ({ file, title }) => `${basename(file)} › ${title}`;

export function readCoverage() {
  return JSON.parse(readFileSync(new URL('../release-a/coverage.json', import.meta.url), 'utf8'));
}

export function collectTests(report) {
  const found = [];
  const visit = (suite) => {
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) {
        found.push({
          file: basename(spec.file ?? suite.file ?? ''),
          title: spec.title,
          project: test.projectName,
          status: test.status,
          last: test.results?.at(-1)?.status ?? null,
        });
      }
    }
    for (const child of suite.suites ?? []) visit(child);
  };
  for (const suite of report.suites ?? []) visit(suite);
  return found;
}

export function checkCoverage(coverage) {
  const problems = [];
  const all = [...coverage.required, ...coverage.excluded];
  const keys = all.map(key);
  if (!coverage.required.length) problems.push('no required tests are declared');
  for (const name of new Set(keys.filter((name, index) => keys.indexOf(name) !== index)))
    problems.push(`declared more than once: ${name}`);
  for (const entry of all)
    if (!entry.reason?.trim()) problems.push(`declared without a reason: ${key(entry)}`);
  return problems;
}

export function checkConfig(coverage, env, readSpec, fixture) {
  const problems = checkCoverage(coverage);
  const admin = fixture.users.find((user) => user.key === 'administrator')?.email;
  for (const name of [
    'E2E_SUPABASE_URL',
    'E2E_SUPABASE_ANON_KEY',
    'E2E_FIXTURE_PASSWORD',
    'E2E_ADMIN_EMAIL',
    'E2E_ADMIN_PASSWORD',
    'E2E_API_BASE_URL',
  ])
    if (!env[name]) problems.push(`missing environment: ${name}`);
  if (
    env.E2E_SUPABASE_URL &&
    !/^http:\/\/(127\.0\.0\.1|localhost):54321\/?$/.test(env.E2E_SUPABASE_URL)
  )
    problems.push('E2E_SUPABASE_URL must be the local Supabase');
  if (env.E2E_API_BASE_URL && env.E2E_API_BASE_URL !== 'http://127.0.0.1:8787')
    problems.push('E2E_API_BASE_URL must be the local Worker');
  if (env.E2E_BASE_URL) problems.push('E2E_BASE_URL must be unset: the gate only runs locally');
  if (env.E2E_ADMIN_EMAIL && env.E2E_ADMIN_EMAIL !== admin)
    problems.push('E2E_ADMIN_EMAIL must be the synthetic fixture administrator');
  if (env.E2E_ADMIN_PASSWORD && env.E2E_ADMIN_PASSWORD !== env.E2E_FIXTURE_PASSWORD)
    problems.push('E2E_ADMIN_PASSWORD must be the fixture password');
  for (const entry of [...coverage.required, ...coverage.excluded]) {
    const source = readSpec(entry.file);
    if (source === null) problems.push(`spec not found: ${entry.file}`);
    else if (!source.includes(entry.title)) problems.push(`test not found: ${key(entry)}`);
  }
  return problems;
}

export function checkBaseline(coverage, report) {
  const problems = checkCoverage(coverage);
  const classified = new Set([...coverage.required, ...coverage.excluded].map(key));
  const tests = collectTests(report);
  if (!tests.length) problems.push('the report contains no tests');
  for (const test of tests)
    if (test.status === 'skipped' && !classified.has(key(test)))
      problems.push(`skipped and not classified in coverage.json: ${key(test)}`);
  const present = new Set(tests.map(key));
  for (const entry of coverage.excluded)
    if (!present.has(key(entry))) problems.push(`excluded test disappeared: ${key(entry)}`);
  return problems;
}

export function checkResult(coverage, report) {
  const problems = checkCoverage(coverage);
  const tests = collectTests(report).filter((test) => test.project === coverage.project);
  for (const error of report.errors ?? [])
    problems.push(`runner error: ${String(error.message ?? error).split('\n')[0]}`);
  const required = new Set(coverage.required.map(key));
  for (const name of required) {
    const runs = tests.filter((test) => key(test) === name);
    if (runs.length !== 1) problems.push(`expected exactly one run, found ${runs.length}: ${name}`);
    for (const run of runs)
      if (!['expected', 'flaky'].includes(run.status) || run.last !== 'passed')
        problems.push(`not passed (${run.status}/${run.last}): ${name}`);
  }
  for (const test of tests)
    if (!required.has(key(test)))
      problems.push(`ran but is not declared as required: ${key(test)}`);
  return problems;
}

function main([mode, path]) {
  const coverage = readCoverage();
  const readJson = (file) => {
    try {
      return JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      return null;
    }
  };
  let problems;
  if (mode === 'config') {
    const fixture = readJson(new URL('../fixtures/financial.fixture.json', import.meta.url));
    problems = checkConfig(
      coverage,
      process.env,
      (file) => {
        try {
          return readFileSync(new URL(`../tests/${file}`, import.meta.url), 'utf8');
        } catch {
          return null;
        }
      },
      fixture,
    );
  } else if (mode === 'baseline' || mode === 'result') {
    const report = path ? readJson(path) : null;
    if (!report) problems = [`report missing or unreadable: ${path ?? '(no path)'}`];
    else problems = (mode === 'baseline' ? checkBaseline : checkResult)(coverage, report);
    if (report && mode === 'result') {
      const flaky = collectTests(report).filter((test) => test.status === 'flaky');
      for (const test of flaky) console.log(`::warning::passed only after a retry: ${key(test)}`);
    }
  } else {
    problems = [`unknown mode: ${mode ?? '(none)'}`];
  }

  const lines = problems.length
    ? problems.map((problem) => `::error::Release A E2E gate (${mode}): ${problem}`)
    : [`Release A E2E gate (${mode}): OK, ${coverage.required.length} required tests declared.`];
  console.log(lines.join('\n'));
  if (mode === 'baseline') {
    const visible = coverage.excluded.map((entry) => `- ${key(entry)}: ${entry.reason}`);
    console.log(
      `::notice::Excluded from Release A, still visible as skipped: ${coverage.excluded.length}`,
    );
    console.log(visible.join('\n'));
    if (process.env.GITHUB_STEP_SUMMARY)
      appendFileSync(
        process.env.GITHUB_STEP_SUMMARY,
        `### E2E excluidas de Release A\n\n${visible.join('\n')}\n`,
      );
  }
  process.exitCode = problems.length ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
