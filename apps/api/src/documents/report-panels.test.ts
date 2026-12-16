import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { financialExportRoutes } from '../financial-export-routes';
import { decimalText } from './decimal';
import {
  agingRows,
  monthlyRows,
  periodRange,
  reportPanelSpec,
  statusRows,
  unitRows,
  type PanelData,
} from './report-panels';
import type { TableSection } from './model';
import { readXlsxSheets, utf8 } from './zip-reader.test-helper';

// Same fixtures as apps/web/src/lib/reports.test.ts: the documents must show the panel's figures.
const reference = new Date('2026-07-29T12:00:00Z');
const data: PanelData = {
  units: [
    { id: 'a', code: 'A-1' },
    { id: 'b', code: 'B-2' },
  ],
  receivables: [
    {
      unit_id: 'a',
      currency_code: 'USD',
      original_amount: '100.00',
      outstanding_amount: '40.00',
      status: 'partially_paid',
      issue_date: '2026-07-01',
      due_date: '2026-07-10',
    },
    {
      unit_id: 'b',
      currency_code: 'VES',
      original_amount: '2000.00',
      outstanding_amount: '2000.00',
      status: 'open',
      issue_date: '2026-06-01',
      due_date: '2026-06-10',
    },
    {
      unit_id: 'a',
      currency_code: 'USD',
      original_amount: '0.10',
      outstanding_amount: '0.10',
      status: 'reversed',
      issue_date: '2026-07-02',
      due_date: '2026-07-02',
    },
  ],
  payments: [
    {
      unit_id: 'a',
      status: 'approved',
      original_amount: '60.00',
      original_currency_code: 'USD',
      payment_date: '2026-07-15',
    },
    {
      unit_id: 'b',
      status: 'submitted',
      original_amount: '2000.00',
      original_currency_code: 'VES',
      payment_date: '2026-07-18',
    },
    {
      unit_id: 'a',
      status: 'approved',
      original_amount: '0.20',
      original_currency_code: 'USD',
      payment_date: '2026-03-01',
    },
  ],
  aging: [
    {
      currency_code: 'USD',
      current_amount: '0',
      days_1_30: '40',
      days_31_60: '0',
      days_61_90: '0',
      over_90: '0',
    },
  ],
};

describe('Reports panels, computed like the screen', () => {
  it('builds the unit rows of the selected currency and period', () => {
    const rows = unitRows(data, 'USD', 3, reference);
    expect(
      rows.map((item) => ({
        ...item,
        charges: decimalText(item.charges),
        collections: decimalText(item.collections),
        outstanding: decimalText(item.outstanding),
        overdue: decimalText(item.overdue),
      })),
    ).toEqual([
      {
        code: 'A-1',
        charges: '100.00',
        collections: '60.00',
        outstanding: '40.00',
        overdue: '40.00',
        payments: 1,
        openItems: 1,
      },
      {
        code: 'B-2',
        charges: '0.00',
        collections: '0.00',
        outstanding: '0.00',
        overdue: '0.00',
        payments: 0,
        openItems: 0,
      },
    ]);
    // A 12-month window includes the March payment, a 3-month one does not.
    expect(decimalText(unitRows(data, 'USD', 12, reference)[0]!.collections)).toBe('60.20');
    expect(periodRange(3, reference)).toEqual({ from: '2026-05-01', to: '2026-07-29' });
  });

  it('builds monthly, aging and status rows', () => {
    expect(
      monthlyRows(data, 'USD', 3, reference).map((item) => [
        item.label,
        decimalText(item.charges),
        decimalText(item.collections),
      ]),
    ).toEqual([
      ['may 2026', '0.00', '0.00'],
      ['jun 2026', '0.00', '0.00'],
      ['jul 2026', '100.00', '60.00'],
    ]);
    expect(agingRows(data, 'USD').map((item) => [item.name, decimalText(item.amount)])[1]).toEqual([
      '1–30 días',
      '40.00',
    ]);
    expect(agingRows(data, 'VES')).toEqual([]);
    expect(
      statusRows(data, 'VES', 3, reference).map((item) => [
        item.status,
        item.count,
        decimalText(item.amount),
      ]),
    ).toEqual([['submitted', 1, '2000.00']]);
  });

  it('identifies condominium, period, currency and totals in the document', () => {
    const spec = reportPanelSpec(
      'units',
      data,
      { condominiumName: 'Residencias Ávila', currency: 'USD', months: 3 },
      reference,
    );
    expect(spec.issuer).toBe('Residencias Ávila');
    expect(spec.subtitle).toBe('Del 01/05/2026 al 29/07/2026 · últimos 3 meses · Moneda USD');
    const table = spec.sections.find((section) => section.kind === 'table') as TableSection;
    expect(table.columns.find((column) => column.key === 'charges')).toMatchObject({
      kind: 'money',
      currency: 'USD',
    });
    expect(table.totals?.sumKeys).toContain('outstanding');
  });
});

describe('panels export route', () => {
  const condominium = '42720000-0000-4000-8000-000000000001';
  const env = { SUPABASE_URL: 'https://supabase.test', SUPABASE_ANON_KEY: 'anon-key' };
  const app = () => {
    const router = new Hono<{
      Bindings: typeof env;
      Variables: { token: string; userId: string };
    }>();
    router.use('*', async (c, next) => {
      c.set('token', 'caller-token');
      c.set('userId', 'caller');
      await next();
    });
    router.route('/', financialExportRoutes as never);
    return router;
  };
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('reads the screen sources with the caller token and honours currency and period', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(reference);
    const calls: Array<{ url: string; auth: string | null }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit = {}) => {
        calls.push({ url, auth: new Headers(init.headers).get('Authorization') });
        const page = (rows: unknown[]) =>
          new Response(JSON.stringify(rows), {
            headers: { 'content-range': `0-${rows.length - 1}/${rows.length}` },
          });
        if (url.includes('/rpc/get_receivables_aging')) return Response.json(data.aging);
        if (url.includes('condominiums?')) return page([{ name: 'Residencias Ávila' }]);
        if (url.includes('units?')) return page(data.units);
        if (url.includes('receivable_balances?')) return page(data.receivables);
        return page(data.payments);
      }),
    );
    const response = await app().request(
      `/${condominium}/reports/panels/export?panel=statuses&format=xlsx&currency=VES&months=3`,
      {},
      env,
    );
    expect(response.status).toBe(200);
    expect(calls.every((call) => call.auth === 'Bearer caller-token')).toBe(true);
    expect(
      calls.some((call) => call.url.includes(`payments?condominium_id=eq.${condominium}`)),
    ).toBe(true);
    const { sheets } = readXlsxSheets(new Uint8Array(await response.arrayBuffer()));
    const estados = sheets.get('Estados')!;
    expect(estados).toContain('Enviado');
    expect(estados).toContain('<v>2000</v>');
    expect(estados).toContain('Moneda VES');
    expect(estados).not.toContain('Aprobado'); // the USD payments are another currency
  });

  it('rejects unknown panels, currencies and periods', async () => {
    vi.stubGlobal('fetch', vi.fn());
    for (const query of [
      'panel=all&format=pdf&currency=USD&months=3',
      'panel=units&format=pdf&currency=usd&months=3',
      'panel=units&format=pdf&currency=USD&months=5',
      'panel=units&format=doc&currency=USD&months=3',
    ]) {
      const response = await app().request(
        `/${condominium}/reports/panels/export?${query}`,
        {},
        env,
      );
      expect(response.status).toBe(400);
    }
  });

  it('answers 403 when the caller may not read the sources', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('[]', { status: 403 })),
    );
    const response = await app().request(
      `/${condominium}/reports/panels/export?panel=units&format=csv&currency=USD&months=6`,
      {},
      env,
    );
    expect(response.status).toBe(403);
    expect(utf8(new Uint8Array(await response.arrayBuffer()))).toContain('Forbidden');
  });
});
