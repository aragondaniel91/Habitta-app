// @vitest-environment jsdom

/*
 * Release E (PR #656, Financial E2E): saving Mi cuenta mirrors name and language into the Auth
 * metadata, and Supabase answers with USER_UPDATED and a new session object for the same person.
 * The App used to reload the whole workspace on that, replacing the open page with the loading
 * screen, so the "saved" confirmation vanished. The same happened on every TOKEN_REFRESHED.
 * The workspace must reload only when the signed-in person changes.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const ORG = '11111111-1111-4111-8111-111111111111';
const CONDO = '22222222-2222-4222-8222-222222222222';

const session = {
  access_token: 'token',
  user: {
    id: '44444444-4444-4444-8444-444444444444',
    email: 'admin@example.test',
    user_metadata: { full_name: 'Admin Demo' },
  },
};

type Listener = (event: string, next: unknown) => void;
const listeners: Listener[] = [];

function emptyQuery(): unknown {
  const result = Promise.resolve({ data: [], error: null });
  const builder: Record<string, unknown> = new Proxy(
    {},
    { get: (_target, key) => (key === 'then' ? result.then.bind(result) : () => builder) },
  );
  return builder;
}

vi.mock('./supabase', () => ({
  supabase: {
    from: () => emptyQuery(),
    rpc: () => Promise.resolve({ data: null, error: null }),
    auth: {
      getSession: () => Promise.resolve({ data: { session } }),
      getUser: () => Promise.resolve({ data: { user: { user_metadata: {} } } }),
      onAuthStateChange: (listener: Listener) => {
        listeners.push(listener);
        return { data: { subscription: { unsubscribe: () => undefined } } };
      },
      signOut: () => Promise.resolve({ error: null }),
    },
  },
  getRememberSession: () => true,
  setRememberSession: () => undefined,
}));
vi.mock('./features/session/InactivitySessionGuard', () => ({
  InactivitySessionGuard: () => null,
}));

const requests: string[] = [];
const respond = (body: unknown) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }),
  );

function installFetch() {
  requests.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string | URL | Request) => {
      const url = new URL(typeof input === 'string' ? input : input.toString());
      requests.push(url.pathname);
      if (url.pathname === '/v1/organizations') return respond([{ id: ORG, name: 'Org' }]);
      if (url.pathname === '/v1/condominiums')
        return respond([{ id: CONDO, name: 'Condominio Demo', organization_id: ORG }]);
      if (url.pathname === '/v1/memberships')
        return respond({
          condominiums: [{ condominium_id: CONDO, role: 'condominium_admin' }],
          organizations: [],
        });
      return respond([]);
    }),
  );
}

const workspaceLoads = () => requests.filter((path) => path === '/v1/memberships').length;

async function settle(rounds = 10) {
  for (let index = 0; index < rounds; index += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function emit(event: string, next: unknown) {
  await act(async () => {
    for (const listener of [...listeners]) listener(event, next);
  });
  await settle();
}

let root: Root;

afterEach(async () => {
  await act(async () => root?.unmount());
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
  listeners.length = 0;
});

describe('App workspace and Auth session events', () => {
  it('keeps the open page when the same person is updated or their token refreshed', async () => {
    installFetch();
    window.history.replaceState({}, '', '/app/dashboard');
    const { default: App } = await import('./App');
    const element = document.createElement('div');
    document.body.append(element);
    root = createRoot(element);
    await act(async () => root.render(<App />));
    await settle();
    expect(workspaceLoads()).toBe(1);

    // Mi cuenta saved: new session object, same person, new metadata.
    await emit('USER_UPDATED', {
      ...session,
      user: {
        ...session.user,
        user_metadata: { full_name: 'Admin Demo', preferred_language: 'en' },
      },
    });
    await emit('TOKEN_REFRESHED', { ...session, access_token: 'token-2' });
    expect(workspaceLoads()).toBe(1);

    // A different person signing in still gets their own workspace.
    await emit('SIGNED_IN', {
      ...session,
      access_token: 'token-3',
      user: { ...session.user, id: '55555555-5555-4555-8555-555555555555' },
    });
    expect(workspaceLoads()).toBe(2);
  }, 30_000);
});
