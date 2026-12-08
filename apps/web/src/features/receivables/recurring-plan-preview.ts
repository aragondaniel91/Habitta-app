/**
 * Epic #515 point 11: what a recurring plan would charge before anything is published.
 *
 * Mirrors `prepare_recurring_charge_run` (HAB-185): active units of the scope; a fixed amount per
 * unit, or the period budget split by participation in cents with the remainder going to the
 * largest fractions (ties by unit code, then id). It is an estimate shown to the operator only:
 * the authoritative allocation is still frozen server-side when a period is prepared.
 */
export type PreviewUnit = {
  id: string;
  code: string;
  building_id: string | null;
  ownership_percentage: string | number | null;
  status: string;
};

export type PreviewScope = {
  kind: 'condominium' | 'building' | 'custom';
  building_id: string | null;
  financial_scope_units?: { unit_id: string }[];
};

export type PreviewRow = { unitId: string; code: string; percentage: number | null; cents: number };

export type AllocationPreview =
  | { ok: true; rows: PreviewRow[]; totalCents: number }
  | { ok: false; reason: 'no_units' | 'missing_percentage' | 'invalid_amount'; rows: PreviewRow[] };

const MONEY = /^(0|[1-9][0-9]*)(\.[0-9]{1,2})?$/;

export function amountToCents(amount: string): number | null {
  const value = amount.trim();
  if (!MONEY.test(value)) return null;
  const [whole = '0', fraction = ''] = value.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

export function scopeUnits(scope: PreviewScope, units: readonly PreviewUnit[]): PreviewUnit[] {
  const members = new Set((scope.financial_scope_units ?? []).map((member) => member.unit_id));
  return units.filter(
    (unit) =>
      unit.status === 'active' &&
      (scope.kind === 'condominium' ||
        (scope.kind === 'building' && unit.building_id === scope.building_id) ||
        (scope.kind === 'custom' && members.has(unit.id))),
  );
}

const byCodeThenId = (left: PreviewUnit, right: PreviewUnit) =>
  left.code < right.code ? -1 : left.code > right.code ? 1 : left.id < right.id ? -1 : 1;

export function previewAllocation(
  distribution: 'fixed_per_unit' | 'participation_percentage',
  amount: string,
  scope: PreviewScope | undefined,
  units: readonly PreviewUnit[],
): AllocationPreview {
  const cents = amountToCents(amount);
  if (!scope) return { ok: false, reason: 'no_units', rows: [] };
  const members = scopeUnits(scope, units).sort(byCodeThenId);
  if (!members.length) return { ok: false, reason: 'no_units', rows: [] };
  if (cents === null || cents <= 0) return { ok: false, reason: 'invalid_amount', rows: [] };

  if (distribution === 'fixed_per_unit') {
    const rows = members.map((unit) => ({
      unitId: unit.id,
      code: unit.code,
      percentage: null,
      cents,
    }));
    return { ok: true, rows, totalCents: cents * rows.length };
  }

  const weights = members.map((unit) => Number(unit.ownership_percentage));
  if (weights.some((weight) => !Number.isFinite(weight) || weight <= 0)) {
    return {
      ok: false,
      reason: 'missing_percentage',
      rows: members.map((unit, index) => ({
        unitId: unit.id,
        code: unit.code,
        percentage: Number.isFinite(weights[index]) ? (weights[index] ?? null) : null,
        cents: 0,
      })),
    };
  }
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  const shares = members.map((unit, index) => {
    const exact = (cents * (weights[index] ?? 0)) / totalWeight;
    return { unit, index, base: Math.floor(exact), fraction: exact - Math.floor(exact) };
  });
  let remainder = cents - shares.reduce((sum, share) => sum + share.base, 0);
  const ranked = [...shares].sort(
    (left, right) => right.fraction - left.fraction || byCodeThenId(left.unit, right.unit),
  );
  const extra = new Set<number>();
  for (const share of ranked) {
    if (remainder <= 0) break;
    extra.add(share.index);
    remainder -= 1;
  }
  const rows = shares.map((share) => ({
    unitId: share.unit.id,
    code: share.unit.code,
    percentage: weights[share.index] ?? null,
    cents: share.base + (extra.has(share.index) ? 1 : 0),
  }));
  return { ok: true, rows, totalCents: cents };
}

/** Issue and due dates of the next periods, as the server schedules them (days 1–28). */
export function upcomingPeriods(
  startsOn: string,
  endsOn: string,
  issueDay: number,
  dueDay: number,
  count = 6,
): { period: string; issueDate: string; dueDate: string }[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startsOn)) return [];
  if (!Number.isInteger(issueDay) || !Number.isInteger(dueDay)) return [];
  if (issueDay < 1 || issueDay > 28 || dueDay < issueDay || dueDay > 28) return [];
  const [year = 0, month = 1] = startsOn.split('-').map(Number);
  const endPeriod = /^\d{4}-\d{2}-\d{2}$/.test(endsOn) ? endsOn.slice(0, 7) : '';
  const periods = [];
  for (let offset = 0; offset < count; offset += 1) {
    const date = new Date(Date.UTC(year, month - 1 + offset, 1));
    const period = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
    if (endPeriod && period > endPeriod) break;
    periods.push({
      period,
      issueDate: `${period}-${String(issueDay).padStart(2, '0')}`,
      dueDate: `${period}-${String(dueDay).padStart(2, '0')}`,
    });
  }
  return periods;
}
