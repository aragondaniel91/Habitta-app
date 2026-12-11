import { afterEach, describe, expect, it, vi } from 'vitest';
import { app, isAllowedRequestOrigin } from '../src/security-entry';
import { demoCampaignTag } from '../src/public-commercial-routes';
import type { NotificationBindings } from '../src/notifications/types';

const environment = {
  APP_ENV: 'production',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'public-anon-key',
  CORS_ALLOWED_ORIGINS: 'https://app.mihabitta.com',
} as unknown as NotificationBindings;

const catalog = {
  currency: 'USD',
  trial_days: 30,
  plans: [
    {
      code: 'esencial',
      name: 'Habitta Esencial',
      catalog_monthly_usd: 29,
      catalog_annual_usd: 290,
      default_unit_limit: 30,
      sort_order: 1,
      self_service: true,
      capabilities: [{ code: 'finance.payments', domain: 'finance', name: 'Pagos' }],
    },
  ],
  promotions: [
    {
      code: 'LANZAMIENTO',
      kind: 'percentage',
      percentage_off: 20,
      fixed_amount: null,
      currency: null,
      duration_months: 3,
      valid_until: '2027-01-31',
      eligible_plan_codes: null,
      eligible_billing_periods: ['monthly'],
      label_es: '20% los primeros 3 meses',
      label_en: null,
      prices: [{ plan_code: 'esencial', billing_period: 'monthly', amount: 23.2 }],
    },
  ],
};

const live = {
  version_number: 4,
  published_at: '2026-12-11T10:00:00Z',
  content: { schema: 1, locales: { es: { hero: { title: 'Hola' } } } },
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const stubRpc = (handlers: Record<string, () => Response>) => {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(url);
      const headers = new Headers(init?.headers);
      expect(headers.get('Authorization')).toBe('Bearer public-anon-key');
      const name = url.split('/rpc/')[1] ?? '';
      return handlers[name]?.() ?? json({ message: 'unexpected' }, 500);
    }),
  );
  return calls;
};

const request = (path: string, init: RequestInit = {}) =>
  app.request(
    `https://api.example.test${path}`,
    { ...init, headers: { Origin: 'https://mihabitta.com', ...(init.headers ?? {}) } },
    environment,
  );

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Website & Marketing public website API', () => {
  it('serves the catalogue and the live content with the anon key only, always revalidated', async () => {
    const calls = stubRpc({
      get_public_commercial_catalog_v1: () => json(catalog),
      get_published_website_content_v1: () => json(live),
    });
    const response = await request('/public/v1/website');
    expect(response.status).toBe(200);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://mihabitta.com');
    expect(response.headers.get('Cache-Control')).toBe('public, max-age=0, must-revalidate');
    await expect(response.json()).resolves.toEqual({ catalog, content: live });
    expect(calls.sort()).toEqual([
      'https://example.supabase.co/rest/v1/rpc/get_public_commercial_catalog_v1',
      'https://example.supabase.co/rest/v1/rpc/get_published_website_content_v1',
    ]);
  });

  it('keeps serving the catalogue when no content was published or content is unreadable', async () => {
    stubRpc({
      get_public_commercial_catalog_v1: () => json(catalog),
      get_published_website_content_v1: () => json(null),
    });
    await expect((await request('/public/v1/website')).json()).resolves.toEqual({
      catalog,
      content: null,
    });
    stubRpc({
      get_public_commercial_catalog_v1: () => json(catalog),
      get_published_website_content_v1: () => json({ message: 'boom' }, 500),
    });
    await expect((await request('/public/v1/website')).json()).resolves.toMatchObject({
      content: null,
    });
  });

  it('fails closed and uncached when the catalogue is unavailable or malformed', async () => {
    stubRpc({
      get_public_commercial_catalog_v1: () => json({ message: 'down' }, 503),
      get_published_website_content_v1: () => json(live),
    });
    const down = await request('/public/v1/website');
    expect(down.status).toBe(503);
    expect(down.headers.get('Cache-Control')).toBe('no-store');

    stubRpc({
      get_public_commercial_catalog_v1: () => json({ ...catalog, currency: 'EUR' }),
      get_published_website_content_v1: () => json(live),
    });
    expect((await request('/public/v1/website')).status).toBe(503);

    // The promotional price is the database's; a promotion without it, or with an impossible
    // amount, is never passed on for the site to compute or show.
    const [promotion] = catalog.promotions;
    for (const prices of [
      undefined,
      [{ plan_code: 'esencial', billing_period: 'monthly', amount: -1 }],
    ]) {
      stubRpc({
        get_public_commercial_catalog_v1: () =>
          json({ ...catalog, promotions: [{ ...promotion, prices }] }),
        get_published_website_content_v1: () => json(live),
      });
      expect((await request('/public/v1/website')).status).toBe(503);
    }
  });

  it('admits the website origin on this read only', () => {
    expect(
      isAllowedRequestOrigin('https://mihabitta.com', '/public/v1/website', '', 'production'),
    ).toBe(true);
    expect(
      isAllowedRequestOrigin('https://evil.example', '/public/v1/website', '', 'production'),
    ).toBe(false);
  });

  it('passes a well-formed campaign to the demo request and drops a malformed one', async () => {
    expect(demoCampaignTag(' lanzamiento-2027 ')).toBe('lanzamiento-2027');
    expect(demoCampaignTag('<script>')).toBeNull();
    expect(demoCampaignTag(undefined)).toBeNull();

    const bodies: unknown[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body)));
        return json('SR-ABC12345');
      }),
    );
    const response = await request('/public/v1/demo-requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Ana Pérez', email: 'ana@example.com', campaign: '<b>x</b>' }),
    });
    expect(response.status).toBe(200);
    expect(bodies[0]).toMatchObject({ p_contact_email: 'ana@example.com' });
    expect(bodies[0]).not.toHaveProperty('p_campaign');

    const long = await request('/public/v1/demo-requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Luis Pérez',
        email: 'luis@example.com',
        campaign: 'x'.repeat(300),
      }),
    });
    expect(long.status).toBe(200);
    const tagged = await request('/public/v1/demo-requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Eva Pérez',
        email: 'eva@example.com',
        campaign: 'verano-2027',
      }),
    });
    expect(tagged.status).toBe(200);
    expect(bodies[2]).toMatchObject({ p_campaign: 'verano-2027' });
  });
});
