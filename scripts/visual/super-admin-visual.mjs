// Super Admin visual check (CR Super Admin V2). Renders the 12 console pages and the main modals
// in a real Chromium at the founder's resolutions, against a simulated backend with synthetic
// data (no database, no network, no credentials), saves screenshots and measures what a screen
// shows: horizontal overflow, overlapping blocks and console errors.
//
//   node scripts/visual/super-admin-visual.mjs <output-dir>
//
// Needs the e2e Playwright install (npm ci --prefix e2e) and a Chromium (playwright install).
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { extname, join, normalize, resolve } from 'node:path';

const root = resolve(new URL('../..', import.meta.url).pathname);
const require = createRequire(join(root, 'e2e/package.json'));
const { chromium } = require('@playwright/test');
const out = resolve(process.argv[2] || 'visual-output');
mkdirSync(out, { recursive: true });

// ------------------------------------------------------------------------- static server
const adminDir = join(root, 'apps/platform-admin');
const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};
const server = createServer((request, response) => {
  const path = new URL(request.url, 'http://x').pathname;
  if (path === '/config.js') {
    response.writeHead(200, { 'content-type': 'text/javascript' });
    response.end(
      "window.HABITTA_ADMIN_CONFIG={supabaseUrl:'http://db.test',supabaseAnonKey:'anon',apiBaseUrl:'http://api.test'};",
    );
    return;
  }
  const file = normalize(join(adminDir, path === '/' ? 'index.html' : path));
  if (!file.startsWith(adminDir) || !existsSync(file) || !statSync(file).isFile()) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' });
  response.end(readFileSync(file));
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const base = `http://127.0.0.1:${server.address().port}`;

// --------------------------------------------------------------------------- synthetic data
const day = 86400000;
const now = Date.now();
const iso = (offsetDays) => new Date(now + offsetDays * day).toISOString();
const date = (offsetDays) => iso(offsetDays).slice(0, 10);
const customers = [
  ['Residencias Altamira', 'Torre Norte', 'esencial', 'active', 120],
  ['Conjunto Los Samanes', 'Edificio Samán', 'comunidad', 'trialing', 64],
  ['Parque Residencial El Ávila', 'Torre A', 'comunidad', 'past_due', 210],
  ['Villas del Este', 'Villas del Este', 'profesional', 'active', 48],
  ['Condominio Mirador', 'Mirador I', 'esencial', 'active', 36],
  ['Residencias La Castellana', 'Castellana Plaza', 'profesional', 'trialing', 150],
  // Long names on purpose: selects must never grow past their field (founder review, CR).
  [
    'Asociación Civil de Propietarios del Conjunto Residencial Parque Central Torre Tajamar',
    'Conjunto Residencial Parque Central Torre Tajamar — Edificio Anauco Suites Norte',
    'comunidad',
    'active',
    96,
  ],
].map(([org, condo, plan, status, units], index) => ({
  organization_id: `00000000-0000-4000-8000-00000000000${index + 1}`,
  organization_name: org,
  account_type: 'customer',
  condominium_id: `10000000-0000-4000-8000-00000000000${index + 1}`,
  condominium_name: condo,
  building_count: 2,
  active_unit_count: units,
  membership_count: Math.round(units * 1.4),
  created_at: iso(-200 + index * 20),
  subscription_id: `20000000-0000-4000-8000-00000000000${index + 1}`,
  subscription_status: status,
  commercial_status: status === 'trialing' ? 'not_yet_confirmed' : 'confirmed',
  trial_starts_at: status === 'trialing' ? iso(-20) : null,
  trial_ends_at: status === 'trialing' ? iso(4 + index) : null,
  current_period_end: date(20),
  plan_code: plan,
  plan_name: `Habitta ${plan[0].toUpperCase()}${plan.slice(1)}`,
  billing_period: 'monthly',
  contracted_period_amount: plan === 'esencial' ? 49 : plan === 'comunidad' ? 89 : 149,
  catalog_reference_amount: plan === 'esencial' ? 49 : plan === 'comunidad' ? 89 : 149,
  effective_period_amount:
    status === 'trialing' ? 0 : plan === 'esencial' ? 49 : plan === 'comunidad' ? 89 : 149,
  currency: 'USD',
  term_origin: 'catalog',
  term_effective_from: date(-120),
  term_effective_to: null,
  auto_bill_enabled: false,
  billing_consent_recorded: status !== 'trialing',
  billing_method_ready: status === 'active',
  cancel_at: null,
}));
customers.push({
  ...customers[0],
  organization_id: '00000000-0000-4000-8000-000000000009',
  organization_name: 'Habitta Demo',
  account_type: 'demo',
  condominium_id: '10000000-0000-4000-8000-000000000009',
  condominium_name: 'Demo',
  subscription_id: null,
  subscription_status: null,
});

const invoiceStates = [
  'paid',
  'paid',
  'overdue',
  'pending',
  'partially_paid',
  'paid',
  'void',
  'pending',
];
const invoices = invoiceStates.map((state, index) => {
  const customer = customers[index % 6];
  const amount = customer.contracted_period_amount;
  const paid = state === 'paid' ? amount : state === 'partially_paid' ? amount / 2 : 0;
  return {
    id: `30000000-0000-4000-8000-00000000000${index}`,
    invoice_number: `HB-2026-0000${index + 1}`,
    organization_id: customer.organization_id,
    organization_name: customer.organization_name,
    condominium_id: customer.condominium_id,
    condominium_name: customer.condominium_name,
    plan_code: customer.plan_code,
    description: `Suscripción ${customer.plan_name} · ${date(-30 * (index % 3)).slice(0, 7)}`,
    period_start: date(-30 - 30 * (index % 3)),
    period_end: date(-1 - 30 * (index % 3)),
    currency: 'USD',
    amount,
    paid_amount: paid,
    outstanding_amount: state === 'void' ? 0 : amount - paid,
    payment_state: state,
    collection_method: 'manual',
    issued_at: iso(-40 + index),
    due_date: date(state === 'overdue' ? -12 : 6),
  };
});

const capabilities = [
  ['finance.receivables', 'finance', 'Cuentas por cobrar'],
  ['finance.payments', 'finance', 'Pagos y conciliación'],
  ['finance.treasury', 'finance', 'Tesorería'],
  ['finance.budgets', 'finance', 'Presupuestos'],
  ['operations.requests', 'operations', 'Solicitudes de residentes'],
  ['operations.maintenance', 'operations', 'Mantenimiento'],
  ['governance.assemblies', 'governance', 'Asambleas y votaciones'],
  ['governance.board', 'governance', 'Junta de condominio'],
  ['people.directory', 'people', 'Directorio de residentes'],
  ['structure.units', 'structure', 'Unidades y torres'],
].map(([code, domain, name]) => ({ code, domain, name, description: null, status: 'active' }));
const planRows = [
  ['esencial', 'Habitta Esencial', 49, 490, 60, 4],
  ['comunidad', 'Habitta Comunidad', 89, 890, 150, 6],
  ['profesional', 'Habitta Profesional', 149, 1490, 400, 8],
  ['empresarial', 'Habitta Empresarial', 249, 2490, null, 10],
  ['guiado', 'Implementación guiada', 0, 0, null, 10],
].map(([code, name, monthly, annual, units, count], index) => ({
  code,
  name,
  catalog_monthly_usd: monthly,
  catalog_annual_usd: annual,
  default_unit_limit: units,
  is_public: index < 4,
  sort_order: index + 1,
  capabilities: capabilities.slice(0, count).map((c) => c.code),
  active_subscriptions: [2, 2, 2, 0, 0][index],
  created_at: iso(-300),
}));

const supportRows = [
  ['app', 'billing', 'urgent', 'open', 'No puedo descargar el documento de cobro', 0],
  ['app', 'technical', 'high', 'in_progress', 'Error al subir comprobante PDF', 1],
  ['app', 'account', 'normal', 'waiting_customer', 'Agregar un segundo administrador', 2],
  ['app', 'feature_request', 'low', 'resolved', 'Exportar reportes a Excel', 3],
  ['website', 'sales_demo', 'normal', 'open', 'Demostración para 120 apartamentos', null],
].map(([source, category, priority, status, subject, customer], index) => ({
  id: `40000000-0000-4000-8000-00000000000${index}`,
  reference: `SR-${(index + 17).toString(16).toUpperCase()}A1B2C`,
  source,
  category,
  priority,
  status,
  subject,
  organization_id: customer === null ? null : customers[customer].organization_id,
  organization_name: customer === null ? null : customers[customer].organization_name,
  condominium_id: null,
  condominium_name: customer === null ? null : customers[customer].condominium_name,
  requester_email:
    customer === null ? 'maria.demo@example.invalid' : `admin${index}@cliente.example`,
  contact_name: customer === null ? 'María Pérez' : null,
  company_name: customer === null ? 'Residencias Ejemplo' : null,
  assigned_to: index === 1 ? 'me' : null,
  created_at: iso(-index - 1),
  updated_at: iso(-index),
  resolved_at: null,
  message_count: 2,
}));

const users = customers.slice(0, 6).flatMap((customer, index) => [
  {
    user_id: `50000000-0000-4000-8000-0000000000${index}0`,
    email: `owner${index}@${customer.organization_name.toLowerCase().replace(/[^a-z]/g, '')}.example`,
    created_at: iso(-150),
    last_sign_in_at: index % 2 ? iso(-1) : null,
    email_confirmed: index !== 4,
    banned_until: index === 5 ? iso(30) : null,
    is_platform_admin: false,
    organizations: [
      {
        organization_id: customer.organization_id,
        name: customer.organization_name,
        role: 'organization_owner',
        account_type: 'customer',
      },
    ],
    condominium_roles: [
      {
        condominium_id: customer.condominium_id,
        name: customer.condominium_name,
        organization_id: customer.organization_id,
        role: 'condominium_admin',
      },
    ],
  },
  {
    user_id: `50000000-0000-4000-8000-0000000000${index}1`,
    email: `residente${index}@correo.example`,
    created_at: iso(-90),
    last_sign_in_at: iso(-3),
    email_confirmed: true,
    banned_until: null,
    is_platform_admin: false,
    organizations: [],
    condominium_roles: [
      {
        condominium_id: customer.condominium_id,
        name: customer.condominium_name,
        organization_id: customer.organization_id,
        role: 'owner',
      },
    ],
  },
]);

const health = {
  observed_at: iso(0),
  database: {
    reachable: true,
    size_bytes: 48234496,
    migrations_applied: 223,
    latest_migration: '20261211120000',
  },
  email: { pending: 0, processing: 0, sent_24h: 14, dead_24h: 0, oldest_pending_at: null },
  notification_events: { pending: 1, failed: 0, last_processed_at: iso(0) },
  integration_outbox: { delivered: 31, pending: 1 },
  saas_billing: {
    provider_events_24h: 0,
    provider_events_rejected_24h: 0,
    last_provider_event_at: null,
  },
  support: { open: 4, urgent_open: 1 },
  stripe_connect: {
    connections_by_status: { pending: 1 },
    events_24h: 0,
    last_event_at: null,
    open_alerts: 0,
  },
  scheduled_work: { last_notification_processed_at: iso(0), expired_trials_pending: 0 },
};

const rpc = {
  get_platform_operations_overview: customers,
  get_platform_commercial_overview: customers,
  platform_billing_summary: [
    {
      currency: 'USD',
      invoiced_this_month: 376,
      collected_this_month: 287,
      outstanding_total: 223.5,
      overdue_total: 89,
      overdue_invoices: 1,
      open_invoices: 3,
    },
  ],
  platform_list_saas_invoices: invoices,
  platform_list_saas_payments: [
    {
      id: 'p1',
      amount: 49,
      currency: 'USD',
      method: 'bank_transfer',
      reference: 'TRX-88213',
      received_on: date(-5),
      reversed_at: null,
    },
  ],
  platform_list_collection_accounts: [
    {
      id: 'acc-1',
      label: 'Cuenta operativa USD',
      method: 'bank_transfer',
      currency: 'USD',
      instructions: 'Banco de ejemplo · cuenta 0000-0000',
      is_active: true,
    },
  ],
  platform_generate_subscription_invoices: customers.slice(0, 6).map((c) => ({
    subscription_id: c.subscription_id,
    organization_id: c.organization_id,
    organization_name: c.organization_name,
    condominium_id: c.condominium_id,
    condominium_name: c.condominium_name,
    plan_code: c.plan_code,
    billing_period: 'monthly',
    currency: 'USD',
    amount: c.contracted_period_amount,
    period_start: date(0),
    period_end: date(30),
    outcome: c.subscription_status === 'trialing' ? 'skipped_status' : 'would_issue',
    invoice_id: null,
    invoice_number: null,
  })),
  platform_dashboard_summary: {
    observed_at: iso(0),
    organizations: { customer: 6, demo: 1, internal: 1 },
    subscriptions: { active: 3, trialing: 2, past_due: 1 },
    subscriptions_by_plan: [
      { plan_code: 'esencial', count: 2 },
      { plan_code: 'comunidad', count: 2 },
      { plan_code: 'profesional', count: 2 },
    ],
    mrr: [{ currency: 'USD', amount: 336 }],
    trials_ending: customers
      .filter((c) => c.subscription_status === 'trialing')
      .map((c) => ({
        organization_id: c.organization_id,
        organization_name: c.organization_name,
        condominium_name: c.condominium_name,
        trial_ends_at: c.trial_ends_at,
      })),
    past_due: [
      {
        organization_id: customers[2].organization_id,
        organization_name: customers[2].organization_name,
        condominium_name: customers[2].condominium_name,
      },
    ],
    collections_by_month: [-5, -4, -3, -2, -1, 0].map((offset, index) => ({
      month: new Date(new Date().getFullYear(), new Date().getMonth() + offset, 15)
        .toISOString()
        .slice(0, 7),
      currency: 'USD',
      amount: [98, 147, 196, 238, 287, 287][index],
    })),
    invoicing: [
      { currency: 'USD', outstanding: 223.5, overdue: 89, overdue_count: 1, due_next_7_days: 2 },
    ],
    support: { open: 4, urgent: 2, unassigned: 3, demo_requests_open: 1 },
    onboarding: { pending: 2, expiring_3_days: 1, accepted_30_days: 3 },
    legal: { terms_current: false, privacy_current: false },
    trial_days: 30,
  },
  platform_list_plans: planRows,
  platform_list_capabilities: capabilities,
  platform_get_business_settings: {
    business_display_name: 'Habitta',
    legal_entity_status: 'pending_incorporation',
    default_currency: 'USD',
    invoice_due_days: 10,
    invoice_prefix: 'HB',
    trial_days: 30,
    support_email: 'soporte@mihabitta.com',
    sales_email: 'ventas@mihabitta.com',
    privacy_email: 'privacidad@mihabitta.com',
  },
  platform_list_users: users,
  platform_list_support_requests: supportRows,
  platform_get_support_request: {
    ...supportRows[0],
    description: 'Al abrir el documento HB-2026-00003 aparece un error y no se descarga.',
    contact_email: null,
  },
  get_support_request_thread: [
    {
      id: 'm1',
      author_kind: 'customer',
      body: 'Lo intentamos desde dos navegadores.',
      internal_note: false,
      created_at: iso(-1),
      is_mine: false,
    },
    {
      id: 'm2',
      author_kind: 'platform',
      body: 'Revisamos el documento y te confirmamos hoy.',
      internal_note: false,
      created_at: iso(-0.5),
      is_mine: true,
    },
    {
      id: 'm3',
      author_kind: 'platform',
      body: 'Verificar permisos del bucket.',
      internal_note: true,
      created_at: iso(-0.4),
      is_mine: true,
    },
  ],
  platform_list_announcements: [
    {
      id: 'a1',
      title: 'Nuevo: documentos de cobro',
      kind: 'billing',
      audience: 'all_customers',
      organization_id: null,
      organization_name: null,
      status: 'published',
      published_at: iso(-3),
      expires_at: iso(27),
      recipient_count: 14,
      read_count: 9,
      created_at: iso(-3),
    },
    {
      id: 'a2',
      title: 'Mantenimiento programado',
      kind: 'maintenance',
      audience: 'organization',
      organization_id: customers[0].organization_id,
      organization_name: customers[0].organization_name,
      status: 'draft',
      published_at: null,
      expires_at: null,
      recipient_count: null,
      read_count: 0,
      created_at: iso(-1),
    },
    {
      id: 'a3',
      title: 'Cambio de horario de soporte',
      kind: 'informational',
      audience: 'all_customers',
      organization_id: null,
      organization_name: null,
      status: 'withdrawn',
      published_at: iso(-40),
      expires_at: null,
      recipient_count: 12,
      read_count: 11,
      created_at: iso(-40),
    },
  ],
  platform_list_message_templates: [
    {
      id: 't1',
      name: 'Mantenimiento programado',
      title: 'Mantenimiento programado de Habitta',
      body: 'Habitta tendrá una ventana de mantenimiento.',
      created_at: iso(-10),
      updated_at: iso(-10),
    },
  ],
  platform_get_operations_health: health,
  platform_get_health: health,
  platform_get_customer_workspace: {
    invoices: invoices.filter((row) => row.organization_id === customers[0].organization_id),
    payments: [
      {
        id: 'p1',
        invoice_number: 'HB-2026-00001',
        amount: 49,
        currency: 'USD',
        method: 'bank_transfer',
        reference: 'TRX-1',
        received_on: date(-20),
        reversed_at: null,
      },
    ],
    staff: [
      {
        scope: 'organization',
        user_id: 'u1',
        email: 'owner0@altamira.example',
        role: 'organization_owner',
        condominium_name: null,
        last_sign_in_at: iso(-1),
      },
      {
        scope: 'condominium',
        user_id: 'u2',
        email: 'contador@altamira.example',
        role: 'accountant',
        condominium_name: 'Torre Norte',
        last_sign_in_at: null,
      },
    ],
    resident_count: 164,
    support: supportRows.slice(0, 2),
    announcements: [
      {
        id: 'a1',
        title: 'Nuevo: documentos de cobro',
        status: 'published',
        published_at: iso(-3),
        created_at: iso(-3),
      },
    ],
    audit: [
      {
        action: 'billing.invoice_issued',
        summary: 'HB-2026-00001',
        created_at: iso(-20),
        actor_email: 'superadmin@habitta.example',
      },
    ],
  },
  get_platform_customer_360: {
    organization: {
      id: customers[0].organization_id,
      name: customers[0].organization_name,
      account_type: 'customer',
      billable: true,
      created_at: iso(-200),
    },
    condominiums: [
      {
        condominium_id: customers[0].condominium_id,
        name: customers[0].condominium_name,
        active_unit_count: 120,
        membership_count: 168,
        created_at: iso(-200),
        subscription: {
          subscription_id: customers[0].subscription_id,
          status: 'active',
          commercial_status: 'confirmed',
          trial_starts_at: null,
          trial_ends_at: null,
          current_period_end: date(20),
          auto_bill_enabled: false,
        },
        terms: {
          plan_code: 'esencial',
          plan_name: 'Habitta Esencial',
          billing_period: 'monthly',
          contracted_period_amount: 49,
          catalog_reference_amount: 49,
          currency: 'USD',
          origin: 'catalog',
          effective_from: date(-120),
          effective_to: null,
        },
        current_adjustment: null,
        billing_readiness: {
          consent_recorded: true,
          method_ready: true,
          billing_setup_incomplete: false,
        },
      },
    ],
    attention: [],
    adjustment_history: [],
    commercial_history: [],
    terms_history: [],
  },
  platform_list_commercial_offers: [],
  platform_list_legal_documents: [
    {
      id: 'l1',
      kind: 'terms',
      language: 'es',
      version: '0.1',
      title: 'Términos y condiciones (borrador)',
      status: 'draft',
      lifecycle_state: 'draft',
      content_sha256: 'ab12cd34ef56',
      effective_at: null,
      published_at: null,
      retired_at: null,
      requires_reacceptance: false,
      change_summary: 'Borrador inicial',
      acceptance_count: 0,
      created_at: iso(-2),
      updated_at: iso(-2),
    },
  ],
  platform_get_legal_settings: {
    acceptance_enforcement: 'off',
    evidence_retention_days: null,
    store_user_agent: false,
  },
  platform_get_legal_document: {
    id: 'l1',
    kind: 'terms',
    language: 'es',
    version: '0.1',
    title: 'Términos y condiciones (borrador)',
    body_markdown: '# Términos',
    change_summary: 'Borrador inicial',
    requires_reacceptance: false,
  },
  platform_list_audit_events: [
    {
      id: 'e1',
      action: 'settings.trial_days_changed',
      target_type: 'platform_business_settings',
      target_id: 'trial_days',
      summary: 'Duración de la prueba: 30 → 30 días',
      created_at: iso(-1),
    },
  ],
};
const workerResponses = {
  '/health': { status: 'ok', environment: 'preview', commit: 'visual-check', version: '1.0.0' },
  '/v1/platform/integrations': {
    environment: 'preview',
    storage: { paymentProofsBucketBound: true },
    queues: { notificationsBound: true, integrationsBound: true },
    email: { mode: 'disabled', provider: 'zeptomail', credentialConfigured: false },
    stripeBilling: { provider: 'mock', keyMode: 'not_configured', webhookSecretConfigured: false },
    stripeConnect: { keyMode: 'test', webhookSecretConfigured: false },
    legalAcceptanceMode: 'enforced',
  },
  '/v1/platform/customer-invitations': {
    invitations: [
      {
        id: 'i1',
        email: 'nuevo@cliente.example',
        plan_code: 'comunidad',
        reference: 'Piloto Mérida',
        status: 'pending',
        expires_at: iso(2),
        created_at: iso(-5),
        delivery_status: 'sent',
      },
      {
        id: 'i2',
        email: 'otro@cliente.example',
        plan_code: 'esencial',
        reference: null,
        status: 'accepted',
        accepted_at: iso(-2),
        expires_at: iso(10),
        created_at: iso(-9),
        delivery_status: 'sent',
      },
    ],
  },
};

async function mockBackend(page) {
  await page.route('http://db.test/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/rest/v1/rpc/')) {
      const name = url.pathname.slice('/rest/v1/rpc/'.length);
      return route.fulfill({ json: rpc[name] ?? [] });
    }
    if (url.pathname === '/rest/v1/platform_admins')
      return route.fulfill({ json: [{ user_id: 'me' }] });
    if (url.pathname === '/rest/v1/plans') return route.fulfill({ json: planRows });
    if (url.pathname === '/rest/v1/platform_announcements')
      return route.fulfill({
        json: [
          {
            ...rpc.platform_list_announcements[0],
            body: 'Ya puedes consultar tus documentos de cobro con tu ejecutivo de Habitta.',
          },
        ],
      });
    if (url.pathname === '/auth/v1/health')
      return route.fulfill({ json: { name: 'GoTrue', version: 'v2' } });
    return route.fulfill({ json: [] });
  });
  await page.route('http://api.test/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({ json: workerResponses[path] ?? {} });
  });
}

// ------------------------------------------------------------------------------- checks
async function measure(page) {
  return page.evaluate(() => {
    const doc = document.documentElement;
    const overflow = doc.scrollWidth - doc.clientWidth;
    const selectors =
      '.kpi, .page-section, .surface-card, .admin-table-wrap, .bar-chart, .platform-topbar, .tab-bar, .notice, .state-block, .filter-bar';
    // With a modal open the page behind it is inert; measure the modal's own layout only.
    const scope = document.querySelector('dialog[open]') || document;
    const nodes = [...scope.querySelectorAll(selectors)].filter((node) => {
      const box = node.getBoundingClientRect();
      return (
        box.width > 0 &&
        box.height > 0 &&
        getComputedStyle(node).visibility !== 'hidden' &&
        !node.closest('[hidden]')
      );
    });
    const overlaps = [];
    for (let i = 0; i < nodes.length; i += 1) {
      for (let j = i + 1; j < nodes.length; j += 1) {
        const a = nodes[i];
        const b = nodes[j];
        if (a.contains(b) || b.contains(a)) continue;
        if (getComputedStyle(a).position === 'sticky' || getComputedStyle(b).position === 'sticky')
          continue;
        const ra = a.getBoundingClientRect();
        const rb = b.getBoundingClientRect();
        const x = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
        const y = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
        if (x > 2 && y > 2) overlaps.push(`${a.className} × ${b.className}`);
      }
    }
    // Form fields and their controls: a field must not cover its neighbour and a control
    // (typically a select with a long option) must not grow past its own field.
    const fields = [
      ...scope.querySelectorAll('.field, .admin-form label, .field-label, .dialog-fields label'),
    ].filter((node) => node.getBoundingClientRect().width > 0 && !node.closest('[hidden]'));
    for (let i = 0; i < fields.length; i += 1) {
      const ra = fields[i].getBoundingClientRect();
      for (const control of fields[i].querySelectorAll('input, select, textarea')) {
        const rc = control.getBoundingClientRect();
        if (rc.width > 0 && (rc.right > ra.right + 1 || rc.left < ra.left - 1))
          overlaps.push(`${control.tagName.toLowerCase()}[${control.name}] ⊄ field`);
      }
      for (let j = i + 1; j < fields.length; j += 1) {
        if (fields[i].contains(fields[j]) || fields[j].contains(fields[i])) continue;
        const rb = fields[j].getBoundingClientRect();
        const x = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
        const y = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
        if (x > 1 && y > 1)
          overlaps.push(`field × field (${fields[i].textContent.trim().slice(0, 20)})`);
      }
    }
    const dialogOpen = Boolean(document.querySelector('dialog[open]'));
    const clipped = [
      ...document.querySelectorAll(dialogOpen ? 'dialog[open] *' : '.platform-content *'),
    ].filter((node) => {
      const box = node.getBoundingClientRect();
      return (
        box.width > 0 &&
        box.right > doc.clientWidth + 1 &&
        !node.closest('.admin-table-wrap, .table-scroll, .tab-bar, .platform-nav, dialog')
      );
    }).length;
    // Leaked values: a rendered null/undefined/NaN or an object printed as text.
    const walker = document.createTreeWalker(
      dialogOpen ? document.querySelector('dialog[open]') : document.body,
      NodeFilter.SHOW_TEXT,
    );
    const leaked = [];
    while (walker.nextNode()) {
      const value = walker.currentNode.nodeValue.trim();
      if (
        /^(null|undefined|NaN)$|\[object Object\]|\bNaN\b|\bundefined\b/.test(value) &&
        !walker.currentNode.parentElement.closest('script,style')
      )
        leaked.push(
          `${value.slice(0, 40)} @${walker.currentNode.parentElement.tagName}.${walker.currentNode.parentElement.className} < ${walker.currentNode.parentElement.parentElement?.className}`,
        );
    }
    return { overflow, overlaps: overlaps.slice(0, 10), clipped, leaked: leaked.slice(0, 5) };
  });
}

const viewports = [
  [1280, 800],
  [1440, 900],
  [1920, 1080],
  [2560, 1440],
  [390, 844],
];
const pages = [
  ['dashboard', '/'],
  ['billing', '/billing.html'],
  ['plans', '/plans.html'],
  ['customers', '/customers.html'],
  ['customer-360', '/customers.html?organization=00000000-0000-4000-8000-000000000001&tab=billing'],
  ['onboarding', '/onboarding.html'],
  ['subscriptions', '/subscriptions.html'],
  ['commercial', '/commercial.html'],
  ['users', '/users.html'],
  ['support', '/support.html'],
  ['communications', '/communications.html'],
  ['health', '/health.html'],
  ['settings', '/settings.html'],
];
// Modals opened by clicking a visible control: [name, page, button text].
const modals = [
  ['billing-issue', '/billing.html', 'Emitir documento', 'Issue document'],
  ['billing-issue-long', '/billing.html', 'Emitir documento', 'Issue document'],
  ['billing-detail', '/billing.html', 'HB-2026-00003'],
  ['plans-edit', '/plans.html', 'Editar plan', 'Edit plan'],
  ['users-detail', '/users.html', 'owner0@'],
  ['support-detail', '/support.html', 'No puedo descargar'],
  ['communications-new', '/communications.html', 'Nuevo aviso', 'New notice'],
  [
    'settings-account',
    '/settings.html?tab=accounts',
    'Nueva cuenta de cobro',
    'New receiving account',
  ],
];

const browser = await chromium.launch();
const report = [];
const languages = (process.env.VISUAL_LANGS || 'es').split(',');
for (const language of languages) {
  for (const [width, height] of viewports) {
    const context = await browser.newContext({
      viewport: { width, height },
      deviceScaleFactor: 1,
      locale: language === 'en' ? 'en-US' : 'es-VE',
    });
    await context.addInitScript((lang) => {
      sessionStorage.setItem(
        'habitta-admin-session',
        JSON.stringify({
          access_token: 'visual',
          user: { id: 'me', email: 'superadmin@habitta.example' },
        }),
      );
      localStorage.setItem('habitta-admin-lang', lang);
    }, language);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
    await mockBackend(page);
    const shots = [
      ...pages.map(([name, path]) => [name, path, null]),
      ...(width === 1440 || width === 390
        ? modals.map(([name, path, es, en]) => [name, path, language === 'en' && en ? en : es])
        : []),
    ];
    for (const [name, path, click] of shots) {
      errors.length = 0;
      await page.goto(`${base}${path}`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(250);
      if (click) {
        const target = page.getByText(click, { exact: false }).first();
        await target.click();
        await page.waitForTimeout(300);
        // The longest customer and condominium selected: the founder's case in review.
        if (name.endsWith('-long')) {
          const dialog = page.locator('dialog[open]');
          const customer = dialog.locator('select[name=organization]');
          const longest = await customer.evaluate(
            (node) => [...node.options].sort((a, b) => b.text.length - a.text.length)[0].value,
          );
          await customer.selectOption(longest);
          const condo = dialog.locator('select[name=condominium]');
          await condo.selectOption({ index: (await condo.locator('option').count()) - 1 });
          await page.waitForTimeout(150);
        }
      }
      const metrics = await measure(page);
      const file = `${language}-${width}x${height}-${name}.png`;
      await page.screenshot({ path: join(out, file), fullPage: !click });
      report.push({
        language,
        viewport: `${width}x${height}`,
        page: name,
        file,
        ...metrics,
        errors: [...errors],
      });
    }
    await context.close();
  }
}
await browser.close();
server.close();
writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2));
const problems = report.filter(
  (row) =>
    row.overflow > 1 ||
    row.overlaps.length ||
    row.clipped ||
    row.errors.length ||
    row.leaked.length,
);
console.log(`${report.length} screenshots in ${out}`);
for (const row of problems) {
  console.log(
    `${row.viewport} ${row.page}: overflow=${row.overflow} clipped=${row.clipped} overlaps=${row.overlaps.join(' | ')} leaked=${row.leaked.join(' | ')} errors=${row.errors.join(' | ')}`,
  );
}
process.exit(problems.length ? 1 : 0);
