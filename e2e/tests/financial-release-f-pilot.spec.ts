import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

/*
 * Release F — free pilot, end to end on the real local stack (Codex NO-GO on 465128c9).
 *
 * Synthetic identities only, created for each attempt on the isolated Financial E2E stack: a
 * Habitta operator (platform admin) and an invited customer. The customer accepts the invitation
 * and completes the onboarding in the real web app; the operator then starts, extends and converts
 * the pilot through the same RPCs the Super Admin console calls, and PostgreSQL is asked at every
 * step whether it would bill. Nothing here mocks the database.
 */

type Json = Record<string, unknown>;

const lab = () => {
  const url = (process.env.E2E_SUPABASE_URL ?? '').replace(/\/$/, '');
  const anonKey = process.env.E2E_SUPABASE_ANON_KEY ?? '';
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
  const password = process.env.E2E_FIXTURE_PASSWORD ?? '';
  return { url, anonKey, serviceKey, password };
};

const configured = () => {
  const { url, anonKey, serviceKey, password } = lab();
  return Boolean(url && anonKey && serviceKey && password);
};

const evidence = async (page: Page, name: string) => {
  const dir = process.env.E2E_VISUAL_EVIDENCE_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `release-f-pilot-${name}.png`), fullPage: true });
};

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

const createUser = async (email: string) => {
  const created = await service('/auth/v1/admin/users', {
    method: 'POST',
    body: JSON.stringify({
      email,
      password: lab().password,
      email_confirm: true,
      user_metadata: { full_name: 'Habitta E2E Release F' },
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

const rpc = (bearer: string, name: string, args: Json) =>
  http(`/rest/v1/rpc/${name}`, { method: 'POST', bearer, body: JSON.stringify(args) });

const message = (body: unknown) => String((body as { message?: string } | null)?.message ?? '');

// date + interval 'N months' as PostgreSQL computes it: the day is kept, or clamped to the last day
// of the target month (2027-01-31 + 1 month = 2027-02-28).
const addMonths = (iso: string, months: number) => {
  const [year, month, day] = iso.split('-').map(Number) as [number, number, number];
  const target = new Date(Date.UTC(year, month - 1 + months, 1));
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target.toISOString().slice(0, 10);
};
const firstOfNextMonth = (iso: string) => {
  const date = new Date(`${iso}T00:00:00Z`);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1))
    .toISOString()
    .slice(0, 10);
};
const dayBefore = (iso: string) =>
  new Date(new Date(`${iso}T00:00:00Z`).getTime() - 86_400_000).toISOString().slice(0, 10);

test.describe('Release F: piloto gratuito de punta a punta', () => {
  test.skip(!configured(), 'Solo laboratorio aislado');

  test('invitación, onboarding real, inicio idempotente, sin cobro, extensión y conversión explícita', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    // The service-role key is only ever sent to the local stack.
    expect(lab().url).toMatch(/^http:\/\/(127\.0\.0\.1|localhost):54321$/);
    expect(lab().password.length).toBeGreaterThanOrEqual(12);

    const run = `${Date.now()}-${test.info().retry}`;
    const operatorEmail = `rf-operator-${run}@example.invalid`;
    const customerEmail = `rf-pilot-${run}@example.invalid`;
    const operatorId = await createUser(operatorEmail);
    const customerId = await createUser(customerEmail);
    const admin = await service('/rest/v1/platform_admins', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ user_id: operatorId }),
    });
    expect(admin.status, JSON.stringify(admin.body)).toBe(201);
    const operator = await signIn(operatorEmail);

    // 1. Super Admin issues a free pilot invitation (6 months, Esencial).
    const issued = await rpc(operator, 'create_customer_invitation_v3', {
      target_email: customerEmail,
      target_plan_code: 'esencial',
      target_billing_period: 'monthly',
      target_reference: `RF-E2E-${run}`,
      target_commercial_condition: 'free_pilot',
      target_pilot_months: 6,
    });
    expect(issued.status, JSON.stringify(issued.body)).toBe(200);
    const invitation = issued.body as { id: string; token: string };
    expect(invitation.token).toBeTruthy();

    // 2. The customer opens the link, signs in, accepts and completes the onboarding.
    const rpcCalls: string[] = [];
    page.on('request', (request) => {
      const match = /\/rest\/v1\/rpc\/([a-z0-9_]+)/.exec(request.url());
      if (match?.[1] && request.method() === 'POST') rpcCalls.push(match[1]);
    });
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto(`/app/bienvenida?invitacion=${encodeURIComponent(invitation.token)}`);
    await expect(page.getByText('Piloto gratuito', { exact: false }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Ya tengo cuenta' }).click();
    await page
      .locator('input[type="password"][autocomplete="current-password"]')
      .fill(lab().password);
    await page.getByRole('button', { name: 'Iniciar sesión' }).click();
    await page.getByRole('button', { name: 'Aceptar y configurar' }).click();

    await expect(
      page.getByText('No se realizará ningún cargo ni se activarán cobros automáticos', {
        exact: false,
      }),
    ).toBeVisible();
    await page.getByLabel('Nombre de la organización').fill(`Junta Piloto ${run}`);
    await page.getByRole('button', { name: 'Continuar' }).click();
    await page.getByLabel('Nombre del condominio').fill(`Residencias Piloto ${run}`);
    await page.getByLabel('Dirección principal').fill('Av. Principal 1');
    await page.getByLabel('Ciudad').fill('Caracas');
    // The choices sit inside the «Tipo de propiedad» label, which names the first one: select the
    // choice by its visible title instead of its accessible name.
    await page
      .locator('.property-topology-choice')
      .filter({ hasText: 'Conjunto de casas' })
      .click();
    await page.getByLabel('¿Cuántas casas administra el condominio?').fill('12');
    await page.getByRole('button', { name: /Revisar información/ }).click();
    await expect(page.getByRole('button', { name: /activar prueba/ })).toHaveCount(0);
    await evidence(page, 'review');
    await page.getByRole('button', { name: /^Crear condominio/ }).click();
    await expect(
      page.getByRole('heading', { name: 'Tu condominio está listo para el piloto.' }),
    ).toBeVisible();
    await evidence(page, 'complete');
    expect(rpcCalls).not.toContain('create_self_service_trial_workspace_v1');

    // 3. PostgreSQL: guided onboarding, no subscription, no trial; the queue asks to start it.
    const queue = await rpc(operator, 'list_customer_invitations_for_platform', {});
    expect(queue.status).toBe(200);
    const row = (queue.body as Json[]).find((item) => item.id === invitation.id)!;
    expect(row).toMatchObject({
      commercial_condition: 'free_pilot',
      pilot_months: 6,
      next_action_code: 'start_free_pilot',
    });
    const condominiumId = String(row.onboarding_condominium_id);
    const organizationId = String(row.onboarding_organization_id);
    const before = await service(`/rest/v1/subscriptions?condominium_id=eq.${condominiumId}`);
    expect(before.body).toEqual([]);

    // 4. Start: the authorized duration only; a repeated request returns the same pilot.
    const wrong = await rpc(operator, 'platform_start_free_pilot', {
      p_condominium_id: condominiumId,
      p_months: 3,
    });
    expect(message(wrong.body)).toContain('pilot months do not match the invitation');
    const [first, second] = await Promise.all([
      rpc(operator, 'platform_start_free_pilot', {
        p_condominium_id: condominiumId,
        p_months: 6,
        p_note: 'E2E',
      }),
      rpc(operator, 'platform_start_free_pilot', {
        p_condominium_id: condominiumId,
        p_months: 6,
        p_note: 'E2E',
      }),
    ]);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    const started = [first.body as Json, second.body as Json] as const;
    expect(started.map((body) => body.already_started).sort()).toEqual([false, true]);
    const endsOn = String(started[0].pilot_ends_on);
    expect(started[1].pilot_ends_on).toBe(endsOn);
    const subscription = await service(
      `/rest/v1/subscriptions?condominium_id=eq.${condominiumId}&select=status,commercial_status,auto_bill_enabled`,
    );
    expect(subscription.body).toEqual([
      { status: 'active', commercial_status: 'confirmed', auto_bill_enabled: false },
    ]);
    const pilots = await service(
      `/rest/v1/subscription_pilots?condominium_id=eq.${condominiumId}&select=status,initial_months`,
    );
    expect(pilots.body).toEqual([{ status: 'active', initial_months: 6 }]);

    // 5. No billing while the pilot applies: current, future and past-the-end months, individual
    //    and organization-level invoices.
    const outcome = async (month: string) => {
      const result = await rpc(operator, 'platform_generate_subscription_invoices', {
        p_period_month: month,
        p_dry_run: true,
      });
      expect(result.status, JSON.stringify(result.body)).toBe(200);
      return (result.body as Json[]).find((item) => item.condominium_id === condominiumId)?.outcome;
    };
    const today = new Date().toISOString().slice(0, 10);
    const invoice = (start: string, condominium: string | null = condominiumId) =>
      rpc(operator, 'platform_issue_saas_invoice', {
        p_organization: organizationId,
        p_condominium: condominium,
        p_description: 'Cuota E2E',
        p_period_start: start,
        p_period_end: addMonths(start, 1),
        p_currency: 'USD',
        p_amount: 29,
      });
    for (const month of [addMonths(today, 1), addMonths(today, 5), addMonths(today, 8)]) {
      expect(await outcome(month), month).toBe('skipped_free_pilot');
    }
    const current = await invoice(today);
    expect(message(current.body)).toContain('free pilot');
    const blocked = await invoice(addMonths(today, 8));
    expect(blocked.status).toBe(400);
    expect(message(blocked.body)).toContain('free pilot');
    const organizationLevel = await invoice(today, null);
    expect(message(organizationLevel.body)).toContain('invoiced per condominium');

    // 6. Isolation: the customer cannot read the pilot or decide on it.
    const customer = await signIn(customerEmail);
    const read = await http(`/rest/v1/subscription_pilots?condominium_id=eq.${condominiumId}`, {
      bearer: customer,
    });
    expect(read.status).not.toBe(200);
    const selfExtend = await rpc(customer, 'platform_extend_free_pilot', {
      p_condominium_id: condominiumId,
      p_expected_ends_on: endsOn,
      p_months: 6,
      p_note: 'Intento del cliente',
    });
    expect(message(selfExtend.body)).toContain('platform administrator required');

    // 7. Extend, refusing a decision built on a stale view.
    const stale = await rpc(operator, 'platform_extend_free_pilot', {
      p_condominium_id: condominiumId,
      p_expected_ends_on: dayBefore(endsOn),
      p_months: 2,
      p_note: 'Vista desactualizada',
    });
    // A deterministic refusal (PT409 → HTTP 409), answered at once: a 40001 here would be retried
    // by PostgREST until the gateway timed out.
    expect(stale.status, JSON.stringify(stale.body)).toBe(409);
    expect(message(stale.body)).toContain('changed since it was read');
    const extended = await rpc(operator, 'platform_extend_free_pilot', {
      p_condominium_id: condominiumId,
      p_expected_ends_on: endsOn,
      p_months: 2,
      p_note: 'La administradora pidió dos meses más',
    });
    expect(extended.status, JSON.stringify(extended.body)).toBe(200);
    const newEnd = String((extended.body as Json).pilot_ends_on);
    expect(newEnd).toBe(addMonths(endsOn, 2));

    // 8. Explicit conversion from an effective date, with the customer's acceptance; no
    //    retroactive billing and nothing inside the free months.
    const inside = await rpc(operator, 'platform_convert_free_pilot', {
      p_condominium_id: condominiumId,
      p_expected_ends_on: newEnd,
      p_effective_on: dayBefore(newEnd),
      p_commercial_acceptance_at: new Date(Date.now() - 3_600_000).toISOString(),
      p_acceptance_reference: 'Correo de aceptación E2E',
      p_decision_note: 'Pasa al plan Esencial',
    });
    expect(message(inside.body)).toContain('inside the free pilot months');
    const effective = firstOfNextMonth(newEnd);
    const converted = await rpc(operator, 'platform_convert_free_pilot', {
      p_condominium_id: condominiumId,
      p_expected_ends_on: newEnd,
      p_effective_on: effective,
      p_commercial_acceptance_at: new Date(Date.now() - 3_600_000).toISOString(),
      p_acceptance_reference: 'Correo de aceptación E2E',
      p_decision_note: 'Pasa al plan Esencial',
    });
    expect(converted.status, JSON.stringify(converted.body)).toBe(200);
    expect(converted.body).toMatchObject({ pilot_status: 'converted', billable_from: effective });

    expect(await outcome(addMonths(today, 1))).toBe('skipped_free_pilot');
    expect(await outcome(newEnd)).toBe('skipped_free_pilot');
    expect(await outcome(effective)).toBe('would_issue');
    const early = await invoice(dayBefore(effective));
    expect(message(early.body)).toContain('free pilot');
    const firstPaid = await invoice(effective);
    expect(firstPaid.status, JSON.stringify(firstPaid.body)).toBe(200);

    // Organization-level invoices (no condominium) follow the same rule, with nothing written when
    // refused; a mixed organization still invoices its eligible condominium.
    const organizationInvoices = async () =>
      (
        (await service(`/rest/v1/saas_invoices?organization_id=eq.${organizationId}&select=id`))
          .body as unknown[]
      ).length;
    const beforeRefusal = await organizationInvoices();
    const organizationEarly = await invoice(dayBefore(effective), null);
    expect(organizationEarly.status, JSON.stringify(organizationEarly.body)).toBe(400);
    expect(message(organizationEarly.body)).toContain('invoiced per condominium');
    expect(await organizationInvoices()).toBe(beforeRefusal);

    const mixed = await service('/rest/v1/condominiums', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        organization_id: organizationId,
        name: `Comercial Mixto ${run}`,
        created_by: customerId,
      }),
    });
    expect(mixed.status, JSON.stringify(mixed.body)).toBe(201);
    const mixedCondominiumId = String((mixed.body as { id: string }[])[0]?.id);
    const mixedSubscription = await service('/rest/v1/subscriptions', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        condominium_id: mixedCondominiumId,
        status: 'active',
        commercial_status: 'confirmed',
      }),
    });
    expect(mixedSubscription.status, JSON.stringify(mixedSubscription.body)).toBe(201);
    const mixedInvoice = await invoice(today, mixedCondominiumId);
    expect(mixedInvoice.status, JSON.stringify(mixedInvoice.body)).toBe(200);
    const organizationFromEffective = await invoice(effective, null);
    expect(organizationFromEffective.status, JSON.stringify(organizationFromEffective.body)).toBe(
      200,
    );
    expect(await organizationInvoices()).toBe(beforeRefusal + 2);
    const after = await service(
      `/rest/v1/subscriptions?condominium_id=eq.${condominiumId}&select=status,auto_bill_enabled`,
    );
    expect(after.body).toEqual([{ status: 'active', auto_bill_enabled: false }]);

    // 9. Audit: start, extension and conversion, once each.
    const audit = await service(
      `/rest/v1/platform_admin_audit_events?target_id=eq.${condominiumId}&action=like.subscriptions.free_pilot_*&select=action`,
    );
    expect((audit.body as { action: string }[]).map((item) => item.action).sort()).toEqual([
      'subscriptions.free_pilot_converted',
      'subscriptions.free_pilot_extended',
      'subscriptions.free_pilot_started',
    ]);
  });

  test('una suscripción ordinaria conserva su prueba y no queda afectada por el piloto', async () => {
    expect(lab().url).toMatch(/^http:\/\/(127\.0\.0\.1|localhost):54321$/);
    const run = `${Date.now()}-${test.info().retry}`;
    const email = `rf-ordinary-${run}@example.invalid`;
    await createUser(email);
    const owner = await signIn(email);
    const created = await rpc(owner, 'create_self_service_trial_workspace_v1', {
      p_organization_name: `Junta Ordinaria ${run}`,
      p_organization_type: 'independent',
      p_condominium_name: `Residencias Ordinarias ${run}`,
      p_country_code: 'VE',
      p_address_line1: 'Av. Principal 2',
      p_city: 'Caracas',
      p_timezone: 'America/Caracas',
      p_primary_currency_code: 'USD',
      p_property_topology: 'house_community',
      p_plan_code: 'esencial',
      p_billing_period: 'monthly',
      p_idempotency_key: crypto.randomUUID(),
      p_declared_unit_count: 10,
    });
    expect(created.status, JSON.stringify(created.body)).toBe(200);
    const condominiumId = String(
      (created.body as { condominium?: { id?: string } }).condominium?.id ?? '',
    );
    expect(condominiumId).not.toBe('');
    const subscription = await service(
      `/rest/v1/subscriptions?condominium_id=eq.${condominiumId}&select=status`,
    );
    expect(subscription.body).toEqual([{ status: 'trialing' }]);
    const pilots = await service(`/rest/v1/subscription_pilots?condominium_id=eq.${condominiumId}`);
    expect(pilots.body).toEqual([]);
  });
});
