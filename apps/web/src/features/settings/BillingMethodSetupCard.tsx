import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { PaymentsIcon } from '../../components/icons';
import { Badge, Button, Surface } from '../../components/ui';
import { ApiRequestError } from '../../lib/api';
import {
  clearBillingSetupIntent,
  safeBillingRedirectUrl,
  startBillingSetup,
} from '../../lib/billing';
import type { CommercialSummary } from '../../lib/commercial';
import { usePanelI18n } from './panels-i18n';
import './billing-method-setup.css';

type Props = {
  condominiumId: string;
  session: Session;
  canManageBilling: boolean;
  // Fetched once by the dedicated billing parent and passed down here, so this card and
  // CommercialSummaryCard read the same authoritative commercial state.
  summary: CommercialSummary | null;
  refresh: () => Promise<CommercialSummary>;
};

const clearReturnState = () => {
  const url = new URL(window.location.href);
  url.searchParams.delete('billingSetup');
  url.searchParams.delete('attempt');
  window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
};

export function BillingMethodSetupCard({
  canManageBilling,
  condominiumId,
  session,
  summary,
  refresh,
}: Props) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { t, requestError } = usePanelI18n();

  useEffect(() => {
    const returnState = new URLSearchParams(window.location.search).get('billingSetup');
    if (!returnState) return;

    if (returnState === 'cancelled') {
      clearBillingSetupIntent(condominiumId);
      setNotice(t('billing.method.cancelled'));
      clearReturnState();
      return;
    }
    if (returnState !== 'success') return;

    let cancelled = false;
    let timer: number | undefined;
    let attempt = 0;
    setNotice(t('billing.method.confirming'));

    const poll = async () => {
      attempt += 1;
      try {
        const value = await refresh();
        if (cancelled) return;
        if (value.billing_method_ready) {
          clearBillingSetupIntent(condominiumId);
          setNotice(t('billing.method.confirmed'));
          clearReturnState();
          return;
        }
      } catch {
        // Webhook confirmation is authoritative; a transient read failure can be retried here.
      }
      if (!cancelled && attempt < 6) timer = window.setTimeout(() => void poll(), 1500);
      if (!cancelled && attempt >= 6) {
        setNotice(t('billing.method.slow'));
      }
    };

    void poll();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [condominiumId, refresh, t]);

  if (
    !summary?.found ||
    !summary.has_term ||
    (!summary.billing_consent_recorded && summary.commercial_status !== 'confirmed')
  ) {
    return null;
  }

  const ready = summary.billing_method_ready;
  const trialing = summary.status === 'trialing';

  const beginSetup = async () => {
    if (!canManageBilling || loading) return;
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const result = await startBillingSetup(condominiumId, session);
      if (result.billingMethodReady || result.status === 'ready') {
        await refresh();
        setNotice(t('billing.method.alreadyConfirmed'));
        return;
      }
      if (!result.action?.url) throw new Error(t('billing.method.noSession'));
      window.location.assign(safeBillingRedirectUrl(result.action.url));
    } catch (failure) {
      if (failure instanceof ApiRequestError && failure.status === 403) {
        setError(t('billing.method.ownerOnlyError'));
      } else {
        setError(requestError(failure, 'billing.method.error'));
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <Surface className="settings-panel settings-billing-method">
      <div className="settings-section-heading">
        <div>
          <span className="settings-kicker">{t('billing.method.kicker')}</span>
          <h2>{t('billing.method.title')}</h2>
          <p>
            {ready ? t('billing.method.readyDescription') : t('billing.method.pendingDescription')}
          </p>
        </div>
        <Badge tone={ready ? 'success' : 'warning'}>
          {ready ? t('billing.method.configured') : t('billing.method.pending')}
        </Badge>
      </div>

      <div className="settings-billing-method__security">
        <span aria-hidden="true">
          <PaymentsIcon size={20} />
        </span>
        <div>
          <strong>{ready ? t('billing.method.protected') : t('billing.method.hosted')}</strong>
          <p>{t('billing.method.security')}</p>
        </div>
      </div>

      {ready ? (
        <dl className="settings-account-details settings-billing-method__status">
          <div>
            <dt>{t('billing.method.title')}</dt>
            <dd>{t('billing.method.ready')}</dd>
          </div>
          <div>
            <dt>{t('billing.autoBill')}</dt>
            <dd>{summary.auto_bill_enabled ? t('billing.enabled') : t('billing.disabled')}</dd>
          </div>
        </dl>
      ) : (
        <div className="settings-billing-method__action">
          <div>
            <strong>
              {!canManageBilling
                ? t('billing.method.ownerRequiredTitle')
                : trialing
                  ? t('billing.method.noChargeToday')
                  : t('billing.method.noImmediateCharge')}
            </strong>
            <p>
              {canManageBilling ? t('billing.method.stripeNote') : t('billing.method.readOnlyNote')}
            </p>
          </div>
          <Button
            disabled={loading || !canManageBilling}
            onClick={() => void beginSetup()}
            type="button"
          >
            {loading
              ? t('billing.method.opening')
              : canManageBilling
                ? t('billing.method.configure')
                : t('billing.method.requiresOwner')}
          </Button>
        </div>
      )}

      {notice ? (
        <div className="settings-success-alert settings-billing-method__notice" role="status">
          {notice}
        </div>
      ) : null}
      {error ? (
        <div className="settings-inline-alert" role="alert">
          {error}
        </div>
      ) : null}
    </Surface>
  );
}
