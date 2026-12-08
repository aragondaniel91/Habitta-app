import { describe, expect, it } from 'vitest';
import { apiLatencyLog, latencyRouteTemplate } from '../src/observability';
import { app } from '../src/security-entry';

const CONDO = '22222222-2222-4222-8222-222222222222';
const env = { APP_ENV: 'production', BUILD_COMMIT: 'abc123' };

describe('per-endpoint latency log (Epic #515 point 6)', () => {
  it('reduces a path to its route template without identifiers or query', () => {
    expect(latencyRouteTemplate(`/v1/condominiums/${CONDO}/receivables?unitId=${CONDO}`)).toBe(
      '/v1/condominiums/:id/receivables',
    );
  });

  it('logs only API routes and carries no identifiers, query, body or user', () => {
    const request = new Request(
      `https://api.example/v1/condominiums/${CONDO}/payments?page=1&search=ana@example.com`,
      { headers: { Authorization: 'Bearer secret' } },
    );
    const log = apiLatencyLog(request, 'req-1', env, 200, 42);
    expect(log).toEqual({
      event: 'api_latency',
      requestId: 'req-1',
      environment: 'production',
      commit: 'abc123',
      method: 'GET',
      route: '/v1/condominiums/:id/payments',
      status: 200,
      durationMs: 42,
    });
    expect(JSON.stringify(log)).not.toMatch(/secret|ana@example|22222222/);
    expect(
      apiLatencyLog(new Request('https://api.example/health'), 'req-2', env, 200, 1),
    ).toBeNull();
  });

  it('exposes the duration as Server-Timing on responses', async () => {
    const response = await app.request('/health', {}, env);
    expect(response.headers.get('Server-Timing')).toMatch(/^app;dur=\d+$/);
  });
});
