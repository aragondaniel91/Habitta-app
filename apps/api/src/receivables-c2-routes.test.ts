import { afterEach, describe, expect, it, vi } from 'vitest';
import { c2FailureFromPostgrest, csvCell } from './receivables-c2-routes';
import { app as securityApp } from './security-entry';

const CONDOMINIUM = '00000000-0000-4000-8000-000000000515';
const UNIT = '00000000-0000-4000-8000-000000000516';
const ITEM = '00000000-0000-4000-8000-000000000517';
const PROPOSAL = '00000000-0000-4000-8000-000000000518';
const ACCOUNT = '00000000-0000-4000-8000-000000000519';
const env = {
  SUPABASE_URL: 'https://supabase.test',
  SUPABASE_ANON_KEY: 'anon',
  APP_ENV: 'production',
} as never;

type Call = { url: string; body: unknown; method: string };

const withUpstream = (handler: (url: string, body: unknown) => Response) => {
  const calls: Call[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.includes('/auth/v1/user'))
      return new Response(JSON.stringify({ id: 'user-1' }), { status: 200 });
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ url, body, method: init?.method ?? 'GET' });
    return handler(url, body);
  });
  return calls;
};

const request = (path: string, init: RequestInit = {}) =>
  securityApp.fetch(
    new Request(`http://api.test/v1/condominiums/${CONDOMINIUM}${path}`, {
      ...init,
      headers: {
        Authorization: 'Bearer token',
        'Content-Type': 'application/json',
        ...(init.headers ?? {}),
      },
    }),
    env,
  );

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => vi.restoreAllMocks());

describe('Release C2 receivables API (Epic #515 points 13, 25, 30)', () => {
  it('serves the portfolio from its RPC, not from the single-receivable route', async () => {
    const calls = withUpstream(() => json([{ unit_id: UNIT, outstanding: '12.00' }]));
    const response = await request('/receivables/portfolio');
    expect(response.status).toBe(200);
    expect(calls[0]?.url).toBe('https://supabase.test/rest/v1/rpc/get_receivables_portfolio');
    expect(calls[0]?.body).toEqual({ target: CONDOMINIUM });
  });

  it('proposes an application through the RPC with a mapped payload', async () => {
    const calls = withUpstream(() => json({ proposal_id: PROPOSAL, status: 'pending_approval' }));
    const response = await request('/receivables/credit-applications', {
      method: 'POST',
      body: JSON.stringify({
        unitId: UNIT,
        currencyCode: 'USD',
        idempotencyKey: 'c2-test-key',
        allocations: [{ receivableItemId: ITEM, receivableAmount: '12.00' }],
      }),
    });
    expect(response.status).toBe(201);
    expect(calls[0]?.url).toBe('https://supabase.test/rest/v1/rpc/propose_credit_application');
    expect(calls[0]?.body).toEqual({
      target: CONDOMINIUM,
      target_unit: UNIT,
      target_currency: 'USD',
      allocations: [{ receivable_item_id: ITEM, receivable_amount: '12.00' }],
      request_key: 'c2-test-key',
      target_request: null,
    });
  });

  it('rejects malformed amounts before reaching the database', async () => {
    const calls = withUpstream(() => json({}));
    const response = await request('/receivables/credit-applications', {
      method: 'POST',
      body: JSON.stringify({
        unitId: UNIT,
        currencyCode: 'USD',
        idempotencyKey: 'c2-test-key',
        allocations: [{ receivableItemId: ITEM, receivableAmount: '12.345' }],
      }),
    });
    expect(response.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('explains an approval refused for self-benefit in operator language', async () => {
    withUpstream(() => json({ code: '42501', message: 'self-benefit approval forbidden' }, 403));
    const response = await request(`/receivables/credit-applications/${PROPOSAL}/approve`, {
      method: 'POST',
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: 'self_benefit_forbidden' });
  });

  it('requires a documented reason to reverse an application', async () => {
    const calls = withUpstream(() => json({}));
    const response = await request(`/receivables/credit-applications/${PROPOSAL}/reverse`, {
      method: 'POST',
      body: JSON.stringify({ reason: '' }),
    });
    expect(response.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('maps every C2 domain error to a public message', () => {
    for (const message of [
      'credit exceeds available balance',
      'credit exceeds receivable balance',
      'independent payment approval required',
      'approved exchange rate required',
      'invalid ledger period',
      'idempotency key reused with different request',
    ]) {
      expect(c2FailureFromPostgrest({ message })?.publicMessage).toBeTruthy();
    }
    expect(c2FailureFromPostgrest({ message: 'something else' })).toBeNull();
  });

  it('exports the auxiliary book as CSV with opening and closing balances', async () => {
    withUpstream(() =>
      json({
        account: { name: 'Banco Demo', currency_code: 'USD' },
        opening_balance: '10.00',
        closing_balance: '95.00',
        rows: [
          {
            occurred_on: '2026-12-01',
            description: '=HYPERLINK("x")',
            reference: null,
            movement_kind: 'deposit',
            source_type: 'manual',
            debit: null,
            credit: '85.00',
            running_balance: '95.00',
            reconciliation_status: 'closed',
            late_entry: false,
          },
        ],
      }),
    );
    const response = await request(
      `/treasury/accounts/${ACCOUNT}/ledger.csv?from=2026-12-01&to=2026-12-31`,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toContain('text/csv');
    const body = await response.text();
    expect(body).toContain('Saldo inicial');
    expect(body).toContain('Conciliado (cerrado)');
    expect(body).toContain('Saldo final');
    // Formula injection is neutralized.
    expect(body).toContain(`"'=HYPERLINK(""x"")"`);
  });

  it('refuses an inverted ledger period', async () => {
    const calls = withUpstream(() => json({}));
    const response = await request(
      `/treasury/accounts/${ACCOUNT}/ledger?from=2026-12-31&to=2026-12-01`,
    );
    expect(response.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('only lets receivables managers download the accounting export', async () => {
    withUpstream((url) => (url.endsWith('rpc/can_manage_receivables') ? json(false) : json([])));
    const response = await request('/reports/accounting-export.xlsx?from=2026-12-01&to=2026-12-31');
    expect(response.status).toBe(403);
  });
});

describe('CSV cells', () => {
  it('quotes separators and neutralizes formulas but keeps negative numbers', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('=1+1')).toBe("'=1+1");
    expect(csvCell('-12.50')).toBe('-12.50');
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
  });
});
