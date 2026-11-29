import { describe, expect, it } from 'vitest';
import {
  evaluateInactivity,
  formatRemaining,
  INACTIVITY_TIMEOUT_MS,
  INACTIVITY_WARNING_MS,
  latestActivity,
  nextEvaluationDelay,
  parseStoredActivity,
  WARNING_TICK_MS,
} from './session-inactivity';

const MINUTE = 60_000;
const T0 = 1_800_000_000_000;

describe('session inactivity policy', () => {
  it('warns at minute 9 and expires at minute 10', () => {
    expect(INACTIVITY_WARNING_MS).toBe(9 * MINUTE);
    expect(INACTIVITY_TIMEOUT_MS).toBe(10 * MINUTE);
  });

  it('classifies each boundary inclusively of the later phase', () => {
    expect(evaluateInactivity(T0, T0)).toEqual({ kind: 'active', warnInMs: 9 * MINUTE });
    expect(evaluateInactivity(T0, T0 + 9 * MINUTE - 1)).toEqual({ kind: 'active', warnInMs: 1 });
    expect(evaluateInactivity(T0, T0 + 9 * MINUTE)).toEqual({
      kind: 'warning',
      remainingMs: MINUTE,
    });
    expect(evaluateInactivity(T0, T0 + 10 * MINUTE - 1)).toEqual({
      kind: 'warning',
      remainingMs: 1,
    });
    expect(evaluateInactivity(T0, T0 + 10 * MINUTE)).toEqual({ kind: 'expired' });
  });

  it('expires immediately when the app wakes up long after the deadline', () => {
    expect(evaluateInactivity(T0, T0 + 3 * 60 * MINUTE)).toEqual({ kind: 'expired' });
  });

  it('never grants extra time for a last-activity timestamp in the future', () => {
    expect(evaluateInactivity(T0 + 30 * MINUTE, T0)).toEqual({
      kind: 'active',
      warnInMs: 9 * MINUTE,
    });
  });

  it('honours a custom policy', () => {
    const policy = { warningMs: 1_000, timeoutMs: 2_000 };
    expect(evaluateInactivity(T0, T0 + 1_500, policy)).toEqual({
      kind: 'warning',
      remainingMs: 500,
    });
  });

  it('schedules the next evaluation at the warning, then every second, never after expiry', () => {
    expect(nextEvaluationDelay({ kind: 'active', warnInMs: 42_000 })).toBe(42_000);
    expect(nextEvaluationDelay({ kind: 'warning', remainingMs: 30_000 })).toBe(WARNING_TICK_MS);
    expect(nextEvaluationDelay({ kind: 'warning', remainingMs: 250 })).toBe(250);
    expect(nextEvaluationDelay({ kind: 'expired' })).toBeNull();
  });

  it('accepts only positive integer timestamps from storage', () => {
    expect(parseStoredActivity(String(T0))).toBe(T0);
    for (const raw of [
      null,
      undefined,
      '',
      '0',
      '-5',
      '12.5',
      'abc',
      '1e12',
      ' 123',
      '9'.repeat(30),
    ]) {
      expect(parseStoredActivity(raw)).toBeNull();
    }
  });

  it('ignores a stored timestamp from the future instead of letting it keep the session alive', () => {
    const future = T0 + 60 * MINUTE;
    expect(latestActivity(T0, future, T0 + MINUTE)).toBe(T0);

    // Re-reading the same future value on every evaluation must not slide the idle window.
    let last = T0;
    const phases: string[] = [];
    for (const minute of [9, 10, 59]) {
      const now = T0 + minute * MINUTE;
      last = latestActivity(last, future, now);
      phases.push(evaluateInactivity(last, now).kind);
    }
    expect(phases).toEqual(['warning', 'expired', 'expired']);
  });

  it('uses the most recent activity across tabs but clamps it to now', () => {
    expect(latestActivity(T0, null, T0 + MINUTE)).toBe(T0);
    expect(latestActivity(T0, T0 + 5_000, T0 + MINUTE)).toBe(T0 + 5_000);
    expect(latestActivity(T0 + 5_000, T0, T0 + MINUTE)).toBe(T0 + 5_000);
    expect(latestActivity(T0 + 2 * MINUTE, T0, T0 + MINUTE)).toBe(T0 + MINUTE);
  });

  it('formats the countdown as m:ss rounding up', () => {
    expect(formatRemaining(MINUTE)).toBe('1:00');
    expect(formatRemaining(59_001)).toBe('1:00');
    expect(formatRemaining(59_000)).toBe('0:59');
    expect(formatRemaining(1)).toBe('0:01');
    expect(formatRemaining(0)).toBe('0:00');
    expect(formatRemaining(-10)).toBe('0:00');
  });
});
