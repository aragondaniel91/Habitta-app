// @vitest-environment jsdom

/*
 * End-to-end journeys through the real App shell (router, history, pages), with the network
 * and Supabase auth stubbed. Covers the Codex review of PR #649:
 *  - point 1: KPI filters survive back/forward;
 *  - point 29: returning to the origin module reopens the exact unit/person detail;
 *  - isolation: nothing remembered for one condominium is applied in another.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const ORG = '11111111-1111-4111-8111-111111111111';
const CONDO = '22222222-2222-4222-8222-222222222222';
const UNIT = '33333333-3333-4333-8333-333333333331';
const PERSON = '66666666-6666-4666-8666-666666666666';

const session = {
  access_token: 'token',
  user: {
    id: '44444444-4444-4444-8444-444444444444',
    email: 'admin@example.test',
    user_metadata: { full_name: 'Admin Demo' },
  },
};

// A PostgREST query builder stub: every chained call returns itself and awaiting it is empty.
function emptyQuery(): unknown {
  const result = Promise.resolve({ data: [], error: null });
  const builder: Record<string, unknown> = new Proxy(
    {},
    {
      get: (_target, key) => (key === 'then' ? result.then.bind(result) : () => builder),
    },
  );
  return builder;
}

vi.mock('./supabase', () => ({
  supabase: {
    from: () => emptyQuery(),
    auth: {
      getSession: () => Promise.resolve({ data: { session } }),
      getUser: () => Promise.resolve({ data: { user: { user_metadata: {} } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
      signOut: () => Promise.resolve({ error: null }),
    },
  },
  getRememberSession: () => true,
  setRememberSession: () => undefined,
}));
vi.mock('./features/session/InactivitySessionGuard', () => ({
  InactivitySessionGuard: () => null,
}));

const directoryUnit = {
  id: UNIT,
  condominiumId: CONDO,
  buildingId: null,
  code: 'Casa 7',
  type: 'house',
  floor: null,
  ownershipPercentage: null,
  status: 'active',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  building: null,
  owners: [
    {
      assignmentId: '77777777-7777-4777-8777-777777777777',
      personId: PERSON,
      firstName: 'Ana',
      lastName: 'Pérez',
      isPrimaryContact: true,
      startsAt: '2026-01-01',
      endsAt: null,
      ownershipPercentage: 100,
    },
  ],
  occupancies: [],
};
const person = { id: PERSON, first_name: 'Ana', last_name: 'Pérez', status: 'active' };

const emptyPage = {
  items: [],
  page: 1,
  pageSize: 10,
  total: 0,
  totalPages: 1,
  hasNextPage: false,
  hasPreviousPage: false,
};

const requests: string[] = [];

function respond(body: unknown) {
  return Promise.resolve(
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }),
  );
}

function installFetch() {
  requests.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string | URL | Request) => {
      const url = new URL(typeof input === 'string' ? input : input.toString());
      requests.push(`${url.pathname}${url.search}`);
      const path = url.pathname;
      if (path === '/v1/organizations') return respond([{ id: ORG, name: 'Org' }]);
      if (path === '/v1/condominiums')
        return respond([{ id: CONDO, name: 'Condominio Demo', organization_id: ORG }]);
      if (path === '/v1/memberships')
        return respond({
          condominiums: [{ condominium_id: CONDO, role: 'condominium_admin' }],
          organizations: [],
        });
      if (path.endsWith('/units-directory')) return respond({ units: [directoryUnit] });
      if (path.endsWith('/financial-scopes'))
        return respond([
          {
            id: '88888888-8888-4888-8888-888888888888',
            kind: 'condominium',
            building_id: null,
            code: 'general',
            name: 'Condominio general',
            is_active: true,
          },
        ]);
      if (path.endsWith(`/people/${PERSON}/relationships`))
        return respond({ person, ownerships: [], occupancies: [], condominiumRelationships: [] });
      if (path.endsWith('/communication-responsibilities')) return respond({ assignments: [] });
      if (path.endsWith('/admin-notes')) return respond({ authorized: false, revisions: [] });
      if (path.endsWith('/people') && !url.searchParams.has('page')) return respond([person]);
      if (path.endsWith('/units'))
        return respond([{ id: UNIT, code: 'Casa 7', condominium_id: CONDO, status: 'active' }]);
      if (url.searchParams.has('page') || url.searchParams.has('pageSize'))
        return respond(emptyPage);
      if (path === `/v1/condominiums/${CONDO}`)
        return respond([{ id: CONDO, name: 'Condominio Demo', organization_id: ORG }]);
      return respond([]);
    }),
  );
}

async function settle(rounds = 8) {
  for (let index = 0; index < rounds; index += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function waitFor(check: () => boolean, label: string) {
  // Modules are lazy chunks; give the dynamic import real time to resolve.
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    if (check()) return;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
  throw new Error(`Timed out waiting for ${label}; requests: ${requests.join(', ')}`);
}

async function historyGo(direction: 'back' | 'forward') {
  const popped = new Promise<void>((resolve) =>
    window.addEventListener('popstate', () => resolve(), { once: true }),
  );
  await act(async () => {
    if (direction === 'back') window.history.back();
    else window.history.forward();
    await popped;
  });
  await settle();
}

function buttonByText(text: string) {
  return [...document.querySelectorAll('button')].find(
    (item) => item.textContent?.replace(/\s+/g, ' ').trim() === text,
  );
}

function historyRequest(param: string) {
  return requests.filter(
    (request) =>
      request.startsWith(`/v1/condominiums/${CONDO}/payments?`) && request.includes(param),
  );
}

let root: Root;

async function renderAppAt(path: string) {
  window.history.replaceState({}, '', path);
  const { default: App } = await import('./App');
  const element = document.createElement('div');
  document.body.append(element);
  root = createRoot(element);
  await act(async () => root.render(<App />));
  await settle();
}

beforeEach(() => {
  installFetch();
});

afterEach(async () => {
  await act(async () => root?.unmount());
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('Epic #515 navigation journeys through the App', { timeout: 30_000 }, () => {
  it('point 1: a KPI filter survives back to the dashboard and forward again', async () => {
    await renderAppAt('/app/dashboard');
    await waitFor(() => Boolean(buttonByTextContaining('Cobrado este mes')), 'dashboard KPI');

    await act(async () => buttonByTextContaining('Cobrado este mes')!.click());
    await settle();
    expect(window.location.pathname).toBe('/app/payments');
    await waitFor(() => historyRequest('statusGroup=approved').length > 0, 'filtered payments');
    // The URL is cleaned once the filter is applied, as before.
    expect(window.location.search).toBe('');
    expect(buttonByText('Volver a Dashboard')).toBeTruthy();

    await historyGo('back');
    expect(window.location.pathname).toBe('/app/dashboard');
    expect(buttonByText('Volver a Dashboard')).toBeFalsy();

    requests.length = 0;
    await historyGo('forward');
    expect(window.location.pathname).toBe('/app/payments');
    await waitFor(
      () => historyRequest('statusGroup=approved').length > 0,
      'restored KPI filter after forward',
    );
    expect(buttonByText('Volver a Dashboard')).toBeTruthy();
  });

  it('point 29: Unidad → Pagos → Volver reopens the same unit, and forward keeps the unit filter', async () => {
    await renderAppAt('/app/units');
    await waitFor(() => Boolean(unitRowButton()), 'units directory');

    await act(async () => unitRowButton()!.click());
    await waitFor(() => Boolean(buttonByText('Ver pagos')), 'unit detail drawer');

    await act(async () => buttonByText('Ver pagos')!.click());
    await settle();
    expect(window.location.pathname).toBe('/app/payments');
    await waitFor(() => historyRequest(`unitId=${UNIT}`).length > 0, 'payments for the unit');

    const popped = new Promise<void>((resolve) =>
      window.addEventListener('popstate', () => resolve(), { once: true }),
    );
    await act(async () => {
      buttonByText('Volver a Unidades')!.click();
      await popped;
    });
    await historySettled('/app/units');
    await waitFor(() => Boolean(buttonByText('Ver pagos')), 'the same unit detail reopened');
    expect(document.body.textContent).toContain('Casa 7');

    requests.length = 0;
    await historyGo('forward');
    expect(window.location.pathname).toBe('/app/payments');
    await waitFor(
      () => historyRequest(`unitId=${UNIT}`).length > 0,
      'unit filter restored after forward',
    );
  });

  it('point 29: Unidad → Persona → Volver reopens the unit, and forward reopens the same person', async () => {
    await renderAppAt('/app/units');
    await waitFor(() => Boolean(unitRowButton()), 'units directory');
    await act(async () => unitRowButton()!.click());
    await waitFor(() => Boolean(personLink()), 'owner link in the unit detail');

    await act(async () => personLink()!.click());
    await waitFor(() => window.location.pathname === '/app/people', 'people module');
    await waitFor(() => personDetailOpen(), 'person detail opened from the unit');
    // The detail hint is consumed from the URL once applied, as before.
    expect(window.location.search).not.toContain('person=');

    const popped = new Promise<void>((resolve) =>
      window.addEventListener('popstate', () => resolve(), { once: true }),
    );
    await act(async () => {
      buttonByText('Volver a Unidades')!.click();
      await popped;
    });
    await historySettled('/app/units');
    await waitFor(() => Boolean(personLink()), 'the same unit detail reopened');

    await historyGo('forward');
    expect(window.location.pathname).toBe('/app/people');
    await waitFor(() => personDetailOpen(), 'the same person reopened after forward');
  });

  async function openPlanEditorFromDashboard() {
    await renderAppAt('/app/dashboard');
    await waitFor(() => Boolean(buttonByTextContaining('Saldo total pendiente')), 'dashboard KPI');
    await act(async () => buttonByTextContaining('Saldo total pendiente')!.click());
    await waitFor(() => Boolean(tabByText('Cuotas mensuales')), 'Cuotas tabs');
    expect(window.location.pathname).toBe('/app/fees');
    await act(async () => tabByText('Cuotas mensuales')!.click());
    await waitFor(() => Boolean(enabledButton('Nueva cuota ordinaria')), 'recurring dues');
    await act(async () => enabledButton('Nueva cuota ordinaria')!.click());
    await waitFor(() => Boolean(document.querySelector('#recurring-plan-title')), 'plan editor');
    expect(window.location.search).toBe('?tab=mensuales&plan=new');
    expect(buttonByText('Volver a Dashboard')).toBeTruthy();
  }

  it('C1: Dashboard → Cuotas → editor; browser Back closes the editor and stays in Cuotas', async () => {
    await openPlanEditorFromDashboard();

    await historyGo('back');
    expect(window.location.pathname).toBe('/app/fees');
    expect(window.location.search).toBe('?tab=mensuales');
    expect(document.querySelector('#recurring-plan-title')).toBeNull();
    expect(tabByText('Cuotas mensuales')?.getAttribute('aria-selected')).toBe('true');
    // The return to the origin is still offered from the list.
    expect(buttonByText('Volver a Dashboard')).toBeTruthy();

    // And from the list it still goes to the dashboard.
    await act(async () => buttonByText('Volver a Dashboard')!.click());
    await historySettled('/app/dashboard');
    expect(buttonByText('Volver a Dashboard')).toBeFalsy();
  });

  it('C1: "Volver a Dashboard" from the editor goes straight to the origin, past the editor entry', async () => {
    await openPlanEditorFromDashboard();

    await act(async () => buttonByText('Volver a Dashboard')!.click());
    await historySettled('/app/dashboard');
    expect(window.location.search).toBe('');
    expect(document.querySelector('#recurring-plan-title')).toBeNull();
    expect(buttonByText('Volver a Dashboard')).toBeFalsy();
    await waitFor(
      () => Boolean(buttonByTextContaining('Saldo total pendiente')),
      'dashboard again',
    );

    // Forward re-enters Cuotas (its entry still knows where it came from), not a stale dashboard.
    await historyGo('forward');
    expect(window.location.pathname).toBe('/app/fees');
    expect(buttonByText('Volver a Dashboard')).toBeTruthy();
  });

  it('a refresh does not resurrect a consumed filter (only back/forward restores it)', async () => {
    window.history.replaceState(
      {
        habittaEntryFilters: { search: 'status=approved', condominiumId: CONDO },
      },
      '',
      '/app/payments',
    );
    const { setHistoryRestore } = await import('./lib/return-context');
    setHistoryRestore(false);
    const { default: App } = await import('./App');
    const element = document.createElement('div');
    document.body.append(element);
    root = createRoot(element);
    await act(async () => root.render(<App />));
    await waitFor(
      () => requests.some((request) => request.includes(`/v1/condominiums/${CONDO}/payments`)),
      'payments loaded',
    );
    await settle();
    expect(historyRequest('statusGroup=approved')).toHaveLength(0);
  });
});

function tabByText(text: string) {
  return [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((item) =>
    item.textContent?.startsWith(text),
  );
}

function enabledButton(text: string) {
  const button = buttonByText(text);
  return button && !button.disabled ? button : undefined;
}

function buttonByTextContaining(text: string) {
  return [...document.querySelectorAll('button')].find((item) => item.textContent?.includes(text));
}

function unitRowButton() {
  return [...document.querySelectorAll('button')].find(
    (item) => item.textContent?.includes('Casa 7') && !item.closest('nav'),
  );
}

async function historySettled(pathname: string) {
  await waitFor(() => window.location.pathname === pathname, `navigation to ${pathname}`);
  await settle();
}

function personLink() {
  return [...document.querySelectorAll('a.units-v3-person-link')].find((item) =>
    item.textContent?.includes('Ana'),
  ) as HTMLAnchorElement | undefined;
}

function personDetailOpen() {
  return (
    requests.some((request) => request.endsWith(`/people/${PERSON}/relationships`)) &&
    Boolean(document.body.textContent?.includes('Relaciones actuales'))
  );
}
