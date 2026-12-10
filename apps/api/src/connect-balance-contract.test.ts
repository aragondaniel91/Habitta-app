/*
 * Commercial Readiness: data contract of the Stripe Connect balance transaction (Codex NO-GO on
 * 326d7f50, F4). The real adapter runs against simulated Stripe HTTP responses (only `fetch` is
 * replaced), so the money conversion is exercised: a null or missing fee must never become
 * "0.00" or "NaN" and reach the database as a definitive reconciliation.
 *
 * The database side of the same contract is covered for real by the pgTAP file
 * supabase/tests/cr_connect_balance_contract.sql. No network, no real charge.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { connectWebhookRoutes } from './connect-webhook-routes';
import {
  StripeConnectDataError,
  createStripeConnectAdapter,
  fromMinorUnits,
  parseChargeBalance,
} from './stripe-connect-adapter';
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

/** A complete, valid Stripe payment intent for USD 51.80 with fee 2.10 and net 49.70. */
const transaction = (overrides: Record<string, unknown> = {}) => ({
  id: 'txn_1Q2w3E4r',
  object: 'balance_transaction',
  type: 'charge',
  amount: 5180,
  fee: 210,
  net: 4970,
  currency: 'usd',
  ...overrides,
});
const intentWith = (balance: unknown, charge: Record<string, unknown> = {}) => ({
  id: 'pi_1',
  currency: 'usd',
  latest_charge: { id: 'ch_1', amount: 5180, balance_transaction: balance, ...charge },
});
const without = (key: string) => {
  const value: Record<string, unknown> = transaction();
  delete value[key];
  return value;
};

describe('money conversion refuses what is not an integer amount', () => {
  it('converts exact decimal strings, including zero, negatives and large amounts', () => {
    expect(fromMinorUnits(0, 'USD')).toBe('0.00');
    expect(fromMinorUnits(5, 'USD')).toBe('0.05');
    expect(fromMinorUnits(-5, 'USD')).toBe('-0.05');
    expect(fromMinorUnits(-1234, 'USD')).toBe('-12.34');
    expect(fromMinorUnits(5187, 'JPY')).toBe('5187');
    expect(fromMinorUnits(Number.MAX_SAFE_INTEGER, 'USD')).toBe('90071992547409.91');
  });

  it.each([null, undefined, Number.NaN, Infinity, -Infinity, 1.5, '210', true, 2 ** 53])(
    'refuses %s instead of turning it into "0.00" or "NaN"',
    (value) => {
      expect(() => fromMinorUnits(value as number, 'USD')).toThrow(StripeConnectDataError);
    },
  );
});

describe('balance transaction contract (raw Stripe values, before conversion)', () => {
  it('returns exact amounts for valid data', () => {
    expect(parseChargeBalance(intentWith(transaction()))).toEqual({
      chargeId: 'ch_1',
      balanceTransactionId: 'txn_1Q2w3E4r',
      currency: 'USD',
      amount: '51.80',
      fee: '2.10',
      net: '49.70',
    });
  });

  it('accepts a legitimate zero fee', () => {
    expect(parseChargeBalance(intentWith(transaction({ fee: 0, net: 5180 })))).toMatchObject({
      fee: '0.00',
      net: '51.80',
    });
  });

  it('accepts the payment type and a negative net that follows net = amount - fee', () => {
    expect(
      parseChargeBalance(
        intentWith(transaction({ type: 'payment', amount: 50, fee: 60, net: -10 }), { amount: 50 }),
      ),
    ).toMatchObject({ amount: '0.50', fee: '0.60', net: '-0.10' });
  });

  it('keeps the reconciliation pending (null) while Stripe has no balance transaction', () => {
    expect(parseChargeBalance(intentWith(null))).toBeNull();
    expect(parseChargeBalance({ id: 'pi_1', currency: 'usd', latest_charge: null })).toBeNull();
    expect(parseChargeBalance({ id: 'pi_1', currency: 'usd' })).toBeNull();
    const charge: Record<string, unknown> = intentWith(null).latest_charge;
    delete charge.balance_transaction;
    expect(parseChargeBalance({ id: 'pi_1', currency: 'usd', latest_charge: charge })).toBeNull();
  });

  it.each<[string, unknown]>([
    ['a null fee', intentWith(transaction({ fee: null }))],
    ['a missing fee', intentWith(without('fee'))],
    ['a null net', intentWith(transaction({ net: null }))],
    ['a missing net', intentWith(without('net'))],
    ['a missing amount', intentWith(without('amount'))],
    ['a fee as a string', intentWith(transaction({ fee: '210' }))],
    ['a fractional fee', intentWith(transaction({ fee: 2.5, net: 5177.5 }))],
    ['an infinite net', intentWith(transaction({ net: Infinity }))],
    ['a NaN fee', intentWith(transaction({ fee: Number.NaN }))],
    ['an amount beyond safe integers', intentWith(transaction({ amount: 2 ** 53 + 2 }))],
    ['a negative fee', intentWith(transaction({ fee: -10, net: 5190 }))],
    ['a zero amount', intentWith(transaction({ amount: 0, fee: 0, net: 0 }), { amount: 0 })],
    ['a net that is not amount - fee', intentWith(transaction({ net: 4900 }))],
    ['an amount different from the charge', intentWith(transaction(), { amount: 5000 })],
    ['a missing charge amount', intentWith(transaction(), { amount: undefined })],
    ['another currency', intentWith(transaction({ currency: 'eur' }))],
    ['an invalid currency', intentWith(transaction({ currency: 'us' }))],
    ['a missing currency', intentWith(without('currency'))],
    ['a missing id', intentWith(without('id'))],
    ['an id that is not a balance transaction', intentWith(transaction({ id: 'ch_1' }))],
    ['an unexpected type', intentWith(transaction({ type: 'refund' }))],
    ['an unexpanded balance transaction', intentWith('txn_1Q2w3E4r')],
    ['a charge without id', intentWith(transaction(), { id: '' })],
    [
      'a payment intent without currency',
      { id: 'pi_1', latest_charge: intentWith(transaction()).latest_charge },
    ],
  ])('refuses %s', (_case, intent) => {
    expect(() => parseChargeBalance(intent)).toThrow(StripeConnectDataError);
  });

  it('the real adapter applies the contract to the HTTP response from Stripe', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify(intentWith(transaction({ fee: null })))));
    await expect(
      createStripeConnectAdapter(env).retrieveChargeBalance('acct_A', 'pi_1'),
    ).rejects.toThrow(StripeConnectDataError);
    const [url, init] = fetchSpy.mock.calls[0] ?? [];
    expect(String(url)).toBe(
      'https://api.stripe.com/v1/payment_intents/pi_1?expand[]=latest_charge.balance_transaction',
    );
    expect(new Headers(init?.headers).get('Stripe-Account')).toBe('acct_A');
  });
});

// ------------------------------------------------------------------ webhook, end to end in the Worker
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

/**
 * Simulated Stripe (raw HTTP bodies, so JSON quirks such as 1e400 -> Infinity are real) and a
 * database stand-in that follows the recovery contract of service_apply_provider_event and
 * records every balance it receives.
 */
const install = (stripeBodies: string[]) => {
  const events = new Map<string, string>();
  const balances: Record<string, unknown>[] = [];
  let submissions = 0;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    if (url === 'https://db.test/rest/v1/rpc/service_apply_provider_event') {
      const args = JSON.parse(String(init?.body)) as {
        p_event_id: string;
        p_event_type: string;
        p_data: Record<string, unknown>;
      };
      let outcome = 'processed';
      if (events.has(args.p_event_id)) {
        outcome =
          events.get(args.p_event_id) === 'payment.succeeded' && balances.length === 0
            ? 'reconciliation_pending'
            : 'duplicate';
      } else {
        events.set(args.p_event_id, args.p_event_type);
        if (args.p_event_type === 'payment.succeeded') submissions += 1;
        if (args.p_event_type === 'charge.balance') balances.push(args.p_data);
      }
      return new Response(JSON.stringify(outcome));
    }
    if (url.startsWith('https://api.stripe.com/v1/payment_intents/pi_1')) {
      return new Response(stripeBodies.shift() ?? JSON.stringify(intentWith(transaction())));
    }
    throw new Error(`unexpected request ${url}`);
  });
  return { balances, submissions: () => submissions };
};

const deliver = async () => {
  const response = await connectWebhookRoutes.request(
    '/stripe',
    {
      method: 'POST',
      body: confirmation,
      headers: { 'Stripe-Signature': await sign('whsec_connect', confirmation) },
    },
    env,
  );
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Connect webhook: incomplete balance data keeps the reconciliation pending', () => {
  it('rejects a null fee (never "0.00"), then reconciles once with the complete resend', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const db = install([JSON.stringify(intentWith(transaction({ fee: null })))]);

    const first = await deliver();
    expect(first.status).toBe(500);
    expect(db.balances).toEqual([]);

    expect(await deliver()).toEqual({
      status: 200,
      body: { received: true, outcome: 'reconciliation_recovered' },
    });
    expect(db.balances).toEqual([
      {
        payment_intent_id: 'pi_1',
        balance_transaction_id: 'txn_1Q2w3E4r',
        currency: 'USD',
        amount: '51.80',
        fee: '2.10',
        net: '49.70',
      },
    ]);
    expect(await deliver()).toEqual({
      status: 200,
      body: { received: true, outcome: 'duplicate' },
    });
    expect(db.balances).toHaveLength(1);
    expect(db.submissions()).toBe(1);
  });

  it.each<[string, string]>([
    ['a missing fee', JSON.stringify(intentWith(without('fee')))],
    ['a missing net', JSON.stringify(intentWith(without('net')))],
    [
      'an infinite fee from JSON (1e400)',
      JSON.stringify(intentWith(transaction())).replace('"fee":210', '"fee":1e400'),
    ],
    ['a fee as a string', JSON.stringify(intentWith(transaction({ fee: '210' })))],
    ['another currency', JSON.stringify(intentWith(transaction({ currency: 'eur' })))],
    ['an inconsistent net', JSON.stringify(intentWith(transaction({ net: 5000 })))],
    ['a missing balance transaction id', JSON.stringify(intentWith(without('id')))],
    ['no balance transaction yet', JSON.stringify(intentWith(null))],
  ])('answers 500 and records nothing for %s', async (_case, body) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const db = install([body]);
    expect((await deliver()).status).toBe(500);
    expect(db.balances).toEqual([]);
    expect(db.submissions()).toBe(1);
  });

  it('records a legitimate zero fee', async () => {
    const db = install([JSON.stringify(intentWith(transaction({ fee: 0, net: 5180 })))]);
    expect(await deliver()).toEqual({
      status: 200,
      body: { received: true, outcome: 'processed' },
    });
    expect(db.balances).toEqual([expect.objectContaining({ fee: '0.00', net: '51.80' })]);
  });
});
