// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LAST_ACTIVITY_STORAGE_KEY, SIGN_OUT_RETRY_MS } from '../../lib/session-inactivity';
import {
  clearInactivitySignOut,
  INACTIVITY_SIGN_OUT_MESSAGE,
  useInactivitySignOutNotice,
} from './inactivity-notice';
import {
  InactivitySessionGuard,
  type ActivityStorage,
  type InactivityAuthClient,
} from './InactivitySessionGuard';

const MINUTE = 60_000;
const T0 = 1_800_000_000_000;

type AuthListener = (event: string, session: unknown) => void;

function createFakeAuth(initiallySignedIn = true) {
  let session: unknown = initiallySignedIn ? { access_token: 'token' } : null;
  const listeners = new Set<AuthListener>();
  const emit = (event: string, next: unknown) => {
    session = next;
    for (const listener of listeners) listener(event, next);
  };
  const signOut = vi.fn(async (): Promise<{ error: { message: string } | null }> => {
    emit('SIGNED_OUT', null);
    return { error: null };
  });
  const auth: InactivityAuthClient = {
    getSession: async () => ({ data: { session } }),
    onAuthStateChange: (callback) => {
      listeners.add(callback);
      return { data: { subscription: { unsubscribe: () => listeners.delete(callback) } } };
    },
    signOut,
  };
  return { auth, signOut, emit };
}

function createMemoryStorage(initial: Record<string, string> = {}): ActivityStorage & {
  data: Map<string, string>;
} {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

function NoticeProbe() {
  return <p data-testid="notice">{useInactivitySignOutNotice() ? 'inactive' : 'none'}</p>;
}

let host: HTMLDivElement;
let root: Root;

async function mount(auth: InactivityAuthClient, storage: ActivityStorage) {
  await act(async () => {
    root.render(
      <>
        <InactivitySessionGuard auth={auth} storage={storage} />
        <NoticeProbe />
      </>,
    );
  });
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function dialog() {
  return host.querySelector('[role="dialog"]');
}

function button(label: string) {
  return [...host.querySelectorAll('button')].find((node) => node.textContent?.trim() === label);
}

function notice() {
  return host.querySelector('[data-testid="notice"]')?.textContent;
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ now: T0 });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  clearInactivitySignOut();
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('InactivitySessionGuard', () => {
  it('warns at minute 9 with a countdown and signs out locally at minute 10', async () => {
    const { auth, signOut } = createFakeAuth();
    await mount(auth, createMemoryStorage());

    await advance(9 * MINUTE - 1);
    expect(dialog()).toBeNull();

    await advance(1);
    expect(dialog()?.textContent).toContain('¿Sigues ahí?');
    expect(host.querySelector('[data-testid="inactivity-countdown"]')?.textContent).toBe('1:00');

    await advance(30_000);
    expect(host.querySelector('[data-testid="inactivity-countdown"]')?.textContent).toBe('0:30');
    expect(signOut).not.toHaveBeenCalled();

    await advance(30_000);
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(dialog()).toBeNull();
    expect(notice()).toBe('inactive');
    expect(INACTIVITY_SIGN_OUT_MESSAGE).toContain('10 minutos sin actividad');
  });

  it('postpones the warning while the person keeps interacting', async () => {
    const { auth, signOut } = createFakeAuth();
    await mount(auth, createMemoryStorage());

    await advance(8 * MINUTE);
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    });
    await advance(8 * MINUTE);
    expect(dialog()).toBeNull();

    await advance(MINUTE);
    expect(dialog()).not.toBeNull();
    expect(signOut).not.toHaveBeenCalled();
  });

  it('keeps the session only when «Seguir conectado» is pressed, restarting the full window', async () => {
    const { auth, signOut } = createFakeAuth();
    await mount(auth, createMemoryStorage());
    await advance(9 * MINUTE + 10_000);

    await act(async () => button('Seguir conectado')?.click());
    expect(dialog()).toBeNull();

    await advance(9 * MINUTE - 1);
    expect(dialog()).toBeNull();
    await advance(1);
    expect(dialog()).not.toBeNull();
    expect(signOut).not.toHaveBeenCalled();
  });

  it('does not let ambient activity dismiss the warning', async () => {
    const { auth, signOut } = createFakeAuth();
    await mount(auth, createMemoryStorage());
    await advance(9 * MINUTE);

    await act(async () => {
      window.dispatchEvent(new Event('pointermove'));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift' }));
    });
    await advance(1_000);
    expect(dialog()).not.toBeNull();

    await advance(MINUTE);
    expect(signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('signs out immediately when an interaction arrives after a missed deadline', async () => {
    const { auth, signOut } = createFakeAuth();
    await mount(auth, createMemoryStorage());

    // Simulates a suspended laptop: the clock jumps without timers firing.
    vi.setSystemTime(T0 + 45 * MINUTE);
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    });

    expect(signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('signs out a restored session whose last stored activity is older than 10 minutes', async () => {
    const { auth, signOut } = createFakeAuth();
    const storage = createMemoryStorage({
      [LAST_ACTIVITY_STORAGE_KEY]: String(T0 - 11 * MINUTE),
    });
    await mount(auth, storage);

    expect(signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(storage.data.has(LAST_ACTIVITY_STORAGE_KEY)).toBe(false);
  });

  it('does not let a future timestamp in storage keep the session alive', async () => {
    const { auth, signOut } = createFakeAuth();
    const storage = createMemoryStorage({
      [LAST_ACTIVITY_STORAGE_KEY]: String(T0 + 60 * MINUTE),
    });
    await mount(auth, storage);
    expect(storage.getItem(LAST_ACTIVITY_STORAGE_KEY)).toBe(String(T0));

    await advance(9 * MINUTE);
    expect(dialog()).not.toBeNull();
    await advance(MINUTE);
    expect(signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('ignores a future timestamp written by another tab mid-session', async () => {
    const { auth, signOut } = createFakeAuth();
    const storage = createMemoryStorage();
    await mount(auth, storage);
    await advance(MINUTE);

    storage.setItem(LAST_ACTIVITY_STORAGE_KEY, String(T0 + 60 * MINUTE));
    await act(async () => {
      window.dispatchEvent(new StorageEvent('storage', { key: LAST_ACTIVITY_STORAGE_KEY }));
    });
    // The corrupt value is replaced by the real last activity.
    expect(storage.getItem(LAST_ACTIVITY_STORAGE_KEY)).toBe(String(T0));
    await advance(9 * MINUTE);
    expect(signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('keeps blocking and retries when the inactivity sign-out fails', async () => {
    const { auth, signOut } = createFakeAuth();
    signOut
      .mockImplementationOnce(async () => {
        throw new Error('network down');
      })
      .mockImplementationOnce(async () => ({ error: { message: 'Failed to fetch' } }));
    await mount(auth, createMemoryStorage());

    await advance(10 * MINUTE);
    expect(signOut).toHaveBeenCalledTimes(1);
    // The session is still alive locally, so the app must stay blocked rather than usable.
    expect(dialog()?.textContent).toContain('Tu sesión expiró');
    expect(button('Seguir conectado')).toBeUndefined();

    // Neither interaction nor dismissal revives it.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      window.dispatchEvent(new Event('pointerdown'));
    });
    expect(dialog()?.textContent).toContain('Tu sesión expiró');

    await advance(SIGN_OUT_RETRY_MS);
    expect(signOut).toHaveBeenCalledTimes(2);
    expect(dialog()?.textContent).toContain('Tu sesión expiró');

    await advance(SIGN_OUT_RETRY_MS);
    expect(signOut).toHaveBeenCalledTimes(3);
    expect(signOut).toHaveBeenLastCalledWith({ scope: 'local' });
    expect(dialog()).toBeNull();
    expect(notice()).toBe('inactive');

    // Once signed out, no further attempts are made.
    await advance(10 * SIGN_OUT_RETRY_MS);
    expect(signOut).toHaveBeenCalledTimes(3);
  });

  it('lets the person retry the inactivity sign-out immediately from the blocking dialog', async () => {
    const { auth, signOut } = createFakeAuth();
    signOut.mockImplementationOnce(async () => ({ error: { message: 'Failed to fetch' } }));
    await mount(auth, createMemoryStorage());
    await advance(10 * MINUTE);
    expect(dialog()?.textContent).toContain('Tu sesión expiró');

    await act(async () => button('Cerrar sesión ahora')?.click());
    expect(signOut).toHaveBeenCalledTimes(2);
    expect(signOut).toHaveBeenLastCalledWith({ scope: 'local' });
    expect(dialog()).toBeNull();
  });

  it('shares activity with other tabs through storage', async () => {
    const { auth, signOut } = createFakeAuth();
    const storage = createMemoryStorage();
    await mount(auth, storage);
    await advance(9 * MINUTE + 5_000);
    expect(dialog()).not.toBeNull();

    // Another tab recorded activity before this tab's deadline.
    storage.setItem(LAST_ACTIVITY_STORAGE_KEY, String(Date.now()));
    await act(async () => {
      window.dispatchEvent(new StorageEvent('storage', { key: LAST_ACTIVITY_STORAGE_KEY }));
    });
    expect(dialog()).toBeNull();

    await advance(9 * MINUTE - 1);
    expect(signOut).not.toHaveBeenCalled();
  });

  it('records interaction in storage so other tabs can see it', async () => {
    const { auth } = createFakeAuth();
    const storage = createMemoryStorage();
    await mount(auth, storage);
    expect(storage.getItem(LAST_ACTIVITY_STORAGE_KEY)).toBe(String(T0));

    await advance(2 * MINUTE);
    await act(async () => {
      window.dispatchEvent(new Event('pointerdown'));
    });
    expect(storage.getItem(LAST_ACTIVITY_STORAGE_KEY)).toBe(String(T0 + 2 * MINUTE));
  });

  it('lets the person sign out from the warning without the inactivity notice', async () => {
    const { auth, signOut } = createFakeAuth();
    await mount(auth, createMemoryStorage());
    await advance(9 * MINUTE);

    await act(async () => button('Cerrar sesión')?.click());
    expect(signOut).toHaveBeenCalledWith();
    expect(notice()).toBe('none');
    expect(dialog()).toBeNull();
  });

  it('does nothing while signed out and starts a fresh window on sign-in', async () => {
    const { auth, signOut, emit } = createFakeAuth(false);
    const storage = createMemoryStorage({
      [LAST_ACTIVITY_STORAGE_KEY]: String(T0 - 60 * MINUTE),
    });
    await mount(auth, storage);
    await advance(30 * MINUTE);
    expect(signOut).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();

    await act(async () => {
      emit('SIGNED_OUT', null);
      emit('SIGNED_IN', { access_token: 'token' });
    });
    expect(signOut).not.toHaveBeenCalled();
    await advance(9 * MINUTE);
    expect(dialog()).not.toBeNull();
  });

  it('clears the inactivity notice when the person signs in again', async () => {
    const { auth, emit } = createFakeAuth();
    await mount(auth, createMemoryStorage());
    await advance(10 * MINUTE);
    expect(notice()).toBe('inactive');

    await act(async () => emit('SIGNED_IN', { access_token: 'token' }));
    expect(notice()).toBe('none');
  });
});
