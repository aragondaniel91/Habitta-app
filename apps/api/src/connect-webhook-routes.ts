/*
 * Habitta Connect webhook (CR-P F3/F4, sec. 11). Separate endpoint and secret from SaaS billing
 * (STR-05). Signature first, then environment: Stripe sends test events to live Connect endpoints
 * too, so a production Worker acknowledges and ignores test-mode events and a QA Worker ignores
 * live ones. Everything else is decided by service_apply_provider_event in Postgres, which is
 * idempotent per event id and validates account, condominium, currency and amount.
 */
import { Hono } from 'hono';
import { BillingProviderVerificationError } from './billing-provider-contract';
import { serviceRpc, syncAccount } from './payment-provider-routes';
import {
  StripeConnectUnavailableError,
  createStripeConnectAdapter,
  normalizeConnectEvent,
  providerEnvironmentFor,
  sha256Hex,
  verifyConnectWebhook,
  type ConnectBindings,
  type NormalizedAccount,
  type StripeConnectEvent,
} from './stripe-connect-adapter';

type AppEnvironment = { Bindings: ConnectBindings; Variables: { requestId: string } };

export const connectWebhookRoutes = new Hono<AppEnvironment>();

const apply = (
  env: ConnectBindings,
  environment: string,
  event: StripeConnectEvent,
  type: string,
  data: Record<string, unknown>,
  hash: string,
  eventId = event.id,
) =>
  serviceRpc<string>(env, 'service_apply_provider_event', {
    p_provider: 'stripe_connect',
    p_environment: environment,
    p_livemode: event.livemode,
    p_event_id: eventId,
    p_event_type: type,
    p_account_reference: event.account ?? null,
    p_occurred_at: new Date(event.created * 1000).toISOString(),
    p_payload_sha256: hash,
    p_data: data,
  });

const accountFromEvent = (
  object: Record<string, unknown>,
  livemode: boolean,
): NormalizedAccount => {
  const requirements = (object.requirements ?? {}) as {
    currently_due?: string[];
    disabled_reason?: string | null;
  };
  const external = (object.external_accounts ?? {}) as { data?: { currency?: string }[] };
  const currencies = new Set<string>();
  if (typeof object.default_currency === 'string')
    currencies.add(object.default_currency.toUpperCase());
  for (const item of external.data ?? [])
    if (item.currency) currencies.add(item.currency.toUpperCase());
  return {
    id: String(object.id),
    livemode,
    country: typeof object.country === 'string' ? object.country.toUpperCase() : null,
    defaultCurrency:
      typeof object.default_currency === 'string' ? object.default_currency.toUpperCase() : null,
    supportedCurrencies: [...currencies],
    chargesEnabled: Boolean(object.charges_enabled),
    payoutsEnabled: Boolean(object.payouts_enabled),
    detailsSubmitted: Boolean(object.details_submitted),
    capabilities: (object.capabilities ?? {}) as Record<string, string>,
    requirementsDue: Array.isArray(requirements.currently_due) ? requirements.currently_due : [],
    disabledReason: requirements.disabled_reason ?? null,
  };
};

connectWebhookRoutes.post('/stripe', async (c) => {
  const declaredLength = Number(c.req.header('Content-Length') ?? '0');
  if (Number.isFinite(declaredLength) && declaredLength > 1024 * 1024) {
    return c.json({ error: 'Payload too large' }, 413);
  }
  const rawBody = await c.req.text();
  let event: StripeConnectEvent;
  try {
    event = await verifyConnectWebhook(c.env, rawBody, c.req.header('Stripe-Signature') ?? null);
  } catch (error) {
    if (error instanceof StripeConnectUnavailableError)
      return c.json({ error: 'Connect unavailable' }, 503);
    if (error instanceof BillingProviderVerificationError)
      return c.json({ error: 'Invalid signature' }, 400);
    return c.json({ error: 'Invalid payload' }, 400);
  }

  const environment = providerEnvironmentFor(c.env);
  if (event.livemode !== (environment === 'production')) {
    // Never applied: test data cannot reach a production ledger and vice versa.
    return c.json({ received: true, outcome: 'ignored_other_mode' });
  }
  if (!event.account) return c.json({ received: true, outcome: 'ignored_platform_event' });

  const hash = await sha256Hex(rawBody);
  try {
    if (event.type === 'account.updated') {
      await syncAccount(c.env, environment, accountFromEvent(event.data.object, event.livemode));
      return c.json({ received: true, outcome: 'account_synced' });
    }

    if (event.type.startsWith('payout.')) {
      const payout = event.data.object as { id: string; arrival_date?: number };
      const stripe = createStripeConnectAdapter(c.env);
      const ids = await stripe.listPayoutBalanceTransactions(event.account, payout.id);
      const outcome = await apply(
        c.env,
        environment,
        event,
        event.type,
        {
          payout_id: payout.id,
          arrival_date: payout.arrival_date
            ? new Date(payout.arrival_date * 1000).toISOString().slice(0, 10)
            : null,
          balance_transaction_ids: ids,
        },
        hash,
      );
      return c.json({ received: true, outcome });
    }

    const normalized = normalizeConnectEvent(event);
    if (!normalized) return c.json({ received: true, outcome: 'ignored' });
    const outcome = await apply(c.env, environment, event, normalized.type, normalized.data, hash);

    // F4: once the charge is confirmed, record the real fee and net from Stripe's balance
    // transaction, as its own idempotent event (<event id>:balance). The confirmation is not done
    // until that is recorded: any failure answers 500 so Stripe retries, and the database answers
    // the retry with 'reconciliation_pending' (never 'duplicate') until the balance is recorded,
    // without applying the confirmation again.
    if (
      normalized.type === 'payment.succeeded' &&
      (outcome === 'processed' || outcome === 'reconciliation_pending')
    ) {
      const intentId = normalized.data.payment_intent_id;
      if (typeof intentId !== 'string' || !intentId) {
        throw new Error('confirmed charge without payment intent; reconciliation pending');
      }
      const balance = await createStripeConnectAdapter(c.env).retrieveChargeBalance(
        event.account,
        intentId,
      );
      // null: Stripe has no balance transaction yet. Unusable data throws in the adapter
      // (StripeConnectDataError) before any conversion. Either way nothing is recorded.
      if (!balance)
        throw new Error('balance transaction not available yet; reconciliation pending');
      const balanceOutcome = await apply(
        c.env,
        environment,
        event,
        'charge.balance',
        {
          payment_intent_id: intentId,
          balance_transaction_id: balance.balanceTransactionId,
          // Gross and currency let the database check the same contract on its side.
          currency: balance.currency,
          amount: balance.amount,
          fee: balance.fee,
          net: balance.net,
        },
        hash,
        `${event.id}:balance`,
      );
      // 'duplicate': a concurrent retry recorded it first. Anything else leaves it pending.
      if (balanceOutcome !== 'processed' && balanceOutcome !== 'duplicate') {
        throw new Error(`balance not recorded (${balanceOutcome}); reconciliation pending`);
      }
      return c.json({
        received: true,
        outcome: outcome === 'processed' ? outcome : 'reconciliation_recovered',
      });
    }
    return c.json({ received: true, outcome });
  } catch (error) {
    console.error({
      event: 'connect_webhook_failed',
      stripeEvent: event.id,
      type: event.type,
      error: error instanceof Error ? error.message : 'unknown',
    });
    // 500 lets Stripe retry; the database side is idempotent per event id.
    return c.json({ error: 'processing_failed' }, 500);
  }
});
