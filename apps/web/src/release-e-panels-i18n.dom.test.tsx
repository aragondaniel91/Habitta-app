// @vitest-environment jsdom

/*
 * Release E — the four administration panels reused inside Configuración (Perfil del condominio,
 * Usuarios y accesos, Respaldo y exportación, Plan y facturación) render entirely in English for a
 * person whose preferred language is English: headings, forms, buttons, states, dialogs and error
 * messages. The page is the real Settings page with the backend stubbed; all data is synthetic and
 * deliberately language-neutral, so any Spanish left on screen comes from the interface.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RolesProvider } from './lib/roles';
import { SettingsPage } from './pages/SettingsPage';
import { UiLanguageContext } from './components/ui-language';
import { PaymentProvidersPanel } from './features/settings/PaymentProvidersPanel';
import { SettingsLanguageContext } from './features/settings/i18n';

const client = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), auth: {} }));
vi.mock('./supabase', () => ({ supabase: client }));

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const CONDO = '22222222-2222-4222-8222-222222222222';
const ORG = '33333333-3333-4333-8333-333333333333';
const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '44444444-4444-4444-8444-444444444444';
const NAME = 'Alpha Towers';

const sessionIn = (language: 'es' | 'en') =>
  ({
    access_token: 'token',
    user: {
      id: USER,
      email: 'owner@example.test',
      app_metadata: { provider: 'email' },
      user_metadata: { full_name: 'Alex Owner', preferred_language: language },
    },
  }) as never;

/** Words and characters that only Spanish copy would bring to an English screen. */
const SPANISH = /[áéíóúñÁÉÍÓÚÑ¿¡]|\b(de|del|el|la|las|los|que|para|con|sin|una|por|aquí)\b/;

function visibleText(container: HTMLElement) {
  const attributes = [...container.querySelectorAll<HTMLElement>('*')].flatMap((node) =>
    ['aria-label', 'placeholder', 'title']
      .map((name) => node.getAttribute(name))
      .filter((value): value is string => Boolean(value)),
  );
  return [container.textContent ?? '', ...attributes].join('\n');
}

function spanishLeft(container: HTMLElement) {
  return visibleText(container)
    .split(/(?<=[.:!?·\n])\s*/)
    .filter((fragment) => SPANISH.test(fragment));
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const condominium = {
  id: CONDO,
  organization_id: ORG,
  name: NAME,
  country_code: 'VE',
  city: 'Valencia',
  timezone: 'America/Caracas',
  primary_currency_code: 'USD',
  secondary_currency_code: null,
  legal_name: null,
  legal_id_type: 'RIF',
  legal_id_number: 'J-00000000-0',
  address_line1: 'Main Avenue 1',
  address_line2: null,
  state_region: null,
  municipality: null,
  parish: null,
  postal_code: null,
};

let fetchMock: ReturnType<typeof vi.fn>;
let root: Root | null = null;

function stubApi(overrides: Record<string, () => Response> = {}) {
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const path = url.slice(url.indexOf('/v1/'));
    if (overrides[path]) return overrides[path]();
    if (path === `/v1/condominiums/${CONDO}`) return json([condominium]);
    if (path === '/v1/organizations') return json([{ id: ORG, name: 'Alpha Group' }]);
    if (path === '/v1/memberships') {
      return json({
        condominiums: [],
        organizations: [{ organization_id: ORG, role: 'organization_owner' }],
      });
    }
    return json({}, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
}

const member = (id: string, name: string, overrides: Record<string, unknown> = {}) => ({
  user_id: id,
  email: `${name.toLowerCase().replace(/\s+/g, '.')}@example.test`,
  full_name: name,
  role: 'condominium_admin',
  status: 'active',
  joined_at: '2026-01-10T12:00:00Z',
  changed_at: '2026-01-10T12:00:00Z',
  payment_approval_designated: false,
  ...overrides,
});

const exportJob = (overrides: Record<string, unknown> = {}) => ({
  id: '55555555-5555-4555-8555-555555555555',
  origin: 'manual',
  scope: 'full',
  modules: [],
  formats: ['xlsx', 'csv'],
  include_files: true,
  language: 'en',
  period_from: null,
  period_to: null,
  status: 'succeeded',
  attempts: 1,
  file_name: 'export.zip',
  byte_size: 2_500_000,
  sha256: 'a'.repeat(64),
  summary: { records: 120, files: { included: 8, missing: 1 } },
  error_code: null,
  created_at: '2026-12-12T10:00:00Z',
  finished_at: '2026-12-12T10:03:00Z',
  expires_at: '2026-12-19T10:03:00Z',
  requested_by_name: 'Alex Owner',
  downloadable: true,
  ...overrides,
});

const rpcResults: Record<string, unknown> = {};

function stubDatabase() {
  Object.assign(rpcResults, {
    list_condominium_team_access: {
      data: [
        member(USER, 'Alex Owner'),
        member(OTHER, 'Blair Admin'),
        member('66666666-6666-4666-8666-666666666666', 'Casey Clerk', {
          role: 'assistant',
          status: 'suspended',
        }),
      ],
      error: null,
    },
    get_payment_approval_policy: {
      data: {
        mode: 'designated_administrators',
        administrator_count: 2,
        reviewer_count: 0,
        designated_count: 0,
        can_designate: true,
      },
      error: null,
    },
    get_condominium_data_export_overview_v1: {
      data: {
        modules: [
          {
            module: 'pagos',
            datasets: [
              { dataset: 'pagos', label: 'Pagos', description: '', has_files: false },
              { dataset: 'recibos', label: 'Recibos', description: '', has_files: true },
            ],
          },
          {
            module: 'estructura',
            datasets: [
              { dataset: 'unidades', label: 'Unidades', description: '', has_files: false },
            ],
          },
        ],
        link_days: 7,
        schedule: {
          active: true,
          frequency: 'weekly',
          day_of_week: 1,
          day_of_month: null,
          modules: ['pagos', 'estructura'],
          formats: ['xlsx'],
          include_files: true,
          language: 'en',
          csv_fallback: true,
          next_run_at: '2026-12-21T06:00:00Z',
          suspended_reason: null,
        },
        jobs: [
          exportJob(),
          exportJob({
            id: '77777777-7777-4777-8777-777777777777',
            status: 'failed',
            error_code: 'dataset_too_large',
            downloadable: false,
            scope: 'custom',
            modules: ['pagos'],
            period_from: '2026-01-01',
            period_to: '2026-06-30',
          }),
        ],
      },
      error: null,
    },
    my_commercial_summary: {
      data: {
        found: true,
        has_term: true,
        condominium_id: CONDO,
        status: 'trialing',
        commercial_status: 'not_yet_confirmed',
        plan_code: 'pro',
        plan_name: 'Habitta Pro',
        billing_period: 'monthly',
        currency: 'USD',
        contracted_period_amount: 49,
        current_effective_period_amount: 0,
        next_period_amount: 49,
        trial_starts_at: '2026-12-01',
        trial_ends_at: '2099-12-31',
        next_billing_date: '2099-12-31',
        auto_bill_enabled: false,
        billing_consent_recorded: false,
        billing_method_ready: false,
      },
      error: null,
    },
    get_customer_commercial_checkout_preview_v1: {
      data: {
        condominium_id: CONDO,
        subscription_id: 'sub',
        status: 'trialing',
        commercial_status: 'not_yet_confirmed',
        plan_code: 'pro',
        plan_name: 'Habitta Pro',
        billing_period: 'monthly',
        currency: 'USD',
        catalog_period_amount: 59,
        contracted_period_amount: 49,
        amount_due_today: 0,
        trial_ends_at: '2099-12-31',
        first_billing_at: '2100-01-01T00:00:00Z',
        first_billing_date: '2100-01-01',
        first_period_amount: 39.2,
        post_promotion_period_amount: 49,
        promotion: {
          code: 'LAUNCH20',
          kind: 'percentage',
          percentage_off: 20,
          fixed_amount: null,
          currency: null,
          duration_months: 3,
          starts_on: '2100-01-01',
          ends_on: '2100-03-31',
          effective_period_amount: 39.2,
        },
        billing_consent_recorded: false,
        billing_method_ready: false,
        auto_bill_enabled: false,
        terms_fingerprint: 'f'.repeat(64),
      },
      error: null,
    },
  });
  client.rpc.mockImplementation(
    async (name: string) => rpcResults[name] ?? { data: null, error: null },
  );
  const invitations = {
    data: [
      {
        id: '88888888-8888-4888-8888-888888888888',
        condominium_id: CONDO,
        email: 'new.admin@example.test',
        intended_role: 'payment_reviewer',
        status: 'pending',
        expires_at: '2026-12-30T23:59:59Z',
        accepted_at: null,
        revoked_at: null,
        created_at: '2026-12-15T10:00:00Z',
      },
    ],
    error: null,
  };
  const chain = {
    select: () => chain,
    eq: () => chain,
    order: async () => invitations,
  };
  client.from.mockReturnValue(chain);
}

async function settle(rounds = 10) {
  for (let index = 0; index < rounds; index += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function open(tab: string, language: 'es' | 'en' = 'en') {
  window.history.replaceState({}, '', `/app/settings?tab=${tab}`);
  const element = document.createElement('div');
  document.body.append(element);
  root = createRoot(element);
  await act(async () =>
    root!.render(
      <RolesProvider value={['condominium_admin']}>
        <SettingsPage condominiumId={CONDO} condominiumName={NAME} session={sessionIn(language)} />
      </RolesProvider>,
    ),
  );
  await settle();
  return element;
}

function button(container: HTMLElement, label: string) {
  const match = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
    (node) => node.textContent?.trim() === label,
  );
  if (!match) throw new Error(`No button "${label}"`);
  return match;
}

async function click(node: HTMLElement) {
  await act(async () => node.click());
  await settle();
}

beforeEach(() => {
  stubApi();
  stubDatabase();
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  client.rpc.mockReset();
  client.from.mockReset();
});

describe('Release E — administration panels in English', () => {
  it('shows no “Spanish only” notice in any section', async () => {
    for (const tab of ['condominio', 'usuarios', 'respaldo', 'plan']) {
      const page = await open(tab);
      expect(page.querySelector('.settings-language-note'), tab).toBeNull();
      expect(page.textContent, tab).not.toMatch(/still shown in Spanish|solo en español/i);
      act(() => root?.unmount());
      document.body.innerHTML = '';
    }
  });

  it('Condominium profile: details, edit form, danger zone and dialogs are in English', async () => {
    const page = await open('condominio');
    expect(page.textContent).toContain('Condominium details');
    expect(page.textContent).toContain('Legal identification');
    expect(page.textContent).toContain('Delete residence');
    expect(page.textContent).toContain('I want to delete this residence');
    expect(spanishLeft(page)).toEqual([]);

    await click(button(page, 'Edit condominium details'));
    const drawer = document.body;
    expect(drawer.textContent).toContain('Condominium name');
    expect(drawer.textContent).toContain('Two-letter ISO code.');
    expect(drawer.querySelector('[aria-label="Close panel"]')).not.toBeNull();
    expect(button(drawer, 'Save changes')).toBeTruthy();
    expect(spanishLeft(drawer)).toEqual([]);
  });

  it('Condominium profile: a refused save is explained in English', async () => {
    stubApi({
      [`/v1/condominiums/${CONDO}`]: () => json([condominium]),
    });
    const page = await open('condominio');
    await click(button(page, 'Edit condominium details'));
    fetchMock.mockImplementationOnce(async () =>
      json({ publicMessage: 'No tienes permisos para editar.' }, 403),
    );
    const form = document.body.querySelector<HTMLFormElement>('form.settings-form')!;
    await act(async () => form.requestSubmit());
    await settle();
    expect(document.body.textContent).toContain(
      'You do not have permission to perform this action.',
    );
    expect(document.body.textContent).not.toContain('No tienes permisos');
  });

  it('Users and access: members, policy, invitations and the confirmation dialog are in English', async () => {
    const page = await open('usuarios');
    expect(page.textContent).toContain('Users & Access');
    expect(page.textContent).toContain('Invite an administrator');
    expect(page.textContent).toContain('Approval by authorized administrators');
    expect(page.textContent).toContain('No administrator is authorized yet.');
    expect(page.textContent).toContain('Payment reviewer');
    expect(page.textContent).toContain('Pending');
    expect(page.textContent).toContain('Authorize payment approval');
    expect(spanishLeft(page)).toEqual([]);

    await click(button(page, 'Remove access'));
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Remove team access');
    expect(dialog.textContent).toContain('Keep access');
    expect(dialog.querySelector('[aria-label="Close"]')).not.toBeNull();
    // "Close dialog" names the backdrop, outside the dialog; the E2E journey relies on this.
    expect(dialog.querySelector('[aria-label="Close dialog"]')).toBeNull();
    expect(document.body.querySelectorAll('button[aria-label="Close dialog"]')).toHaveLength(1);
    expect(spanishLeft(dialog)).toEqual([]);
  });

  it('Users and access: validation and refused operations are in English', async () => {
    const page = await open('usuarios');
    rpcResults.manage_condominium_team_member = {
      data: null,
      error: { message: 'last condominium administrator required' },
    };
    const roleSelect = page.querySelector<HTMLSelectElement>(
      'select[aria-label="Role of Alex Owner"]',
    )!;
    expect(roleSelect).not.toBeNull();
    await act(async () => {
      roleSelect.value = 'accountant';
      roleSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const save = [...page.querySelectorAll<HTMLButtonElement>('button')].find(
      (node) => node.textContent === 'Save role' && !node.disabled,
    )!;
    await click(save);
    // Release F (#640): a role change is confirmed first, and the confirmation is in English too.
    const confirm = page.querySelector<HTMLElement>('[role="dialog"], [role="alertdialog"]')!;
    expect(confirm.textContent).toContain(
      'Alex Owner will go from Condominium administrator to Accounting in Alpha Towers.',
    );
    await click(
      [...confirm.querySelectorAll<HTMLButtonElement>('button')].find(
        (node) => node.textContent === 'Change role',
      )!,
    );
    expect(page.textContent).toContain(
      'The condominium must keep at least one active administrator.',
    );
    expect(spanishLeft(page)).toEqual([]);
  });

  it('Backup and export: form, history, schedule and validation are in English', async () => {
    const page = await open('respaldo');
    expect(page.textContent).toContain('Backup & Data Export');
    expect(page.textContent).toContain('Full export');
    expect(page.textContent).toContain('Ready');
    expect(page.textContent).toContain('Could not be prepared');
    expect(page.textContent).toContain('There are too many records for a single export.');
    expect(page.textContent).toContain('Requested by Alex Owner');
    expect(page.textContent).toContain('Scheduled export');
    expect(page.textContent).toContain('Monday');
    expect(spanishLeft(page)).toEqual([]);

    const custom = [...page.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find(
      (node) => node.closest('label')?.textContent?.includes('Custom export'),
    )!;
    await click(custom);
    expect(page.textContent).toContain('Payments, receipts and proofs');
    expect(page.textContent).toContain('Payments · Receipts');
    expect(page.textContent).toContain('Units');
    expect(spanishLeft(page)).toEqual([]);

    await click(button(page, 'Prepare export'));
    expect(page.textContent).toContain('Choose at least one module.');
  });

  it('Plan and billing: subscription, commercial review and payment method are in English', async () => {
    const page = await open('plan');
    expect(page.textContent).toContain('Habitta subscription');
    expect(page.textContent).toContain('Free trial');
    expect(page.textContent).toContain('Confirm exactly what will happen after the trial');
    expect(page.textContent).toContain('Promotion LAUNCH20 applied for 3 months');
    expect(page.textContent).toContain('Accept commercial terms');
    expect(page.textContent).toContain('Manageable');
    expect(spanishLeft(page)).toEqual([]);
  });

  it('keeps every panel in Spanish for a Spanish-speaking person', async () => {
    const identity = await open('condominio', 'es');
    expect(identity.textContent).toContain('Datos del condominio');
    expect(identity.textContent).toContain('Eliminar residencia');
    // The detector the English tests rely on does find Spanish copy when it is there.
    expect(spanishLeft(identity).length).toBeGreaterThan(3);
    act(() => root?.unmount());
    document.body.innerHTML = '';

    const team = await open('usuarios', 'es');
    expect(team.textContent).toContain('Invitar administrador');
    expect(team.textContent).toContain('Aprobación por administradores autorizados');
    act(() => root?.unmount());
    document.body.innerHTML = '';

    const backup = await open('respaldo', 'es');
    expect(backup.textContent).toContain('Exportación completa');
    act(() => root?.unmount());
    document.body.innerHTML = '';

    const plan = await open('plan', 'es');
    expect(plan.textContent).toContain('Suscripción de Habitta');
    expect(plan.textContent).toContain('Confirma exactamente qué ocurrirá después de la prueba');
  });

  it('Help and support: the module guides are in English, with no “Spanish only” notice', async () => {
    rpcResults.list_my_support_requests = { data: [], error: null };
    const page = await open('soporte');
    expect(page.textContent).not.toMatch(/available in Spanish/i);
    expect(page.textContent).toContain('Payments');
    expect(page.textContent).toContain(
      'Records proofs of payment, validates payments, applies funds to obligations',
    );
    expect(page.textContent).toContain('Press “Registrar pago”');
    expect(page.textContent).not.toContain('Registra comprobantes, valida pagos');
  });

  it('Payment collection: the card payments panel (Stripe) is in English', async () => {
    stubApi({
      [`/v1/condominiums/${CONDO}/payment-providers`]: () =>
        json({
          environment: 'sandbox',
          connectConfigured: true,
          connections: [
            {
              connection_id: 'c1',
              provider_key: 'stripe',
              display_name: 'Stripe',
              environment: 'sandbox',
              status: 'connected',
              account_reference: 'acct_test',
              account_country_code: null,
              default_currency: 'USD',
              supported_currencies: ['USD'],
              charges_enabled: true,
              payouts_enabled: false,
              requirements_due: ['bank'],
              disabled_reason: null,
              last_synced_at: null,
            },
          ],
          alerts: [
            {
              id: 'a1',
              kind: 'requirements',
              message: 'Stripe requires an update.',
              created_at: '2026-12-15T10:00:00Z',
              acknowledged_at: null,
            },
          ],
        }),
      [`/v1/condominiums/${CONDO}/payment-providers/charges`]: () =>
        json([
          {
            charge_id: 'ch1',
            display_state: 'pending_admin_approval',
            currency: 'USD',
            principal_amount: '50',
            surcharge_amount: '0',
            gross_amount: '50',
            actual_provider_fee: '1.75',
            net_amount: '48.25',
            reconciliation_difference: '0',
            payout_status: null,
            created_at: '2026-12-14T10:00:00Z',
          },
        ]),
    });
    const element = document.createElement('div');
    document.body.append(element);
    root = createRoot(element);
    await act(async () =>
      root!.render(
        <SettingsLanguageContext.Provider value="en">
          <UiLanguageContext.Provider value="en">
            <RolesProvider value={['condominium_admin']}>
              <PaymentProvidersPanel condominiumId={CONDO} session={sessionIn('en')} />
            </RolesProvider>
          </UiLanguageContext.Provider>
        </SettingsLanguageContext.Provider>,
      ),
    );
    await settle();
    expect(element.textContent).toContain('Card payments (Stripe)');
    expect(element.textContent).toContain('Ready to collect');
    expect(element.textContent).toContain('Awaiting approval');
    expect(element.textContent).toContain('Who pays the card fee?');
    expect(element.textContent).toContain('Example with a charge of $50.00');
    expect(spanishLeft(element)).toEqual([]);

    await click(button(element, 'Turn off'));
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Turn off card payments');
    expect(dialog.textContent).toContain('Confirmation required');
    expect(dialog.textContent).toContain('This action cannot be undone.');
    expect(spanishLeft(dialog)).toEqual([]);
  });
});
