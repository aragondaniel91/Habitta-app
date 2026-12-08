import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearApiTimings, percentile, routeTemplate, summarizeApiTimings } from './api-timing';
import { apiCachedRequest, apiRequest, invalidateCachedRequests } from './api';

const session = { access_token: 'token', user: { id: 'user-1' } } as never;
const CONDO = '22222222-2222-4222-8222-222222222222';

afterEach(() => {
  vi.unstubAllGlobals();
  invalidateCachedRequests();
  clearApiTimings();
});

describe('per-endpoint latency (Epic #515 point 6)', () => {
  it('keeps only the route template, never identifiers or query', () => {
    expect(routeTemplate(`/v1/condominiums/${CONDO}/payments?page=2&unitId=${CONDO}`)).toBe(
      '/v1/condominiums/:id/payments',
    );
  });

  it('uses nearest-rank percentiles', () => {
    const values = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
    expect(percentile(values, 0.5)).toBe(50);
    expect(percentile(values, 0.75)).toBe(80);
    expect(percentile(values, 0.95)).toBe(100);
    expect(percentile([], 0.95)).toBe(0);
  });

  it('records each API request and summarizes p50/p75/p95 per route', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response('[]', { status: 200 }))),
    );
    await apiRequest(`/v1/condominiums/${CONDO}/expenses?page=1`, session);
    await apiRequest(`/v1/condominiums/${CONDO}/expenses?page=2`, session);
    const [summary] = summarizeApiTimings();
    expect(summary).toMatchObject({ route: 'GET /v1/condominiums/:id/expenses', count: 2 });
  });
});

describe('shared reference catalogs (Epic #515 point 6)', () => {
  it('deduplicates the same catalog request and drops it after any write to that condominium', async () => {
    const fetchMock = vi.fn(() => Promise.resolve(new Response('[]', { status: 200 })));
    vi.stubGlobal('fetch', fetchMock);
    await Promise.all([
      apiCachedRequest(`/v1/condominiums/${CONDO}/units`, session),
      apiCachedRequest(`/v1/condominiums/${CONDO}/units`, session),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await apiRequest(`/v1/condominiums/${CONDO}/units`, session, { method: 'POST', body: '{}' });
    await apiCachedRequest(`/v1/condominiums/${CONDO}/units`, session);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('never shares a catalog between users or condominiums and forgets failures', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(() => Promise.resolve(new Response('{}', { status: 500 })))
      .mockImplementation(() => Promise.resolve(new Response('[]', { status: 200 })));
    vi.stubGlobal('fetch', fetchMock);
    await expect(apiCachedRequest(`/v1/condominiums/${CONDO}/units`, session)).rejects.toThrow();
    await apiCachedRequest(`/v1/condominiums/${CONDO}/units`, session);
    await apiCachedRequest(`/v1/condominiums/${CONDO}/units`, {
      access_token: 'other',
      user: { id: 'user-2' },
    } as never);
    await apiCachedRequest('/v1/condominiums/33333333-3333-4333-8333-333333333333/units', session);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});
