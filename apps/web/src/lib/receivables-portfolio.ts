/**
 * Epic #515 Release C2: the receivables (CxC) workspace and governed credit application.
 *
 * Amounts arrive from Postgres as fixed two-decimal strings per currency; they are never added
 * across currencies here. Arithmetic in the browser is limited to cents for the application form.
 */
export type PortfolioRow = {
  unit_id: string;
  unit_code: string;
  building_name: string | null;
  currency_code: string;
  gross_debt: string;
  applied: string;
  outstanding: string;
  overdue: string;
  available_credit: string;
  net_position: string;
  current_amount: string;
  days_1_30: string;
  days_31_60: string;
  days_61_90: string;
  over_90: string;
  open_items: number;
  oldest_aging_date: string | null;
  max_days_overdue: number;
  last_payment_date: string | null;
  pending_credit_proposals: number;
  open_credit_requests: number;
  active_agreements: number;
};

export type PortfolioPersonRow = {
  person_id: string;
  full_name: string;
  currency_code: string;
  units: number;
  unit_ids: string[];
  gross_debt: string;
  outstanding: string;
  overdue: string;
  available_credit: string;
  net_position: string;
};

export type PortfolioOverviewRow = {
  currency_code: string;
  gross_debt: string;
  applied: string;
  outstanding: string;
  overdue: string;
  available_credit: string;
  current_amount: string;
  days_1_30: string;
  days_31_60: string;
  days_61_90: string;
  over_90: string;
  units_with_debt: number;
  units_overdue: number;
  units_with_credit: number;
  pending_credit_proposals: number;
  open_credit_requests: number;
};

export type CreditApplicationStatus =
  'pending_approval' | 'applied' | 'rejected' | 'cancelled' | 'reversed';

export type CreditApplicationRow = {
  id: string;
  proposal_id: string;
  unit_id: string;
  receivable_item_id: string;
  request_id: string | null;
  credit_currency_code: string;
  credit_amount: string | number;
  receivable_currency_code: string;
  receivable_amount: string | number;
  status: CreditApplicationStatus;
  proposed_by: string;
  proposed_at: string;
  decided_at: string | null;
  decision_reason: string | null;
  reversed_at: string | null;
  reversal_reason: string | null;
};

export type CreditProposal = {
  proposalId: string;
  unitId: string;
  currencyCode: string;
  status: CreditApplicationStatus;
  totalCents: number;
  items: number;
  proposedBy: string;
  proposedAt: string;
  requestId: string | null;
};

export type CreditRequestRow = {
  id: string;
  unit_id: string;
  currency_code: string;
  note: string | null;
  status: 'open' | 'resolved' | 'dismissed';
  requested_by: string;
  requested_at: string;
};

export type CreditSuggestion = {
  unit_id: string;
  currency_code: string;
  available_credit: string;
  pending_credit: string;
  items: {
    receivable_item_id: string;
    description: string;
    issue_date: string;
    due_date: string | null;
    currency_code: string;
    outstanding_amount: string;
    overdue: boolean;
    suggested_amount: string;
  }[];
};

const MONEY = /^(0|[1-9][0-9]*)(\.[0-9]{1,2})?$/;

export function toCents(value: string | number | null | undefined): number {
  const text = typeof value === 'number' ? value.toFixed(2) : String(value ?? '').trim();
  const negative = text.startsWith('-');
  const digits = negative ? text.slice(1) : text;
  if (!MONEY.test(digits)) return 0;
  const [whole = '0', fraction = ''] = digits.split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return negative ? -cents : cents;
}

export function fromCents(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const absolute = Math.abs(Math.round(cents));
  return `${sign}${Math.floor(absolute / 100)}.${String(absolute % 100).padStart(2, '0')}`;
}

export function isMoneyInput(value: string) {
  return MONEY.test(value.trim());
}

/** One row per proposal: an application is decided as a whole. */
export function groupProposals(rows: readonly CreditApplicationRow[]): CreditProposal[] {
  const byProposal = new Map<string, CreditProposal>();
  for (const row of rows) {
    const current = byProposal.get(row.proposal_id);
    if (current) {
      current.totalCents += toCents(row.credit_amount);
      current.items += 1;
    } else {
      byProposal.set(row.proposal_id, {
        proposalId: row.proposal_id,
        unitId: row.unit_id,
        currencyCode: row.credit_currency_code,
        status: row.status,
        totalCents: toCents(row.credit_amount),
        items: 1,
        proposedBy: row.proposed_by,
        proposedAt: row.proposed_at,
        requestId: row.request_id,
      });
    }
  }
  return [...byProposal.values()].sort((left, right) =>
    right.proposedAt.localeCompare(left.proposedAt),
  );
}

export type PortfolioFilter = '' | 'overdue' | 'debt' | 'credit';

export function filterPortfolio(
  rows: readonly PortfolioRow[],
  currency: string,
  query: string,
  filter: PortfolioFilter,
): PortfolioRow[] {
  const needle = query.trim().toLowerCase();
  return rows.filter(
    (row) =>
      row.currency_code === currency &&
      (!needle || `${row.unit_code} ${row.building_name ?? ''}`.toLowerCase().includes(needle)) &&
      (filter === '' ||
        (filter === 'overdue' && toCents(row.overdue) > 0) ||
        (filter === 'debt' && toCents(row.outstanding) > 0) ||
        (filter === 'credit' && toCents(row.available_credit) > 0)),
  );
}

/** Applied amounts the operator typed, validated against each charge and the credit. */
export function validateApplication(
  suggestion: CreditSuggestion,
  amounts: Record<string, string>,
): { totalCents: number; errors: Record<string, string>; valid: boolean } {
  const errors: Record<string, string> = {};
  let totalCents = 0;
  for (const item of suggestion.items) {
    const raw = (amounts[item.receivable_item_id] ?? '').trim();
    if (!raw) continue;
    if (!isMoneyInput(raw)) {
      errors[item.receivable_item_id] = 'Usa un importe con hasta dos decimales.';
      continue;
    }
    const cents = toCents(raw);
    if (cents > toCents(item.outstanding_amount)) {
      errors[item.receivable_item_id] = 'Supera lo pendiente del cargo.';
    }
    totalCents += cents;
  }
  const availableCents = toCents(suggestion.available_credit) - toCents(suggestion.pending_credit);
  if (totalCents > availableCents) errors.total = 'El total supera el saldo a favor disponible.';
  if (totalCents <= 0) errors.total = errors.total ?? 'Indica al menos un importe.';
  return { totalCents, errors, valid: Object.keys(errors).length === 0 };
}

export const AGING_BUCKETS = [
  { key: 'current_amount', label: 'Al día' },
  { key: 'days_1_30', label: '1–30 días' },
  { key: 'days_31_60', label: '31–60 días' },
  { key: 'days_61_90', label: '61–90 días' },
  { key: 'over_90', label: 'Más de 90' },
] as const;
