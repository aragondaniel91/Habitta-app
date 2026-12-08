// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { readViewParam, readViewToken, writeViewParam } from './url-view-state';
import { entryFilterSearch, rememberEntryFilters, setHistoryRestore } from './return-context';

const CONDO = '22222222-2222-4222-8222-222222222222';

afterEach(() => {
  setHistoryRestore(false);
  window.history.replaceState(null, '', '/');
});

describe('URL view state (Epic #515 points 10/27)', () => {
  it('reads only allow-listed tabs and falls back otherwise', () => {
    expect(readViewParam('tab', ['a', 'b'] as const, 'a', '?tab=b')).toBe('b');
    expect(readViewParam('tab', ['a', 'b'] as const, 'a', '?tab=evil')).toBe('a');
    expect(readViewParam('tab', ['a', 'b'] as const, 'a', '')).toBe('a');
  });

  it('accepts bounded view tokens only', () => {
    expect(readViewToken('plan', '?plan=new')).toBe('new');
    expect(readViewToken('plan', `?plan=${CONDO}`)).toBe(CONDO);
    expect(readViewToken('plan', '?plan=%3Cscript%3E')).toBe('');
    expect(readViewToken('plan', `?plan=${'x'.repeat(65)}`)).toBe('');
  });

  it('writes the view without dropping the entry state or other parameters', () => {
    window.history.replaceState(
      { habittaReturnTo: { path: '/app/units', label: 'Unidades' } },
      '',
      '/app/fees?agreementStatus=active',
    );
    writeViewParam('tab', 'cargos');
    expect(window.location.search).toBe('?agreementStatus=active&tab=cargos');
    expect(window.history.state).toEqual({
      habittaReturnTo: { path: '/app/units', label: 'Unidades' },
    });
    writeViewParam('tab', null);
    expect(window.location.search).toBe('?agreementStatus=active');
  });

  it('pushes a full-page view so the browser back button closes it', () => {
    window.history.replaceState({}, '', '/app/fees?tab=mensuales');
    const before = window.history.length;
    writeViewParam('plan', 'new', 'push');
    expect(window.history.length).toBe(before + 1);
    expect(window.location.search).toBe('?tab=mensuales&plan=new');
  });

  it('a tab in the URL does not hide filters remembered for back/forward (Release B)', () => {
    window.history.replaceState({}, '', '/app/payments?tab=movements');
    rememberEntryFilters('statusGroup=approved', CONDO);
    expect(entryFilterSearch(CONDO)).toBe('?tab=movements');
    setHistoryRestore(true);
    expect(entryFilterSearch(CONDO)).toBe('?tab=movements&statusGroup=approved');
    // Another condominium never receives them.
    expect(entryFilterSearch('33333333-3333-4333-8333-333333333333')).toBe('?tab=movements');
  });
});
