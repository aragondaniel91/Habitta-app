import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { CheckCircleIcon, PaymentsIcon } from '../../components/icons';
import { Badge, Button, Skeleton, Surface } from '../../components/ui';
import { apiRequest } from '../../lib/api';
import { collectAllPages, financialPagePath, type PaginatedResponse } from '../../lib/pagination';
import type { PaymentMethod } from '../payments/types';
import type { TreasuryAccount } from '../treasury/types';
import { PaymentProvidersPanel } from './PaymentProvidersPanel';
import { hasMessage, useSettingsI18n, type SettingsMessageKey } from './i18n';

/*
 * Release E — Payment Collection: how the condominium receives its residents' payments. It is a
 * read model over what already exists (payment methods from Payments, accounts from Treasury,
 * provider state from the payment-provider API) and links to where each is managed, so nothing is
 * configured twice. The technical connector catalog moved to Super Admin → Payment integrations;
 * no credential is ever requested here and no provider is activated from here.
 */

export type CollectionFamily = 'transfer' | 'manual' | 'electronic';

const FAMILY_BY_TYPE: Record<string, CollectionFamily> = {
  bank_transfer: 'transfer',
  pago_movil: 'transfer',
  zelle: 'transfer',
  international_transfer: 'transfer',
  cash: 'manual',
  paypal_manual: 'manual',
  other: 'manual',
  card_processor: 'electronic',
};

export function collectionFamily(methodType: string): CollectionFamily {
  return FAMILY_BY_TYPE[methodType] ?? 'manual';
}

export function groupPaymentMethods(methods: readonly PaymentMethod[]) {
  const groups: Record<CollectionFamily, PaymentMethod[]> = {
    transfer: [],
    manual: [],
    electronic: [],
  };
  for (const method of methods) groups[collectionFamily(method.method_type)].push(method);
  for (const family of Object.keys(groups) as CollectionFamily[]) {
    groups[family].sort(
      (left, right) =>
        Number(right.is_active) - Number(left.is_active) ||
        left.display_name.localeCompare(right.display_name),
    );
  }
  return groups;
}

type ProvidersResponse = { environment: 'sandbox' | 'production'; connectConfigured: boolean };
type Preparation = {
  id: string;
  provider_key: string;
  display_label: string;
  environment: 'sandbox' | 'production';
  connection_status: 'pending' | 'disabled';
  connector_country_code: string | null;
};
type Assignment = { condominium_collection_provider_connections: Preparation | null };

type Props = {
  condominiumId: string;
  session: Session;
  canOpenTreasury: boolean;
  onOpenModule?: ((module: 'payments' | 'treasury', search?: string) => void) | undefined;
};

type Loaded = {
  methods: PaymentMethod[] | null;
  accounts: TreasuryAccount[] | null;
  providers: ProvidersResponse | null;
  preparations: Preparation[];
};

const PAGE_SIZE = 100;

export function PaymentCollectionSection({
  condominiumId,
  session,
  canOpenTreasury,
  onOpenModule,
}: Props) {
  const { t } = useSettingsI18n();
  const [data, setData] = useState<Loaded | null>(null);
  const [busyId, setBusyId] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const base = `/v1/condominiums/${condominiumId}`;
    const [methods, accounts, providers, assignments] = await Promise.allSettled([
      collectAllPages((page) =>
        apiRequest<PaginatedResponse<PaymentMethod>>(
          financialPagePath(`${base}/payment-methods`, page, PAGE_SIZE),
          session,
        ),
      ),
      canOpenTreasury
        ? apiRequest<TreasuryAccount[]>(`${base}/treasury/accounts`, session)
        : Promise.reject(new Error('no-treasury')),
      apiRequest<ProvidersResponse>(`${base}/payment-providers`, session),
      apiRequest<Assignment[]>(`${base}/collection-connectors`, session),
    ]);
    return {
      methods: methods.status === 'fulfilled' ? methods.value : null,
      accounts: accounts.status === 'fulfilled' ? accounts.value : null,
      providers: providers.status === 'fulfilled' ? providers.value : null,
      preparations:
        assignments.status === 'fulfilled'
          ? assignments.value.flatMap((item) =>
              item.condominium_collection_provider_connections
                ? [item.condominium_collection_provider_connections]
                : [],
            )
          : [],
    } satisfies Loaded;
  }, [canOpenTreasury, condominiumId, session]);

  useEffect(() => {
    let cancelled = false;
    setData(null);
    setNotice('');
    setError('');
    void load().then((value) => {
      if (!cancelled) setData(value);
    });
    return () => {
      cancelled = true;
    };
  }, [load]);

  const disablePreparation = async (preparation: Preparation) => {
    setBusyId(preparation.id);
    setNotice('');
    setError('');
    try {
      await apiRequest(
        `/v1/condominiums/${condominiumId}/collection-connectors/${preparation.id}/disable`,
        session,
        { method: 'POST' },
      );
      setData(await load());
      setNotice(t('collection.prepared.done', { label: preparation.display_label }));
    } catch {
      setError(t('collection.prepared.error'));
    } finally {
      setBusyId('');
    }
  };

  if (!data) {
    return (
      <div
        aria-busy="true"
        aria-label={t('common.loadingSection')}
        className="settings-section-stack"
      >
        <Skeleton className="settings-panel-skeleton" />
      </div>
    );
  }

  const groups = data.methods ? groupPaymentMethods(data.methods) : null;
  const activeAccounts = data.accounts?.filter((account) => account.is_active) ?? [];
  const connectAvailable = Boolean(data.providers?.connectConfigured);

  const family = (id: CollectionFamily, extra?: ReactNode) => {
    const methods = groups?.[id] ?? [];
    const active = methods.filter((method) => method.is_active).length;
    return (
      <Surface className="settings-panel settings-collection-family" key={id}>
        <div className="settings-section-heading">
          <div>
            <h3>{t(`collection.family.${id}` as SettingsMessageKey)}</h3>
            <p className="settings-muted">{t(`collection.family.${id}.d` as SettingsMessageKey)}</p>
          </div>
          {groups ? (
            <Badge tone={active ? 'success' : 'neutral'}>
              {t('collection.count', { active, total: methods.length })}
            </Badge>
          ) : null}
        </div>
        {!groups ? (
          <p className="settings-inline-alert" role="alert">
            {t('collection.error.methods')}
          </p>
        ) : methods.length ? (
          <ul className="settings-collection-list">
            {methods.map((method) => (
              <li key={method.id} data-inactive={!method.is_active || undefined}>
                <div>
                  <strong>{method.display_name}</strong>
                  <small>
                    {hasMessage(`collection.type.${method.method_type}`)
                      ? t(`collection.type.${method.method_type}` as SettingsMessageKey)
                      : method.method_type}{' '}
                    · {method.currency_code}
                    {method.requires_reference ? ` · ${t('collection.requiresReference')}` : ''}
                    {method.requires_proof ? ` · ${t('collection.requiresProof')}` : ''}
                  </small>
                </div>
                <Badge tone={method.is_active ? 'success' : 'neutral'}>
                  {method.is_active ? t('collection.active') : t('collection.inactive')}
                </Badge>
              </li>
            ))}
          </ul>
        ) : (
          <p className="settings-muted">{t('collection.none')}</p>
        )}
        {extra}
      </Surface>
    );
  };

  return (
    <div className="settings-section-stack">
      <Surface className="settings-panel">
        <div className="settings-section-heading">
          <div>
            <span className="settings-kicker">{t('collection.kicker')}</span>
            <h2>{t('collection.title')}</h2>
            <p className="settings-muted">{t('collection.description')}</p>
          </div>
          <span aria-hidden="true" className="settings-heading-icon">
            <PaymentsIcon size={22} />
          </span>
        </div>
        <p className="settings-scope-note" role="note">
          {t('collection.scope')}
        </p>
        {onOpenModule ? (
          <div className="settings-link-row">
            <Button
              onClick={() => onOpenModule('payments', 'tab=methods')}
              type="button"
              variant="secondary"
            >
              {t('collection.manage')}
            </Button>
          </div>
        ) : null}
      </Surface>

      {notice ? (
        <div className="settings-success-alert" role="status">
          <CheckCircleIcon size={17} /> {notice}
        </div>
      ) : null}
      {error ? (
        <div className="settings-inline-alert" role="alert">
          {error}
        </div>
      ) : null}

      <div className="settings-collection-grid">
        {family(
          'transfer',
          <div className="settings-subsection">
            <h4>{t('collection.treasury.title')}</h4>
            <p className="settings-muted">{t('collection.treasury.description')}</p>
            {!canOpenTreasury ? (
              <p className="settings-muted">{t('collection.treasury.unavailable')}</p>
            ) : data.accounts ? (
              <p>
                <strong>
                  {activeAccounts.length
                    ? t('collection.treasury.count', { count: activeAccounts.length })
                    : t('collection.treasury.none')}
                </strong>
              </p>
            ) : null}
            {canOpenTreasury && onOpenModule ? (
              <Button
                onClick={() => onOpenModule('treasury')}
                size="sm"
                type="button"
                variant="ghost"
              >
                {t('collection.treasury.manage')}
              </Button>
            ) : null}
          </div>,
        )}
        {family('manual')}
      </div>

      <Surface className="settings-panel settings-collection-family">
        <div className="settings-section-heading">
          <div>
            <h3>{t('collection.family.electronic')}</h3>
            <p className="settings-muted">{t('collection.family.electronic.d')}</p>
          </div>
        </div>
        <article className="settings-provider-status">
          <div>
            <strong>{t('collection.stripe.name')}</strong>
            <small>
              {data.providers === null
                ? t('collection.error.providers')
                : connectAvailable
                  ? t('collection.stripe.available')
                  : t('collection.stripe.notAvailable')}
            </small>
          </div>
          <Badge tone={connectAvailable ? 'success' : 'neutral'}>
            {connectAvailable
              ? t('collection.status.available')
              : t('collection.status.notAvailable')}
          </Badge>
        </article>
        <p className="settings-muted">{t('collection.catalogNote')}</p>
      </Surface>

      {connectAvailable ? (
        <PaymentProvidersPanel condominiumId={condominiumId} session={session} />
      ) : null}

      {data.preparations.length ? (
        <Surface className="settings-panel">
          <div className="settings-section-heading">
            <div>
              <h3>{t('collection.prepared.title')}</h3>
              <p className="settings-muted">{t('collection.prepared.description')}</p>
            </div>
          </div>
          <ul className="settings-collection-list">
            {data.preparations.map((preparation) => (
              <li
                key={preparation.id}
                data-inactive={preparation.connection_status === 'disabled' || undefined}
              >
                <div>
                  <strong>{preparation.display_label}</strong>
                  <small>
                    {preparation.provider_key}
                    {preparation.connector_country_code
                      ? ` · ${preparation.connector_country_code}`
                      : ''}
                  </small>
                </div>
                <Badge tone={preparation.connection_status === 'disabled' ? 'neutral' : 'warning'}>
                  {preparation.connection_status === 'disabled'
                    ? t('collection.prepared.disabled')
                    : t('collection.prepared.pending')}
                </Badge>
                {preparation.connection_status === 'pending' ? (
                  <Button
                    disabled={Boolean(busyId)}
                    onClick={() => void disablePreparation(preparation)}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    {busyId === preparation.id
                      ? t('collection.prepared.disabling')
                      : t('collection.prepared.disable')}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </Surface>
      ) : null}
    </div>
  );
}
