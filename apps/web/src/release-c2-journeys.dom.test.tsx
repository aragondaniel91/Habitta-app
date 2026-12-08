// @vitest-environment jsdom

/*
 * Release C2 (Epic #515 points 13, 25, 30) journeys through the real pages, network stubbed:
 * the receivables workspace by role, the governed credit application from proposal to approval,
 * the resident's request, and the treasury auxiliary book.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invalidateCachedRequests } from './lib/api';
import { RolesProvider, type CondominiumRole } from './lib/roles';
import { ReceivablesPortfolioPage } from './pages/ReceivablesPortfolioPage';
import { ResidentCreditCard } from './features/receivables/ResidentCreditCard';
import { TreasuryLedgerPanel } from './features/treasury/TreasuryLedgerPanel';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const CONDO = '22222222-2222-4222-8222-222222222222';
const UNIT = '33333333-3333-4333-8333-333333333331';
const ITEM_OLD = '44444444-4444-4444-8444-444444444441';
const ITEM_NEW = '44444444-4444-4444-8444-444444444442';
const PROPOSAL = '55555555-5555-4555-8555-555555555555';
const ACCOUNT = '66666666-6666-4666-8666-666666666666';
const session = (id = 'admin-1') =>
  ({ access_token: 'token', user: { id, email: 'x@example.test', user_metadata: {} } }) as never;

const overview = [
  {
    currency_code: 'USD',
    gross_debt: '46.50',
    applied: '4.50',
    outstanding: '42.00',
    overdue: '12.00',
    available_credit: '17.00',
    current_amount: '30.00',
    days_1_30: '12.00',
    days_31_60: '0.00',
    days_61_90: '0.00',
    over_90: '0.00',
    units_with_debt: 1,
    units_overdue: 1,
    units_with_credit: 1,
    pending_credit_proposals: 1,
    open_credit_requests: 0,
  },
];
const portfolioRow = {
  unit_id: UNIT,
  unit_code: 'X-1',
  building_name: null,
  currency_code: 'USD',
  gross_debt: '46.50',
  applied: '4.50',
  outstanding: '42.00',
  overdue: '12.00',
  available_credit: '17.00',
  net_position: '25.00',
  current_amount: '30.00',
  days_1_30: '12.00',
  days_31_60: '0.00',
  days_61_90: '0.00',
  over_90: '0.00',
  open_items: 2,
  oldest_aging_date: '2026-11-08',
  max_days_overdue: 30,
  last_payment_date: '2026-12-08',
  pending_credit_proposals: 1,
  open_credit_requests: 0,
  active_agreements: 0,
};
const pendingApplication = {
  id: 'app-1',
  proposal_id: PROPOSAL,
  unit_id: UNIT,
  receivable_item_id: ITEM_OLD,
  request_id: null,
  credit_currency_code: 'USD',
  credit_amount: '12.00',
  receivable_currency_code: 'USD',
  receivable_amount: '12.00',
  status: 'pending_approval',
  proposed_by: 'accountant-1',
  proposed_at: '2026-12-08T10:00:00Z',
  decided_at: null,
  decision_reason: null,
  reversed_at: null,
  reversal_reason: null,
};

type Sent = { path: string; method: string; body: unknown };
const sent: Sent[] = [];

function installFetch() {
  sent.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string, init?: RequestInit) => {
      const url = new URL(input);
      const path = url.pathname;
      const method = init?.method ?? 'GET';
      sent.push({
        path: `${path}${url.search}`,
        method,
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      const body = (() => {
        if (method === 'POST' && path.endsWith('/credit-applications'))
          return { proposal_id: PROPOSAL, status: 'pending_approval' };
        if (method === 'POST') return { status: 'ok', reminders: 2 };
        if (path.endsWith('/receivables/overview')) return overview;
        if (path.endsWith('/receivables/portfolio')) return [portfolioRow];
        if (path.endsWith('/credit-applications')) return [pendingApplication];
        if (path.endsWith('/credit-requests')) return [];
        if (path.endsWith('/credit-suggestion'))
          return {
            unit_id: UNIT,
            currency_code: 'USD',
            available_credit: '17.00',
            pending_credit: '0.00',
            items: [
              {
                receivable_item_id: ITEM_OLD,
                description: 'Cuota vencida',
                issue_date: '2026-10-01',
                due_date: '2026-11-08',
                currency_code: 'USD',
                outstanding_amount: '12.00',
                overdue: true,
                suggested_amount: '12.00',
              },
              {
                receivable_item_id: ITEM_NEW,
                description: 'Cuota de diciembre',
                issue_date: '2026-12-01',
                due_date: '2026-12-18',
                currency_code: 'USD',
                outstanding_amount: '30.00',
                overdue: false,
                suggested_amount: '5.00',
              },
            ],
          };
        if (path.endsWith('/credit-balances'))
          return [
            {
              unit_id: UNIT,
              currency_code: 'USD',
              credit_balance: '17.00',
              credit_entry_count: 2,
              oldest_credit_date: null,
              latest_credit_date: null,
            },
          ];
        if (path.endsWith('/ledger'))
          return {
            account: { id: ACCOUNT, name: 'Banco Demo', currency_code: 'USD' },
            opening_balance: '0.00',
            closing_balance: '95.00',
            total_credits: '100.00',
            total_debits: '5.00',
            last_closed_period_end: '2026-12-03',
            rows: [
              {
                id: 'm1',
                occurred_on: '2026-11-28',
                description: 'Depósito inicial',
                reference: null,
                movement_kind: 'deposit',
                source_type: 'manual',
                debit: null,
                credit: '100.00',
                running_balance: '100.00',
                reconciliation_status: 'closed',
                late_entry: false,
              },
              {
                id: 'm2',
                occurred_on: '2026-12-08',
                description: 'Ajuste compensatorio',
                reference: null,
                movement_kind: 'withdrawal',
                source_type: 'manual',
                debit: '5.00',
                credit: null,
                running_balance: '95.00',
                reconciliation_status: null,
                late_entry: false,
              },
            ],
          };
        return [];
      })();
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    }),
  );
}

let root: Root | null = null;
async function settle(rounds = 10) {
  for (let index = 0; index < rounds; index += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}
async function render(node: React.ReactNode) {
  const element = document.createElement('div');
  document.body.append(element);
  root = createRoot(element);
  await act(async () => root!.render(node));
  await settle();
  return element;
}
const button = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (item) => item.textContent?.replace(/\s+/g, ' ').trim() === label,
  );
const kpi = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('.ux-kpi--interactive')].find((item) =>
    item.textContent?.includes(label),
  );
async function click(element: HTMLElement | undefined) {
  expect(element).toBeTruthy();
  await act(async () => element!.click());
  await settle();
}
const portfolio = (roles: CondominiumRole[], user = 'admin-1') => (
  <RolesProvider value={roles}>
    <ReceivablesPortfolioPage
      condominiumId={CONDO}
      condominiumName="Condominio Demo"
      session={session(user)}
    />
  </RolesProvider>
);

beforeEach(() => {
  installFetch();
  invalidateCachedRequests();
  window.history.replaceState({}, '', '/app/receivables');
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('Release C2 journeys', () => {
  it('CxC: gross debt, applications, credit and outstanding are separate, and KPIs drill down', async () => {
    await render(portfolio(['condominium_admin']));
    const text = document.body.textContent ?? '';
    for (const label of [
      'Deuda bruta',
      'Aplicaciones',
      'Deuda pendiente',
      'Deuda vencida',
      'Créditos disponibles',
    ]) {
      expect(text).toContain(label);
    }
    // Per-unit data is not loaded until a section needs it.
    expect(sent.some((item) => item.path.endsWith('/receivables/portfolio'))).toBe(false);

    await click(kpi('Deuda vencida'));
    expect(window.location.search).toBe('?tab=unidades');
    expect(document.querySelector<HTMLSelectElement>('select[aria-label="Situación"]')?.value).toBe(
      'overdue',
    );
    expect(document.body.textContent).toContain('X-1');
  });

  it('credit application: suggestion oldest-first, proposal with idempotency key, no money moved by the form', async () => {
    window.history.replaceState({}, '', '/app/receivables?tab=unidades');
    await render(portfolio(['accountant'], 'accountant-1'));
    await click(button('Ver detalle'));
    await click(button('Aplicar saldo a favor'));
    const inputs = [
      ...document.querySelectorAll<HTMLInputElement>('.receivables-portfolio__amount'),
    ];
    expect(inputs.map((input) => input.value)).toEqual(['12.00', '5.00']);

    await click(button('Proponer aplicación'));
    const proposal = sent.find(
      (item) => item.method === 'POST' && item.path.endsWith('/credit-applications'),
    );
    expect(proposal?.body).toMatchObject({
      unitId: UNIT,
      currencyCode: 'USD',
      allocations: [
        { receivableItemId: ITEM_OLD, receivableAmount: '12.00' },
        { receivableItemId: ITEM_NEW, receivableAmount: '5.00' },
      ],
    });
    expect(String((proposal?.body as { idempotencyKey: string }).idempotencyKey)).toMatch(
      /^credit-/,
    );
    expect(document.body.textContent).toContain('Otra persona autorizada debe aprobarla');
  });

  it('approval: a reviewer approves someone else’s proposal; the proposer can only cancel it', async () => {
    window.history.replaceState({}, '', '/app/receivables?tab=saldos');
    await render(portfolio(['payment_reviewer'], 'reviewer-1'));
    await click(button('Aprobar'));
    expect(document.body.textContent).toContain(
      'No se registra un ingreso ni un movimiento bancario',
    );
    await click(button('Aprobar y aplicar'));
    expect(
      sent.some(
        (item) =>
          item.method === 'POST' && item.path.endsWith(`/credit-applications/${PROPOSAL}/approve`),
      ),
    ).toBe(true);

    await act(async () => root?.unmount());
    document.body.innerHTML = '';
    await render(portfolio(['accountant'], 'accountant-1'));
    expect(button('Aprobar')).toBeUndefined();
    expect(button('Cancelar')).toBeTruthy();
  });

  it('board: aggregates only, never the per-unit portfolio', async () => {
    window.history.replaceState({}, '', '/app/receivables?tab=unidades');
    await render(portfolio(['board_member'], 'board-1'));
    const tabs = [...document.querySelectorAll('[role="tab"]')].map((item) => item.textContent);
    expect(tabs).toEqual(['Resumen']);
    expect(document.body.textContent).toContain('Vista agregada para la junta');
    expect(sent.some((item) => item.path.endsWith('/receivables/portfolio'))).toBe(false);
    expect(kpi('Deuda vencida')).toBeUndefined();
  });

  it('resident: sees the credit and asks for it to be applied', async () => {
    await render(
      <ResidentCreditCard
        condominiumId={CONDO}
        session={session('owner-1')}
        unitLabels={new Map([[UNIT, 'X-1']])}
      />,
    );
    expect(document.body.textContent).toContain('Saldo a favor');
    expect(document.body.textContent).toContain('X-1');
    await click(button('Solicitar aplicación'));
    expect(
      sent.find((item) => item.method === 'POST' && item.path.endsWith('/credit-requests'))?.body,
    ).toEqual({
      unitId: UNIT,
      currencyCode: 'USD',
    });
  });

  it('treasury: the auxiliary book shows running balance and reconciliation, closed periods listed', async () => {
    await render(
      <TreasuryLedgerPanel
        accounts={[
          {
            id: ACCOUNT,
            name: 'Banco Demo',
            account_type: 'bank',
            currency_code: 'USD',
            bank_name: null,
            account_reference: null,
            notes: null,
            is_active: true,
            balance: '95.00',
            latest_movement_at: null,
          },
        ]}
        condominiumId={CONDO}
        reconciliations={[
          {
            id: 'r1',
            account_id: ACCOUNT,
            period_start: '2026-11-23',
            period_end: '2026-12-03',
            statement_opening_balance: '0',
            statement_closing_balance: '100.00',
            book_closing_balance: '100.00',
            difference: '0.00',
            status: 'closed',
            closed_at: '2026-12-04T10:00:00Z',
          },
        ]}
        session={session()}
      />,
    );
    const text = document.body.textContent ?? '';
    expect(text).toContain('Depósito inicial');
    expect(text).toContain('Conciliado');
    expect(text).toContain('Saldo final');
    expect(text).toContain('Conciliaciones cerradas');
    expect(text).toContain('Un período cerrado no se modifica');
    expect(
      sent.some((item) => item.path.includes(`/treasury/accounts/${ACCOUNT}/ledger?from=`)),
    ).toBe(true);
  });
});
