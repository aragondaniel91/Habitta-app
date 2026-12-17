// @vitest-environment jsdom

/*
 * Release F, F1: the Super Admin "Altas" page invites a free pilot and starts it in one confirmed
 * step. Runs the real page scripts in jsdom against a fake Worker and PostgREST; the database rules
 * themselves are covered by supabase/tests/rf_pilot_onboarding.sql.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const read = (name: string) =>
  readFileSync(resolve(process.cwd(), '../platform-admin', name), 'utf8');

const pageBody = () => {
  const html = read('onboarding.html');
  const body = html.slice(html.indexOf('<body'), html.indexOf('</body>'));
  return body.slice(body.indexOf('>') + 1).replace(/<script[\s\S]*?<\/script>/g, '');
};

const pilotRow = {
  id: 'inv-pilot',
  email: 'administradora@condominio.test',
  plan_code: 'esencial',
  billing_period: 'monthly',
  reference: 'PILOTO-1',
  notes: null,
  status: 'accepted',
  delivery_status: 'sent',
  delivery_error_code: null,
  expires_at: '2026-12-31T00:00:00Z',
  accepted_at: '2026-12-17T00:00:00Z',
  created_at: '2026-12-16T00:00:00Z',
  last_delivery_at: '2026-12-16T00:00:00Z',
  onboarding_organization_id: 'org-1',
  onboarding_condominium_id: 'condo-1',
  onboarding_completed_at: '2026-12-17T00:00:00Z',
  operational_state: 'completed',
  blocker_code: 'pending_platform_activation',
  next_action_code: 'start_free_pilot',
  guided_activation_pending: true,
  commercial_condition: 'free_pilot',
  pilot_months: 6,
  subscription_status: null,
};

let posted: Record<string, unknown> | null;
let rpcBody: Record<string, unknown> | null;
let rpcFails: string | null;

beforeEach(() => {
  posted = null;
  rpcBody = null;
  rpcFails = null;
  sessionStorage.setItem(
    'habitta-admin-session',
    JSON.stringify({ access_token: 'token', user: { id: 'me' } }),
  );
  (window as unknown as { HABITTA_ADMIN_CONFIG: unknown }).HABITTA_ADMIN_CONFIG = {
    supabaseUrl: 'https://db.test',
    supabaseAnonKey: 'anon',
    apiBaseUrl: 'https://api.test',
  };
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const target = String(url);
      if (target.includes('/rest/v1/platform_admins'))
        return new Response(JSON.stringify([{ user_id: 'me' }]));
      if (target.includes('/rest/v1/plans'))
        return new Response(
          JSON.stringify([
            {
              code: 'esencial',
              name: 'Esencial',
              catalog_monthly_usd: 29,
              catalog_annual_usd: 290,
            },
            {
              code: 'comunidad',
              name: 'Comunidad',
              catalog_monthly_usd: 59,
              catalog_annual_usd: 590,
            },
          ]),
        );
      if (target.endsWith('/rpc/platform_start_free_pilot')) {
        rpcBody = JSON.parse(String(init?.body));
        if (rpcFails) return new Response(JSON.stringify({ message: rpcFails }), { status: 400 });
        return new Response(
          JSON.stringify({
            status: 'active',
            auto_bill_enabled: false,
            pilot_ends_on: '2027-06-17',
          }),
        );
      }
      if (
        target === 'https://api.test/v1/platform/customer-invitations' &&
        init?.method === 'POST'
      ) {
        posted = JSON.parse(String(init.body));
        return new Response(JSON.stringify({ delivered: true }));
      }
      if (target === 'https://api.test/v1/platform/customer-invitations')
        return new Response(JSON.stringify({ invitations: [pilotRow] }));
      return new Response('[]');
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
  sessionStorage.clear();
});

const loadPage = async () => {
  document.body.innerHTML = pageBody();
  new Function(read('admin-core.js'))();
  new Function(read('onboarding.js'))();
  await new Promise((done) => setTimeout(done, 30));
};
const $ = <T extends Element>(selector: string) => document.querySelector(selector) as T;
const settle = () => new Promise((done) => setTimeout(done, 20));

describe('Release F: free pilot from Super Admin', () => {
  it('invites a free pilot: months shown, billing forced to monthly, condition sent to the Worker', async () => {
    await loadPage();
    $<HTMLButtonElement>('#new-customer-button').click();
    const condition = $<HTMLSelectElement>('#new-customer-condition');
    const period = $<HTMLSelectElement>('#new-customer-period');
    period.value = 'annual';
    expect($<HTMLElement>('#new-customer-pilot-field').hidden).toBe(true);

    condition.value = 'free_pilot';
    condition.dispatchEvent(new Event('change'));
    expect($<HTMLElement>('#new-customer-pilot-field').hidden).toBe(false);
    expect(period.value).toBe('monthly');
    expect(period.disabled).toBe(true);
    expect($('#new-customer-plan-summary').textContent).toContain('piloto gratuito de 6 meses');
    expect($('#new-customer-plan-summary').textContent).toContain('Sin prueba ni cobro automático');

    $<HTMLSelectElement>('#new-customer-pilot-months').value = '4';
    $<HTMLInputElement>('#new-customer-email').value = 'administradora@condominio.test';
    $<HTMLFormElement>('#new-customer-form').dispatchEvent(new Event('submit'));
    await settle();
    expect(posted).toMatchObject({
      email: 'administradora@condominio.test',
      planCode: 'esencial',
      billingPeriod: 'monthly',
      commercialCondition: 'free_pilot',
      pilotMonths: 4,
    });
  });

  it('a standard invitation sends no pilot fields', async () => {
    await loadPage();
    $<HTMLButtonElement>('#new-customer-button').click();
    $<HTMLInputElement>('#new-customer-email').value = 'otra@condominio.test';
    $<HTMLFormElement>('#new-customer-form').dispatchEvent(new Event('submit'));
    await settle();
    expect(posted).not.toHaveProperty('commercialCondition');
    expect(posted).not.toHaveProperty('pilotMonths');
  });

  it('shows the pilot in the queue and starts it only after a confirmation that states its effect', async () => {
    await loadPage();
    const row = $<HTMLTableSectionElement>('#onboarding-body');
    expect(row.textContent).toContain('Piloto gratuito · 6 meses');
    expect(row.textContent).toContain('Iniciar piloto gratuito');
    const start = [...row.querySelectorAll('button')].find(
      (b) => b.textContent === 'Iniciar piloto',
    );
    expect(start).toBeTruthy();
    start!.click();

    expect($('#pilot-dialog').hasAttribute('open')).toBe(true);
    expect(rpcBody).toBeNull();
    const effects = $('#pilot-effects').textContent ?? '';
    expect(effects).toContain('sin cobro automático');
    expect(effects).toContain('6 meses gratis');
    expect(effects).toContain('No crea pagos, deudas ni movimientos del condominio');

    $<HTMLFormElement>('#pilot-form').dispatchEvent(new Event('submit'));
    await settle();
    expect(rpcBody).toEqual({
      p_condominium_id: 'condo-1',
      p_months: 6,
      p_note: 'Piloto gratuito acordado.',
    });
    expect($('#pilot-dialog').hasAttribute('open')).toBe(false);
  });

  it('explains a rejected activation in plain language and keeps the dialog open', async () => {
    await loadPage();
    rpcFails =
      'conflicting key value violates exclusion constraint "subscription_adjustments_no_overlap"';
    const start = [...document.querySelectorAll('#onboarding-body button')].find(
      (b) => b.textContent === 'Iniciar piloto',
    ) as HTMLButtonElement;
    start.click();
    $<HTMLFormElement>('#pilot-form').dispatchEvent(new Event('submit'));
    await settle();
    expect($('#pilot-status').textContent).toBe(
      'Esta suscripción ya tiene un regalo o una oferta vigente en esas fechas.',
    );
    expect($('#pilot-dialog').hasAttribute('open')).toBe(true);
  });
});
