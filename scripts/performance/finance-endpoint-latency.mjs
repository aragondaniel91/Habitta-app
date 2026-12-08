/* global fetch, console, process */
/**
 * Epic #515 point 6: p50/p75/p95 per endpoint for the initial load of Pagos, Cuotas and Gastos,
 * measured against a real API, to compare a release before and after.
 *
 * Usage (the token is read from the environment and never printed or written):
 *   HABITTA_API_URL=https://… HABITTA_ACCESS_TOKEN=… HABITTA_CONDOMINIUM_ID=<uuid> \
 *     node scripts/performance/finance-endpoint-latency.mjs [--iterations 20] [--json out.json]
 *
 * It only sends GET requests. Each module is measured as the browser loads it: the requests of
 * one module run in parallel (its waterfall), and the module's wall time is reported too.
 * Compare two runs with:
 *   node scripts/performance/finance-endpoint-latency.mjs --compare before.json after.json
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const percentile = (values, fraction) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const rank = Math.max(1, Math.ceil(fraction * sorted.length));
  return sorted[Math.min(rank, sorted.length) - 1];
};

export const summarize = (durations) => ({
  count: durations.length,
  p50: Math.round(percentile(durations, 0.5)),
  p75: Math.round(percentile(durations, 0.75)),
  p95: Math.round(percentile(durations, 0.95)),
});

/** The requests each module issues when it opens (Cuotas after C1: only the selected tab). */
export const moduleLoads = (condominiumId) => {
  const base = `/v1/condominiums/${condominiumId}`;
  return {
    pagos: [
      `${base}/payments?page=1&pageSize=50`,
      `${base}/payments/review-queue?page=1&pageSize=1`,
      `${base}/payments/summary`,
      `${base}/payment-methods?page=1&pageSize=100`,
      `${base}/charge-concepts?page=1&pageSize=100`,
      `${base}/units`,
      `${base}/buildings`,
    ],
    // What /app/fees requested at once before C1 (all panels on one scrolling page).
    'cuotas-antes-de-c1': [
      `${base}/units`,
      `${base}/buildings`,
      `${base}/charge-concepts?page=1&pageSize=100`,
      `${base}/receivables?page=1&pageSize=50`,
      `${base}/receivables/summary`,
      `${base}/receivables/aging`,
      `${base}/receivables/credit-balances`,
      `${base}/financial-scopes`,
      `${base}/recurring-charge-plans`,
      `${base}/recurring-charge-runs`,
      `${base}/buildings`,
      `${base}/units`,
    ],
    'cuotas-resumen': [
      `${base}/receivables/summary`,
      `${base}/receivables/aging`,
      `${base}/receivables/credit-balances`,
    ],
    'cuotas-cargos': [
      `${base}/receivables?page=1&pageSize=50`,
      `${base}/units`,
      `${base}/buildings`,
    ],
    'cuotas-mensuales': [
      `${base}/financial-scopes`,
      `${base}/recurring-charge-plans`,
      `${base}/recurring-charge-runs`,
      `${base}/charge-concepts?page=1&pageSize=100`,
    ],
    gastos: [
      `${base}/expenses?page=1&pageSize=50`,
      `${base}/expense-categories`,
      `${base}/vendors`,
      `${base}/expenses/summary`,
    ],
  };
};

const routeOf = (path) =>
  path.split('?')[0].replace(/\/[0-9a-f]{8}-[0-9a-f-]{27}(?=\/|$)/gi, '/:id');

async function timed(apiUrl, token, path) {
  const started = performance.now();
  const response = await fetch(`${apiUrl}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  await response.arrayBuffer();
  return { ms: performance.now() - started, status: response.status };
}

async function measure({ apiUrl, token, condominiumId, iterations }) {
  const modules = moduleLoads(condominiumId);
  const perRoute = new Map();
  const perModule = new Map();
  const failures = [];
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    for (const [module, paths] of Object.entries(modules)) {
      const started = performance.now();
      const results = await Promise.all(paths.map((path) => timed(apiUrl, token, path)));
      perModule.set(module, [...(perModule.get(module) ?? []), performance.now() - started]);
      results.forEach((result, index) => {
        const key = `${module} ${routeOf(paths[index])}`;
        perRoute.set(key, [...(perRoute.get(key) ?? []), result.ms]);
        if (result.status >= 400) failures.push(`${key} → ${result.status}`);
      });
    }
  }
  return {
    measuredAt: new Date().toISOString(),
    iterations,
    modules: Object.fromEntries([...perModule].map(([key, values]) => [key, summarize(values)])),
    routes: Object.fromEntries([...perRoute].map(([key, values]) => [key, summarize(values)])),
    failures: [...new Set(failures)],
  };
}

function compare(beforeFile, afterFile) {
  const before = JSON.parse(readFileSync(beforeFile, 'utf8'));
  const after = JSON.parse(readFileSync(afterFile, 'utf8'));
  const rows = Object.keys({ ...before.modules, ...after.modules }).map((module) => ({
    module,
    p75_before: before.modules[module]?.p75 ?? '—',
    p75_after: after.modules[module]?.p75 ?? '—',
    p95_before: before.modules[module]?.p95 ?? '—',
    p95_after: after.modules[module]?.p95 ?? '—',
  }));
  console.table(rows);
}

const args = process.argv.slice(2);
const flag = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};

if (import.meta.url === `file://${process.argv[1]}`) {
  if (args.includes('--compare')) {
    compare(flag('--compare'), args[args.indexOf('--compare') + 2]);
  } else {
    const apiUrl = (process.env.HABITTA_API_URL ?? '').replace(/\/$/, '');
    const token = process.env.HABITTA_ACCESS_TOKEN ?? '';
    const condominiumId = process.env.HABITTA_CONDOMINIUM_ID ?? '';
    const iterations = Math.min(Math.max(Number(flag('--iterations') ?? 20), 1), 200);
    if (!/^https?:\/\//.test(apiUrl) || !token || !UUID.test(condominiumId)) {
      console.error(
        'Define HABITTA_API_URL, HABITTA_ACCESS_TOKEN y HABITTA_CONDOMINIUM_ID (UUID) en el entorno.',
      );
      process.exit(2);
    }
    const result = await measure({ apiUrl, token, condominiumId, iterations });
    console.table(result.modules);
    console.table(result.routes);
    if (result.failures.length) console.warn('Respuestas con error:', result.failures);
    const out = flag('--json');
    if (out) writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`);
  }
}
