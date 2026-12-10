import { describe, expect, it, vi } from 'vitest';
import { connectWebhookRoutes } from './connect-webhook-routes';
import { effectiveLegalMode } from './legal-routes';
import { Hono } from 'hono';
import { platformUserRoutes } from './platform-user-routes';
import { isAllowedRequestOrigin } from './security-entry';
import {
  STRIPE_CONNECT_DEFAULT_API_VERSION,
  StripeConnectUnavailableError,
  createStripeConnectAdapter,
  fromMinorUnits,
  normalizeConnectEvent,
  providerEnvironmentFor,
  toMinorUnits,
} from './stripe-connect-adapter';
import type { NotificationBindings } from './notifications/types';

const baseEnv = (overrides: Partial<NotificationBindings> = {}) =>
  ({
    APP_ENV: 'development',
    SUPABASE_URL: 'https://db.test',
    SUPABASE_ANON_KEY: 'anon',
    SUPABASE_SERVICE_ROLE_KEY: 'service',
    NOTIFICATIONS_FROM_EMAIL: 'n@test',
    NOTIFICATIONS_FROM_NAME: 'Habitta',
    APP_BASE_URL: 'https://app.test',
    ...overrides,
  }) as NotificationBindings;

describe('money in minor units', () => {
  it('converts by currency exponent', () => {
    expect(toMinorUnits('51.80', 'USD')).toBe(5180);
    expect(toMinorUnits(1.8, 'usd')).toBe(180);
    expect(toMinorUnits('5187', 'JPY')).toBe(5187);
    expect(fromMinorUnits(5180, 'USD')).toBe('51.80');
    expect(fromMinorUnits(5187, 'JPY')).toBe('5187');
  });

  it('refuses amounts finer than the currency allows', () => {
    expect(() => toMinorUnits('50.005', 'USD')).toThrow('amount_precision');
    expect(() => toMinorUnits('10.5', 'JPY')).toThrow('amount_precision');
    expect(() => toMinorUnits('-1', 'USD')).toThrow('invalid_amount');
  });
});

describe('legal acceptance switch (CR-B)', () => {
  it('records only when both the Worker and the database say enforced', () => {
    expect(effectiveLegalMode(undefined, 'enforced')).toBe('off');
    expect(effectiveLegalMode('enforced', 'off')).toBe('off');
    expect(effectiveLegalMode('preview', 'enforced')).toBe('preview');
    expect(effectiveLegalMode('enforced', 'enforced')).toBe('enforced');
    expect(effectiveLegalMode('ENFORCED ', 'nonsense')).toBe('off');
  });
});

describe('Stripe Connect adapter (STR-05, STR-06)', () => {
  it('derives the provider environment from the Worker, not from the browser', () => {
    expect(providerEnvironmentFor({ APP_ENV: 'production' })).toBe('production');
    expect(providerEnvironmentFor({ APP_ENV: 'development' })).toBe('sandbox');
    expect(providerEnvironmentFor({ APP_ENV: '' })).toBe('sandbox');
  });

  it('refuses live keys outside production and test keys in production', () => {
    expect(() => createStripeConnectAdapter(baseEnv())).toThrow(StripeConnectUnavailableError);
    expect(() =>
      createStripeConnectAdapter(baseEnv({ STRIPE_CONNECT_SECRET_KEY: 'sk_live_x' })),
    ).toThrow(StripeConnectUnavailableError);
    expect(() =>
      createStripeConnectAdapter(
        baseEnv({ APP_ENV: 'production', STRIPE_CONNECT_SECRET_KEY: 'sk_test_x' }),
      ),
    ).toThrow(StripeConnectUnavailableError);
  });

  it('creates the checkout on the connected account with a pinned version and idempotency key', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fakeFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return new Response(
        JSON.stringify({ id: 'cs_test_1', url: 'https://checkout.test', payment_intent: 'pi_1' }),
        {
          status: 200,
        },
      );
    });
    const stripe = createStripeConnectAdapter(
      baseEnv({ STRIPE_CONNECT_SECRET_KEY: 'sk_test_123' }),
      fakeFetch as unknown as typeof fetch,
    );
    const session = await stripe.createCheckoutSession({
      accountId: 'acct_A',
      chargeId: 'charge-1',
      paymentId: 'payment-1',
      condominiumId: 'condo-1',
      currency: 'USD',
      principal: '50.00',
      surcharge: '1.80',
      description: 'Pago de cuotas',
      successUrl: 'https://app.test/ok',
      cancelUrl: 'https://app.test/cancel',
      idempotencyKey: 'habitta-checkout-charge-1',
    });
    expect(session.sessionId).toBe('cs_test_1');
    const [call] = calls;
    const headers = new Headers(call?.init.headers);
    expect(call?.url).toBe('https://api.stripe.com/v1/checkout/sessions');
    expect(headers.get('Stripe-Account')).toBe('acct_A');
    expect(headers.get('Idempotency-Key')).toBe('habitta-checkout-charge-1');
    expect(headers.get('Stripe-Version')).toBe(STRIPE_CONNECT_DEFAULT_API_VERSION);
    const body = new URLSearchParams(String(call?.init.body));
    expect(body.get('line_items[0][price_data][unit_amount]')).toBe('5000');
    expect(body.get('line_items[1][price_data][unit_amount]')).toBe('180');
    expect(body.get('line_items[1][price_data][product_data][name]')).toBe(
      'Costo de procesamiento del pago',
    );
    expect(body.get('payment_intent_data[metadata][habitta_charge_id]')).toBe('charge-1');
    // STR-04: no Habitta commission is ever sent.
    expect([...body.keys()].some((key) => key.includes('application_fee'))).toBe(false);
  });

  it('omits the processing line when the condominium absorbs the fee', async () => {
    let sent = '';
    const fakeFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      sent = String(init?.body);
      return new Response(JSON.stringify({ id: 'cs', url: 'https://x', payment_intent: null }));
    });
    const stripe = createStripeConnectAdapter(
      baseEnv({ STRIPE_CONNECT_SECRET_KEY: 'sk_test_123' }),
      fakeFetch as unknown as typeof fetch,
    );
    await stripe.createCheckoutSession({
      accountId: 'acct_A',
      chargeId: 'c',
      paymentId: 'p',
      condominiumId: 'k',
      currency: 'USD',
      principal: '50.00',
      surcharge: '0.00',
      description: 'd',
      successUrl: 'https://a',
      cancelUrl: 'https://b',
      idempotencyKey: 'habitta-checkout-c',
    });
    expect(new URLSearchParams(sent).has('line_items[1][quantity]')).toBe(false);
  });
});

describe('Connect event normalization (sec. 11)', () => {
  const event = (type: string, object: Record<string, unknown>) => ({
    id: 'evt_1',
    type,
    account: 'acct_A',
    livemode: false,
    created: 1_700_000_000,
    data: { object },
  });

  it('maps a paid checkout to payment.succeeded with the gross amount in major units', () => {
    expect(
      normalizeConnectEvent(
        event('checkout.session.completed', {
          payment_status: 'paid',
          amount_total: 5180,
          currency: 'usd',
          payment_intent: 'pi_1',
          metadata: { habitta_charge_id: 'charge-1' },
        }),
      ),
    ).toEqual({
      type: 'payment.succeeded',
      data: { charge_id: 'charge-1', payment_intent_id: 'pi_1', amount: '51.80', currency: 'USD' },
    });
  });

  it('does not treat an unpaid checkout as a confirmation', () => {
    expect(
      normalizeConnectEvent(event('checkout.session.completed', { payment_status: 'unpaid' })),
    ).toBeNull();
  });

  it('maps refunds and disputes so approval can be blocked', () => {
    expect(
      normalizeConnectEvent(
        event('charge.refunded', {
          payment_intent: 'pi_1',
          amount_refunded: 5180,
          currency: 'usd',
        }),
      ),
    ).toEqual({
      type: 'charge.refunded',
      data: { payment_intent_id: 'pi_1', amount_refunded: '51.80' },
    });
    expect(
      normalizeConnectEvent(
        event('charge.dispute.created', { payment_intent: 'pi_1', amount: 5180, currency: 'usd' }),
      )?.type,
    ).toBe('charge.dispute.created');
  });
});

const sign = async (secret: string, body: string, timestamp = Math.floor(Date.now() / 1000)) => {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`${timestamp}.${body}`),
  );
  return `t=${timestamp},v1=${[...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
};

describe('Connect webhook route', () => {
  const env = baseEnv({
    STRIPE_CONNECT_SECRET_KEY: 'sk_test_1',
    STRIPE_CONNECT_WEBHOOK_SECRET: 'whsec_connect',
  });

  it('rejects an unsigned or wrongly signed request', async () => {
    const body = JSON.stringify({
      id: 'evt',
      type: 'charge.refunded',
      livemode: false,
      created: 1,
      data: { object: {} },
    });
    const response = await connectWebhookRoutes.request(
      '/stripe',
      {
        method: 'POST',
        body,
        headers: { 'Stripe-Signature': await sign('whsec_other', body) },
      },
      env,
    );
    expect(response.status).toBe(400);
  });

  it('ignores live events on a non-production Worker without touching the database', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const body = JSON.stringify({
      id: 'evt_live',
      type: 'charge.refunded',
      account: 'acct_A',
      livemode: true,
      created: 1,
      data: { object: {} },
    });
    const response = await connectWebhookRoutes.request(
      '/stripe',
      {
        method: 'POST',
        body,
        headers: { 'Stripe-Signature': await sign('whsec_connect', body) },
      },
      env,
    );
    expect(await response.json()).toMatchObject({ outcome: 'ignored_other_mode' });
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('applies a verified test event through the service RPC with its payload hash', async () => {
    const seen: { url: string; body: Record<string, unknown> }[] = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      seen.push({ url: String(url), body: JSON.parse(String(init?.body ?? '{}')) });
      return new Response(JSON.stringify('processed'), { status: 200 });
    });
    const body = JSON.stringify({
      id: 'evt_refund',
      type: 'charge.refunded',
      account: 'acct_A',
      livemode: false,
      created: 1_700_000_000,
      data: { object: { payment_intent: 'pi_1', amount_refunded: 2000, currency: 'usd' } },
    });
    const response = await connectWebhookRoutes.request(
      '/stripe',
      {
        method: 'POST',
        body,
        headers: { 'Stripe-Signature': await sign('whsec_connect', body) },
      },
      env,
    );
    expect(response.status).toBe(200);
    expect(seen[0]?.url).toBe('https://db.test/rest/v1/rpc/service_apply_provider_event');
    expect(seen[0]?.body).toMatchObject({
      p_provider: 'stripe_connect',
      p_environment: 'sandbox',
      p_livemode: false,
      p_event_id: 'evt_refund',
      p_event_type: 'charge.refunded',
      p_account_reference: 'acct_A',
      p_data: { payment_intent_id: 'pi_1', amount_refunded: '20.00' },
    });
    expect(String(seen[0]?.body.p_payload_sha256)).toMatch(/^[0-9a-f]{64}$/);
    fetchSpy.mockRestore();
  });
});

describe('CORS stays scoped per path', () => {
  it('lets mihabitta.com reach only the public catalogue, legal texts and the demo form', () => {
    expect(
      isAllowedRequestOrigin('https://mihabitta.com', '/public/v1/legal/current', '', 'production'),
    ).toBe(true);
    expect(
      isAllowedRequestOrigin('https://mihabitta.com', '/public/v1/demo-requests', '', 'production'),
    ).toBe(true);
    expect(
      isAllowedRequestOrigin('https://mihabitta.com', '/v1/legal/acceptances', '', 'production'),
    ).toBe(false);
  });

  it('lets the Super Admin origin reach user actions but not condominium routes', () => {
    expect(
      isAllowedRequestOrigin(
        'https://admin.mihabitta.com',
        '/v1/platform/users/x/recovery',
        '',
        'production',
      ),
    ).toBe(true);
    expect(
      isAllowedRequestOrigin(
        'https://admin.mihabitta.com',
        '/v1/condominiums/x/payment-providers',
        '',
        'production',
      ),
    ).toBe(false);
  });
});

describe('Super Admin operations center (V2)', () => {
  const app = new Hono<{
    Bindings: NotificationBindings;
    Variables: { token: string; userId: string };
  }>();
  app.use('*', async (c, next) => {
    c.set('token', 'operator-jwt');
    c.set('userId', 'operator');
    await next();
  });
  app.route('/v1/platform', platformUserRoutes);
  const env = baseEnv({
    STRIPE_SECRET_KEY: 'sk_live_billing_secret',
    STRIPE_WEBHOOK_SECRET: 'whsec_billing_secret',
    STRIPE_CONNECT_SECRET_KEY: 'sk_test_connect_secret',
    ZEPTOMAIL_SEND_TOKEN: 'zepto-secret',
    NOTIFICATIONS_EMAIL_MODE: 'live',
    PAYMENT_PROOFS: {} as NotificationBindings['PAYMENT_PROOFS'],
  });

  it('refuses anyone Postgres does not recognise as a platform admin', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('false', { status: 200 }));
    const response = await app.request('/v1/platform/integrations', {}, env);
    expect(response.status).toBe(403);
    expect(String(fetchSpy.mock.calls[0]?.[0])).toBe(
      'https://db.test/rest/v1/rpc/is_platform_admin',
    );
    fetchSpy.mockRestore();
  });

  it('reports configuration as booleans and key modes, never a secret value', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('true', { status: 200 }));
    const response = await app.request('/v1/platform/integrations', {}, env);
    expect(response.status).toBe(200);
    const raw = await response.text();
    for (const secret of [
      'sk_live_billing_secret',
      'whsec_billing_secret',
      'sk_test_connect_secret',
      'zepto-secret',
    ]) {
      expect(raw).not.toContain(secret);
    }
    const body = JSON.parse(raw);
    expect(body.stripeBilling).toMatchObject({ keyMode: 'live', webhookSecretConfigured: true });
    expect(body.stripeConnect).toMatchObject({ keyMode: 'test', webhookSecretConfigured: false });
    expect(body.email).toMatchObject({ mode: 'live', credentialConfigured: true });
    expect(body.storage.paymentProofsBucketBound).toBe(true);
    fetchSpy.mockRestore();
  });

  it('lets the Super Admin origin read the integration report and /health, and nothing broader', () => {
    for (const path of ['/v1/platform/integrations', '/health']) {
      expect(
        isAllowedRequestOrigin('https://admin.mihabitta.com', path, '', 'production'),
        path,
      ).toBe(true);
    }
    expect(
      isAllowedRequestOrigin(
        'https://admin.mihabitta.com',
        '/v1/platform/integrations/x',
        '',
        'production',
      ),
    ).toBe(false);
    expect(
      isAllowedRequestOrigin(
        'https://mihabitta.com',
        '/v1/platform/integrations',
        '',
        'production',
      ),
    ).toBe(false);
  });
});
