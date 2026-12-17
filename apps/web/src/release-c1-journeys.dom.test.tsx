// @vitest-environment jsdom

/*
 * Release C1 (Epic #515 points 10/27, 11, 17) end-to-end journeys through the real pages with the
 * network stubbed: tabs that survive a reload, the recurring-plan editor as a full page that the
 * browser's back button closes, KPI cards that filter, and settings limited to the role.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invalidateCachedRequests } from './lib/api';
import { RolesProvider, type CondominiumRole } from './lib/roles';
import { ReceivablesPage } from './pages/ReceivablesPage';
import { SettingsPage } from './pages/SettingsPage';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const CONDO = '22222222-2222-4222-8222-222222222222';
const UNIT_A = '33333333-3333-4333-8333-333333333331';
const UNIT_B = '33333333-3333-4333-8333-333333333332';
const SCOPE = '44444444-4444-4444-8444-444444444444';
const CONCEPT = '55555555-5555-4555-8555-555555555555';
const session = {
  access_token: 'token',
  user: { id: 'user-1', email: 'admin@example.test', user_metadata: { full_name: 'Ana Admin' } },
} as never;

const page = <T,>(items: T[]) => ({
  items,
  page: 1,
  pageSize: 50,
  total: items.length,
  totalPages: 1,
  hasNextPage: false,
  hasPreviousPage: false,
});

const requests: string[] = [];

function installFetch() {
  requests.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string) => {
      const url = new URL(input);
      requests.push(`${url.pathname}${url.search}`);
      const path = url.pathname;
      const body = (() => {
        if (path.endsWith('/units'))
          return [
            {
              id: UNIT_A,
              code: 'A-1',
              building_id: null,
              ownership_percentage: 60,
              status: 'active',
            },
            {
              id: UNIT_B,
              code: 'A-2',
              building_id: null,
              ownership_percentage: 40,
              status: 'active',
            },
          ];
        if (path.endsWith('/charge-concepts'))
          return page([
            {
              id: CONCEPT,
              name: 'Condominio',
              category: 'regular_dues',
              is_active: true,
              default_amount: '100',
              default_currency_code: 'USD',
            },
          ]);
        if (path.endsWith('/receivables'))
          return page([
            {
              id: 'r1',
              unit_id: UNIT_A,
              concept_id: CONCEPT,
              description: 'Cuota de octubre',
              currency_code: 'USD',
              outstanding_amount: '50',
              original_amount: '50',
              status: 'open',
              due_date: '2020-01-01',
            },
          ]);
        if (path.endsWith('/financial-scopes'))
          return [
            {
              id: SCOPE,
              kind: 'condominium',
              building_id: null,
              code: 'general',
              name: 'Condominio general',
              is_active: true,
            },
          ];
        if (path.endsWith('/notification-preferences')) return [];
        if (path.endsWith('/payment-agreements')) return page([]);
        return [];
      })();
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    }),
  );
}

let root: Root | null = null;

async function settle(rounds = 10) {
  for (let index = 0; index < rounds; index += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function render(node: React.ReactNode) {
  const element = document.createElement('div');
  document.body.append(element);
  root = createRoot(element);
  await act(async () => root!.render(node));
  await settle();
  return element;
}

async function unmount() {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = '';
}

const fees = (roles: CondominiumRole[] = ['condominium_admin']) => (
  <RolesProvider value={roles}>
    <ReceivablesPage condominiumId={CONDO} condominiumName="Condominio Demo" session={session} />
  </RolesProvider>
);

const settings = (roles: CondominiumRole[]) => (
  <RolesProvider value={roles}>
    <SettingsPage condominiumId={CONDO} condominiumName="Condominio Demo" session={session} />
  </RolesProvider>
);

const tab = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(
    (item) => item.textContent?.replace(/\d+$/, '').trim() === label,
  );
const button = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (item) => item.textContent?.replace(/\s+/g, ' ').trim() === label,
  );

async function click(element: HTMLElement | undefined) {
  expect(element).toBeTruthy();
  await act(async () => element!.click());
  await settle();
}

async function back() {
  const popped = new Promise<void>((resolve) =>
    window.addEventListener('popstate', () => resolve(), { once: true }),
  );
  await act(async () => {
    window.history.back();
    await popped;
  });
  await settle();
}

beforeEach(() => {
  installFetch();
  invalidateCachedRequests();
});

afterEach(async () => {
  await unmount();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('Release C1 journeys', () => {
  it('Cuotas: one section at a time, kept in the URL across a reload', async () => {
    window.history.replaceState({}, '', '/app/fees');
    await render(fees());
    expect(tab('Resumen')?.getAttribute('aria-selected')).toBe('true');
    // Recurring dues and agreements are not loaded until their section is opened.
    expect(requests.some((request) => request.includes('/recurring-charge-runs'))).toBe(false);
    expect(requests.some((request) => request.includes('/payment-agreements'))).toBe(false);
    // Units and buildings are requested once, not once per panel.
    expect(requests.filter((request) => request.endsWith('/units'))).toHaveLength(1);

    await click(tab('Cuotas mensuales'));
    expect(window.location.search).toBe('?tab=mensuales');
    expect(document.body.textContent).toContain('Cuotas ordinarias recurrentes');
    expect(document.body.textContent).not.toContain('Edad de la cartera');
    expect(requests.filter((request) => request.endsWith('/units'))).toHaveLength(1);

    // A reload lands on the same section.
    await unmount();
    await render(fees());
    expect(tab('Cuotas mensuales')?.getAttribute('aria-selected')).toBe('true');
  });

  it('Cuotas: KPI cards filter the list of charges like Gastos', async () => {
    window.history.replaceState({}, '', '/app/fees');
    await render(fees());
    await click(
      [...document.querySelectorAll<HTMLButtonElement>('.ux-kpi--interactive')].find((item) =>
        item.textContent?.includes('Pendientes'),
      ),
    );
    expect(tab('Cargos')?.getAttribute('aria-selected')).toBe('true');
    expect(window.location.search).toBe('?tab=cargos');
    const status = [...document.querySelectorAll('select')].find(
      (select) => select.value === 'open',
    );
    expect(status).toBeTruthy();
    expect(document.body.textContent).toContain('Cuota de octubre');
  });

  it('Cuotas mensuales: the plan editor is a full page with preview, and Back closes it', async () => {
    window.history.replaceState({}, '', '/app/fees?tab=mensuales');
    await render(fees());
    await click(button('Nueva cuota ordinaria'));
    expect(window.location.search).toBe('?tab=mensuales&plan=new');
    expect(document.querySelector('#recurring-plan-title')?.textContent).toBe(
      'Nueva cuota recurrente',
    );
    // Full page, not an overlay: no dialog is open and the period list is not rendered.
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.body.textContent).not.toContain('Planes configurados');
    // Preview of the calendar and of the split (100 USD by participation 60/40).
    expect(document.body.textContent).toContain('Calendario de los próximos períodos');
    expect(document.body.textContent).toContain('2 unidad(es)');
    expect(document.body.textContent).toContain('Alícuota 60%');
    // Creating the plan still publishes nothing.
    expect(document.body.textContent).toContain('Crear el plan no publica deuda');

    await back();
    expect(window.location.search).toBe('?tab=mensuales');
    expect(document.querySelector('#recurring-plan-title')).toBeNull();
    expect(document.body.textContent).toContain('Planes configurados');
  });

  // Release E: Settings uses grouped navigation (links with aria-current) instead of tabs.
  const navItems = () =>
    [...document.querySelectorAll<HTMLButtonElement>('[data-settings-section]')].map(
      (item) => item.querySelector('strong')?.textContent,
    );
  const navItem = (label: string) =>
    [...document.querySelectorAll<HTMLButtonElement>('[data-settings-section]')].find(
      (item) => item.querySelector('strong')?.textContent === label,
    );

  it('Configuración: a resident only sees personal sections and resident events', async () => {
    window.history.replaceState({}, '', '/app/settings');
    await render(settings(['owner']));
    expect(navItems()).toEqual(['Mi cuenta', 'Seguridad', 'Notificaciones']);
    expect(document.body.textContent).toContain('Cuenta personal');
    expect(document.body.textContent).not.toContain('Administración del condominio');
    expect(navItem('Mi cuenta')?.getAttribute('aria-current')).toBe('page');
    expect(document.body.textContent).toContain('Propietario');
    expect(document.body.textContent).toContain('Desde tu cuenta no se pueden ampliar permisos');

    await click(navItem('Notificaciones'));
    expect(window.location.search).toBe('?tab=notificaciones');
    expect(document.body.textContent).not.toContain('Automatización de recordatorios');
    expect(document.body.textContent).not.toContain('Pago enviado');
    expect(document.body.textContent).toContain('Pago aprobado');
    // The admin-only rules endpoint is never called for a resident.
    expect(requests.some((request) => request.includes('/notification-settings'))).toBe(false);
  });

  it('Configuración: a resident cannot open an admin section through the URL', async () => {
    for (const blocked of ['usuarios', 'cobros', 'plan', 'respaldo', 'condominio', 'soporte']) {
      window.history.replaceState({}, '', `/app/settings?tab=${blocked}`);
      await render(settings(['tenant']));
      expect(navItem('Mi cuenta')?.getAttribute('aria-current'), blocked).toBe('page');
      expect(document.body.textContent, blocked).not.toContain('Usuarios y accesos');
      expect(document.body.textContent, blocked).not.toContain('Métodos de cobro');
      expect(document.body.textContent, blocked).not.toContain('Plan y facturación');
      await unmount();
    }
    expect(requests.some((request) => request.includes('/payment-methods'))).toBe(false);
    expect(requests.some((request) => request.includes('/team'))).toBe(false);
  });

  it('settings navigation follows the keyboard: arrows, Home and End move between sections', async () => {
    window.history.replaceState({}, '', '/app/settings');
    await render(settings(['owner']));
    const first = navItem('Mi cuenta')!;
    first.focus();
    await act(async () => {
      first.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    expect(document.activeElement).toBe(navItem('Seguridad'));
    await act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'End', bubbles: true }),
      );
    });
    expect(document.activeElement).toBe(navItem('Notificaciones'));
    await act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
      );
    });
    expect(document.activeElement).toBe(navItem('Mi cuenta'));
    await click(navItem('Seguridad'));
    expect(window.location.search).toBe('?tab=seguridad');
    expect(navItem('Seguridad')?.getAttribute('aria-current')).toBe('page');
  });

  it('Configuración: the administrator keeps every section, grouped', async () => {
    window.history.replaceState({}, '', '/app/settings');
    await render(settings(['condominium_admin']));
    expect(navItems()).toEqual([
      'Mi cuenta',
      'Seguridad',
      'Notificaciones',
      'Perfil del condominio',
      'Usuarios y accesos',
      'Métodos de cobro',
      'Respaldo y exportación de datos',
      'Plan y facturación',
      'Ayuda y soporte',
    ]);
    for (const group of [
      'Cuenta personal',
      'Administración del condominio',
      'Servicios de Habitta',
    ]) {
      expect(document.body.textContent).toContain(group);
    }
    await click(navItem('Notificaciones'));
    expect(document.body.textContent).toContain('Pago enviado');
  });

  it('Configuración: links written before Release E land on their new section', async () => {
    window.history.replaceState({}, '', '/app/settings?tab=facturacion');
    await render(settings(['condominium_admin']));
    expect(window.location.search).toBe('?tab=plan');
    expect(navItem('Plan y facturación')?.getAttribute('aria-current')).toBe('page');
    await unmount();

    window.history.replaceState({}, '', '/app/settings?tab=facturacion&providerReturn=1');
    await render(settings(['condominium_admin']));
    expect(new URLSearchParams(window.location.search).get('tab')).toBe('cobros');
    expect(navItem('Métodos de cobro')?.getAttribute('aria-current')).toBe('page');
    await unmount();

    // The exact URL the Worker gives Stripe (stripeOnboardingSettingsPath): it stays on
    // `facturacion` so a rolled-back Web App also opens the provider panel. Here it lands on
    // Métodos de cobro and keeps the flags the panel reads to re-sync the account.
    window.history.replaceState(
      {},
      '',
      '/app/settings?tab=facturacion&providerRefresh=1&condominium=22222222-2222-4222-8222-222222222222',
    );
    await render(settings(['condominium_admin']));
    const params = new URLSearchParams(window.location.search);
    expect(params.get('tab')).toBe('cobros');
    expect(params.get('providerRefresh')).toBe('1');
    expect(params.get('condominium')).toBe('22222222-2222-4222-8222-222222222222');
    expect(navItem('Métodos de cobro')?.getAttribute('aria-current')).toBe('page');
    await unmount();

    window.history.replaceState({}, '', '/app/settings?tab=condominio#soporte');
    await render(settings(['condominium_admin']));
    expect(window.location.search).toBe('?tab=soporte');
    expect(window.location.hash).toBe('');
    expect(navItem('Ayuda y soporte')?.getAttribute('aria-current')).toBe('page');
  });
});
