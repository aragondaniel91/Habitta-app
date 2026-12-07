import { describe, expect, it } from 'vitest';
import {
  createReturnContext,
  historyStateWithReturn,
  returnContextFromState,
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
