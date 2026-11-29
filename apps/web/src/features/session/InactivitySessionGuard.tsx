import { useCallback, useEffect, useRef, useState } from 'react';
import { Dialog, DialogBody, DialogFooter } from '../../components/Dialog';
import { Button } from '../../components/ui';
import {
  ACTIVITY_RECORD_THROTTLE_MS,
  DEFAULT_INACTIVITY_POLICY,
  evaluateInactivity,
  formatRemaining,
  LAST_ACTIVITY_STORAGE_KEY,
  latestActivity,
  nextEvaluationDelay,
  parseStoredActivity,
  SIGN_OUT_RETRY_MS,
  usableStoredActivity,
  type InactivityPhase,
  type InactivityPolicy,
} from '../../lib/session-inactivity';
import { clearInactivitySignOut, markInactivitySignOut } from './inactivity-notice';

/** The subset of the Supabase auth client the guard depends on, so tests can supply a fake. */
export type InactivityAuthClient = {
  getSession(): Promise<{ data: { session: unknown } }>;
  onAuthStateChange(callback: (event: string, session: unknown) => void): {
    data: { subscription: { unsubscribe(): void } };
  };
  signOut(options?: { scope?: 'global' | 'local' | 'others' }): Promise<unknown>;
};

export type ActivityStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Interactions that prove a person is using the app. Ambient ones are throttled. */
const IMMEDIATE_ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'touchstart'] as const;
const AMBIENT_ACTIVITY_EVENTS = ['pointermove', 'wheel', 'scroll'] as const;

function browserStorage(): ActivityStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function readStoredActivity(storage: ActivityStorage | null) {
  try {
    return parseStoredActivity(storage?.getItem(LAST_ACTIVITY_STORAGE_KEY));
  } catch {
    return null;
  }
}

function writeStoredActivity(storage: ActivityStorage | null, at: number) {
  try {
    storage?.setItem(LAST_ACTIVITY_STORAGE_KEY, String(at));
  } catch {
    // Without storage the timeout still works per tab; only cross-tab sharing is lost.
  }
}

function clearStoredActivity(storage: ActivityStorage | null) {
  try {
    storage?.removeItem(LAST_ACTIVITY_STORAGE_KEY);
  } catch {
    // Nothing to clear when storage is unavailable.
  }
}

function samePhase(a: InactivityPhase, b: InactivityPhase) {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'warning' && b.kind === 'warning') {
    return formatRemaining(a.remainingMs) === formatRemaining(b.remainingMs);
  }
  return true;
}

type UseInactivityTimeoutOptions = {
  enabled: boolean;
  /** Ends the session; resolves `true` only once the sign-out succeeded. */
  onTimeout: () => Promise<boolean>;
  storage: ActivityStorage | null;
  policy: InactivityPolicy;
};

/**
 * Tracks interaction and reports the current inactivity phase. While the warning is visible,
 * ambient activity does not dismiss it: only an explicit `staySignedIn()` (or activity recorded by
 * another tab before the deadline) keeps the session. Once the deadline passes nothing can revive
 * it, even an interaction that arrives before the late timer fires. If the sign-out itself fails,
 * the phase stays `expired` and the sign-out is retried until it succeeds.
 */
export function useInactivityTimeout({
  enabled,
  onTimeout,
  storage,
  policy,
}: UseInactivityTimeoutOptions) {
  const [phase, setPhase] = useState<InactivityPhase>({
    kind: 'active',
    warnInMs: policy.warningMs,
  });
  const onTimeoutRef = useRef(onTimeout);
  const staySignedInRef = useRef<() => void>(() => undefined);
  const retrySignOutRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    onTimeoutRef.current = onTimeout;
  }, [onTimeout]);

  useEffect(() => {
    if (!enabled) {
      setPhase({ kind: 'active', warnInMs: policy.warningMs });
      staySignedInRef.current = () => undefined;
      retrySignOutRef.current = () => undefined;
      return;
    }

    // A stored value means a session already in progress in this browser (reload, another tab);
    // honour it so reopening the app after a long absence still signs out. Otherwise the session
    // has just started.
    // A future value is unusable and is replaced so other tabs stop reading it.
    const startedAt = Date.now();
    const storedAtStart = usableStoredActivity(readStoredActivity(storage), startedAt);
    let lastActivityAt = storedAtStart ?? startedAt;
    if (storedAtStart === null) writeStoredActivity(storage, lastActivityAt);
    let timer: ReturnType<typeof setTimeout> | undefined;
    // `expired` is terminal for this session: it only ends when the auth state reports signed out
    // (which disables this effect), never by interaction or by a failed sign-out.
    let expired = false;
    let signOutInFlight = false;
    let disposed = false;

    const attemptSignOut = () => {
      if (signOutInFlight || disposed) return;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      signOutInFlight = true;
      void Promise.resolve()
        .then(() => onTimeoutRef.current())
        .catch(() => false)
        .then((signedOut) => {
          signOutInFlight = false;
          if (!signedOut && !disposed) timer = setTimeout(attemptSignOut, SIGN_OUT_RETRY_MS);
        });
    };

    const evaluate = () => {
      if (expired) {
        attemptSignOut();
        return;
      }
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;

      const now = Date.now();
      const stored = readStoredActivity(storage);
      lastActivityAt = latestActivity(lastActivityAt, stored, now);
      // Repair a future value so it cannot become "valid" later when the clock reaches it.
      if (stored !== null && usableStoredActivity(stored, now) === null) {
        writeStoredActivity(storage, lastActivityAt);
      }
      const next = evaluateInactivity(lastActivityAt, now, policy);
      setPhase((previous) => (samePhase(previous, next) ? previous : next));

      if (next.kind === 'expired') {
        expired = true;
        attemptSignOut();
        return;
      }
      const delay = nextEvaluationDelay(next);
      if (delay !== null) timer = setTimeout(evaluate, delay);
    };

    const record = (at: number) => {
      lastActivityAt = at;
      writeStoredActivity(storage, at);
    };

    const handleActivity = (event: Event) => {
      if (expired) return;
      const now = Date.now();
      const current = evaluateInactivity(
        latestActivity(lastActivityAt, readStoredActivity(storage), now),
        now,
        policy,
      );
      // An interaction after a late wake-up must not rescue an already expired session, and
      // during the warning only the explicit button keeps it alive.
      if (current.kind !== 'active') {
        evaluate();
        return;
      }
      const ambient = (AMBIENT_ACTIVITY_EVENTS as readonly string[]).includes(event.type);
      if (ambient && now - lastActivityAt < ACTIVITY_RECORD_THROTTLE_MS) return;
      record(now);
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') evaluate();
    };

    const handleStorage = (event: StorageEvent) => {
      if (event.key === LAST_ACTIVITY_STORAGE_KEY) evaluate();
    };

    staySignedInRef.current = () => {
      if (expired) return;
      const now = Date.now();
      const current = evaluateInactivity(
        latestActivity(lastActivityAt, readStoredActivity(storage), now),
        now,
        policy,
      );
      if (current.kind !== 'expired') record(now);
      evaluate();
    };

    retrySignOutRef.current = () => {
      if (expired) attemptSignOut();
    };

    const listenerOptions: AddEventListenerOptions = { capture: true, passive: true };
    for (const type of [...IMMEDIATE_ACTIVITY_EVENTS, ...AMBIENT_ACTIVITY_EVENTS]) {
      window.addEventListener(type, handleActivity, listenerOptions);
    }
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('storage', handleStorage);
    evaluate();

    return () => {
      disposed = true;
      if (timer !== undefined) clearTimeout(timer);
      for (const type of [...IMMEDIATE_ACTIVITY_EVENTS, ...AMBIENT_ACTIVITY_EVENTS]) {
        window.removeEventListener(type, handleActivity, listenerOptions);
      }
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('storage', handleStorage);
      staySignedInRef.current = () => undefined;
      retrySignOutRef.current = () => undefined;
    };
  }, [enabled, policy, storage]);

  const staySignedIn = useCallback(() => staySignedInRef.current(), []);
  const retrySignOut = useCallback(() => retrySignOutRef.current(), []);
  return { phase, staySignedIn, retrySignOut };
}

type InactivityWarningDialogProps = {
  remainingMs: number;
  onStay: () => void;
  onSignOut: () => void;
};

export function InactivityWarningDialog({
  remainingMs,
  onStay,
  onSignOut,
}: InactivityWarningDialogProps) {
  return (
    <Dialog
      description="Por seguridad cerraremos tu sesión si no hay actividad."
      eyebrow="Sesión por expirar"
      onClose={onStay}
      size="sm"
      title="¿Sigues ahí?"
    >
      <DialogBody>
        <p>
          Tu sesión se cerrará en{' '}
          <strong data-testid="inactivity-countdown">{formatRemaining(remainingMs)}</strong>. Los
          cambios que no hayas guardado se perderán.
        </p>
      </DialogBody>
      <DialogFooter>
        <Button onClick={onSignOut} type="button" variant="secondary">
          Cerrar sesión
        </Button>
        <Button autoFocus onClick={onStay} type="button" variant="primary">
          Seguir conectado
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

/**
 * Shown when the session expired but this browser still holds it because the sign-out failed.
 * It cannot be dismissed: the only way out is a successful sign-out.
 */
export function InactivityExpiredDialog({ onRetry }: { onRetry: () => void }) {
  return (
    <Dialog
      closeDisabled
      description="Tu sesión expiró por inactividad."
      eyebrow="Sesión expirada"
      onClose={() => undefined}
      size="sm"
      title="Tu sesión expiró"
    >
      <DialogBody>
        <p>
          Estamos cerrando tu sesión. Si no hay conexión, lo seguiremos intentando automáticamente.
        </p>
      </DialogBody>
      <DialogFooter>
        <Button autoFocus onClick={onRetry} type="button" variant="primary">
          Cerrar sesión ahora
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

function signOutSucceeded(result: unknown) {
  if (!result || typeof result !== 'object' || !('error' in result)) return true;
  return !(result as { error: unknown }).error;
}

type InactivitySessionGuardProps = {
  auth: InactivityAuthClient;
  storage?: ActivityStorage | null;
  policy?: InactivityPolicy;
};

const defaultStorage = browserStorage();

/**
 * Signs the user out of this browser after 10 minutes without interaction, warning at minute 9.
 * It follows the auth state on its own so it applies to every signed-in screen of the app.
 */
export function InactivitySessionGuard({
  auth,
  storage = defaultStorage,
  policy = DEFAULT_INACTIVITY_POLICY,
}: InactivitySessionGuardProps) {
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void auth.getSession().then(({ data }) => {
      if (!cancelled) setSignedIn(Boolean(data.session));
    });
    const { data } = auth.onAuthStateChange((event, session) => {
      setSignedIn(Boolean(session));
      if (!session) {
        // The next sign-in starts a fresh idle window instead of inheriting a stale timestamp.
        clearStoredActivity(storage);
      } else if (event === 'SIGNED_IN') {
        clearInactivitySignOut();
      }
    });
    return () => {
      cancelled = true;
      data.subscription.unsubscribe();
    };
  }, [auth, storage]);

  const signOutForInactivity = useCallback(async () => {
    // Marked first: a successful sign-out renders the sign-in screen synchronously from inside
    // signOut(), and that screen reads the notice on mount. It is only shown when signed out.
    markInactivitySignOut();
    try {
      // Local scope ends this browser's session without signing the person out of other devices.
      // Supabase reports network and server failures as `{ error }` and keeps the session.
      return signOutSucceeded(await auth.signOut({ scope: 'local' }));
    } catch {
      return false;
    }
  }, [auth]);

  const { phase, staySignedIn, retrySignOut } = useInactivityTimeout({
    enabled: signedIn,
    onTimeout: signOutForInactivity,
    storage,
    policy,
  });

  if (!signedIn || phase.kind === 'active') return null;
  if (phase.kind === 'expired') return <InactivityExpiredDialog onRetry={retrySignOut} />;
  return (
    <InactivityWarningDialog
      onSignOut={() => void auth.signOut()}
      onStay={staySignedIn}
      remainingMs={phase.remainingMs}
    />
  );
}
