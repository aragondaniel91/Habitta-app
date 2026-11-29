/**
 * Pure rules for signing a user out after a period without interaction.
 *
 * Every decision is derived from timestamps, never from how many timers have fired. Browsers
 * throttle or pause timers in background tabs and while a laptop sleeps; comparing "now" against
 * the last recorded interaction keeps the outcome correct when the app wakes up late.
 */

export const INACTIVITY_WARNING_MS = 9 * 60_000;
export const INACTIVITY_TIMEOUT_MS = 10 * 60_000;

/** localStorage key shared by every open tab of the same browser profile. */
export const LAST_ACTIVITY_STORAGE_KEY = 'habitta.session.last-activity-at';

/** Ambient events (pointer moves, scrolls) are recorded at most this often. */
export const ACTIVITY_RECORD_THROTTLE_MS = 5_000;

/** While the warning is visible the countdown is refreshed at this cadence. */
export const WARNING_TICK_MS = 1_000;

/** After an expired session fails to sign out (offline, server error) it is retried this often. */
export const SIGN_OUT_RETRY_MS = 5_000;

export type InactivityPolicy = {
  warningMs: number;
  timeoutMs: number;
};

export const DEFAULT_INACTIVITY_POLICY: InactivityPolicy = {
  warningMs: INACTIVITY_WARNING_MS,
  timeoutMs: INACTIVITY_TIMEOUT_MS,
};

export type InactivityPhase =
  | { kind: 'active'; warnInMs: number }
  | { kind: 'warning'; remainingMs: number }
  | { kind: 'expired' };

/**
 * Classifies the session given the last interaction and the current time.
 * Boundaries are inclusive of the later phase: exactly 9:00 idle is a warning,
 * exactly 10:00 idle is expired.
 */
export function evaluateInactivity(
  lastActivityAt: number,
  now: number,
  policy: InactivityPolicy = DEFAULT_INACTIVITY_POLICY,
): InactivityPhase {
  // A timestamp from the future (clock adjusted backwards, corrupt storage) must not grant
  // extra idle time beyond a fresh interaction.
  const idleMs = Math.max(0, now - Math.min(lastActivityAt, now));

  if (idleMs >= policy.timeoutMs) return { kind: 'expired' };
  if (idleMs >= policy.warningMs)
    return { kind: 'warning', remainingMs: policy.timeoutMs - idleMs };
  return { kind: 'active', warnInMs: policy.warningMs - idleMs };
}

/** How long to wait before the phase must be evaluated again. */
export function nextEvaluationDelay(phase: InactivityPhase): number | null {
  if (phase.kind === 'expired') return null;
  if (phase.kind === 'active') return phase.warnInMs;
  return Math.min(WARNING_TICK_MS, phase.remainingMs);
}

/** Reads a stored timestamp, rejecting anything that is not a finite positive integer. */
export function parseStoredActivity(raw: string | null | undefined): number | null {
  if (!raw || !/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

/**
 * A stored timestamp is only trusted if it is not in the future. Another tab of the same browser
 * shares this clock, so a future value is corrupt or tampered with; clamping it to `now` instead
 * would be re-applied on every evaluation and keep the session alive forever.
 */
export function usableStoredActivity(stored: number | null, now: number): number | null {
  return stored !== null && stored <= now ? stored : null;
}

/**
 * The most recent interaction known to this tab, considering another tab's stored value.
 * Future stored values are ignored and the local value is clamped to `now` (clock moved
 * backwards), so neither can extend a session.
 */
export function latestActivity(local: number, stored: number | null, now: number): number {
  const usable = usableStoredActivity(stored, now);
  const candidate = usable === null ? local : Math.max(local, usable);
  return Math.min(candidate, now);
}

/** Formats a remaining duration as m:ss, rounding up so the display never shows 0:00 early. */
export function formatRemaining(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}
