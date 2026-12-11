/*
 * Website & Marketing: the free-trial length is configured in Super Admin (Planes y precios) and
 * new trials use it (habitta_internal.trial_duration_days). The signup and onboarding copy reads
 * the same value from the public catalogue, so the app never promises a different length than the
 * website and the contract. Until it loads (or if it cannot), the platform default of 30 is shown.
 */
import { useEffect, useState } from 'react';
import { supabase } from '../supabase';

export const DEFAULT_TRIAL_DAYS = 30;

export function parseTrialDays(value: unknown) {
  const days = (value as { trial_days?: unknown } | null)?.trial_days;
  return typeof days === 'number' && Number.isInteger(days) && days >= 7 && days <= 90
    ? days
    : DEFAULT_TRIAL_DAYS;
}

let pending: Promise<number> | null = null;

// Informative copy only: any failure (no client, network, unexpected shape) falls back to 30 and
// never surfaces as an error.
export function loadPublicTrialDays(): Promise<number> {
  const client = supabase;
  if (!client || typeof client.rpc !== 'function') return Promise.resolve(DEFAULT_TRIAL_DAYS);
  pending ??= new Promise<number>((resolve) => {
    // A failed load is not cached: the next component to ask tries again.
    const fallback = () => {
      pending = null;
      resolve(DEFAULT_TRIAL_DAYS);
    };
    try {
      Promise.resolve(client.rpc('get_public_commercial_catalog_v1')).then(({ data, error }) => {
        if (error) fallback();
        else resolve(parseTrialDays(data));
      }, fallback);
    } catch {
      fallback();
    }
  });
  return pending;
}

export function usePublicTrialDays() {
  const [days, setDays] = useState(DEFAULT_TRIAL_DAYS);
  useEffect(() => {
    let active = true;
    void loadPublicTrialDays().then((value) => {
      if (active) setDays(value);
    });
    return () => {
      active = false;
    };
  }, []);
  return days;
}

/** Length of a trial already granted, from its own dates (not the current setting). */
export function grantedTrialDays(startsAt?: string | null, endsAt?: string | null) {
  if (!startsAt || !endsAt) return null;
  const days = Math.round((new Date(endsAt).getTime() - new Date(startsAt).getTime()) / 86_400_000);
  return Number.isFinite(days) && days > 0 ? days : null;
}
