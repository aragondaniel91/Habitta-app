/*
 * CR-P: the condominium's own payment provider (Stripe Connect, direct charges). The money of each
 * card payment lands in the condominium's Stripe account; Habitta never holds it. Every decision
 * (who may connect, eligibility, amounts) is made in Postgres; this panel only explains and asks.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import type { Session } from '@supabase/supabase-js';
import { ConfirmDialog } from '../../components/Dialog';
import { Badge, Button, Field, Surface } from '../../components/ui';
import { apiRequest } from '../../lib/api';
import { previewProcessingFee, type FeeMode } from '../../lib/processing-fee';
import { useCondominiumRoles } from '../../lib/roles';
import { usePanelI18n, type PanelMessageKey } from './panels-i18n';

type ConnectionStatus =
  | 'pending'
  | 'onboarding'
  | 'verifying'
  | 'connected'
  | 'requires_attention'
  | 'disabled'
  | 'replaced';
type Connection = {
  connection_id: string;
  provider_key: string;
  display_name: string;
  environment: 'sandbox' | 'production';
  status: ConnectionStatus;
  account_reference: string | null;
  account_country_code: string | null;
  default_currency: string | null;
  supported_currencies: string[];
  charges_enabled: boolean;
  payouts_enabled: boolean;
  requirements_due: string[];
  disabled_reason: string | null;
  last_synced_at: string | null;
};
type Alert = {
  id: string;
  kind: string;
  message: string;
  created_at: string;
  acknowledged_at: string | null;
};
type ProvidersResponse = {
  environment: 'sandbox' | 'production';
  connectConfigured: boolean;
  connections: Connection[];
  alerts: Alert[];
};
type Charge = {
  charge_id: string;
  display_state: string;
  currency: string;
  principal_amount: string;
  surcharge_amount: string;
  gross_amount: string;
  actual_provider_fee: string | null;
  net_amount: string | null;
  reconciliation_difference: string | null;
  payout_status: string | null;
  created_at: string;
};

const STATUS_TONE: Record<ConnectionStatus, 'neutral' | 'success' | 'info' | 'warning'> = {
  pending: 'neutral',
  onboarding: 'info',
  verifying: 'info',
  connected: 'success',
  requires_attention: 'warning',
  disabled: 'neutral',
  replaced: 'neutral',
};

const CHARGE_STATES = [
  'initiated',
  'processing',
  'provider_confirmed',
  'pending_admin_approval',
  'approved',
  'settled',
  'refund',
  'dispute',
  'reversed',
  'failed',
  'canceled',
];

const money = (value: string | number | null, currency: string, locale = 'es-VE') =>
  value === null || value === undefined
    ? '—'
    : new Intl.NumberFormat(locale, { style: 'currency', currency }).format(Number(value));

export function PaymentProvidersPanel({
  condominiumId,
  session,
}: {
  condominiumId: string;
  session: Session;
}) {
  const roles = useCondominiumRoles();
  const canManage = roles.includes('condominium_admin') || roles.includes('accountant');
  const { t, locale, requestError } = usePanelI18n();
  const [data, setData] = useState<ProvidersResponse | null>(null);
  const [charges, setCharges] = useState<Charge[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirmation, setConfirmation] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    destructive?: boolean;
    action: () => void;
  } | null>(null);

  const base = `/v1/condominiums/${condominiumId}/payment-providers`;
  const refresh = useCallback(async () => {
    const [providers, chargeRows] = await Promise.all([
      apiRequest<ProvidersResponse>(base, session),
      apiRequest<Charge[]>(`${base}/charges`, session).catch(() => []),
    ]);
    setData(providers);
    setCharges(chargeRows);
  }, [base, session]);

  const active = useMemo(
    () =>
      data?.connections.find(
        (c) => !['disabled', 'replaced'].includes(c.status) && c.environment === data.environment,
      ) ?? null,
    [data],
  );

  useEffect(() => {
    let cancelled = false;
    void refresh().catch(() => {
      if (!cancelled) setError(t('providers.loadError'));
    });
    return () => {
      cancelled = true;
    };
  }, [refresh, t]);

  // Coming back from Stripe's onboarding: re-read the account once.
  useEffect(() => {
    if (!active) return;
    const params = new URLSearchParams(window.location.search);
    if (params.has('providerReturn') || params.has('providerRefresh')) {
      void apiRequest(`${base}/${active.connection_id}/sync`, session, { method: 'POST' })
        .then(refresh)
        .catch(() => undefined);
    }
  }, [active, base, refresh, session]);

  const run = async (action: () => Promise<unknown>, success: string) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
      setNotice(success);
      await refresh();
    } catch (cause) {
      setError(requestError(cause, 'providers.actionError'));
    } finally {
      setBusy(false);
    }
  };

  const startOnboarding = (replace = false) =>
    run(async () => {
      const response = await apiRequest<{ onboardingUrl: string }>(
        `${base}/stripe/onboarding`,
        session,
        {
          method: 'POST',
          body: JSON.stringify({ replace }),
        },
      );
      window.location.assign(response.onboardingUrl);
    }, t('providers.opening'));

  if (!data && !error)
    return (
      <Surface className="settings-panel">
        <p>{t('providers.loading')}</p>
      </Surface>
    );

  return (
    <Surface className="settings-panel payment-providers-panel">
      <header>
        <h2>{t('providers.title')}</h2>
        <p>{t('providers.intro')}</p>
        {data?.environment === 'sandbox' ? (
          <Badge tone="info">{t('providers.sandbox')}</Badge>
        ) : null}
      </header>

      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="form-success" role="status">
          {notice}
        </p>
      ) : null}
      {data && !data.connectConfigured ? (
        <p className="form-hint">{t('providers.notEnabled')}</p>
      ) : null}

      {!active ? (
        <div>
          <p>{t('providers.noAccount')}</p>
          {canManage && data?.connectConfigured ? (
            <Button disabled={busy} onClick={() => void startOnboarding(false)} type="button">
              {t('providers.connect')}
            </Button>
          ) : null}
        </div>
      ) : (
        <ConnectionCard
          busy={busy}
          canManage={canManage}
          connection={active}
          onContinue={() => void startOnboarding(false)}
          onDisable={() =>
            setConfirmation({
              title: t('providers.disable.title'),
              description: t('providers.disable.description'),
              confirmLabel: t('providers.disable.confirm'),
              destructive: true,
              action: () =>
                void run(
                  () =>
                    apiRequest(`${base}/${active.connection_id}/disable`, session, {
                      method: 'POST',
                    }),
                  t('providers.disabled'),
                ),
            })
          }
          onReplace={() =>
            setConfirmation({
              title: t('providers.replace.title'),
              description: t('providers.replace.description'),
              confirmLabel: t('providers.replace.confirm'),
              action: () => void startOnboarding(true),
            })
          }
          onSync={() =>
            void run(
              () => apiRequest(`${base}/${active.connection_id}/sync`, session, { method: 'POST' }),
              t('providers.synced'),
            )
          }
        />
      )}

      {active?.status === 'connected' && canManage ? (
        <FeePolicyForm
          busy={busy}
          connection={active}
          onActivate={(currency) =>
            run(
              () =>
                apiRequest(`${base}/${active.connection_id}/payment-methods`, session, {
                  method: 'POST',
                  body: JSON.stringify({ currency, displayName: `Tarjeta (${currency})` }),
                }),
              t('providers.activated', { currency }),
            )
          }
          onSave={(payload) =>
            run(
              () =>
                apiRequest(`${base}/${active.connection_id}/fee-policy`, session, {
                  method: 'PUT',
                  body: JSON.stringify(payload),
                }),
              t('providers.policySaved'),
            )
          }
        />
      ) : null}

      {data?.alerts.some((alert) => !alert.acknowledged_at) ? (
        <section aria-label={t('providers.alerts.label')}>
          <h3>{t('providers.alerts.title')}</h3>
          <ul>
            {data.alerts
              .filter((alert) => !alert.acknowledged_at)
              .map((alert) => (
                <li key={alert.id}>
                  <Badge tone="warning">{t('providers.alerts.attention')}</Badge> {alert.message}{' '}
                  <Button
                    onClick={() =>
                      void run(
                        () =>
                          apiRequest(`${base}/alerts/${alert.id}/acknowledge`, session, {
                            method: 'POST',
                          }),
                        t('providers.alerts.acknowledged'),
                      )
                    }
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    {t('providers.alerts.acknowledge')}
                  </Button>
                </li>
              ))}
          </ul>
        </section>
      ) : null}

      {charges.length ? (
        <section aria-label={t('providers.reconciliation.label')}>
          <h3>{t('providers.reconciliation.title')}</h3>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>{t('providers.col.date')}</th>
                  <th>{t('providers.col.state')}</th>
                  <th>{t('providers.col.principal')}</th>
                  <th>{t('providers.col.surcharge')}</th>
                  <th>{t('providers.col.gross')}</th>
                  <th>{t('providers.col.fee')}</th>
                  <th>{t('providers.col.net')}</th>
                  <th>{t('providers.col.difference')}</th>
                </tr>
              </thead>
              <tbody>
                {charges.map((charge) => (
                  <tr key={charge.charge_id}>
                    <td>{new Date(charge.created_at).toLocaleDateString(locale)}</td>
                    <td>
                      {CHARGE_STATES.includes(charge.display_state)
                        ? t(`providers.charge.${charge.display_state}` as PanelMessageKey)
                        : charge.display_state}
                    </td>
                    <td>{money(charge.principal_amount, charge.currency, locale)}</td>
                    <td>{money(charge.surcharge_amount, charge.currency, locale)}</td>
                    <td>{money(charge.gross_amount, charge.currency, locale)}</td>
                    <td>{money(charge.actual_provider_fee, charge.currency, locale)}</td>
                    <td>{money(charge.net_amount, charge.currency, locale)}</td>
                    <td>{money(charge.reconciliation_difference, charge.currency, locale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
      {confirmation ? (
        <ConfirmDialog
          confirmLabel={confirmation.confirmLabel}
          description={confirmation.description}
          destructive={confirmation.destructive ?? false}
          onCancel={() => setConfirmation(null)}
          onConfirm={() => {
            const { action } = confirmation;
            setConfirmation(null);
            action();
          }}
          title={confirmation.title}
        />
      ) : null}
    </Surface>
  );
}

function ConnectionCard({
  connection,
  canManage,
  busy,
  onContinue,
  onSync,
  onReplace,
  onDisable,
}: {
  connection: Connection;
  canManage: boolean;
  busy: boolean;
  onContinue: () => void;
  onSync: () => void;
  onReplace: () => void;
  onDisable: () => void;
}) {
  const { t } = usePanelI18n();
  const tone = STATUS_TONE[connection.status];
  return (
    <article className="payment-provider-card">
      <p>
        <Badge tone={tone}>{t(`providers.status.${connection.status}`)}</Badge>{' '}
        {t(`providers.status.${connection.status}.help`)}
      </p>
      <dl>
        <dt>{t('providers.card.account')}</dt>
        <dd>{connection.account_reference ?? '—'}</dd>
        <dt>{t('providers.card.country')}</dt>
        <dd>{connection.account_country_code ?? t('providers.card.countryPending')}</dd>
        <dt>{t('providers.card.currencies')}</dt>
        <dd>{connection.supported_currencies.join(', ') || '—'}</dd>
        <dt>{t('providers.card.charges')}</dt>
        <dd>{connection.charges_enabled ? t('providers.card.yes') : t('providers.card.notYet')}</dd>
        <dt>{t('providers.card.payouts')}</dt>
        <dd>{connection.payouts_enabled ? t('providers.card.yes') : t('providers.card.notYet')}</dd>
        {connection.requirements_due.length ? (
          <>
            <dt>{t('providers.card.requirements')}</dt>
            <dd>
              {t('providers.card.requirementsCount', { count: connection.requirements_due.length })}
            </dd>
          </>
        ) : null}
      </dl>
      {canManage ? (
        <div className="form-actions">
          {['onboarding', 'verifying', 'requires_attention', 'pending'].includes(
            connection.status,
          ) ? (
            <Button disabled={busy} onClick={onContinue} type="button">
              {t('providers.card.complete')}
            </Button>
          ) : null}
          <Button disabled={busy} onClick={onSync} type="button" variant="secondary">
            {t('providers.card.sync')}
          </Button>
          <Button disabled={busy} onClick={onReplace} type="button" variant="ghost">
            {t('providers.card.replace')}
          </Button>
          <Button disabled={busy} onClick={onDisable} type="button" variant="danger">
            {t('providers.card.disable')}
          </Button>
        </div>
      ) : null}
    </article>
  );
}

function FeePolicyForm({
  connection,
  busy,
  onSave,
  onActivate,
}: {
  connection: Connection;
  busy: boolean;
  onSave: (payload: Record<string, unknown>) => Promise<unknown>;
  onActivate: (currency: string) => Promise<unknown>;
}) {
  const { t, locale } = usePanelI18n();
  const currencies = connection.supported_currencies.length
    ? connection.supported_currencies
    : [connection.default_currency ?? 'USD'];
  const [currency, setCurrency] = useState(currencies[0] ?? 'USD');
  const [mode, setMode] = useState<FeeMode>('condominium_absorbs');
  const [share, setShare] = useState(50);
  const [percent, setPercent] = useState('');
  const [fixed, setFixed] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [basis, setBasis] = useState('');

  const bps = Math.round(Number(percent || '0') * 100);
  const example = previewProcessingFee({
    principal: 50,
    currency,
    mode,
    residentSharePercent: share,
    providerPercentBps: bps,
    providerFixed: Number(fixed || '0'),
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void onSave({
      currency,
      mode,
      residentSharePercent: mode === 'shared' ? share : undefined,
      providerPercentBps: bps,
      providerFixedAmount: Number(fixed || '0'),
      confirmSurchargeEligibility: mode === 'condominium_absorbs' ? false : confirmed,
      eligibilityBasis: mode === 'condominium_absorbs' ? undefined : basis,
    });
  };

  return (
    <form className="ux-form payment-fee-policy" onSubmit={submit}>
      <h3>{t('providers.fee.title')}</h3>
      <p className="form-hint">{t('providers.fee.hint')}</p>
      <Field label={t('providers.fee.currency')}>
        <select onChange={(event) => setCurrency(event.target.value)} value={currency}>
          {currencies.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t('providers.fee.percent')}>
        <input
          inputMode="decimal"
          min="0"
          onChange={(event) => setPercent(event.target.value)}
          required
          step="0.01"
          type="number"
          value={percent}
        />
      </Field>
      <Field label={t('providers.fee.fixed', { currency })}>
        <input
          inputMode="decimal"
          min="0"
          onChange={(event) => setFixed(event.target.value)}
          required
          step="0.01"
          type="number"
          value={fixed}
        />
      </Field>
      <fieldset>
        <legend>{t('providers.fee.payer')}</legend>
        <label>
          <input
            checked={mode === 'condominium_absorbs'}
            name="fee-mode"
            onChange={() => setMode('condominium_absorbs')}
            type="radio"
          />{' '}
          {t('providers.fee.condominium')}
        </label>
        <label>
          <input
            checked={mode === 'resident_pays'}
            name="fee-mode"
            onChange={() => setMode('resident_pays')}
            type="radio"
          />{' '}
          {t('providers.fee.resident')}
        </label>
        <label>
          <input
            checked={mode === 'shared'}
            name="fee-mode"
            onChange={() => setMode('shared')}
            type="radio"
          />{' '}
          {t('providers.fee.shared')}
        </label>
      </fieldset>
      {mode === 'shared' ? (
        <Field label={t('providers.fee.share')}>
          <input
            max="99"
            min="1"
            onChange={(event) => setShare(Number(event.target.value))}
            type="number"
            value={share}
          />
        </Field>
      ) : null}
      {mode !== 'condominium_absorbs' ? (
        <div className="notice">
          <p>{t('providers.fee.warning')}</p>
          <label>
            <input
              checked={confirmed}
              onChange={(event) => setConfirmed(event.target.checked)}
              type="checkbox"
            />{' '}
            {t('providers.fee.confirm')}
          </label>
          <Field label={t('providers.fee.basis')}>
            <textarea
              minLength={10}
              onChange={(event) => setBasis(event.target.value)}
              required
              value={basis}
            />
          </Field>
        </div>
      ) : null}
      <p aria-live="polite" className="form-hint">
        {t('providers.fee.example', {
          principal: money(50, currency, locale),
          gross: money(example.gross, currency, locale),
          surcharge:
            example.surcharge > 0
              ? t('providers.fee.exampleSurcharge', {
                  surcharge: money(example.surcharge, currency, locale),
                })
              : '',
          net: money(example.estimatedNet, currency, locale),
        })}
      </p>
      <div className="form-actions">
        <Button disabled={busy} type="submit">
          {t('providers.fee.save')}
        </Button>
        <Button
          disabled={busy}
          onClick={() => void onActivate(currency)}
          type="button"
          variant="secondary"
        >
          {t('providers.fee.activate', { currency })}
        </Button>
      </div>
    </form>
  );
}
