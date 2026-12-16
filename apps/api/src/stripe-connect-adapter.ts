/*
 * Habitta Connect: Stripe Connect adapter for condominium payments (CR-P, STR-01..STR-06).
 *
 * Direct charges: every charge is created on the condominium's own connected account with the
 * Stripe-Account header, so the condominium is the merchant of record and Habitta never holds its
 * funds. This adapter is separate from the SaaS billing adapter (STR-05): its own secret, its own
 * webhook secret, its own API version.
 *
 * STR-06: Stripe recommends Accounts v2 for new integrations. Account creation is isolated in
 * `createAccount` so it can move to v2 once validated against a test account; until then it uses
 * the v1 Accounts API with controller properties (full Stripe Dashboard, fees and losses on the
 * account, requirements collected by Stripe), which is what direct charges need.
 * Nothing here has been exercised against Stripe yet: the unit tests use a fake fetch.
 */
import type { NotificationBindings } from './notifications/types';
import { verifyStripeSignature } from './stripe-billing-provider';

export const STRIPE_CONNECT_DEFAULT_API_VERSION = '2025-03-31.basil';
const STRIPE_API_BASE = 'https://api.stripe.com/v1';

export type PaymentProviderEnvironment = 'sandbox' | 'production';

export class StripeConnectUnavailableError extends Error {}
/** Provider data that breaks its contract: nothing is converted or recorded, the caller retries. */
export class StripeConnectDataError extends Error {}
export class StripeConnectRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null,
  ) {
    super(message);
  }
}

const ZERO_DECIMAL = new Set([
  'BIF',
  'CLP',
  'DJF',
  'GNF',
  'JPY',
  'KMF',
  'KRW',
  'MGA',
  'PYG',
  'RWF',
  'UGX',
  'VND',
  'VUV',
  'XAF',
  'XOF',
  'XPF',
]);

export const currencyMinorUnits = (currency: string) =>
  ZERO_DECIMAL.has(currency.toUpperCase()) ? 0 : 2;

/** Decimal string or number -> integer minor units, refusing anything finer than the currency. */
export const toMinorUnits = (amount: number | string, currency: string) => {
  const digits = currencyMinorUnits(currency);
  const text = typeof amount === 'number' ? amount.toFixed(digits) : amount.trim();
  if (!/^\d+(\.\d+)?$/.test(text)) throw new Error('invalid_amount');
  const [whole, fraction = ''] = text.split('.');
  if (fraction.length > digits && /[1-9]/.test(fraction.slice(digits)))
    throw new Error('amount_precision');
  const padded = (fraction + '0'.repeat(digits)).slice(0, digits);
  return Number(BigInt(whole + padded));
};

const isMinorAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value);

/**
 * Integer minor units -> exact decimal string. Anything that is not a safe integer (null,
 * undefined, a string, NaN, Infinity, a fraction) is refused instead of becoming "0.00" or "NaN".
 * Built from the digits, not by floating-point division, so large amounts stay exact.
 */
export const fromMinorUnits = (minor: number, currency: string) => {
  if (!isMinorAmount(minor)) throw new StripeConnectDataError('invalid_minor_amount');
  const digits = currencyMinorUnits(currency);
  const sign = minor < 0 ? '-' : '';
  const text = String(Math.abs(minor));
  if (digits === 0) return sign + text;
  const padded = text.padStart(digits + 1, '0');
  return `${sign}${padded.slice(0, -digits)}.${padded.slice(-digits)}`;
};

export type ChargeBalance = {
  chargeId: string;
  balanceTransactionId: string;
  /** Currency of the balance transaction, equal to the charge currency (uppercase). */
  currency: string;
  /** Gross, fee and net as exact decimal strings in that currency. */
  amount: string;
  fee: string;
  net: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const CURRENCY = /^[A-Za-z]{3}$/;
const BALANCE_TRANSACTION_ID = /^txn_[A-Za-z0-9_]{1,250}$/;

/**
 * F4 data contract for a payment intent expanded with latest_charge.balance_transaction, checked
 * on Stripe's raw values before any money conversion. Returns null while Stripe has no balance
 * transaction yet; throws StripeConnectDataError when the data is present but unusable. In both
 * cases the reconciliation stays pending and the webhook answers 500 so Stripe retries.
 *
 * Stripe's contract for the balance transaction of a charge: integer minor units, a positive
 * amount, a fee that is zero or positive (zero is legitimate), net = amount - fee (net may be
 * negative if the fee exceeds the amount), type charge or payment. Reconciliation compares in the
 * charge currency, so a balance transaction settled in another currency cannot be reconciled here.
 */
export const parseChargeBalance = (intent: unknown): ChargeBalance | null => {
  if (!isRecord(intent) || typeof intent.currency !== 'string' || !CURRENCY.test(intent.currency))
    throw new StripeConnectDataError('payment_intent_currency');
  const charge = intent.latest_charge;
  if (charge === null || charge === undefined) return null;
  if (!isRecord(charge) || typeof charge.id !== 'string' || !charge.id.trim())
    throw new StripeConnectDataError('latest_charge');
  const transaction = charge.balance_transaction;
  if (transaction === null || transaction === undefined) return null;
  if (!isRecord(transaction)) throw new StripeConnectDataError('balance_transaction_not_expanded');
  if (typeof transaction.id !== 'string' || !BALANCE_TRANSACTION_ID.test(transaction.id))
    throw new StripeConnectDataError('balance_transaction_id');
  if (transaction.type !== 'charge' && transaction.type !== 'payment')
    throw new StripeConnectDataError('balance_transaction_type');
  if (typeof transaction.currency !== 'string' || !CURRENCY.test(transaction.currency))
    throw new StripeConnectDataError('balance_transaction_currency');
  const currency = transaction.currency.toUpperCase();
  if (currency !== intent.currency.toUpperCase())
    throw new StripeConnectDataError('currency_mismatch');
  const { amount, fee, net } = transaction;
  if (!isMinorAmount(amount) || !isMinorAmount(fee) || !isMinorAmount(net))
    throw new StripeConnectDataError('balance_transaction_amounts');
  if (amount <= 0 || fee < 0 || net !== amount - fee)
    throw new StripeConnectDataError('balance_transaction_inconsistent');
  if (!isMinorAmount(charge.amount) || charge.amount !== amount)
    throw new StripeConnectDataError('charge_amount_mismatch');
  return {
    chargeId: charge.id,
    balanceTransactionId: transaction.id,
    currency,
    amount: fromMinorUnits(amount, currency),
    fee: fromMinorUnits(fee, currency),
    net: fromMinorUnits(net, currency),
  };
};

/** The environment this Worker may operate. Production stays production; everything else sandbox. */
export const providerEnvironmentFor = (
  env: Pick<NotificationBindings, 'APP_ENV'>,
): PaymentProviderEnvironment =>
  (env.APP_ENV ?? '').trim().toLowerCase() === 'production' ? 'production' : 'sandbox';

export type ConnectBindings = NotificationBindings;

export type NormalizedAccount = {
  id: string;
  livemode: boolean;
  country: string | null;
  defaultCurrency: string | null;
  supportedCurrencies: string[];
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  detailsSubmitted: boolean;
  capabilities: Record<string, string>;
  requirementsDue: string[];
  disabledReason: string | null;
};

type FetchLike = typeof fetch;

const encodeForm = (values: Record<string, string | number | boolean | undefined>) => {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) body.set(key, String(value));
  }
  return body;
};

export const createStripeConnectAdapter = (env: ConnectBindings, fetchImpl: FetchLike = fetch) => {
  const secret = env.STRIPE_CONNECT_SECRET_KEY?.trim();
  const environment = providerEnvironmentFor(env);
  if (!secret) throw new StripeConnectUnavailableError('Stripe Connect is not configured.');
  // A test key can never run in production and a live key never outside it.
  if (
    environment === 'production' &&
    !secret.startsWith('sk_live_') &&
    !secret.startsWith('rk_live_')
  ) {
    throw new StripeConnectUnavailableError('Production requires a live Stripe Connect key.');
  }
  if (
    environment === 'sandbox' &&
    !secret.startsWith('sk_test_') &&
    !secret.startsWith('rk_test_')
  ) {
    throw new StripeConnectUnavailableError('Non-production environments only accept test keys.');
  }
  const apiVersion = env.STRIPE_CONNECT_API_VERSION?.trim() || STRIPE_CONNECT_DEFAULT_API_VERSION;

  const request = async <T>(
    method: 'GET' | 'POST',
    path: string,
    options: { account?: string; idempotencyKey?: string; form?: URLSearchParams } = {},
  ): Promise<T> => {
    const headers = new Headers({
      Authorization: `Bearer ${secret}`,
      'Stripe-Version': apiVersion,
    });
    if (options.account) headers.set('Stripe-Account', options.account);
    if (options.idempotencyKey) headers.set('Idempotency-Key', options.idempotencyKey);
    if (options.form) headers.set('Content-Type', 'application/x-www-form-urlencoded');
    const response = await fetchImpl(`${STRIPE_API_BASE}${path}`, {
      method,
      headers,
      body: options.form ? options.form.toString() : null,
    });
    const payload = (await response.json().catch(() => null)) as
      (T & { error?: { message?: string; code?: string } }) | null;
    if (!response.ok || !payload) {
      throw new StripeConnectRequestError(
        payload?.error?.message ?? 'Stripe request failed',
        response.status,
        payload?.error?.code ?? null,
      );
    }
    return payload;
  };

  const normalizeAccount = (raw: Record<string, unknown>): NormalizedAccount => {
    const requirements = (raw.requirements ?? {}) as {
      currently_due?: string[];
      disabled_reason?: string | null;
    };
    const capabilities = (raw.capabilities ?? {}) as Record<string, string>;
    const externalAccounts = (raw.external_accounts ?? {}) as { data?: { currency?: string }[] };
    const currencies = new Set<string>();
    if (typeof raw.default_currency === 'string')
      currencies.add(raw.default_currency.toUpperCase());
    for (const account of externalAccounts.data ?? []) {
      if (account.currency) currencies.add(account.currency.toUpperCase());
    }
    return {
      id: String(raw.id),
      livemode: Boolean(raw.livemode),
      country: typeof raw.country === 'string' ? raw.country.toUpperCase() : null,
      defaultCurrency:
        typeof raw.default_currency === 'string' ? raw.default_currency.toUpperCase() : null,
      supportedCurrencies: [...currencies],
      chargesEnabled: Boolean(raw.charges_enabled),
      payoutsEnabled: Boolean(raw.payouts_enabled),
      detailsSubmitted: Boolean(raw.details_submitted),
      capabilities,
      requirementsDue: Array.isArray(requirements.currently_due) ? requirements.currently_due : [],
      disabledReason: requirements.disabled_reason ?? null,
    };
  };

  return {
    environment,
    apiVersion,

    /** New connected account for one condominium; Stripe collects KYC and owns the dashboard. */
    async createAccount(input: { connectionId: string; email?: string | null }) {
      const account = await request<Record<string, unknown>>('POST', '/accounts', {
        idempotencyKey: `habitta-connect-account-${input.connectionId}`,
        form: encodeForm({
          'controller[stripe_dashboard][type]': 'full',
          'controller[fees][payer]': 'account',
          'controller[losses][payments]': 'stripe',
          'controller[requirement_collection]': 'stripe',
          email: input.email ?? undefined,
          'metadata[habitta_connection_id]': input.connectionId,
        }),
      });
      return normalizeAccount(account);
    },

    async createAccountLink(input: { accountId: string; refreshUrl: string; returnUrl: string }) {
      const link = await request<{ url: string; expires_at: number }>('POST', '/account_links', {
        form: encodeForm({
          account: input.accountId,
          refresh_url: input.refreshUrl,
          return_url: input.returnUrl,
          type: 'account_onboarding',
        }),
      });
      return { url: link.url, expiresAt: new Date(link.expires_at * 1000).toISOString() };
    },

    async retrieveAccount(accountId: string) {
      return normalizeAccount(
        await request<Record<string, unknown>>('GET', `/accounts/${encodeURIComponent(accountId)}`),
      );
    },

    /** Checkout on the connected account. Principal and surcharge are separate visible lines. */
    async createCheckoutSession(input: {
      accountId: string;
      chargeId: string;
      paymentId: string;
      condominiumId: string;
      currency: string;
      principal: string;
      surcharge: string;
      description: string;
      successUrl: string;
      cancelUrl: string;
      idempotencyKey: string;
    }) {
      const currency = input.currency.toLowerCase();
      const principalMinor = toMinorUnits(input.principal, input.currency);
      const surchargeMinor = toMinorUnits(input.surcharge, input.currency);
      const values: Record<string, string | number> = {
        mode: 'payment',
        success_url: input.successUrl,
        cancel_url: input.cancelUrl,
        client_reference_id: input.chargeId,
        'line_items[0][quantity]': 1,
        'line_items[0][price_data][currency]': currency,
        'line_items[0][price_data][unit_amount]': principalMinor,
        'line_items[0][price_data][product_data][name]': input.description.slice(0, 250),
        'metadata[habitta_charge_id]': input.chargeId,
        'metadata[habitta_payment_id]': input.paymentId,
        'metadata[habitta_condominium_id]': input.condominiumId,
        'payment_intent_data[metadata][habitta_charge_id]': input.chargeId,
        'payment_intent_data[metadata][habitta_payment_id]': input.paymentId,
        'payment_intent_data[metadata][habitta_condominium_id]': input.condominiumId,
      };
      if (surchargeMinor > 0) {
        values['line_items[1][quantity]'] = 1;
        values['line_items[1][price_data][currency]'] = currency;
        values['line_items[1][price_data][unit_amount]'] = surchargeMinor;
        values['line_items[1][price_data][product_data][name]'] = 'Costo de procesamiento del pago';
      }
      const session = await request<{ id: string; url: string; payment_intent: string | null }>(
        'POST',
        '/checkout/sessions',
        {
          account: input.accountId,
          idempotencyKey: input.idempotencyKey,
          form: encodeForm(values),
        },
      );
      return { sessionId: session.id, url: session.url, paymentIntentId: session.payment_intent };
    },

    /** Real fee and net for a payment, from its balance transaction (F4). */
    async retrieveChargeBalance(
      accountId: string,
      paymentIntentId: string,
    ): Promise<ChargeBalance | null> {
      const intent = await request<unknown>(
        'GET',
        `/payment_intents/${encodeURIComponent(paymentIntentId)}?expand[]=latest_charge.balance_transaction`,
        { account: accountId },
      );
      return parseChargeBalance(intent);
    },

    async listPayoutBalanceTransactions(accountId: string, payoutId: string) {
      const ids: string[] = [];
      let startingAfter: string | undefined;
      for (let page = 0; page < 20; page += 1) {
        const query = new URLSearchParams({ payout: payoutId, limit: '100' });
        if (startingAfter) query.set('starting_after', startingAfter);
        const list = await request<{ data: { id: string }[]; has_more: boolean }>(
          'GET',
          `/balance_transactions?${query.toString()}`,
          { account: accountId },
        );
        ids.push(...list.data.map((item) => item.id));
        if (!list.has_more || list.data.length === 0) break;
        startingAfter = list.data[list.data.length - 1]?.id;
      }
      return ids;
    },
  };
};

export type StripeConnectAdapter = ReturnType<typeof createStripeConnectAdapter>;

/** Verifies the Connect webhook with its own secret; never the SaaS billing secret (STR-05). */
export const verifyConnectWebhook = async (
  env: ConnectBindings,
  rawBody: string,
  signature: string | null,
) => {
  const secret = env.STRIPE_CONNECT_WEBHOOK_SECRET?.trim();
  if (!secret) throw new StripeConnectUnavailableError('Stripe Connect webhook is not configured.');
  await verifyStripeSignature(rawBody, signature, secret);
  return JSON.parse(rawBody) as StripeConnectEvent;
};

export type StripeConnectEvent = {
  id: string;
  type: string;
  account?: string;
  livemode: boolean;
  created: number;
  data: { object: Record<string, unknown> };
};

/** Maps a Stripe event to the provider-neutral event the database applies (sec. 11). */
export const normalizeConnectEvent = (event: StripeConnectEvent) => {
  const object = event.data.object;
  const metadata = (object.metadata ?? {}) as Record<string, string>;
  const currency = typeof object.currency === 'string' ? object.currency.toUpperCase() : null;
  const money = (minor: unknown) =>
    currency && typeof minor === 'number' ? fromMinorUnits(minor, currency) : null;
  switch (event.type) {
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded':
      if (event.type === 'checkout.session.completed' && object.payment_status !== 'paid')
        return null;
      return {
        type: 'payment.succeeded',
        data: {
          charge_id:
            metadata.habitta_charge_id ??
            (object.client_reference_id as string | undefined) ??
            null,
          payment_intent_id: object.payment_intent ?? null,
          amount: money(object.amount_total),
          currency,
        },
      };
    case 'checkout.session.async_payment_failed':
    case 'checkout.session.expired':
      return {
        type: 'payment.failed',
        data: {
          charge_id:
            metadata.habitta_charge_id ??
            (object.client_reference_id as string | undefined) ??
            null,
          payment_intent_id: object.payment_intent ?? null,
          failure_reason:
            event.type === 'checkout.session.expired' ? 'checkout_expired' : 'async_payment_failed',
        },
      };
    case 'payment_intent.payment_failed':
      return {
        type: 'payment.failed',
        data: {
          charge_id: metadata.habitta_charge_id ?? null,
          payment_intent_id: object.id,
          failure_reason:
            ((object.last_payment_error ?? {}) as { code?: string }).code ?? 'payment_failed',
        },
      };
    case 'charge.refunded':
      return {
        type: 'charge.refunded',
        data: {
          payment_intent_id: object.payment_intent ?? null,
          amount_refunded: money(object.amount_refunded),
        },
      };
    case 'charge.dispute.created':
      return {
        type: 'charge.dispute.created',
        data: { payment_intent_id: object.payment_intent ?? null, amount: money(object.amount) },
      };
    case 'charge.dispute.closed':
      return {
        type: 'charge.dispute.closed',
        data: {
          payment_intent_id: object.payment_intent ?? null,
          outcome: object.status === 'won' ? 'won' : 'lost',
        },
      };
    default:
      return null;
  }
};

export const sha256Hex = async (text: string) => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
};
