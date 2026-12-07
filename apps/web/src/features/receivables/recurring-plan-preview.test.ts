import { describe, expect, it } from 'vitest';
import { amountToCents, previewAllocation, upcomingPeriods } from './recurring-plan-preview';

const unit = (
  id: string,
  code: string,
  pct: number | null,
  building: string | null = null,
  status = 'active',
) => ({
  id,
  code,
  building_id: building,
  ownership_percentage: pct,
  status,
});

describe('recurring plan preview (Epic #515 point 11)', () => {
  it('parses money like the API boundary', () => {
    expect(amountToCents('12.5')).toBe(1250);
    expect(amountToCents('0.07')).toBe(7);
    expect(amountToCents('1.234')).toBeNull();
    expect(amountToCents('-3')).toBeNull();
  });

  it('charges a fixed amount to every active unit of the scope', () => {
    const preview = previewAllocation(
      'fixed_per_unit',
      '25',
      { kind: 'condominium', building_id: null },
      [unit('u2', 'B', null), unit('u1', 'A', null), unit('u3', 'C', null, null, 'archived')],
    );
    expect(preview).toEqual({
      ok: true,
      totalCents: 5000,
      rows: [
        { unitId: 'u1', code: 'A', percentage: null, cents: 2500 },
        { unitId: 'u2', code: 'B', percentage: null, cents: 2500 },
      ],
    });
  });

  it('splits a budget by participation and gives the remainder to the largest fractions', () => {
    // 100.00 split in thirds: 33.33 each and one cent to the first by code (equal fractions).
    const preview = previewAllocation(
      'participation_percentage',
      '100',
      { kind: 'condominium', building_id: null },
      [unit('u3', 'C', 1), unit('u1', 'A', 1), unit('u2', 'B', 1)],
    );
    expect(preview.ok).toBe(true);
    expect(preview.rows.map((row) => [row.code, row.cents])).toEqual([
      ['A', 3334],
      ['B', 3333],
      ['C', 3333],
    ]);
    expect(preview.ok && preview.totalCents).toBe(10000);
  });

  it('honours building and custom scopes', () => {
    const units = [unit('u1', 'A', 50, 'b1'), unit('u2', 'B', 50, 'b2')];
    expect(
      previewAllocation(
        'fixed_per_unit',
        '1',
        { kind: 'building', building_id: 'b2' },
        units,
      ).rows.map((row) => row.unitId),
    ).toEqual(['u2']);
    expect(
      previewAllocation(
        'fixed_per_unit',
        '1',
        { kind: 'custom', building_id: null, financial_scope_units: [{ unit_id: 'u1' }] },
        units,
      ).rows.map((row) => row.unitId),
    ).toEqual(['u1']);
  });

  it('explains why it cannot preview instead of guessing', () => {
    const scope = { kind: 'condominium' as const, building_id: null };
    expect(
      previewAllocation('participation_percentage', '10', scope, [unit('u1', 'A', null)]),
    ).toMatchObject({ ok: false, reason: 'missing_percentage' });
    expect(previewAllocation('fixed_per_unit', '10', scope, [])).toMatchObject({
      ok: false,
      reason: 'no_units',
    });
    expect(
      previewAllocation('fixed_per_unit', 'abc', scope, [unit('u1', 'A', null)]),
    ).toMatchObject({ ok: false, reason: 'invalid_amount' });
    expect(
      previewAllocation('fixed_per_unit', '10', undefined, [unit('u1', 'A', null)]),
    ).toMatchObject({ ok: false });
  });

  it('lists the next periods with server-side issue and due dates, stopping at the end date', () => {
    expect(upcomingPeriods('2026-11-01', '2027-01-15', 1, 10)).toEqual([
      { period: '2026-11', issueDate: '2026-11-01', dueDate: '2026-11-10' },
      { period: '2026-12', issueDate: '2026-12-01', dueDate: '2026-12-10' },
      { period: '2027-01', issueDate: '2027-01-01', dueDate: '2027-01-10' },
    ]);
    expect(upcomingPeriods('2026-11-01', '', 10, 5)).toEqual([]);
    expect(upcomingPeriods('', '', 1, 10)).toEqual([]);
  });
});
