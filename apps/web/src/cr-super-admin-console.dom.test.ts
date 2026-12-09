// @vitest-environment jsdom

/*
 * Commercial Readiness CR-C: the Super Admin console pages run as plain scripts. This loads the
 * shared core and each new page into jsdom with a fake backend and checks that the shell, the
 * unified navigation and the expected RPCs work, with no runtime error.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// jsdom rewrites import.meta.url, so resolve from the package directory vitest runs in.
const read = (name: string) =>
  readFileSync(resolve(process.cwd(), '../platform-admin', name), 'utf8');

const responses: Record<string, unknown> = {
  platform_billing_summary: [
    {
      currency: 'USD',
      invoiced_this_month: 35,
      collected_this_month: 35,
      outstanding_total: 0,
      overdue_total: 0,
      overdue_invoices: 0,
      open_invoices: 0,
    },
  ],
  platform_list_saas_invoices: [],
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
      capabilities: [],
      active_subscriptions: 2,
    },
  ],
  platform_list_capabilities: [],
  platform_list_users: [],
  platform_list_support_requests: [],
  platform_list_announcements: [],
  platform_list_message_templates: [],
  platform_get_health: {
    observed_at: '2026-12-10T00:00:00Z',
    database: {
      reachable: true,
      size_bytes: 1048576,
      migrations_applied: 222,
      latest_migration: '20261210120500',
    },
    email: { pending: 0, processing: 0, sent_24h: 3, dead_24h: 0, oldest_pending_at: null },
    notification_events: { pending: 0, failed: 0, last_processed_at: null },
    integration_outbox: {},
    saas_billing: {
      provider_events_24h: 0,
      provider_events_rejected_24h: 0,
      last_provider_event_at: null,
    },
    support: { open: 0, urgent_open: 0 },
    not_observable_here: [
      'r2_storage',
      'cloudflare_queues',
      'worker_uptime',
      'cron_trigger_schedule',
    ],
  },
  platform_get_business_settings: {
    business_display_name: 'Habitta',
    legal_entity_status: 'pending_incorporation',
    default_currency: 'USD',
    invoice_due_days: 10,
    invoice_prefix: 'HB',
  },
};

const calls: string[] = [];

const loadPage = async (page: string) => {
  document.body.innerHTML = '<div id="page-content"></div>';
  // Classic scripts, evaluated the way the browser does: core first, then the page.
  new Function(read('admin-core.js'))();
  new Function(read(page))();
  await new Promise((resolve) => setTimeout(resolve, 30));
};

beforeEach(() => {
  calls.length = 0;
  sessionStorage.setItem('habitta-admin-session', JSON.stringify({ access_token: 'token' }));
  (window as unknown as { HABITTA_ADMIN_CONFIG: unknown }).HABITTA_ADMIN_CONFIG = {
    supabaseUrl: 'https://db.test',
    supabaseAnonKey: 'anon',
    apiBaseUrl: 'https://api.test',
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const name = String(url).split('/rpc/')[1] ?? '';
      calls.push(name || String(url));
      if (String(url).endsWith('/health'))
        return new Response(
          JSON.stringify({
            status: 'ok',
            environment: 'qa',
            commit: 'abcdef12',
            notificationsEmailMode: 'disabled',
          }),
        );
      return new Response(JSON.stringify(responses[name] ?? []), { status: 200 });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('CR-C Super Admin console', () => {
  it('renders one navigation with every module on the new pages', async () => {
    await loadPage('billing.js');
    const links = [...document.querySelectorAll('.platform-nav a')].map((a) =>
      a.getAttribute('href'),
    );
    expect(links).toEqual([
      '/',
      '/billing.html',
      '/plans.html',
      '/customers.html',
      '/onboarding.html',
      '/subscriptions.html',
      '/commercial.html',
      '/users.html',
      '/support.html',
      '/communications.html',
      '/health.html',
      '/settings.html',
    ]);
    expect(calls).toContain('platform_billing_summary');
    expect(document.body.textContent).toContain('Facturación e ingresos');
  });

  it('switches the console language without reloading', async () => {
    await loadPage('plans.js');
    expect(document.querySelector('.platform-nav')?.textContent).toContain('Planes y precios');
    (document.querySelector('[data-language-toggle]') as HTMLButtonElement).click();
    expect(document.querySelector('.platform-nav')?.textContent).toContain('Plans & pricing');
    localStorage.clear();
  });

  it('lists plans from the catalogue RPC', async () => {
    await loadPage('plans.js');
    expect(calls).toEqual(
      expect.arrayContaining(['platform_list_plans', 'platform_list_capabilities']),
    );
    expect(document.body.textContent).toContain('Habitta Esencial');
  });

  it('shows real health signals and says what it cannot observe', async () => {
    await loadPage('health.js');
    expect(calls).toContain('platform_get_health');
    expect(document.body.textContent).toContain('r2_storage');
    expect(document.body.textContent).toContain('abcdef12');
  });

  it('loads users, support, communications and settings without errors', async () => {
    for (const [page, rpc] of [
      ['users.js', 'platform_list_users'],
      ['support.js', 'platform_list_support_requests'],
      ['communications.js', 'platform_list_announcements'],
      ['settings.js', 'platform_get_business_settings'],
    ] as const) {
      calls.length = 0;
      await loadPage(page);
      expect(calls, page).toContain(rpc);
      expect(document.querySelector('.notice--danger'), page).toBeNull();
    }
  });

  it('sends the operator to sign in when there is no session', async () => {
    sessionStorage.clear();
    const replace = vi.fn();
    Object.defineProperty(window, 'location', {
      value: { ...window.location, replace, pathname: '/billing.html' },
      configurable: true,
    });
    await loadPage('billing.js');
    expect(replace).toHaveBeenCalledWith('/');
  });
});
