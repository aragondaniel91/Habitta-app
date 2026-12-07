import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moduleLoads, percentile, summarize } from './finance-endpoint-latency.mjs';

test('nearest-rank percentiles match the browser and Worker definitions', () => {
  const values = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
  assert.equal(percentile(values, 0.75), 80);
  assert.equal(percentile(values, 0.95), 100);
  assert.deepEqual(summarize([5, 1, 3]), { count: 3, p50: 3, p75: 5, p95: 5 });
});

test('measures only GET-able module loads for the given condominium', () => {
  const id = '22222222-2222-4222-8222-222222222222';
  const loads = moduleLoads(id);
  assert.deepEqual(Object.keys(loads), [
    'pagos',
    'cuotas-antes-de-c1',
    'cuotas-resumen',
    'cuotas-cargos',
    'cuotas-mensuales',
    'gastos',
  ]);
  for (const paths of Object.values(loads)) {
    for (const path of paths) assert.ok(path.startsWith(`/v1/condominiums/${id}/`));
  }
});
