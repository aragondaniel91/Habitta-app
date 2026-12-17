// @vitest-environment jsdom

/*
 * Release E — the helpers behind the identity-bound account flows: the throw-away re-check client,
 * the session-bound database client, the Auth metadata write and forgetting a revoked session
 * without touching another identity's. All data is synthetic.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const createClient = vi.hoisted(() =>
  vi.fn<(url: string, key: string, options?: unknown) => unknown>(() => ({ auth: {} })),
);
vi.mock('@supabase/supabase-js', () => ({ createClient }));

const ANA = '11111111-1111-4111-8111-111111111111';
const OTHER = '33333333-3333-4333-8333-333333333333';
const KEY = 'sb-habitta-test-auth-token';
const session = { access_token: 'ana-token', user: { id: ANA } } as never;

async function load() {
  vi.resetModules();
  vi.stubEnv('VITE_SUPABASE_URL', 'https://habitta-test.supabase.co');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'anon-test-key');
  return import('./supabase');
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  createClient.mockClear();
});

describe('shared client', () => {
  it('keeps the storage key supabase-js already used, so nobody is signed out', async () => {
    const module = await load();
    expect(module.authStorageKey).toBe(KEY);
    const options = createClient.mock.calls[0]?.[2] as { auth: { storageKey: string } };
    expect(options.auth.storageKey).toBe(KEY);
  });
});

describe('createReauthClient', () => {
  it('never persists, refreshes or shares storage with the app session', async () => {
    const module = await load();
    module.createReauthClient();
    const options = createClient.mock.calls.at(-1)?.[2] as {
      auth: Record<string, unknown>;
    };
    expect(options.auth).toMatchObject({
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    });
    expect(options.auth.storageKey).not.toBe(KEY);
    expect(options.auth.storage).toBeUndefined();
  });
});

describe('createSessionBoundClient', () => {
  it('always answers with the token of the given session', async () => {
    const module = await load();
    module.createSessionBoundClient(session);
    const options = createClient.mock.calls.at(-1)?.[2] as {
      accessToken: () => Promise<string>;
    };
    await expect(options.accessToken()).resolves.toBe('ana-token');
  });
});

describe('updateAuthMetadataAs', () => {
  it('writes with that session’s token and returns the user Auth answered for', async () => {
    const fetch = vi.fn(() =>
      Promise.resolve(new Response(JSON.stringify({ id: ANA }), { status: 200 })),
    );
    vi.stubGlobal('fetch', fetch);
    const module = await load();

    await expect(
      module.updateAuthMetadataAs(session, { preferred_language: 'en' }),
    ).resolves.toEqual({ id: ANA });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://habitta-test.supabase.co/auth/v1/user');
    expect(init.method).toBe('PUT');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer ana-token');
    expect(JSON.parse(String(init.body))).toEqual({ data: { preferred_language: 'en' } });
  });

  it('returns null when Auth refuses', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('{}', { status: 401 })));
    const module = await load();
    await expect(module.updateAuthMetadataAs(session, {})).resolves.toBeNull();
  });
});

describe('updateAuthUserAs', () => {
  it('changes the password with that session’s token and passes on Auth’s refusal', async () => {
    const fetch = vi.fn(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            code: 400,
            error_code: 'reauthentication_needed',
            msg: 'Password update requires reauthentication',
          }),
          { status: 400 },
        ),
      ),
    );
    vi.stubGlobal('fetch', fetch);
    const module = await load();

    await expect(
      module.updateAuthUserAs(session, { password: 'Nueva-Clave-2026', current_password: 'x' }),
    ).resolves.toEqual({
      ok: false,
      status: 400,
      userId: null,
      error: 'reauthentication_needed Password update requires reauthentication',
    });
    const [, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer ana-token');
    expect(JSON.parse(String(init.body))).toEqual({
      password: 'Nueva-Clave-2026',
      current_password: 'x',
    });
  });
});

describe('forgetStoredSessionOf', () => {
  it('forgets the stored session only while it still belongs to that person', async () => {
    const module = await load();
    window.localStorage.setItem(KEY, JSON.stringify({ user: { id: OTHER } }));
    expect(module.forgetStoredSessionOf(ANA)).toBe(false);
    expect(window.localStorage.getItem(KEY)).not.toBeNull();

    window.localStorage.setItem(KEY, JSON.stringify({ user: { id: ANA } }));
    expect(module.forgetStoredSessionOf(ANA)).toBe(true);
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  it('leaves unreadable or missing data alone', async () => {
    const module = await load();
    expect(module.forgetStoredSessionOf(ANA)).toBe(false);
    window.localStorage.setItem(KEY, 'not json');
    expect(module.forgetStoredSessionOf(ANA)).toBe(false);
    expect(window.localStorage.getItem(KEY)).toBe('not json');
  });
});
