#!/usr/bin/env node
// Checks that the R2 lifecycle rules of the backup bucket enforce the declared retention (BDR).
//
//   node r2-lifecycle-check.mjs <lifecycle.json> <daily_days> <monthly_months>
//
// lifecycle.json is the response of Cloudflare's
//   GET /accounts/{account}/r2/buckets/{bucket}/lifecycle
// Prints a JSON object with the verdict and the retention actually configured; exits 0 when the
// rules match the policy and 1 when they do not, so the workflow records a failed check instead of
// claiming a retention that R2 does not apply.
import { readFileSync } from 'node:fs';

const DAY = 86_400;

const ageDays = (rule) => {
  const condition = rule?.deleteObjectsTransition?.condition;
  if (!condition || condition.type !== 'Age' || !Number.isFinite(Number(condition.maxAge)))
    return null;
  return Math.round(Number(condition.maxAge) / DAY);
};

export function checkLifecycle(response, dailyDays, monthlyMonths) {
  const rules = response?.result?.rules;
  if (!Array.isArray(rules)) return { ok: false, reason: 'lifecycle_unreadable' };
  const active = rules.filter((rule) => rule?.enabled !== false);
  const find = (prefix) =>
    active
      .filter((rule) => (rule?.conditions?.prefix ?? '') === prefix)
      .map(ageDays)
      .filter((days) => days !== null);
  const daily = find('daily/');
  const monthly = find('monthly/');
  // A rule that deletes everything, whatever the prefix, would silently cut the monthly copies.
  const global = find('');
  const expectedMonthlyDays = monthlyMonths * 31;
  const problems = [];
  if (!daily.length) problems.push('daily_rule_missing');
  else if (Math.min(...daily) !== dailyDays) problems.push('daily_retention_differs');
  if (!monthly.length) problems.push('monthly_rule_missing');
  else if (Math.min(...monthly) < monthlyMonths * 28 || Math.min(...monthly) > expectedMonthlyDays)
    problems.push('monthly_retention_differs');
  if (global.length) problems.push('bucket_wide_deletion_rule');
  return {
    ok: problems.length === 0,
    reason: problems.join(',') || null,
    daily_days: daily.length ? Math.min(...daily) : null,
    monthly_days: monthly.length ? Math.min(...monthly) : null,
    expected_daily_days: dailyDays,
    expected_monthly_days: expectedMonthlyDays,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [path, daily, monthly] = process.argv.slice(2);
  let response = null;
  try {
    response = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    response = null;
  }
  const result = checkLifecycle(response, Number(daily), Number(monthly));
  process.stdout.write(`${JSON.stringify(result)}\n`);
  process.exit(result.ok ? 0 : 1);
}
