import { describe, expect, it } from 'vitest';
import {
  filterPortfolio,
  fromCents,
  groupProposals,
  toCents,
  validateApplication,
  type CreditApplicationRow,
  type CreditSuggestion,
  type PortfolioRow,
} from './receivables-portfolio';

const row = (overrides: Partial<PortfolioRow>): PortfolioRow => ({
  unit_id: 'u1',
  unit_code: 'A-1',
  building_name: 'Torre A',
  currency_code: 'USD',
  gross_debt: '0.00',
  applied: '0.00',
  outstanding: '0.00',
  overdue: '0.00',
  available_credit: '0.00',
  net_position: '0.00',
  current_amount: '0.00',
  days_1_30: '0.00',
  days_31_60: '0.00',
  days_61_90: '0.00',
  over_90: '0.00',
  open_items: 0,
  oldest_aging_date: null,
  max_days_overdue: 0,
  last_payment_date: null,
  pending_credit_proposals: 0,
  open_credit_requests: 0,
  active_agreements: 0,
  ...overrides,
});

describe('receivables portfolio helpers (Epic #515 points 13 and 30)', () => {
  it('works in cents and never through floating point', () => {
    expect(toCents('4.50')).toBe(450);
    expect(toCents('0.1')).toBe(10);
    expect(toCents('-12.00')).toBe(-1200);
    expect(toCents('abc')).toBe(0);
    // Point 13: $5 paid for a $4.50 charge leaves $0.50 of credit.
    expect(fromCents(toCents('5.00') - toCents('4.50'))).toBe('0.50');
    expect(fromCents(-1234)).toBe('-12.34');
  });

  it('filters by currency, text and situation', () => {
    const rows = [
      row({ unit_id: 'u1', unit_code: 'A-1', overdue: '5.00', outstanding: '5.00' }),
      row({ unit_id: 'u2', unit_code: 'B-2', available_credit: '3.00' }),
      row({ unit_id: 'u3', unit_code: 'A-3', currency_code: 'VES', overdue: '9.00' }),
    ];
    expect(filterPortfolio(rows, 'USD', '', 'overdue').map((item) => item.unit_id)).toEqual(['u1']);
    expect(filterPortfolio(rows, 'USD', '', 'credit').map((item) => item.unit_id)).toEqual(['u2']);
    expect(filterPortfolio(rows, 'USD', 'torre a', '').map((item) => item.unit_id)).toEqual([
      'u1',
      'u2',
    ]);
    expect(filterPortfolio(rows, 'VES', '', '').map((item) => item.unit_id)).toEqual(['u3']);
  });

  it('groups application rows into one decision per proposal', () => {
    const base = {
      unit_id: 'u1',
      request_id: null,
      credit_currency_code: 'USD',
      receivable_currency_code: 'USD',
      status: 'pending_approval' as const,
      proposed_by: 'user-1',
      decided_at: null,
      decision_reason: null,
      reversed_at: null,
      reversal_reason: null,
    };
    const rows: CreditApplicationRow[] = [
      {
        ...base,
        id: 'a',
        proposal_id: 'p1',
        receivable_item_id: 'i1',
        credit_amount: '12.00',
        receivable_amount: '12.00',
        proposed_at: '2026-12-08T10:00:00Z',
      },
      {
        ...base,
        id: 'b',
        proposal_id: 'p1',
        receivable_item_id: 'i2',
        credit_amount: '5.00',
        receivable_amount: '5.00',
        proposed_at: '2026-12-08T10:00:00Z',
      },
      {
        ...base,
        id: 'c',
        proposal_id: 'p2',
        receivable_item_id: 'i3',
        credit_amount: 1,
        receivable_amount: 1,
        proposed_at: '2026-12-08T11:00:00Z',
      },
    ];
    const proposals = groupProposals(rows);
    expect(proposals.map((item) => [item.proposalId, item.totalCents, item.items])).toEqual([
      ['p2', 100, 1],
      ['p1', 1700, 2],
    ]);
  });

  it('validates the operator amounts against each charge and the available credit', () => {
    const suggestion: CreditSuggestion = {
      unit_id: 'u1',
      currency_code: 'USD',
      available_credit: '17.00',
      pending_credit: '2.00',
      items: [
        {
          receivable_item_id: 'i1',
          description: 'Vieja',
          issue_date: '2026-10-01',
          due_date: '2026-10-10',
          currency_code: 'USD',
          outstanding_amount: '12.00',
          overdue: true,
          suggested_amount: '12.00',
        },
        {
          receivable_item_id: 'i2',
          description: 'Nueva',
          issue_date: '2026-12-01',
          due_date: '2026-12-20',
          currency_code: 'USD',
          outstanding_amount: '30.00',
          overdue: false,
          suggested_amount: '3.00',
        },
      ],
    };
    expect(validateApplication(suggestion, { i1: '12.00', i2: '3.00' })).toMatchObject({
      valid: true,
      totalCents: 1500,
    });
    expect(validateApplication(suggestion, { i1: '13.00' }).errors.i1).toBe(
      'Supera lo pendiente del cargo.',
    );
    expect(validateApplication(suggestion, { i1: '12.00', i2: '4.00' }).errors.total).toBe(
      'El total supera el saldo a favor disponible.',
    );
    expect(validateApplication(suggestion, { i1: '1.234' }).valid).toBe(false);
    expect(validateApplication(suggestion, {}).errors.total).toBe('Indica al menos un importe.');
  });
});
