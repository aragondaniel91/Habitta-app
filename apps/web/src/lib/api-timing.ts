/**
 * Epic #515 point 6: per-endpoint latency measured in the browser, so Pagos, Cuotas and Gastos
 * can be compared before and after a change with the same percentiles the Worker logs.
 *
 * Only the route template is kept (identifiers become `:id`, the query string is dropped); no
 * response data, token or personal information is recorded. The buffer is bounded and lives in
 * memory for the tab's lifetime.
 */
const UUID_SEGMENT = /\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?=\/|$)/gi;
const MAX_SAMPLES = 500;

export type ApiTimingSample = {
  route: string;
  method: string;
  status: number;
  durationMs: number;
  startedAt: number;
};

export type ApiTimingSummary = {
  route: string;
  count: number;
  p50: number;
  p75: number;
  p95: number;
  max: number;
};

const samples: ApiTimingSample[] = [];

export function routeTemplate(path: string): string {
  const withoutQuery = path.split(/[?#]/, 1)[0] ?? path;
  return withoutQuery.replace(UUID_SEGMENT, '/:id');
}

export function recordApiTiming(sample: ApiTimingSample): void {
  samples.push(sample);
  if (samples.length > MAX_SAMPLES) samples.splice(0, samples.length - MAX_SAMPLES);
}

/** Nearest-rank percentile, the same definition the latency script uses. */
export function percentile(values: number[], fraction: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const rank = Math.max(1, Math.ceil(fraction * sorted.length));
  return sorted[Math.min(rank, sorted.length) - 1] ?? 0;
}

export function summarizeApiTimings(
  source: readonly ApiTimingSample[] = samples,
): ApiTimingSummary[] {
  const byRoute = new Map<string, number[]>();
  for (const sample of source) {
    const key = `${sample.method} ${sample.route}`;
    byRoute.set(key, [...(byRoute.get(key) ?? []), sample.durationMs]);
  }
  return [...byRoute.entries()]
    .map(([route, durations]) => ({
      route,
      count: durations.length,
      p50: Math.round(percentile(durations, 0.5)),
      p75: Math.round(percentile(durations, 0.75)),
      p95: Math.round(percentile(durations, 0.95)),
      max: Math.round(Math.max(...durations)),
    }))
    .sort((left, right) => right.p95 - left.p95);
}

export function apiTimingSamples(): readonly ApiTimingSample[] {
  return samples;
}

export function clearApiTimings(): void {
  samples.length = 0;
}

/** Diagnostics hook for support sessions: `habittaPerf.summary()` in the browser console. */
export function installApiTimingConsole(): void {
  if (typeof window === 'undefined') return;
  Object.defineProperty(window, 'habittaPerf', {
    configurable: true,
    value: Object.freeze({
      summary: () => summarizeApiTimings(),
      samples: () => apiTimingSamples().map((sample) => ({ ...sample })),
      clear: clearApiTimings,
    }),
  });
}
