import { expect, test } from '@playwright/test';

/*
 * Release F rollback rehearsal (Codex NO-GO on 465128c9, point 2). Not part of this branch's own
 * suites: e2e/scripts/run-base-financial-suite.sh copies it into the base checkout, after the base
 * suite, and runs it with the BASE web app and Worker against THIS branch's schema, which is what
 * production runs if only the web app is rolled back.
 *
 * The base app knows nothing about pilots: it turns an invitation's plan and billing period into a
 * 30-day trial intent. It must not start a trial for a pilot, must not consume the invitation
 * wrongly and must leave the customer able to finish. Synthetic identities only; uses nothing but
 * @playwright/test and Node, so it runs in any base checkout.
 */

type Json = Record<string, unknown>;

const lab = () => ({
  url: (process.env.E2E_SUPABASE_URL ?? '').replace(/\/$/, ''),
  anonKey: process.env.E2E_SUPABASE_ANON_KEY ?? '',
  serviceKey: process.env.SUPABASE_SERVICE_ROLE_KEY ?? '',
  password: process.env.E2E_FIXTURE_PASSWORD ?? '',
});

const http = async (path: string, init: RequestInit & { key?: string; bearer?: string } = {}) => {
  const { url, anonKey } = lab();
  const { key = anonKey, bearer, headers, ...rest } = init;
  const response = await fetch(`${url}${path}`, {
    ...rest,
    headers: {
      apikey: key,
      Authorization: `Bearer ${bearer ?? key}`,
      'Content-Type': 'application/json',
      ...(headers as Record<string, string> | undefined),
    },
  });
  const text = await response.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: response.status, body };
};
const service = (path: string, init: RequestInit = {}) =>
  http(path, { ...init, key: lab().serviceKey });
const rpc = (bearer: string, name: string, args: Json) =>
  http(`/rest/v1/rpc/${name}`, { method: 'POST', bearer, body: JSON.stringify(args) });

const createUser = async (email: string, metadata: Json = {}) => {
  const created = await service('/auth/v1/admin/users', {
    method: 'POST',
    body: JSON.stringify({
      email,
      password: lab().password,
      email_confirm: true,
      user_metadata: { full_name: 'Habitta E2E Rollback', ...metadata },
    }),
  });
  expect(created.status, JSON.stringify(created.body)).toBe(200);
  return (created.body as { id: string }).id;
};
const signIn = async (email: string) => {
  const session = await http('/auth/v1/token?grant_type=password', {
    method: 'POST',
    body: JSON.stringify({ email, password: lab().password }),
  });
  expect(session.status, JSON.stringify(session.body)).toBe(200);
  return (session.body as { access_token: string }).access_token;
};

/** A platform admin and a pending free pilot invitation for `customerEmail`. */
const pendingPilot = async (run: string, customerEmail: string) => {
  const operatorEmail = `rf-rollback-operator-${run}@example.invalid`;
  const operatorId = await createUser(operatorEmail);
  const admin = await service('/rest/v1/platform_admins', {
    method: 'POST',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ user_id: operatorId }),
  });
  expect(admin.status, JSON.stringify(admin.body)).toBe(201);
  const operator = await signIn(operatorEmail);
  const issued = await rpc(operator, 'create_customer_invitation_v3', {
    target_email: customerEmail,
    target_plan_code: 'esencial',
    target_billing_period: 'monthly',
    target_reference: `RF-ROLLBACK-${run}`,
    target_commercial_condition: 'free_pilot',
    target_pilot_months: 3,
  });
  expect(issued.status, JSON.stringify(issued.body)).toBe(200);
  return { operator, invitation: issued.body as { id: string; token: string } };
};

const queueRow = async (operator: string, invitationId: string) => {
  const queue = await rpc(operator, 'list_customer_invitations_for_platform', {});
  expect(queue.status).toBe(200);
  return (queue.body as Json[]).find((item) => item.id === invitationId)!;
};

const acceptInBaseApp = async (
  page: import('@playwright/test').Page,
  token: string,
  rpcCalls: string[],
) => {
  page.on('request', (request) => {
    const match = /\/rest\/v1\/rpc\/([a-z0-9_]+)/.exec(request.url());
    if (match?.[1] && request.method() === 'POST') rpcCalls.push(match[1]);
  });
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto(`/app/bienvenida?invitacion=${encodeURIComponent(token)}`);
  await page.getByRole('button', { name: 'Ya tengo cuenta' }).click();
  await page
    .locator('input[type="password"][autocomplete="current-password"]')
    .fill(lab().password);
  await page.getByRole('button', { name: 'Iniciar sesión' }).click();
  await page.getByRole('button', { name: 'Aceptar y configurar' }).click();
  await page.getByLabel('Nombre de la organización').fill('Junta Rollback');
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByLabel('Nombre del condominio').fill('Residencias Rollback');
  await page.getByLabel('Dirección principal').fill('Av. Principal 3');
  await page.getByLabel('Ciudad').fill('Caracas');
  // The choices sit inside the «Tipo de propiedad» label, which names the first one: select the
  // choice by its visible title instead of its accessible name.
  await page.locator('.property-topology-choice').filter({ hasText: 'Conjunto de casas' }).click();
  await page.getByLabel('¿Cuántas casas administra el condominio?').fill('7');
  await page.getByRole('button', { name: /Revisar información/ }).click();
};

test.describe('Release F rollback: app web anterior con una invitación de piloto pendiente', () => {
  test.skip(
    !lab().url || !lab().anonKey || !lab().serviceKey || !lab().password,
    'Solo laboratorio aislado',
  );

  test('la app anterior completa el onboarding guiado sin prueba y el piloto se inicia', async ({
    page,
  }) => {
    test.setTimeout(150_000);
    expect(lab().url).toMatch(/^http:\/\/(127\.0\.0\.1|localhost):54321$/);
    const run = `${Date.now()}-${test.info().retry}`;
    const customerEmail = `rf-rollback-${run}@example.invalid`;
    await createUser(customerEmail);
    const { operator, invitation } = await pendingPilot(run, customerEmail);

    const rpcCalls: string[] = [];
    await acceptInBaseApp(page, invitation.token, rpcCalls);
    // No trial intent reached the base wizard: no trial button, no trial copy.
    await expect(page.getByRole('button', { name: /activar prueba/ })).toHaveCount(0);
    await page.getByRole('button', { name: /^Crear condominio/ }).click();
    await expect(page.getByRole('heading', { name: /base operativa real/ })).toBeVisible();
    expect(rpcCalls).not.toContain('create_self_service_trial_workspace_v1');

    const row = await queueRow(operator, invitation.id);
    expect(row).toMatchObject({ next_action_code: 'start_free_pilot' });
    const condominiumId = String(row.onboarding_condominium_id);
    const none = await service(`/rest/v1/subscriptions?condominium_id=eq.${condominiumId}`);
    expect(none.body).toEqual([]);

    const started = await rpc(operator, 'platform_start_free_pilot', {
      p_condominium_id: condominiumId,
      p_months: 3,
    });
    expect(started.status, JSON.stringify(started.body)).toBe(200);
    const subscription = await service(
      `/rest/v1/subscriptions?condominium_id=eq.${condominiumId}&select=status,auto_bill_enabled`,
    );
    expect(subscription.body).toEqual([{ status: 'active', auto_bill_enabled: false }]);
  });

  test('con una intención de prueba residual se detiene sin escribir nada y se recupera', async ({
    page,
  }) => {
    test.setTimeout(150_000);
    expect(lab().url).toMatch(/^http:\/\/(127\.0\.0\.1|localhost):54321$/);
    const run = `${Date.now()}-${test.info().retry}`;
    const customerEmail = `rf-rollback-intent-${run}@example.invalid`;
    // A trial intent left in the account (for instance by the public plans page).
    const customerId = await createUser(customerEmail, {
      habitta_plan_intent: 'esencial',
      habitta_billing_period_intent: 'monthly',
    });
    const { operator, invitation } = await pendingPilot(run, customerEmail);

    const rpcCalls: string[] = [];
    await acceptInBaseApp(page, invitation.token, rpcCalls);
    await page.getByRole('button', { name: /activar prueba/ }).click();
    await expect(
      page.getByText('Este plan requiere acompañamiento de Habitta para completar la activación.'),
    ).toBeVisible();
    expect(rpcCalls).toContain('create_self_service_trial_workspace_v1');

    // Stopped by PostgreSQL before writing anything; the invitation stays accepted and unused.
    const organizations = await service(`/rest/v1/organizations?created_by=eq.${customerId}`);
    expect(organizations.body).toEqual([]);
    const stored = await service(
      `/rest/v1/customer_invitations?id=eq.${invitation.id}&select=status,onboarding_completed_at`,
    );
    expect(stored.body).toEqual([{ status: 'accepted', onboarding_completed_at: null }]);

    // Recoverable: the guided workspace (what the current app falls back to) completes it.
    const customer = await signIn(customerEmail);
    const guided = await rpc(customer, 'create_admin_workspace_v2', {
      organization_name: 'Junta Rollback',
      organization_type: 'independent',
      condominium_name: 'Residencias Rollback',
      country_code: 'VE',
      address_line1: 'Av. Principal 3',
      city: 'Caracas',
      timezone: 'America/Caracas',
      primary_currency_code: 'USD',
      property_topology: 'house_community',
      declared_unit_count: 7,
    });
    expect(guided.status, JSON.stringify(guided.body)).toBe(200);
    const row = await queueRow(operator, invitation.id);
    expect(row).toMatchObject({ next_action_code: 'start_free_pilot' });
    const none = await service(
      `/rest/v1/subscriptions?condominium_id=eq.${String(row.onboarding_condominium_id)}`,
    );
    expect(none.body).toEqual([]);
  });
});
