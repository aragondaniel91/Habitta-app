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

const STATUS: Record<
  ConnectionStatus,
  { label: string; tone: 'neutral' | 'success' | 'info' | 'warning'; help: string }
> = {
  pending: {
    label: 'Sin iniciar',
    tone: 'neutral',
    help: 'Todavía no se creó la cuenta en Stripe.',
  },
  onboarding: {
    label: 'Faltan datos',
    tone: 'info',
    help: 'Stripe necesita que completes los datos del condominio y su cuenta bancaria.',
  },
  verifying: {
    label: 'En verificación',
    tone: 'info',
    help: 'Stripe está revisando la información. Puede tardar unos días.',
  },
  connected: {
    label: 'Lista para cobrar',
    tone: 'success',
    help: 'La cuenta puede recibir pagos con tarjeta.',
  },
  requires_attention: {
    label: 'Requiere atención',
    tone: 'warning',
    help: 'Stripe pidió algo más. Los pagos con tarjeta están pausados hasta resolverlo.',
  },
  disabled: { label: 'Desactivada', tone: 'neutral', help: 'Esta conexión ya no se usa.' },
  replaced: {
    label: 'Sustituida',
    tone: 'neutral',
    help: 'Se reemplazó por otra cuenta; su historial se conserva.',
  },
};

const DISPLAY_STATE: Record<string, string> = {
  initiated: 'Pago iniciado',
  processing: 'En proceso',
  provider_confirmed: 'Cobro confirmado por Stripe',
  pending_admin_approval: 'Pendiente de aprobación',
  approved: 'Pago aprobado',
  settled: 'Liquidado en el banco',
  refund: 'Reembolso',
  dispute: 'Disputa',
  reversed: 'Reversado',
  failed: 'Fallido',
  canceled: 'Cancelado',
};

const money = (value: string | number | null, currency: string) =>
  value === null || value === undefined
    ? '—'
    : new Intl.NumberFormat('es-VE', { style: 'currency', currency }).format(Number(value));

export function PaymentProvidersPanel({
  condominiumId,
  session,
}: {
  condominiumId: string;
  session: Session;
}) {
  const roles = useCondominiumRoles();
  const canManage = roles.includes('condominium_admin') || roles.includes('accountant');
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
      if (!cancelled) setError('No pudimos cargar la configuración de pagos con tarjeta.');
    });
    return () => {
      cancelled = true;
    };
  }, [refresh]);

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
      setError(cause instanceof Error ? cause.message : 'No se pudo completar la acción.');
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
    }, 'Abriendo Stripe…');

  if (!data && !error)
    return (
      <Surface className="settings-panel">
        <p>Cargando pagos con tarjeta…</p>
      </Surface>
    );

  return (
    <Surface className="settings-panel payment-providers-panel">
      <header>
        <h2>Pagos con tarjeta (Stripe)</h2>
        <p>
          Los residentes pagan con tarjeta y el dinero llega directamente a la cuenta Stripe del
          condominio. Habitta no recibe ni guarda esos fondos. Cada pago sigue necesitando tu
          aprobación, como hoy.
        </p>
        {data?.environment === 'sandbox' ? (
          <Badge tone="info">Modo de prueba: no se cobra dinero real</Badge>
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
        <p className="form-hint">
          Los pagos con tarjeta todavía no están habilitados en este entorno de Habitta.
        </p>
      ) : null}

      {!active ? (
        <div>
          <p>El condominio aún no tiene una cuenta Stripe conectada.</p>
          {canManage && data?.connectConfigured ? (
            <Button disabled={busy} onClick={() => void startOnboarding(false)} type="button">
              Conectar la cuenta Stripe del condominio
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
              title: 'Desactivar pagos con tarjeta',
              description:
                'Los residentes ya no podrán pagar con tarjeta. Los pagos anteriores y su historial se conservan.',
              confirmLabel: 'Desactivar',
              destructive: true,
              action: () =>
                void run(
                  () =>
                    apiRequest(`${base}/${active.connection_id}/disable`, session, {
                      method: 'POST',
                    }),
                  'Conexión desactivada.',
                ),
            })
          }
          onReplace={() =>
            setConfirmation({
              title: 'Sustituir la cuenta Stripe',
              description:
                'La cuenta actual deja de usarse y se conserva con todo su historial. Después conectarás la nueva.',
              confirmLabel: 'Sustituir',
              action: () => void startOnboarding(true),
            })
          }
          onSync={() =>
            void run(
              () => apiRequest(`${base}/${active.connection_id}/sync`, session, { method: 'POST' }),
              'Estado actualizado.',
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
              `Pago con tarjeta activado en ${currency}.`,
            )
          }
          onSave={(payload) =>
            run(
              () =>
                apiRequest(`${base}/${active.connection_id}/fee-policy`, session, {
                  method: 'PUT',
                  body: JSON.stringify(payload),
                }),
              'Política de comisión guardada.',
            )
          }
        />
      ) : null}

      {data?.alerts.some((alert) => !alert.acknowledged_at) ? (
        <section aria-label="Alertas de pagos con tarjeta">
          <h3>Alertas</h3>
          <ul>
            {data.alerts
              .filter((alert) => !alert.acknowledged_at)
              .map((alert) => (
                <li key={alert.id}>
                  <Badge tone="warning">Atención</Badge> {alert.message}{' '}
                  <Button
                    onClick={() =>
                      void run(
                        () =>
                          apiRequest(`${base}/alerts/${alert.id}/acknowledge`, session, {
                            method: 'POST',
                          }),
                        'Alerta marcada como revisada.',
                      )
                    }
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    Marcar como revisada
                  </Button>
                </li>
              ))}
          </ul>
        </section>
      ) : null}

      {charges.length ? (
        <section aria-label="Conciliación de pagos con tarjeta">
          <h3>Conciliación</h3>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Estado</th>
                  <th>Cuotas</th>
                  <th>Recargo</th>
                  <th>Total cobrado</th>
                  <th>Comisión real</th>
                  <th>Neto</th>
                  <th>Diferencia</th>
                </tr>
              </thead>
              <tbody>
                {charges.map((charge) => (
                  <tr key={charge.charge_id}>
                    <td>{new Date(charge.created_at).toLocaleDateString('es-VE')}</td>
                    <td>{DISPLAY_STATE[charge.display_state] ?? charge.display_state}</td>
                    <td>{money(charge.principal_amount, charge.currency)}</td>
                    <td>{money(charge.surcharge_amount, charge.currency)}</td>
                    <td>{money(charge.gross_amount, charge.currency)}</td>
                    <td>{money(charge.actual_provider_fee, charge.currency)}</td>
                    <td>{money(charge.net_amount, charge.currency)}</td>
                    <td>{money(charge.reconciliation_difference, charge.currency)}</td>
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
  const status = STATUS[connection.status];
  return (
    <article className="payment-provider-card">
      <p>
        <Badge tone={status.tone}>{status.label}</Badge> {status.help}
      </p>
      <dl>
        <dt>Cuenta</dt>
        <dd>{connection.account_reference ?? '—'}</dd>
        <dt>País de registro de la cuenta</dt>
        <dd>{connection.account_country_code ?? 'Lo indicará Stripe'}</dd>
        <dt>Monedas</dt>
        <dd>{connection.supported_currencies.join(', ') || '—'}</dd>
        <dt>Puede cobrar</dt>
        <dd>{connection.charges_enabled ? 'Sí' : 'Todavía no'}</dd>
        <dt>Puede liquidar al banco</dt>
        <dd>{connection.payouts_enabled ? 'Sí' : 'Todavía no'}</dd>
        {connection.requirements_due.length ? (
          <>
            <dt>Stripe pide</dt>
            <dd>{connection.requirements_due.length} dato(s) pendiente(s)</dd>
          </>
        ) : null}
      </dl>
      {canManage ? (
        <div className="form-actions">
          {['onboarding', 'verifying', 'requires_attention', 'pending'].includes(
            connection.status,
          ) ? (
            <Button disabled={busy} onClick={onContinue} type="button">
              Completar datos en Stripe
            </Button>
          ) : null}
          <Button disabled={busy} onClick={onSync} type="button" variant="secondary">
            Actualizar estado
          </Button>
          <Button disabled={busy} onClick={onReplace} type="button" variant="ghost">
            Sustituir cuenta
          </Button>
          <Button disabled={busy} onClick={onDisable} type="button" variant="danger">
            Desactivar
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
      <h3>¿Quién paga la comisión de la tarjeta?</h3>
      <p className="form-hint">
        Escribe la tarifa que figura en tu contrato con Stripe. Habitta no cobra comisión por cada
        pago.
      </p>
      <Field label="Moneda">
        <select onChange={(event) => setCurrency(event.target.value)} value={currency}>
          {currencies.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Comisión del proveedor (%)">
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
      <Field label={`Cargo fijo por pago (${currency})`}>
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
        <legend>La comisión la paga</legend>
        <label>
          <input
            checked={mode === 'condominium_absorbs'}
            name="fee-mode"
            onChange={() => setMode('condominium_absorbs')}
            type="radio"
          />{' '}
          El condominio
        </label>
        <label>
          <input
            checked={mode === 'resident_pays'}
            name="fee-mode"
            onChange={() => setMode('resident_pays')}
            type="radio"
          />{' '}
          El residente
        </label>
        <label>
          <input
            checked={mode === 'shared'}
            name="fee-mode"
            onChange={() => setMode('shared')}
            type="radio"
          />{' '}
          Se comparte
        </label>
      </fieldset>
      {mode === 'shared' ? (
        <Field label="Porcentaje que paga el residente">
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
          <p>
            Cobrar la comisión al residente no está permitido en todos los países, cuentas o tipos
            de tarjeta. Solo actívalo si lo confirmaste con Stripe o con tu asesor.
          </p>
          <label>
            <input
              checked={confirmed}
              onChange={(event) => setConfirmed(event.target.checked)}
              type="checkbox"
            />{' '}
            Confirmo que está permitido para esta cuenta, país y método de pago
          </label>
          <Field label="¿En qué te basas? (queda registrado)">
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
        Ejemplo con una cuota de {money(50, currency)}: el residente paga{' '}
        {money(example.gross, currency)}
        {example.surcharge > 0
          ? ` (incluye ${money(example.surcharge, currency)} de comisión)`
          : ''}{' '}
        y el condominio recibe aproximadamente {money(example.estimatedNet, currency)}.
      </p>
      <div className="form-actions">
        <Button disabled={busy} type="submit">
          Guardar política
        </Button>
        <Button
          disabled={busy}
          onClick={() => void onActivate(currency)}
          type="button"
          variant="secondary"
        >
          Activar pago con tarjeta en {currency}
        </Button>
      </div>
    </form>
  );
}
