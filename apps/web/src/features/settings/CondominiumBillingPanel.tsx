import { useCallback, useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { PaymentsIcon } from '../../components/icons';
import { Badge, Surface } from '../../components/ui';
import { loadCommercialSummary } from '../../lib/commercial';
import type { CommercialSummary } from '../../lib/commercial';
import { useCondominiumRoles } from '../../lib/roles';
import { BillingMethodSetupCard } from './BillingMethodSetupCard';
import { CommercialSummaryCard } from './CommercialSummaryCard';
import { getBillingManagementCapability } from './billing-capability';
import { usePanelI18n } from './panels-i18n';
import './condominium-billing-panel.css';

type Props = {
  condominiumId: string;
  condominiumName: string;
  session: Session;
};

export function CondominiumBillingPanel({ condominiumId, condominiumName, session }: Props) {
  const roles = useCondominiumRoles();
  const canViewCommercial = roles.includes('condominium_admin');
  const [summary, setSummary] = useState<CommercialSummary | null>(null);
  const [canManageBilling, setCanManageBilling] = useState(false);
  const [loading, setLoading] = useState(canViewCommercial);
  const [error, setError] = useState('');
  const { t } = usePanelI18n();

  const refreshCommercialSummary = useCallback(async () => {
    const value = await loadCommercialSummary(condominiumId);
    setSummary(value);
    return value;
  }, [condominiumId]);

  useEffect(() => {
    if (!canViewCommercial) {
      setSummary(null);
      setCanManageBilling(false);
      setLoading(false);
      setError('');
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError('');
    void Promise.allSettled([
      refreshCommercialSummary(),
      getBillingManagementCapability(condominiumId, session),
    ]).then(([summaryResult, capabilityResult]) => {
      if (cancelled) return;
      if (summaryResult.status === 'rejected') {
        setSummary(null);
        setError(t('billing.loadError'));
      }
      if (capabilityResult.status === 'fulfilled') {
        setCanManageBilling(capabilityResult.value.canManageBilling);
      } else {
        setCanManageBilling(false);
      }
      setLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [canViewCommercial, condominiumId, refreshCommercialSummary, session, t]);

  if (!canViewCommercial) return null;

  return (
    <section
      aria-labelledby="settings-billing-title"
      className="settings-commercial-section"
      id="plan-facturacion"
    >
      <div className="settings-commercial-section__header">
        <div>
          <span className="settings-kicker">{t('billing.kicker')}</span>
          <h2 id="settings-billing-title">{t('billing.title')}</h2>
          <p>{t('billing.description', { condominium: condominiumName })}</p>
        </div>
        <Badge tone={canManageBilling ? 'success' : 'neutral'}>
          {canManageBilling ? t('billing.manageable') : t('billing.readOnly')}
        </Badge>
      </div>

      <div className="settings-commercial-section__scope-note">
        <span aria-hidden="true" className="settings-commercial-section__scope-icon">
          <PaymentsIcon size={18} />
        </span>
        <div>
          <strong>{t('billing.scopeTitle')}</strong>
          <span>{t('billing.scope')}</span>
        </div>
      </div>

      {loading ? (
        <Surface className="settings-panel settings-commercial-section__loading">
          {t('billing.loading')}
        </Surface>
      ) : null}

      {error ? (
        <div className="settings-inline-alert" role="alert">
          {error}
        </div>
      ) : null}

      {!loading && summary ? (
        <div className="settings-commercial-section__grid">
          <CommercialSummaryCard
            condominiumId={condominiumId}
            setSummary={setSummary}
            summary={summary}
          />
          <BillingMethodSetupCard
            canManageBilling={canManageBilling}
            condominiumId={condominiumId}
            refresh={refreshCommercialSummary}
            session={session}
            summary={summary}
          />
        </div>
      ) : null}
    </section>
  );
}
