// @vitest-environment jsdom

/*
 * Commercial Readiness: the Super Admin console pages run as plain scripts. This loads the shared
 * core and each page into jsdom with a fake backend and checks the shell, the unified navigation,
 * the V2 patterns (drawers, tabs, stacking tables, states), the language layer and the RPCs each
 * page uses, with no runtime error.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// jsdom rewrites import.meta.url, so resolve from the package directory vitest runs in.
const read = (name: string) =>
  readFileSync(resolve(process.cwd(), '../platform-admin', name), 'utf8');

const health = {
  observed_at: '2026-12-10T00:00:00Z',
  database: {
    reachable: true,
    size_bytes: 1048576,
    migrations_applied: 223,
    latest_migration: '20261211120000',
  },
  email: { pending: 0, processing: 0, sent_24h: 3, dead_24h: 0, oldest_pending_at: null },
  notification_events: { pending: 0, failed: 0, last_processed_at: null },
  integration_outbox: {},
  saas_billing: {
    provider_events_24h: 0,
    provider_events_rejected_24h: 0,
    last_provider_event_at: null,
  },
  support: { open: 1, urgent_open: 1 },
  stripe_connect: { connections_by_status: {}, events_24h: 0, last_event_at: null, open_alerts: 0 },
  scheduled_work: {
    last_notification_processed_at: '2026-12-10T00:00:00Z',
    expired_trials_pending: 0,
  },
};

const responses: Record<string, unknown> = {
  platform_billing_summary: [
    {
      currency: 'USD',
      invoiced_this_month: 35,
      collected_this_month: 35,
      outstanding_total: 89,
      overdue_total: 89,
      overdue_invoices: 1,
      open_invoices: 1,
    },
  ],
  platform_list_saas_invoices: [
    {
      id: 'inv-1',
      invoice_number: 'HB-2026-00001',
      organization_id: 'org-1',
      organization_name: 'Cliente Uno',
      condominium_id: 'c-1',
      condominium_name: 'Torre A',
      description: 'Suscripción esencial',
      period_start: '2026-11-01',
      period_end: '2026-11-30',
      currency: 'USD',
      amount: 89,
      paid_amount: 0,
      outstanding_amount: 89,
      payment_state: 'overdue',
      collection_method: 'manual',
      due_date: '2026-11-10',
    },
  ],
  platform_generate_subscription_invoices: [
    {
      subscription_id: 's-1',
      organization_id: 'org-1',
      organization_name: 'Cliente Uno',
      condominium_id: 'c-1',
      condominium_name: 'Torre A',
      plan_code: 'esencial',
      billing_period: 'monthly',
      currency: 'USD',
      amount: 49,
      period_start: '2026-12-01',
      period_end: '2026-12-31',
      outcome: 'would_issue',
      invoice_id: null,
      invoice_number: null,
    },
  ],
  get_platform_operations_overview: [],
  platform_list_collection_accounts: [],
  platform_list_plans: [
    {
      code: 'esencial',
      name: 'Habitta Esencial',
      catalog_monthly_usd: 29,
      catalog_annual_usd: 290,
      default_unit_limit: 30,
      is_public: true,
      sort_order: 1,
      capabilities: ['finance.receivables'],
      active_subscriptions: 2,
    },
    {
      code: 'comunidad',
      name: 'Habitta Comunidad',
      catalog_monthly_usd: 59,
      catalog_annual_usd: 590,
      default_unit_limit: 80,
      is_public: true,
      sort_order: 2,
      capabilities: [],
      active_subscriptions: 1,
    },
  ],
  platform_list_capabilities: [
    {
      code: 'finance.receivables',
      domain: 'finance',
      name: 'Cuentas por cobrar',
      description: null,
      status: 'active',
    },
    {
      code: 'governance.assemblies',
      domain: 'governance',
      name: 'Asambleas',
      description: null,
      status: 'active',
    },
  ],
  platform_list_users: [],
  platform_list_support_requests: [
    {
      id: 'sr-1',
      reference: 'SR-1',
      source: 'app',
      category: 'billing',
      priority: 'urgent',
      status: 'open',
      subject: 'Duda de cobro',
      organization_id: 'org-1',
      organization_name: 'Cliente Uno',
      updated_at: '2026-12-10T00:00:00Z',
    },
    {
      id: 'sr-2',
      reference: 'SR-2',
      source: 'website',
      category: 'sales_demo',
      priority: 'normal',
      status: 'open',
      subject: 'Demo',
      company_name: 'Residencias Ejemplo',
      updated_at: '2026-12-10T00:00:00Z',
    },
  ],
  platform_list_announcements: [],
  platform_list_message_templates: [],
  platform_get_operations_health: health,
  platform_dashboard_summary: {
    organizations: { customer: 3, demo: 1 },
    subscriptions: { active: 2, trialing: 1, past_due: 1 },
    subscriptions_by_plan: [{ plan_code: 'esencial', count: 2 }],
    mrr: [{ currency: 'USD', amount: 98 }],
    trials_ending: [
      {
        organization_id: 'org-1',
        organization_name: 'Cliente Uno',
        condominium_name: 'Torre B',
        trial_ends_at: '2026-12-20T00:00:00Z',
      },
    ],
    past_due: [],
    collections_by_month: [{ month: '2026-11', currency: 'USD', amount: 49 }],
    invoicing: [
      { currency: 'USD', outstanding: 89, overdue: 89, overdue_count: 1, due_next_7_days: 0 },
    ],
    support: { open: 2, urgent: 1, unassigned: 2, demo_requests_open: 1 },
    onboarding: { pending: 1, expiring_3_days: 0, accepted_30_days: 2 },
    legal: { terms_current: false, privacy_current: false },
    trial_days: 30,
  },
  platform_get_business_settings: {
    business_display_name: 'Habitta',
    legal_entity_status: 'pending_incorporation',
    default_currency: 'USD',
    invoice_due_days: 10,
    invoice_prefix: 'HB',
    trial_days: 30,
  },
};

const integrations = {
  environment: 'qa',
  storage: { paymentProofsBucketBound: true },
  queues: { notificationsBound: true, integrationsBound: true },
  email: { mode: 'disabled', provider: 'zeptomail', credentialConfigured: false },
  stripeBilling: { provider: 'mock', keyMode: 'not_configured', webhookSecretConfigured: false },
  stripeConnect: { keyMode: 'test', webhookSecretConfigured: false },
  legalAcceptanceMode: 'off',
};

const providerCatalog = [
  {
    provider_key: 'mercado_pago',
    country_code: 'MX',
    display_name: 'Mercado Pago',
    capabilities: ['card', 'wallet', 'bank_transfer'],
    lifecycle_status: 'pending',
    source_url: 'https://www.mercadopago.com/',
    reviewed_at: '2026-10-14',
  },
  {
    provider_key: 'stripe_connect',
    country_code: 'US',
    display_name: 'Stripe Connect',
    capabilities: ['card', 'ach'],
    lifecycle_status: 'pending',
    source_url: 'https://stripe.com/connect',
    reviewed_at: '2026-10-14',
  },
];

const calls: string[] = [];
const bodies: Record<string, unknown> = {};
let workerDown = false;

const loadPage = async (page: string, html = '<div id="page-content"></div>') => {
  document.body.innerHTML = html;
  // Classic scripts, evaluated the way the browser does: core first, then the page.
  new Function(read('admin-core.js'))();
  new Function(read(page))();
  await new Promise((resolve) => setTimeout(resolve, 30));
};

beforeEach(() => {
  calls.length = 0;
  workerDown = false;
  localStorage.clear();
  sessionStorage.setItem(
    'habitta-admin-session',
    JSON.stringify({ access_token: 'token', user: { id: 'me' } }),
  );
  (window as unknown as { HABITTA_ADMIN_CONFIG: unknown }).HABITTA_ADMIN_CONFIG = {
    supabaseUrl: 'https://db.test',
    supabaseAnonKey: 'anon',
    apiBaseUrl: 'https://api.test',
  };
  // jsdom has no <dialog> behaviour.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const name = String(url).split('/rpc/')[1] ?? '';
      calls.push(name || String(url));
      if (name && init?.body) bodies[name] = JSON.parse(String(init.body));
      if (String(url).startsWith('https://api.test') && workerDown)
        throw new TypeError('Failed to fetch');
      if (String(url).endsWith('/health'))
        return new Response(
          JSON.stringify({ status: 'ok', environment: 'qa', commit: 'abcdef12', version: '1.0.0' }),
        );
      if (String(url).endsWith('/v1/platform/integrations'))
        return new Response(JSON.stringify(integrations));
      if (String(url).includes('/rest/v1/collection_provider_catalog'))
        return new Response(JSON.stringify(providerCatalog));
      return new Response(JSON.stringify(responses[name] ?? []), { status: 200 });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
  localStorage.clear();
});

const text = () => document.body.textContent ?? '';

describe('Super Admin console V2', () => {
  it('renders one navigation with every module and icons on the new pages', async () => {
    Object.defineProperty(window, 'location', {
      value: { ...window.location, pathname: '/billing.html', search: '' },
      configurable: true,
    });
    await loadPage('billing.js');
    const links = [...document.querySelectorAll('.platform-nav a')];
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '/',
      '/billing.html',
      '/plans.html',
      '/website.html',
      '/customers.html',
      '/onboarding.html',
      '/subscriptions.html',
      '/commercial.html',
      '/users.html',
      '/support.html',
      '/communications.html',
      '/health.html',
      '/backups.html',
      '/payment-integrations.html',
      '/settings.html',
    ]);
    expect(links.every((a) => a.querySelector('svg'))).toBe(true);
    expect(
      document.querySelector('.platform-nav a[aria-current="page"]')?.getAttribute('href'),
    ).toBe('/billing.html');
  });

  it('billing: indicators, non-fiscal notice, stacking list and the issue form in a drawer', async () => {
    await loadPage('billing.js');
    expect(calls).toEqual(
      expect.arrayContaining(['platform_billing_summary', 'platform_list_saas_invoices']),
    );
    expect(text()).toContain('no facturas fiscales');
    expect(text()).toContain('HB-2026-00001');
    const cell = document.querySelector('.admin-table--stack td');
    expect(cell?.getAttribute('data-label')).toBe('Documento');
    expect(document.querySelector('#issue-form')).toBeNull();
    [...document.querySelectorAll('button')]
      .find((button) => button.textContent === 'Emitir documento')!
      .click();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(document.querySelector('dialog.modal #issue-form')).not.toBeNull();
  });

  it('billing: the monthly run is previewed as a dry run before issuing anything', async () => {
    await loadPage('billing.js');
    [...document.querySelectorAll('button')]
      .find((button) => button.textContent === 'Generar cobros del mes')!
      .click();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(bodies.platform_generate_subscription_invoices).toMatchObject({ p_dry_run: true });
    expect(text()).toContain('Se emitirá');
  });

  it('plans: compares features by category and shows the configurable trial', async () => {
    await loadPage('plans.js');
    expect(calls).toEqual(
      expect.arrayContaining([
        'platform_list_plans',
        'platform_list_capabilities',
        'platform_get_business_settings',
      ]),
    );
    expect(text()).toContain('Finanzas');
    expect(text()).toContain('Gobierno y juntas');
    expect(text()).toContain('30 días');
    expect(document.querySelectorAll('.compare-mark').length).toBe(1);
  });

  it('health: real sources, measured latency, and unobservable services labelled as such', async () => {
    await loadPage('health.js');
    expect(calls).toContain('platform_get_operations_health');
    expect(calls).toContain('https://api.test/v1/platform/integrations');
    expect(text()).toContain('abcdef12');
    expect(text()).toContain('No observable aquí');
    expect(text()).toContain('Fuente: GET /health');
  });

  it('health: a Worker that does not answer is named with the address that was probed', async () => {
    workerDown = true;
    await loadPage('health.js');
    expect(text()).toContain('El Worker no respondió en https://api.test');
  });

  it('payment integrations: read-only catalog, pending status and no credential fields', async () => {
    for (const key of Object.keys(bodies)) delete bodies[key];
    await loadPage('payment-integrations.js');
    expect(calls.some((call) => call.includes('/rest/v1/collection_provider_catalog'))).toBe(true);
    expect(calls).toContain('https://api.test/v1/platform/integrations');
    expect(text()).toContain('Integraciones de pago');
    expect(text()).toContain('Mercado Pago');
    expect(text()).toContain('Stripe Connect');
    expect(text()).toContain('Pendiente de integración');
    expect(text()).toContain('Modo de prueba');
    expect(text()).toContain('autorización expresa del fundador');
    // Nothing to activate and nowhere to type a key.
    expect(document.querySelector('input[type="password"]')).toBeNull();
    expect(document.querySelector('#page-content input:not([type="hidden"])')).toBeNull();
    expect(
      [...document.querySelectorAll('#page-content button')].map((button) => button.textContent),
    ).not.toContain('Activar');
    // No RPC (and so no write) is sent by this page.
    expect(Object.keys(bodies)).toEqual([]);
    expect(document.querySelector('.state-block--error')).toBeNull();
  });

  it('payment integrations: the catalog still renders when the Worker does not answer', async () => {
    workerDown = true;
    await loadPage('payment-integrations.js');
    expect(text()).toContain('Mercado Pago');
    expect(text()).toContain('El Worker no devolvió su configuración.');
  });

  it('support: customer requests and website demos are separate tabs', async () => {
    await loadPage('support.js');
    const tabs = [...document.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent);
    expect(tabs[0]).toContain('Solicitudes de clientes');
    expect(tabs[1]).toContain('Demostraciones comerciales');
    expect(text()).toContain('Duda de cobro');
    expect(text()).not.toContain('Residencias Ejemplo');
    (document.querySelector('#tab-demo') as HTMLButtonElement).click();
    expect(text()).toContain('Residencias Ejemplo');
  });

  it('loads users, communications and settings without errors', async () => {
    for (const [page, rpc] of [
      ['users.js', 'platform_list_users'],
      ['communications.js', 'platform_list_announcements'],
      ['settings.js', 'platform_get_business_settings'],
    ] as const) {
      calls.length = 0;
      await loadPage(page);
      expect(calls, page).toContain(rpc);
      expect(document.querySelector('.state-block--error'), page).toBeNull();
    }
    expect(text()).toContain('en constitución');
  });

  it('communications never offers email as a channel', async () => {
    await loadPage('communications.js');
    expect(text()).toContain('El envío por correo todavía no está disponible');
  });

  it('the language switch persists the choice and re-renders the page in English', async () => {
    const reload = vi.fn();
    Object.defineProperty(window, 'location', {
      value: { ...window.location, reload, pathname: '/plans.html', search: '' },
      configurable: true,
    });
    await loadPage('plans.js');
    expect(document.querySelector('.platform-nav')?.textContent).toContain('Planes y precios');
    (document.querySelector('[data-language-toggle]') as HTMLButtonElement).click();
    expect(localStorage.getItem('habitta-admin-lang')).toBe('en');
    expect(reload).toHaveBeenCalled();
    await loadPage('plans.js');
    expect(document.querySelector('.platform-nav')?.textContent).toContain('Plans & pricing');
    expect(text()).toContain('Free trial');
  });

  it('the legacy layer normalises mixed copy to Spanish and translates it to English', async () => {
    await loadPage('plans.js');
    const admin = (
      window as unknown as { HabittaAdmin: { translateLegacy: (value: string) => string } }
    ).HabittaAdmin;
    expect(admin.translateLegacy('Billing readiness')).toBe('Preparación de cobro');
    expect(admin.translateLegacy('Trials ≤ 7 días')).toBe('Pruebas ≤ 7 días');
    expect(admin.translateLegacy('Torre Norte: trial vence en 7 días o menos.')).toBe(
      'Torre Norte: la prueba vence en 7 días o menos.',
    );
    localStorage.setItem('habitta-admin-lang', 'en');
    await loadPage('plans.js');
    const english = (
      window as unknown as { HabittaAdmin: { translateLegacy: (value: string) => string } }
    ).HabittaAdmin;
    expect(english.translateLegacy('Billing readiness')).toBe('Billing readiness');
    expect(english.translateLegacy('Suscripciones')).toBe('Subscriptions');
    expect(english.translateLegacy('Torre Norte: trial vence en 7 días o menos.')).toBe(
      'Torre Norte: trial ends in 7 days or less.',
    );
  });

  it('the executive dashboard renders indicators and required actions from real data', async () => {
    const html = `<section id="dashboard-view"><main id="platform-main"><div class="page-heading"></div>
      <div class="metrics-grid"></div><div class="attention-grid"></div><section class="table-surface"></section></main></section>`;
    await loadPage('executive.js', html);
    expect(calls).toEqual(
      expect.arrayContaining([
        'platform_dashboard_summary',
        'platform_generate_subscription_invoices',
      ]),
    );
    expect(bodies.platform_generate_subscription_invoices).toMatchObject({ p_dry_run: true });
    expect((document.querySelector('.metrics-grid') as HTMLElement).hidden).toBe(true);
    expect(text()).toContain('MRR confirmado');
    expect(text()).toContain('Cliente Uno · Torre B: la prueba vence');
    expect(text()).toContain('1 suscripción(es) listas para generar el cobro de este mes');
    expect(document.querySelector('a.kpi[href="/billing.html?state=overdue"]')).not.toBeNull();
  });

  it('sends the operator to sign in when there is no session', async () => {
    sessionStorage.clear();
    const replace = vi.fn();
    Object.defineProperty(window, 'location', {
      value: { ...window.location, replace, pathname: '/billing.html', search: '' },
      configurable: true,
    });
    await loadPage('billing.js');
    expect(replace).toHaveBeenCalledWith('/');
  });
});

describe('Customer 360 as the operating center', () => {
  it('arranges the existing view in tabs and adds billing, users, support and history', async () => {
    responses.platform_get_customer_workspace = {
      invoices: [
        {
          id: 'inv-1',
          invoice_number: 'HB-2026-00009',
          description: 'Suscripción',
          period_start: '2026-12-01',
          period_end: '2026-12-31',
          currency: 'USD',
          amount: 49,
          paid_amount: 0,
          outstanding_amount: 49,
          payment_state: 'pending',
        },
      ],
      payments: [],
      staff: [
        {
          scope: 'organization',
          email: 'owner@cliente.test',
          role: 'organization_owner',
          condominium_name: null,
          last_sign_in_at: null,
        },
      ],
      resident_count: 12,
      support: [],
      announcements: [],
      audit: [
        {
          action: 'billing.invoice_issued',
          summary: 'HB-2026-00009',
          created_at: '2026-12-10T00:00:00Z',
          actor_email: 'admin@habitta.test',
        },
      ],
    };
    Object.defineProperty(window, 'location', {
      value: { ...window.location, pathname: '/customers.html', search: '?organization=org-1' },
      configurable: true,
    });
    const html = `<section id="customer-detail-view"><div id="customer-detail-content">
      <aside class="customer-attention-panel"><h2>Atención</h2></aside>
      <div class="detail-grid"><div class="detail-stack">
        <section class="detail-card"><header><h2>Suscripción y términos</h2></header></section>
        <section class="detail-card"><header><h2>Ajustes comerciales</h2></header></section>
        <section class="detail-card"><header><h2>Historial comercial</h2></header></section>
        <section class="detail-card"><header><h2>Uso seguro</h2></header></section>
        <section class="detail-card"><header><h2>Condominios</h2></header></section>
      </div></div></div></section>`;
    await loadPage('customer-360.js', html);
    const tabs = [...document.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent);
    expect(tabs).toEqual([
      'Resumen',
      'Organización y condominios',
      'Suscripción',
      'Facturación',
      'Usuarios',
      'Soporte',
      'Historial',
    ]);
    expect(calls).toContain('platform_get_customer_workspace');
    expect(document.querySelector('#c360-panel-subscription')?.textContent).toContain(
      'Suscripción y términos',
    );
    expect(
      document.querySelector(
        '#c360-panel-subscription a[href="/commercial.html?organization=org-1"]',
      ),
    ).not.toBeNull();
    expect(document.querySelector('#c360-panel-billing')?.textContent).toContain('HB-2026-00009');
    expect(document.querySelector('#c360-panel-users')?.textContent).toContain(
      '12 residentes con acceso (no se listan por privacidad).',
    );
    expect(document.querySelector('#c360-panel-history')?.textContent).toContain(
      'admin@habitta.test',
    );
    expect((document.querySelector('#c360-panel-billing') as HTMLElement).hidden).toBe(true);
  });
});

describe('Central modal component', () => {
  it('is named by its title, focuses the first field, prints no empty footer and returns focus', async () => {
    await loadPage('plans.js');
    const admin = (
      window as unknown as {
        HabittaAdmin: {
          modal: (options: unknown) => { dialog: HTMLDialogElement; close: () => void };
        };
      }
    ).HabittaAdmin;
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    const input = document.createElement('input');
    const { dialog, close } = admin.modal({ title: 'Nueva cuenta', body: input });
    expect(dialog.classList.contains('modal')).toBe(true);
    expect(dialog.classList.contains('modal--md')).toBe(true);
    expect(document.getElementById(dialog.getAttribute('aria-labelledby') ?? '')?.textContent).toBe(
      'Nueva cuenta',
    );
    expect(document.activeElement).toBe(input);
    expect(dialog.textContent).not.toContain('null');
    expect(dialog.querySelector('.modal-close')?.getAttribute('aria-label')).toBe('Cerrar');
    close();
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
    expect(dialog.isConnected).toBe(false);
    expect(document.activeElement).toBe(opener);
  });
});

describe('Super Admin design tokens', () => {
  it('reuse the app.mihabitta.com palette value for value', () => {
    const admin = read('admin-pages.css');
    const palette = readFileSync(resolve(process.cwd(), 'src/brand-palette.css'), 'utf8');
    const rootBlock = palette.slice(
      palette.indexOf(':root'),
      palette.indexOf('}', palette.indexOf(':root')),
    );
    for (const token of [
      'navy',
      'blue',
      'blue-soft',
      'background',
      'surface',
      'text',
      'text-strong',
      'green',
      'green-dark',
      'red',
      'amber',
      'border',
      'chart-blue',
      'chart-green',
    ]) {
      const appValue = rootBlock.match(new RegExp(`--${token}:\\s*([^;]+);`))?.[1]?.trim();
      const adminValue = admin.match(new RegExp(`--${token}:\\s*([^;]+);`))?.[1]?.trim();
      expect(adminValue, token).toBe(appValue);
    }
    expect(admin).toContain('font-family: Poppins');
    expect(admin).toContain("url('/fonts/inter-latin-400-normal.woff2')");
  });
});
