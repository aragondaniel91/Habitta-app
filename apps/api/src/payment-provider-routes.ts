/*
 * Condominium payment providers (CR-P F2/F3). Authorization always happens in Postgres with the
 * caller's own JWT first; the service role is used only afterwards, with values that come from
 * Stripe's responses, never from the browser.
 */
import { Hono } from 'hono';
import type { Context } from 'hono';
import { z } from 'zod';
import {
  StripeConnectRequestError,
  StripeConnectUnavailableError,
  createStripeConnectAdapter,
  providerEnvironmentFor,
  type ConnectBindings,
  type NormalizedAccount,
} from './stripe-connect-adapter';

type Variables = { token: string; userId: string };
type AppEnvironment = { Bindings: ConnectBindings; Variables: Variables };
type ProviderContext = Context<AppEnvironment>;

const uuid = z.string().uuid();

const userRpc = (c: ProviderContext, name: string, body: unknown) =>
  fetch(`${c.env.SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: {
      apikey: c.env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${c.get('token')}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

export const serviceRpc = async <T>(
  env: ConnectBindings,
  name: string,
  body: unknown,
): Promise<T> => {
  const response = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message = (payload as { message?: string } | null)?.message ?? `rpc_${name}_failed`;
    throw new Error(message);
  }
  return payload as T;
};

// Database refusals, explained in plain Spanish for the person in front of the screen.
const PUBLIC_MESSAGES: [RegExp, string][] = [
  [
    /resident surcharge requires confirming/,
    'Para cobrar la comisión al residente debes confirmar que está permitido y explicar en qué te basas.',
  ],
  [/configure the processing fee policy/, 'Primero guarda quién paga la comisión para esa moneda.'],
  [/currency not supported/, 'La cuenta Stripe del condominio no admite esa moneda.'],
  [
    /not ready to accept payments/,
    'La cuenta Stripe del condominio todavía no está lista para cobrar.',
  ],
  [
    /already has an active connection/,
    'El condominio ya tiene una cuenta conectada. Usa «Sustituir cuenta» si quieres cambiarla.',
  ],
  [
    /live payments with this provider are not enabled/,
    'Los pagos reales con tarjeta todavía no están habilitados en Habitta.',
  ],
  [/only a draft payment/, 'Solo se puede pagar con tarjeta un pago que aún no se ha enviado.'],
  [
    /payment method is not available/,
    'El pago con tarjeta no está disponible para este condominio.',
  ],
  [/permission denied/, 'No tienes permiso para realizar esta acción.'],
];

const relay = async (c: ProviderContext, response: Response) => {
  const payload = await response.json().catch(() => null);
  if (response.ok) return c.json(payload as object);
  const message = (payload as { message?: string } | null)?.message ?? 'Request failed';
  const publicMessage = PUBLIC_MESSAGES.find(([pattern]) => pattern.test(message))?.[1];
  const status =
    response.status === 401 || response.status === 403 ? 403 : response.status >= 500 ? 502 : 400;
  return c.json({ error: message, ...(publicMessage ? { publicMessage } : {}) }, status);
};

const appUrl = (c: ProviderContext, path: string) =>
  new URL(path, c.env.APP_BASE_URL || 'https://app.mihabitta.com').toString();

/**
 * Where Stripe sends the administrator back after onboarding. It stays on `tab=facturacion`, the
 * tab every Web App version understands: before Release E that tab holds the card provider panel,
 * and from Release E on `providerReturn` / `providerRefresh` route it to Métodos de cobro. Writing
 * the new `tab=cobros` here would strand a Web App rolled back on its own on the default section.
 */
export const stripeOnboardingSettingsPath = (kind: 'return' | 'refresh', condominiumId: string) =>
  `/app/settings?tab=facturacion&${kind === 'return' ? 'providerReturn' : 'providerRefresh'}=1&condominium=${encodeURIComponent(condominiumId)}`;

export const syncAccount = (
  env: ConnectBindings,
  environment: string,
  account: NormalizedAccount,
) =>
  serviceRpc(env, 'service_sync_provider_account', {
    p_provider: 'stripe_connect',
    p_environment: environment,
    p_account_reference: account.id,
    p_livemode: account.livemode,
    p_country: account.country,
    p_default_currency: account.defaultCurrency,
    p_supported_currencies: account.supportedCurrencies,
    p_charges_enabled: account.chargesEnabled,
    p_payouts_enabled: account.payoutsEnabled,
    p_details_submitted: account.detailsSubmitted,
    p_capabilities: account.capabilities,
    p_requirements_due: account.requirementsDue,
    p_disabled_reason: account.disabledReason,
  });

const providerError = (c: ProviderContext, error: unknown) => {
  if (error instanceof StripeConnectUnavailableError) {
    return c.json({ error: 'stripe_connect_unavailable', detail: error.message }, 503);
  }
  if (error instanceof StripeConnectRequestError) {
    return c.json({ error: 'stripe_request_failed', detail: error.message, code: error.code }, 502);
  }
  return c.json({ error: 'provider_operation_failed' }, 500);
};

export const paymentProviderRoutes = new Hono<AppEnvironment>();

paymentProviderRoutes.get('/:id/payment-providers', async (c) => {
  const condominiumId = uuid.parse(c.req.param('id'));
  const [connections, alerts] = await Promise.all([
    userRpc(c, 'list_condominium_payment_providers', { p_condominium: condominiumId }),
    userRpc(c, 'list_payment_provider_alerts', { p_condominium: condominiumId }),
  ]);
  if (!connections.ok) return relay(c, connections);
  return c.json({
    environment: providerEnvironmentFor(c.env),
    connectConfigured: Boolean(c.env.STRIPE_CONNECT_SECRET_KEY),
    connections: await connections.json(),
    alerts: alerts.ok ? await alerts.json() : [],
  });
});

/*
 * Start or resume onboarding of the condominium's own Stripe account. The environment is the
 * Worker's, never a browser choice: a QA Worker only creates test accounts.
 */
paymentProviderRoutes.post('/:id/payment-providers/stripe/onboarding', async (c) => {
  const condominiumId = uuid.parse(c.req.param('id'));
  const body = z
    .object({ replace: z.boolean().optional() })
    .parse(await c.req.json().catch(() => ({})));
  const environment = providerEnvironmentFor(c.env);
  const begin = await userRpc(c, 'begin_provider_connection', {
    p_condominium: condominiumId,
    p_provider: 'stripe_connect',
    p_environment: environment,
    p_replace: body.replace ?? false,
  });
  if (!begin.ok) return relay(c, begin);
  const connection = (await begin.json()) as {
    id: string;
    provider_account_reference: string | null;
  };
  try {
    const stripe = createStripeConnectAdapter(c.env);
    let accountId = connection.provider_account_reference;
    if (!accountId) {
      const account = await stripe.createAccount({ connectionId: connection.id });
      await serviceRpc(c.env, 'service_attach_provider_account', {
        p_connection: connection.id,
        p_account_reference: account.id,
      });
      accountId = account.id;
    }
    const link = await stripe.createAccountLink({
      accountId,
      refreshUrl: appUrl(c, stripeOnboardingSettingsPath('refresh', condominiumId)),
      returnUrl: appUrl(c, stripeOnboardingSettingsPath('return', condominiumId)),
    });
    return c.json({
      connectionId: connection.id,
      onboardingUrl: link.url,
      expiresAt: link.expiresAt,
    });
  } catch (error) {
    return providerError(c, error);
  }
});

/* Re-reads the account from Stripe and re-evaluates eligibility in the database. */
paymentProviderRoutes.post('/:id/payment-providers/:connectionId/sync', async (c) => {
  const condominiumId = uuid.parse(c.req.param('id'));
  const connectionId = uuid.parse(c.req.param('connectionId'));
  const list = await userRpc(c, 'list_condominium_payment_providers', {
    p_condominium: condominiumId,
  });
  if (!list.ok) return relay(c, list);
  const rows = (await list.json()) as { connection_id: string; environment: string }[];
  const target = rows.find((row) => row.connection_id === connectionId);
  if (!target) return c.json({ error: 'connection_not_found' }, 404);
  if (target.environment !== providerEnvironmentFor(c.env)) {
    return c.json({ error: 'environment_mismatch' }, 409);
  }
  // The full account id never reaches the browser; read it with the service role by connection id.
  const accounts = await serviceRpc<{ provider_account_reference: string | null }[]>(
    c.env,
    'service_get_provider_account_reference',
    { p_connection: connectionId, p_condominium: condominiumId },
  ).catch(() => []);
  const accountId = accounts[0]?.provider_account_reference;
  if (!accountId) return c.json({ error: 'onboarding_not_started' }, 409);
  try {
    const account = await createStripeConnectAdapter(c.env).retrieveAccount(accountId);
    const synced = await syncAccount(c.env, target.environment, account);
    return c.json(synced as object);
  } catch (error) {
    return providerError(c, error);
  }
});

paymentProviderRoutes.post('/:id/payment-providers/:connectionId/disable', async (c) => {
  uuid.parse(c.req.param('id'));
  const connectionId = uuid.parse(c.req.param('connectionId'));
  return relay(c, await userRpc(c, 'disable_provider_connection', { p_connection: connectionId }));
});

const feePolicySchema = z.object({
  currency: z.string().regex(/^[A-Z]{3}$/),
  mode: z.enum(['condominium_absorbs', 'resident_pays', 'shared']),
  residentSharePercent: z.number().min(0).max(100).optional(),
  providerPercentBps: z.number().int().min(0).max(2000),
  providerFixedAmount: z.number().min(0),
  confirmSurchargeEligibility: z.boolean().optional(),
  eligibilityBasis: z.string().trim().max(1000).optional(),
});

paymentProviderRoutes.put('/:id/payment-providers/:connectionId/fee-policy', async (c) => {
  uuid.parse(c.req.param('id'));
  const connectionId = uuid.parse(c.req.param('connectionId'));
  const input = feePolicySchema.parse(await c.req.json());
  return relay(
    c,
    await userRpc(c, 'save_processing_fee_policy', {
      p_connection: connectionId,
      p_currency: input.currency,
      p_mode: input.mode,
      p_resident_share_percent: input.residentSharePercent ?? null,
      p_provider_percent_bps: input.providerPercentBps,
      p_provider_fixed_amount: input.providerFixedAmount,
      p_confirm_surcharge_eligibility: input.confirmSurchargeEligibility ?? false,
      p_eligibility_basis: input.eligibilityBasis ?? null,
    }),
  );
});

paymentProviderRoutes.post('/:id/payment-providers/:connectionId/payment-methods', async (c) => {
  uuid.parse(c.req.param('id'));
  const connectionId = uuid.parse(c.req.param('connectionId'));
  const input = z
    .object({
      currency: z.string().regex(/^[A-Z]{3}$/),
      displayName: z.string().trim().min(3).max(80),
    })
    .parse(await c.req.json());
  return relay(
    c,
    await userRpc(c, 'activate_provider_payment_method', {
      p_connection: connectionId,
      p_currency: input.currency,
      p_display_name: input.displayName,
    }),
  );
});

paymentProviderRoutes.get('/:id/payment-providers/charges', async (c) => {
  const condominiumId = uuid.parse(c.req.param('id'));
  return relay(
    c,
    await userRpc(c, 'list_provider_charges', { p_condominium: condominiumId, p_limit: 200 }),
  );
});

paymentProviderRoutes.post('/:id/payment-providers/alerts/:alertId/acknowledge', async (c) => {
  uuid.parse(c.req.param('id'));
  const alertId = uuid.parse(c.req.param('alertId'));
  return relay(c, await userRpc(c, 'acknowledge_payment_provider_alert', { p_alert: alertId }));
});

paymentProviderRoutes.get('/:id/payments/:paymentId/provider-preview', async (c) => {
  uuid.parse(c.req.param('id'));
  const paymentId = uuid.parse(c.req.param('paymentId'));
  const response = await userRpc(c, 'preview_provider_charge', { p_payment: paymentId });
  if (!response.ok) return relay(c, response);
  const rows = (await response.json()) as unknown[];
  return c.json(rows[0] ?? null);
});

/*
 * The resident pays a draft with the card method. The database computes principal, surcharge and
 * total; the Worker only forwards those amounts to Stripe on the condominium's account.
 */
paymentProviderRoutes.post('/:id/payments/:paymentId/provider-checkout', async (c) => {
  const condominiumId = uuid.parse(c.req.param('id'));
  const paymentId = uuid.parse(c.req.param('paymentId'));
  const input = z
    .object({ idempotencyKey: z.string().trim().min(8).max(120) })
    .parse(await c.req.json());
  const prepare = await userRpc(c, 'prepare_provider_charge', {
    p_payment: paymentId,
    p_idempotency_key: input.idempotencyKey,
  });
  if (!prepare.ok) return relay(c, prepare);
  const charge = (await prepare.json()) as {
    id: string;
    condominium_id: string;
    connection_id: string;
    environment: string;
    currency: string;
    principal_amount: number | string;
    surcharge_amount: number | string;
    gross_amount: number | string;
    status: string;
  };
  if (charge.condominium_id !== condominiumId) return c.json({ error: 'payment_not_found' }, 404);
  if (charge.environment !== providerEnvironmentFor(c.env)) {
    return c.json({ error: 'environment_mismatch' }, 409);
  }
  if (!['initiated', 'processing'].includes(charge.status)) {
    return c.json({ error: 'charge_not_payable', status: charge.status }, 409);
  }
  const accounts = await serviceRpc<{ provider_account_reference: string | null }[]>(
    c.env,
    'service_get_provider_account_reference',
    { p_connection: charge.connection_id, p_condominium: condominiumId },
  ).catch(() => []);
  const accountId = accounts[0]?.provider_account_reference;
  if (!accountId) return c.json({ error: 'account_not_ready' }, 409);
  try {
    const stripe = createStripeConnectAdapter(c.env);
    const session = await stripe.createCheckoutSession({
      accountId,
      chargeId: charge.id,
      paymentId,
      condominiumId,
      currency: charge.currency,
      principal: String(charge.principal_amount),
      surcharge: String(charge.surcharge_amount),
      description: 'Pago de cuotas del condominio',
      successUrl: appUrl(
        c,
        `/app/payments?providerReturn=success&payment=${paymentId}&condominium=${condominiumId}`,
      ),
      cancelUrl: appUrl(
        c,
        `/app/payments?providerReturn=cancel&payment=${paymentId}&condominium=${condominiumId}`,
      ),
      idempotencyKey: `habitta-checkout-${charge.id}`,
    });
    await serviceRpc(c.env, 'service_record_provider_checkout', {
      p_charge: charge.id,
      p_checkout_session_id: session.sessionId,
      p_payment_intent_id: session.paymentIntentId,
    });
    return c.json({
      checkoutUrl: session.url,
      currency: charge.currency,
      principal: String(charge.principal_amount),
      surcharge: String(charge.surcharge_amount),
      total: String(charge.gross_amount),
    });
  } catch (error) {
    return providerError(c, error);
  }
});
