import { createClient, type Session } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
const rememberSessionKey = 'habitta.auth.remember-session';

function canUseBrowserStorage() {
  return (
    typeof window !== 'undefined' && Boolean(window.localStorage) && Boolean(window.sessionStorage)
  );
}

export function getRememberSession() {
  if (!canUseBrowserStorage()) return true;
  try {
    return window.localStorage.getItem(rememberSessionKey) !== 'false';
  } catch {
    return true;
  }
}

export function setRememberSession(remember: boolean) {
  if (!canUseBrowserStorage()) return;
  try {
    window.localStorage.setItem(rememberSessionKey, String(remember));
  } catch {
    // Storage is unavailable (e.g. private browsing); the preference just won't persist.
  }
}

export const authStorage = {
  getItem(keyName: string) {
    if (!canUseBrowserStorage()) return null;
    try {
      const storage = getRememberSession() ? window.localStorage : window.sessionStorage;
      return storage.getItem(keyName);
    } catch {
      return null;
    }
  },
  setItem(keyName: string, value: string) {
    if (!canUseBrowserStorage()) return;
    try {
      const primary = getRememberSession() ? window.localStorage : window.sessionStorage;
      const secondary = getRememberSession() ? window.sessionStorage : window.localStorage;
      secondary.removeItem(keyName);
      primary.setItem(keyName, value);
    } catch {
      // Storage is unavailable; Supabase keeps the session in memory for this page load.
    }
  },
  removeItem(keyName: string) {
    if (!canUseBrowserStorage()) return;
    try {
      window.localStorage.removeItem(keyName);
      window.sessionStorage.removeItem(keyName);
    } catch {
      // Nothing to clean up if storage already isn't accessible.
    }
  },
};

/**
 * The key supabase-js derives by default (`sb-<project ref>-auth-token`), set explicitly so the
 * stored session can be addressed by name. It is the same value as before: nobody is signed out.
 */
export const authStorageKey = url ? `sb-${new URL(url).hostname.split('.')[0]}-auth-token` : '';

export const supabase =
  url && key
    ? createClient(url, key, {
        auth: {
          autoRefreshToken: true,
          detectSessionInUrl: true,
          persistSession: true,
          storage: authStorage,
          storageKey: authStorageKey,
        },
      })
    : null;

/*
 * Release E — operations on the signed-in person's own account act as one identity from start to
 * end. The shared client above follows whatever session the browser holds *now*: another tab can
 * sign in as someone else between two calls. These helpers never read it.
 */

function requireConfig() {
  if (!url || !key) throw new Error('auth_unavailable');
  return { url, key };
}

/** A database client that always speaks with this session's token, whatever the shared one holds. */
export function createSessionBoundClient(session: Session) {
  const config = requireConfig();
  const token = session.access_token;
  return createClient(config.url, config.key, { accessToken: async () => token });
}

/**
 * A throw-away Auth client for re-checking a password: memory only, no refresh, its own storage
 * key. Signing in here never replaces, refreshes or signs out the session the app is using.
 */
export function createReauthClient() {
  const config = requireConfig();
  const id =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : String(Date.now());
  return createClient(config.url, config.key, {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
      storageKey: `habitta-reauth-${id}`,
    },
  });
}

/**
 * Writes Auth metadata for the user that owns this session's token (`PUT /auth/v1/user`). Returns
 * the user Auth answered for, or null when it refused; the caller compares the id.
 */
export async function updateAuthMetadataAs(
  session: Session,
  data: Record<string, unknown>,
): Promise<{ id: string } | null> {
  const config = requireConfig();
  const response = await fetch(`${config.url}/auth/v1/user`, {
    method: 'PUT',
    headers: {
      apikey: config.key,
      Authorization: `Bearer ${session.access_token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ data }),
  });
  if (!response.ok) return null;
  const user = (await response.json().catch(() => null)) as { id?: unknown } | null;
  return user && typeof user.id === 'string' ? { id: user.id } : null;
}

/**
 * After every session of `userId` was revoked on the server, drops the copy this browser keeps,
 * but only if it is still that person's. Read and removal happen in one synchronous step, and
 * nothing is sent to Auth: if another identity signed in meanwhile, its session is left alone.
 */
export function forgetStoredSessionOf(userId: string): boolean {
  if (!authStorageKey) return false;
  const raw = authStorage.getItem(authStorageKey);
  if (!raw) return false;
  let owner: unknown;
  try {
    owner = (JSON.parse(raw) as { user?: { id?: unknown } } | null)?.user?.id;
  } catch {
    return false;
  }
  if (owner !== userId) return false;
  authStorage.removeItem(authStorageKey);
  return true;
}
