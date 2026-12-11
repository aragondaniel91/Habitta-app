// @vitest-environment jsdom

/*
 * Website & Marketing corrective: mihabitta.com shows the promotional price the catalogue gives
 * it, computed by the database function the checkout uses, and never derives one itself. The case
 * Codex reproduced (USD 4.52 at 12.5 %) once showed 3.95 on the site and charged 3.96 at checkout.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const read = (name: string) => readFileSync(resolve(process.cwd(), '../site', name), 'utf8');

const catalog = (prices?: unknown) => ({
  currency: 'USD',
  trial_days: 30,
  plans: [
    {
      code: 'esencial',
      name: 'Habitta Esencial',
      catalog_monthly_usd: 4.52,
      catalog_annual_usd: 45.2,
      default_unit_limit: 30,
      sort_order: 1,
      self_service: true,
      capabilities: [],
    },
  ],
  promotions: [
    {
      code: 'WMDEC',
      kind: 'percentage',
      percentage_off: 12.5,
      fixed_amount: null,
      currency: null,
      duration_months: 2,
      valid_until: null,
      eligible_plan_codes: ['esencial'],
      eligible_billing_periods: ['monthly'],
      label_es: '12,5 % de descuento',
      label_en: null,
      ...(prices === undefined ? {} : { prices }),
    },
  ],
});

const loadSite = async (body: unknown) => {
  const html = read('index.html');
  document.body.innerHTML = (html.match(/<body[^>]*>([\s\S]*)<\/body>/)?.[1] ?? '').replace(
    /<script[\s\S]*?<\/script>/g,
    '',
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    ),
  );
  new Function(read('site-i18n.js'))();
  new Function(read('site.js'))();
  await new Promise((done) => setTimeout(done, 50));
};

const promotionPrice = () => document.querySelector('.plan-promotion-price')?.textContent ?? '';

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('website promotional price', () => {
  it('shows the amount the catalogue computed with the checkout function (3.96, not 3.95)', async () => {
    await loadSite({
      catalog: catalog([{ plan_code: 'esencial', billing_period: 'monthly', amount: 3.96 }]),
      content: null,
    });
    expect(promotionPrice()).toMatch(/WMDEC/);
    expect(promotionPrice()).toMatch(/3[.,]96/);
    expect(promotionPrice()).not.toMatch(/3[.,]95/);
  });

  it('shows a zero promotional price when that is what the catalogue gives', async () => {
    await loadSite({
      catalog: catalog([{ plan_code: 'esencial', billing_period: 'monthly', amount: 0 }]),
      content: null,
    });
    expect(promotionPrice()).toMatch(/\$\s?0(?![.,]?\d*[1-9])/);
  });

  it('never computes a promotional price the catalogue did not give', async () => {
    await loadSite({ catalog: catalog(), content: null });
    expect(document.querySelector('.plan-price')).not.toBeNull();
    expect(promotionPrice()).toBe('');
  });
});
