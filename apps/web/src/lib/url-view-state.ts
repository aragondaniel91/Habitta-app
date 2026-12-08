import { useCallback, useEffect, useRef, useState } from 'react';
import { pushedEntryState } from './return-context';

/**
 * Epic #515 points 10/27: the visible tab or full-page view of a module lives in the URL query,
 * so a reload, a copied link or the browser's back/forward keeps the operator where they were.
 *
 * Only presentation is stored here (which tab, which editor). It never carries financial data,
 * and every value is checked against an allow-list before it is used. Writes keep the current
 * history entry's state (return context, remembered filters) intact.
 */

const VIEW_VALUE = /^[A-Za-z0-9_-]{1,64}$/;

/** Query parameters that only select a view; they are never deep-link filters. */
export const VIEW_PARAMS = new Set(['tab', 'view', 'plan', 'section']);

export function readViewParam<T extends string>(
  name: string,
  allowed: readonly T[],
  fallback: T,
  search: string = typeof window === 'undefined' ? '' : window.location.search,
): T {
  const value = new URLSearchParams(search).get(name);
  return value && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

/** A free-form but bounded view identifier (e.g. `new` or a record UUID). */
export function readViewToken(
  name: string,
  search: string = typeof window === 'undefined' ? '' : window.location.search,
): string {
  const value = new URLSearchParams(search).get(name) ?? '';
  return VIEW_VALUE.test(value) ? value : '';
}

export function viewHref(name: string, value: string | null): string {
  const url = new URL(window.location.href);
  if (value && VIEW_VALUE.test(value)) url.searchParams.set(name, value);
  else url.searchParams.delete(name);
  return `${url.pathname}${url.search}${url.hash}`;
}

/**
 * Store a view selection. `replace` (tabs) keeps history clean; `push` (a full-page editor) lets
 * the browser's back button return to the list the editor was opened from.
 */
export function writeViewParam(
  name: string,
  value: string | null,
  mode: 'replace' | 'push' = 'replace',
): void {
  if (typeof window === 'undefined') return;
  const next = viewHref(name, value);
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (next === current) return;
  const state: unknown = window.history.state;
  const preserved = state && typeof state === 'object' ? { ...(state as object) } : {};
  if (mode === 'push') window.history.pushState(pushedEntryState(preserved), '', next);
  else window.history.replaceState(preserved, '', next);
}

/**
 * URL-backed tab state with an allow-list and a default that is not written to the URL.
 * `initialWhenAbsent` lets a consumed deep link pick the first tab without adding a view
 * parameter to an address that was just cleaned of its filters.
 */
export function useUrlTab<T extends string>(
  name: string,
  allowed: readonly T[],
  fallback: T,
  initialWhenAbsent?: T,
): [T, (next: T) => void] {
  const [value, setValue] = useState<T>(() =>
    readViewToken(name) ? readViewParam(name, allowed, fallback) : (initialWhenAbsent ?? fallback),
  );
  const allowedKey = allowed.join('|');

  useEffect(() => {
    // `allowedKey` stands in for the array identity, so callers may pass inline arrays.
    const values = allowedKey.split('|') as T[];
    const sync = () => setValue(readViewParam(name, values, fallback));
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, [name, allowedKey, fallback]);

  const select = useCallback(
    (next: T) => {
      setValue(next);
      writeViewParam(name, next === fallback ? null : next);
    },
    [fallback, name],
  );
  return [value, select];
}

/** URL-backed full-page view token (`''` when closed). Opening pushes, closing goes back. */
export function useUrlViewToken(name: string): [string, (next: string) => void, () => void] {
  const [value, setValue] = useState(() => readViewToken(name));
  // Whether the open view sits on a history entry this hook pushed; closing it then goes back
  // instead of leaving a duplicate entry behind.
  const pushedRef = useRef(false);

  useEffect(() => {
    const sync = () => {
      const next = readViewToken(name);
      if (!next) pushedRef.current = false;
      setValue(next);
    };
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, [name]);

  const open = useCallback(
    (next: string) => {
      if (!VIEW_VALUE.test(next)) return;
      const alreadyOpen = Boolean(readViewToken(name));
      setValue(next);
      writeViewParam(name, next, alreadyOpen ? 'replace' : 'push');
      if (!alreadyOpen) pushedRef.current = true;
    },
    [name],
  );
  const close = useCallback(() => {
    setValue('');
    if (pushedRef.current) {
      pushedRef.current = false;
      window.history.back();
      return;
    }
    writeViewParam(name, null);
  }, [name]);
  return [value, open, close];
}
