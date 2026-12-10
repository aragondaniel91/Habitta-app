/*
 * Commercial Readiness: recovery of the Stripe Connect reconciliation (Codex NO-GO on 09116695,
 * F4). The webhook confirms a charge and then records the real fee, net and balance transaction
 * from Stripe as `<event id>:balance`. When that second step fails, Stripe's retry of the same
 * event must resume it instead of being acknowledged as a duplicate.
 *
 * Stripe and the database are simulated: the fake database follows the contract of
 * service_apply_provider_event (covered for real by the pgTAP file
 * cr_connect_reconciliation_recovery.sql and, with two sessions, by
 * cr_connect_reconciliation_concurrency.sh). No network, no real charge.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { connectWebhookRoutes } from './connect-webhook-routes';
import type { NotificationBindings } from './notifications/types';

const env = {
  APP_ENV: 'development',
  SUPABASE_URL: 'https://db.test',
  SUPABASE_ANON_KEY: 'anon',
  SUPABASE_SERVICE_ROLE_KEY: 'service',
  NOTIFICATIONS_FROM_EMAIL: 'n@test',
  NOTIFICATIONS_FROM_NAME: 'Habitta',
  APP_BASE_URL: 'https://app.test',
  STRIPE_CONNECT_SECRET_KEY: 'sk_test_1',
  STRIPE_CONNECT_WEBHOOK_SECRET: 'whsec_connect',
} as NotificationBindings;

const sign = async (secret: string, body: string) => {
  const timestamp = Math.floor(Date.now() / 1000);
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

const confirmation = JSON.stringify({
  id: 'evt_paid',
  type: 'checkout.session.completed',
  account: 'acct_A',
  livemode: false,
  created: 1_700_000_000,
  data: {
    object: {
      payment_status: 'paid',
      amount_total: 5180,
      currency: 'usd',
      payment_intent: 'pi_1',
      metadata: { habitta_charge_id: 'charge-1' },
    },
  },
});

/** In-memory database with the semantics of service_apply_provider_event for one charge. */
const fakeDatabase = () => {
  const events = new Map<string, { type: string; status: string; account: string }>();
  const charge = {
    submissions: 0,
    balanceTransactionId: null as string | null,
    fee: null as number | null,
    net: null as number | null,
    alerts: 0,
  };
  const apply = (args: {
    p_event_id: string;
    p_event_type: string;
    p_account_reference: string;
    p_data: Record<string, unknown>;
  }) => {
    const recorded = events.get(args.p_event_id);
    if (recorded) {
      return recorded.type === 'payment.succeeded' &&
        recorded.status === 'processed' &&
        recorded.account === args.p_account_reference &&
        charge.balanceTransactionId === null
        ? 'reconciliation_pending'
        : 'duplicate';
    }
    let status = 'processed';
    if (args.p_event_type === 'payment.succeeded') {
      charge.submissions += 1;
    } else if (args.p_event_type === 'charge.balance') {
      const id = args.p_data.balance_transaction_id as string;
      if (charge.balanceTransactionId && charge.balanceTransactionId !== id)
        status = 'out_of_order';
      else {
        charge.balanceTransactionId = id;
        charge.fee = Number(args.p_data.fee);
        charge.net = Number(args.p_data.net);
        if (charge.net < 50) charge.alerts += 1;
      }
    }
    events.set(args.p_event_id, {
      type: args.p_event_type,
      status,
      account: args.p_account_reference,
    });
    return status;
  };
  return { events, charge, apply };
};

/** Stripe answers: 'fail' (HTTP 500), 'missing' (no balance transaction yet) or 'ok'. */
const install = (stripe: () => 'fail' | 'missing' | 'ok') => {
  const db = fakeDatabase();
  const stripeCalls: { url: string; account: string | null }[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.startsWith('https://db.test/rest/v1/rpc/service_apply_provider_event')) {
      return new Response(JSON.stringify(db.apply(JSON.parse(String(init?.body)))), {
        status: 200,
      });
    }
    if (url.startsWith('https://api.stripe.com/v1/payment_intents/pi_1')) {
      stripeCalls.push({ url, account: new Headers(init?.headers).get('Stripe-Account') });
      const answer = stripe();
      if (answer === 'fail')
        return new Response(JSON.stringify({ error: { message: 'boom' } }), { status: 500 });
      return new Response(
        JSON.stringify({
          currency: 'usd',
          latest_charge: {
            id: 'ch_1',
            amount: 5180,
            balance_transaction:
              answer === 'missing'
                ? null
                : {
                    id: 'txn_1',
                    type: 'charge',
                    amount: 5180,
                    fee: 210,
                    net: 4970,
                    currency: 'usd',
                  },
          },
        }),
        { status: 200 },
      );
    }
    throw new Error(`unexpected request ${url}`);
  });
  return { db, stripeCalls };
};

const deliver = async (body = confirmation) => {
  const response = await connectWebhookRoutes.request(
    '/stripe',
    { method: 'POST', body, headers: { 'Stripe-Signature': await sign('whsec_connect', body) } },
    env,
  );
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Connect webhook: reconciliation recovery after a confirmed charge', () => {
  it('1-2. a failure after the confirmation answers 500 and the resend recovers the fee', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let attempt = 0;
    const { db, stripeCalls } = install(() => (++attempt === 1 ? 'fail' : 'ok'));

    const first = await deliver();
    expect(first.status).toBe(500);
    expect(db.charge.submissions).toBe(1);
    expect(db.charge.balanceTransactionId).toBeNull();

    const resend = await deliver();
    expect(resend).toEqual({
      status: 200,
      body: { received: true, outcome: 'reconciliation_recovered' },
    });
    expect(db.charge).toMatchObject({
      submissions: 1,
      balanceTransactionId: 'txn_1',
      fee: 2.1,
      net: 49.7,
      alerts: 1,
    });
    expect(stripeCalls.every((call) => call.account === 'acct_A')).toBe(true);
    expect(stripeCalls[0]?.url).toContain('expand[]=latest_charge.balance_transaction');
  });

  it('3-4. a resend after the reconciliation is complete changes nothing', async () => {
    const { db, stripeCalls } = install(() => 'ok');
    expect(await deliver()).toEqual({
      status: 200,
      body: { received: true, outcome: 'processed' },
    });
    const callsAfterFirst = stripeCalls.length;

    expect(await deliver()).toEqual({
      status: 200,
      body: { received: true, outcome: 'duplicate' },
    });
    expect(stripeCalls.length).toBe(callsAfterFirst);
    expect(db.charge).toMatchObject({ submissions: 1, balanceTransactionId: 'txn_1', alerts: 1 });
    expect([...db.events.keys()].sort()).toEqual(['evt_paid', 'evt_paid:balance']);
  });

  it('5. a persistent failure keeps answering 500 until Stripe recovers, then completes once', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const answers: ('fail' | 'missing' | 'ok')[] = ['fail', 'missing', 'fail', 'missing', 'ok'];
    const { db } = install(() => answers.shift() ?? 'ok');

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const response = await deliver();
      expect(response.status).toBe(500);
      expect(db.charge.balanceTransactionId).toBeNull();
    }
    expect(db.charge.submissions).toBe(1);
    expect(await deliver()).toEqual({
      status: 200,
      body: { received: true, outcome: 'reconciliation_recovered' },
    });
    expect(await deliver()).toEqual({
      status: 200,
      body: { received: true, outcome: 'duplicate' },
    });
    expect(db.charge).toMatchObject({ submissions: 1, balanceTransactionId: 'txn_1', alerts: 1 });
    expect(db.events.size).toBe(2);
  });

  it('6. concurrent resends of a pending reconciliation record the balance once', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let attempt = 0;
    const { db } = install(() => (++attempt === 1 ? 'fail' : 'ok'));
    expect((await deliver()).status).toBe(500);

    const results = await Promise.all([deliver(), deliver(), deliver()]);
    expect(results.every((result) => result.status === 200)).toBe(true);
    expect(db.charge).toMatchObject({ submissions: 1, balanceTransactionId: 'txn_1', alerts: 1 });
    expect(db.events.size).toBe(2);
  });

  it('does not acknowledge a confirmation whose balance the database did not record', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { db } = install(() => 'ok');
    const original = db.apply;
    db.apply = (args) => (args.p_event_type === 'charge.balance' ? 'out_of_order' : original(args));
    expect((await deliver()).status).toBe(500);
    expect((await deliver()).status).toBe(500);
    expect(db.charge.submissions).toBe(1);
  });
});
