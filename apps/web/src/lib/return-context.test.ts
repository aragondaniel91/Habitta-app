// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import {
  currentEntryHref,
  entryFilterSearch,
  rememberedEntryDetail,
  rememberEntryDetail,
  rememberEntryFilters,
  setHistoryRestore,
  createReturnContext,
  historyStateWithReturn,
  returnContextFromState,
  ensureHistoryIndex,
  pushedEntryState,
  stepsBackToOrigin,
} from './return-context';

describe('Return context (Epic #515 points 1 and 29)', () => {
  it('round-trips an application origin through history.state', () => {
    const origin = createReturnContext('/app/units?condominium=abc', 'Unidades');
    expect(origin).toEqual({ path: '/app/units?condominium=abc', label: 'Unidades' });
    expect(returnContextFromState(historyStateWithReturn(origin))).toEqual(origin);
  });

  it('ignores history entries without an origin', () => {
    expect(returnContextFromState(null)).toBeNull();
    expect(returnContextFromState({})).toBeNull();
    expect(returnContextFromState({ habittaReturnTo: 'x' })).toBeNull();
    expect(historyStateWithReturn(null)).toEqual({});
  });

  it('never accepts an origin outside the application', () => {
    for (const path of [
      'https://evil.example/app/dashboard',
      '//evil.example/app/dashboard',
      '/login',
      'javascript:alert(1)',
      '/app/../admin',
      '/app/dashboard#x',
    ]) {
      expect(createReturnContext(path, 'Dashboard')).toBeNull();
    }
  });

  it('rejects an empty or oversized label', () => {
    expect(createReturnContext('/app/dashboard', '  ')).toBeNull();
    expect(createReturnContext('/app/dashboard', 'x'.repeat(61))).toBeNull();
  });
});

const CONDO_A = '22222222-2222-4222-8222-222222222222';
const CONDO_B = '55555555-5555-4555-8555-555555555555';
const UNIT = '33333333-3333-4333-8333-333333333331';

describe('Per-entry navigation context (PR #649 review)', () => {
  afterEach(() => {
    setHistoryRestore(false);
    window.history.replaceState({}, '', '/');
  });

  it('restores consumed filters only on back/forward and only for the same condominium', () => {
    window.history.replaceState({}, '', '/app/payments');
    rememberEntryFilters('status=approved', CONDO_A);
    expect(entryFilterSearch(CONDO_A)).toBe('');
    setHistoryRestore(true);
    expect(entryFilterSearch(CONDO_A)).toBe('?status=approved');
    expect(entryFilterSearch(CONDO_B)).toBe('');
  });

  it('restores the open unit or person only on back/forward and only for the same condominium', () => {
    window.history.replaceState({}, '', '/app/units');
    rememberEntryDetail('units', UNIT, CONDO_A);
    expect(rememberedEntryDetail('units', CONDO_A)).toBeNull();
    setHistoryRestore(true);
    expect(rememberedEntryDetail('units', CONDO_A)).toBe(UNIT);
    expect(rememberedEntryDetail('units', CONDO_B)).toBeNull();
    expect(rememberedEntryDetail('people', CONDO_A)).toBeNull();
    rememberEntryDetail('units', null, CONDO_A);
    expect(rememberedEntryDetail('units', CONDO_A)).toBeNull();
  });

  it('keeps the return origin and other state when it remembers context', () => {
    const origin = createReturnContext('/app/dashboard', 'Dashboard', CONDO_A);
    window.history.replaceState(historyStateWithReturn(origin), '', '/app/units');
    rememberEntryDetail('units', UNIT, CONDO_A);
    expect(returnContextFromState(window.history.state)).toEqual(origin);
  });

  it('builds the full origin address, including the consumed detail and filters', () => {
    window.history.replaceState({}, '', '/app/units');
    rememberEntryDetail('units', UNIT, CONDO_A);
    expect(currentEntryHref(CONDO_A)).toBe(`/app/units?unit=${UNIT}&condominium=${CONDO_A}`);
    expect(currentEntryHref(CONDO_B)).toBe('/app/units');
    window.history.replaceState({}, '', '/app/payments');
    rememberEntryFilters('status=approved', CONDO_A);
    expect(currentEntryHref(CONDO_A)).toBe('/app/payments?status=approved');
  });

  it('binds the return origin to its condominium', () => {
    expect(createReturnContext('/app/dashboard', 'Dashboard', CONDO_A)?.condominiumId).toBe(
      CONDO_A,
    );
    expect(
      createReturnContext('/app/dashboard', 'Dashboard', 'bad')?.condominiumId,
    ).toBeUndefined();
  });
});

describe('return to the origin past intermediate entries (PR #650)', () => {
  const CONDOMINIUM = '22222222-2222-4222-8222-222222222222';

  it('records the origin position and counts the steps back to it', () => {
    window.history.replaceState({}, '', '/app/dashboard');
    const originIndex = ensureHistoryIndex();
    expect(originIndex).toBe(0);
    const origin = createReturnContext('/app/dashboard', 'Dashboard', CONDOMINIUM, originIndex);
    expect(origin?.originIndex).toBe(0);
    window.history.pushState(pushedEntryState(historyStateWithReturn(origin)), '', '/app/fees');
    // A full-page editor pushed by the destination keeps the context one entry deeper.
    window.history.pushState(
      pushedEntryState({ ...window.history.state }),
      '',
      '/app/fees?plan=new',
    );
    expect(stepsBackToOrigin(origin)).toBe(2);
  });

  it('ignores invalid or missing positions and falls back', () => {
    const parsed = returnContextFromState({
      habittaReturnTo: { path: '/app/dashboard', label: 'Dashboard', originIndex: -3 },
    });
    expect(parsed).toEqual({ path: '/app/dashboard', label: 'Dashboard' });
    window.history.replaceState({}, '', '/app/fees');
    expect(stepsBackToOrigin(parsed)).toBeNull();
    expect(stepsBackToOrigin(null)).toBeNull();
  });
});
