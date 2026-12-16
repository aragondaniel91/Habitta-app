import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { FormActions } from '../../components/FormLayout';
import {
  AnnouncementsIcon,
  CheckCircleIcon,
  FeesIcon,
  PaymentsIcon,
  PeopleIcon,
  SettingsIcon,
} from '../../components/icons';
import {
  Badge,
  Button,
  EmptyState,
  Field,
  InfoHint,
  Select,
  Skeleton,
  Surface,
} from '../../components/ui';
import { KpiCard, KpiGrid } from '../../components/WorkspaceUi';
import {
  getNotificationSettings,
  getPreferences,
  saveNotificationSettings,
  savePreference,
} from '../notifications/api';
import type { NotificationPreference, NotificationSettings } from '../notifications/types';
import {
  getChangedNotificationPreferences,
  getNotificationChannelTotals,
  hasNotificationSettingsChanges,
  normalizeNotificationPreferences,
  notificationTypeMetadata,
} from '../../lib/settings';
import type { NotificationPreferenceDraft, NotificationType } from '../../lib/settings';
import type { CondominiumRole } from '../../lib/roles';
import { settingsAccess } from '../../lib/settings-access';
import { useSettingsI18n, type SettingsMessageKey } from './i18n';

/*
 * Release E — personal notification preferences, moved out of the account screen. The
 * condominium-wide reminder rules stay next to them for administration and accounting because they
 * decide whether a personal e-mail preference can be delivered at all; they are labelled as rules of
 * the condominium and shown read-only (or not at all) to every other role.
 */

type Props = {
  condominiumId: string;
  session: Session;
  roles: readonly CondominiumRole[];
  onDirtyChange: (dirty: boolean) => void;
};

type NotificationsData = {
  scopeKey: string;
  settings: NotificationSettings | null;
  settingsAvailable: boolean;
  preferences: NotificationPreferenceDraft[];
};

const timezoneOptions = [
  'America/Caracas',
  'America/Bogota',
  'America/Mexico_City',
  'America/Panama',
  'America/Lima',
  'America/Santiago',
  'America/Argentina/Buenos_Aires',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'Europe/Madrid',
  'UTC',
];

function Toggle({
  checked,
  label,
  description,
  disabled = false,
  onChange,
}: {
  checked: boolean;
  label: string;
  description: string;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="settings-toggle-row">
      <div>
        <strong>{label}</strong>
        <span>{description}</span>
      </div>
      <button
        aria-checked={checked}
        aria-label={label}
        className="settings-switch"
        data-checked={checked || undefined}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        role="switch"
        type="button"
      >
        <span />
      </button>
    </div>
  );
}

function channelIcon(notificationType: NotificationType) {
  if (notificationType.startsWith('payment_')) return <PaymentsIcon size={18} />;
  if (notificationType.startsWith('receivable_')) return <FeesIcon size={18} />;
  if (notificationType === 'opening_balance_created') return <SettingsIcon size={18} />;
  return <AnnouncementsIcon size={18} />;
}

export function NotificationsSection({ condominiumId, session, roles, onDirtyChange }: Props) {
  const { t, notificationLabel, notificationDescription } = useSettingsI18n();
  const access = settingsAccess(roles);
  // get_condominium_notification_settings is restricted server-side to administration and
  // accounting (can_manage_receivables raises 42501 for every other role); do not fire a request
  // that is guaranteed to be refused.
  const canManageNotificationSettings = access.canManageRules;
  const [data, setData] = useState<NotificationsData | null>(null);
  const [originalPreferences, setOriginalPreferences] = useState<NotificationPreferenceDraft[]>([]);
  const [originalSettings, setOriginalSettings] = useState<NotificationSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<SettingsMessageKey | string>('');
  const [message, setMessage] = useState<SettingsMessageKey | ''>('');

  // Preferences belong to the selected condominium and the signed-in person: a response from an old
  // scope can never replace the current page.
  const viewScopeKey = `${condominiumId}:${session.user.id}:${roles.join(',')}`;
  const requestScopeKey = `${viewScopeKey}:${session.access_token}`;
  const scopeKeyRef = useRef(requestScopeKey);
  scopeKeyRef.current = requestScopeKey;
  const latestRequest = useRef(0);
  const ownsScope = useCallback((requestScope: string) => scopeKeyRef.current === requestScope, []);

  const load = useCallback(async () => {
    const requestScope = requestScopeKey;
    const requestId = ++latestRequest.current;
    const ownsRequest = () => ownsScope(requestScope) && requestId === latestRequest.current;
    setLoading(true);
    setError('');
    try {
      const [preferenceResult, settingsResult] = await Promise.allSettled([
        getPreferences(session, condominiumId),
        canManageNotificationSettings
          ? getNotificationSettings(session, condominiumId)
          : Promise.reject(new Error('restricted-role')),
      ]);
      if (preferenceResult.status === 'rejected' && settingsResult.status === 'rejected') {
        throw preferenceResult.reason;
      }
      const preferenceRows =
        preferenceResult.status === 'fulfilled'
          ? (preferenceResult.value as NotificationPreference[])
          : [];
      const normalized = normalizeNotificationPreferences(preferenceRows);
      if (!ownsRequest()) return;
      setOriginalPreferences(normalized);
      const settings =
        settingsResult.status === 'fulfilled'
          ? (settingsResult.value as NotificationSettings)
          : null;
      setOriginalSettings(settings);
      setData({
        scopeKey: viewScopeKey,
        preferences: normalized,
        settings,
        settingsAvailable: settingsResult.status === 'fulfilled',
      });
      if (settingsResult.status === 'rejected' && canManageNotificationSettings) {
        setError('notifications.restrictedNote');
      }
    } catch {
      if (!ownsRequest()) return;
      setError('notifications.loadError');
    } finally {
      if (ownsRequest()) setLoading(false);
    }
  }, [
    condominiumId,
    session,
    canManageNotificationSettings,
    ownsScope,
    requestScopeKey,
    viewScopeKey,
  ]);

  useEffect(() => {
    // Never render one condominium's preferences under another condominium's heading while a new
    // request is in flight. A token refresh within the same condominium keeps the loaded data.
    latestRequest.current += 1;
    setData(null);
    setOriginalPreferences([]);
    setOriginalSettings(null);
    setError('');
    setMessage('');
    setLoading(true);
    setSaving(false);
  }, [viewScopeKey]);

  useEffect(() => {
    void load();
  }, [load]);

  const totals = useMemo(
    () => getNotificationChannelTotals(data?.preferences ?? []),
    [data?.preferences],
  );
  const changedPreferences = useMemo(
    () => (data ? getChangedNotificationPreferences(originalPreferences, data.preferences) : []),
    [data, originalPreferences],
  );
  const settingsChanged = useMemo(
    () => hasNotificationSettingsChanges(originalSettings, data?.settings ?? null),
    [data?.settings, originalSettings],
  );
  const daysInvalid = Boolean(
    data?.settings &&
    (!Number.isInteger(data.settings.due_soon_days) ||
      data.settings.due_soon_days < 1 ||
      data.settings.due_soon_days > 30),
  );
  const hasChanges = settingsChanged || changedPreferences.length > 0;

  useEffect(() => {
    onDirtyChange(hasChanges);
  }, [hasChanges, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  const updatePreference = (
    notificationType: NotificationType,
    channel: 'in_app_enabled' | 'email_enabled',
    checked: boolean,
  ) => {
    setMessage('');
    setData((current) =>
      current
        ? {
            ...current,
            preferences: current.preferences.map((preference) =>
              preference.notification_type === notificationType
                ? { ...preference, [channel]: checked }
                : preference,
            ),
          }
        : current,
    );
  };

  const updateSettings = (patch: Partial<NotificationSettings>) => {
    setMessage('');
    setData((current) =>
      current?.settings ? { ...current, settings: { ...current.settings, ...patch } } : current,
    );
  };

  const discard = () => {
    setData((current) =>
      current
        ? { ...current, preferences: originalPreferences, settings: originalSettings }
        : current,
    );
    setError('');
  };

  const save = async () => {
    if (!data || (!settingsChanged && !changedPreferences.length) || daysInvalid) return;
    const saveScope = requestScopeKey;
    const saveVersion = latestRequest.current;
    const settingsToSave = settingsChanged && data.settings ? { ...data.settings } : null;
    const preferencesToSave = changedPreferences.map((preference) => ({ ...preference }));
    const savedPreferenceTypes = new Set<NotificationType>();
    const failures: string[] = [];
    let settingsSaved = false;
    setSaving(true);
    setError('');
    setMessage('');
    if (settingsToSave) {
      try {
        await saveNotificationSettings(session, condominiumId, settingsToSave);
        settingsSaved = true;
      } catch {
        failures.push('settings');
      }
    }
    for (const preference of preferencesToSave) {
      try {
        await savePreference(session, condominiumId, preference);
        savedPreferenceTypes.add(preference.notification_type);
      } catch {
        failures.push('preference');
      }
    }
    if (!ownsScope(saveScope) || saveVersion !== latestRequest.current) return;
    if (settingsSaved && settingsToSave) setOriginalSettings(settingsToSave);
    if (savedPreferenceTypes.size) {
      setOriginalPreferences((current) =>
        current.map((preference) => {
          const saved = preferencesToSave.find(
            (candidate) => candidate.notification_type === preference.notification_type,
          );
          return saved && savedPreferenceTypes.has(preference.notification_type)
            ? saved
            : preference;
        }),
      );
    }
    if (!failures.length) setMessage('notifications.saved');
    else if (settingsSaved || savedPreferenceTypes.size) setError('notifications.partial');
    else setError('notifications.failed');
    setSaving(false);
  };

  const hasCurrentScopeData = data?.scopeKey === viewScopeKey;
  if ((loading && !data) || (data && !hasCurrentScopeData)) {
    return (
      <div aria-busy="true" aria-label={t('page.loading')} className="settings-section-stack">
        <div className="settings-metrics-grid">
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton className="skeleton--card" key={index} />
          ))}
        </div>
        <Skeleton className="settings-panel-skeleton" />
      </div>
    );
  }

  if (!data) {
    return (
      <Surface className="settings-load-error">
        <EmptyState
          actionLabel={t('common.retry')}
          description={t('notifications.loadError')}
          icon={<SettingsIcon size={28} />}
          onAction={() => void load()}
          title={t('section.notificaciones')}
        />
      </Surface>
    );
  }

  const emailChannelOff = data.settings ? !data.settings.email_enabled : false;
  const pendingCount = (settingsChanged ? 1 : 0) + changedPreferences.length;

  return (
    <div className="settings-section-stack">
      {error ? (
        <div className="settings-inline-alert" role="alert">
          {t(error as SettingsMessageKey)}
        </div>
      ) : null}
      {message ? (
        <div className="settings-success-alert" role="status">
          <CheckCircleIcon size={17} /> {t(message)}
        </div>
      ) : null}

      <KpiGrid aria-label={t('section.notificaciones')} className="settings-metrics-grid">
        <KpiCard
          detail={t('notifications.kpi.inApp.detail')}
          icon={<AnnouncementsIcon size={20} />}
          label={t('notifications.kpi.inApp')}
          tone="blue"
          value={`${totals.inAppEnabled}/${totals.total}`}
        />
        <KpiCard
          detail={t('notifications.kpi.email.detail')}
          icon={<PeopleIcon size={20} />}
          label={t('notifications.kpi.email')}
          tone="green"
          value={`${totals.emailEnabled}/${totals.total}`}
        />
        {access.canManageRules ? (
          <>
            <KpiCard
              detail={t('notifications.kpi.dueSoon.detail')}
              icon={<FeesIcon size={20} />}
              label={t('notifications.kpi.dueSoon')}
              tone="navy"
              value={
                data.settings
                  ? t('notifications.kpi.days', { days: data.settings.due_soon_days })
                  : t('notifications.kpi.restricted')
              }
            />
            <KpiCard
              className="settings-metric--timezone"
              detail={t('notifications.kpi.timezone.detail')}
              icon={<SettingsIcon size={20} />}
              label={t('notifications.kpi.timezone')}
              tone="red"
              value={data.settings?.timezone ?? t('common.unavailable')}
            />
          </>
        ) : null}
      </KpiGrid>

      <Surface className="settings-panel settings-preferences-panel">
        <div className="settings-section-heading">
          <div>
            <span className="settings-kicker">{t('notifications.kicker.personal')}</span>
            <h2>
              {t('notifications.channels.title')}
              <InfoHint label={t('notifications.channels.hintLabel')}>
                {t('notifications.channels.help')}
              </InfoHint>
            </h2>
          </div>
          <div aria-hidden="true" className="settings-channel-legend">
            <span>{t('notifications.channel.inApp')}</span>
            <span>{t('notifications.channel.email')}</span>
          </div>
        </div>
        {emailChannelOff ? (
          <p className="settings-muted" role="note">
            {t('notifications.emailOff')}
          </p>
        ) : null}
        <div className="settings-preference-groups">
          {(['cobranza', 'pagos', 'vencimientos'] as const).map((group) => {
            const rows = data.preferences.filter(
              (preference) =>
                notificationTypeMetadata[preference.notification_type].group === group &&
                access.notificationTypes(preference.notification_type),
            );
            if (!rows.length) return null;
            return (
              <section key={group}>
                <h3>{t(`notifications.group.${group}`)}</h3>
                <div className="settings-preference-list">
                  {rows.map((preference) => {
                    const label = notificationLabel(preference.notification_type);
                    return (
                      <article key={preference.notification_type}>
                        <span className="settings-event-icon">
                          {channelIcon(preference.notification_type)}
                        </span>
                        <div>
                          <strong>{label}</strong>
                          <small>{notificationDescription(preference.notification_type)}</small>
                        </div>
                        <button
                          aria-checked={preference.in_app_enabled}
                          aria-label={t('notifications.channel.inAppLabel', { event: label })}
                          className="settings-channel-toggle"
                          data-checked={preference.in_app_enabled || undefined}
                          onClick={() =>
                            updatePreference(
                              preference.notification_type,
                              'in_app_enabled',
                              !preference.in_app_enabled,
                            )
                          }
                          role="switch"
                          type="button"
                        >
                          <span />
                        </button>
                        <button
                          aria-checked={preference.email_enabled}
                          aria-label={t('notifications.channel.emailLabel', { event: label })}
                          className="settings-channel-toggle"
                          data-checked={preference.email_enabled || undefined}
                          disabled={emailChannelOff}
                          onClick={() =>
                            updatePreference(
                              preference.notification_type,
                              'email_enabled',
                              !preference.email_enabled,
                            )
                          }
                          role="switch"
                          type="button"
                        >
                          <span />
                        </button>
                      </article>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      </Surface>

      {access.canManageRules ? (
        <Surface className="settings-panel settings-global-panel">
          <div className="settings-section-heading">
            <div>
              <span className="settings-kicker">{t('notifications.rules.kicker')}</span>
              <h2>
                {t('notifications.rules.title')}
                <InfoHint label={t('notifications.rules.hintLabel')}>
                  {t('notifications.rules.help')}
                </InfoHint>
              </h2>
            </div>
            <Badge tone={data.settingsAvailable ? 'success' : 'warning'}>
              {data.settingsAvailable
                ? t('notifications.rules.manageable')
                : t('notifications.rules.readOnly')}
            </Badge>
          </div>
          {data.settings ? (
            <div className="settings-global-list">
              <Toggle
                checked={data.settings.email_enabled}
                description={t('notifications.rules.email.description')}
                label={t('notifications.rules.email')}
                onChange={(checked) => updateSettings({ email_enabled: checked })}
              />
              <Toggle
                checked={data.settings.due_soon_enabled}
                description={t('notifications.rules.dueSoon.description')}
                label={t('notifications.rules.dueSoon')}
                onChange={(checked) => updateSettings({ due_soon_enabled: checked })}
              />
              <div className="settings-rule-grid">
                <Field
                  error={daysInvalid ? t('notifications.rules.days.invalid') : undefined}
                  hint={t('notifications.rules.days.hint')}
                  label={t('notifications.rules.days')}
                >
                  <input
                    className="input"
                    disabled={!data.settings.due_soon_enabled}
                    inputMode="numeric"
                    max={30}
                    min={1}
                    onChange={(event) => {
                      // An intermediate or empty value (the field cleared, or "-" while typing)
                      // parses to NaN; ignore it instead of pushing NaN into the settings.
                      const parsed = Number(event.target.value);
                      if (Number.isNaN(parsed)) return;
                      updateSettings({ due_soon_days: parsed });
                    }}
                    type="number"
                    value={data.settings.due_soon_days}
                  />
                </Field>
                <Field label={t('notifications.rules.timezone')}>
                  <Select
                    onChange={(event) => updateSettings({ timezone: event.target.value })}
                    value={data.settings.timezone}
                  >
                    {(!data.settings.timezone || timezoneOptions.includes(data.settings.timezone)
                      ? timezoneOptions
                      : [data.settings.timezone, ...timezoneOptions]
                    ).map((timezone) => (
                      <option key={timezone} value={timezone}>
                        {timezone}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              <Toggle
                checked={data.settings.overdue_enabled}
                description={t('notifications.rules.overdue.description')}
                label={t('notifications.rules.overdue')}
                onChange={(checked) => updateSettings({ overdue_enabled: checked })}
              />
            </div>
          ) : (
            <EmptyState
              description={t('notifications.rules.restricted.body')}
              icon={<SettingsIcon size={25} />}
              title={t('notifications.rules.restricted.title')}
            />
          )}
        </Surface>
      ) : null}

      {hasChanges ? (
        <FormActions className="settings-form-actions" sticky>
          <span className="settings-save-state" role="status">
            {t('notifications.pending', { count: pendingCount })}
          </span>
          <Button disabled={saving} onClick={discard} type="button" variant="ghost">
            {t('common.discard')}
          </Button>
          <Button
            aria-busy={saving || undefined}
            disabled={saving || daysInvalid}
            onClick={() => void save()}
            type="button"
          >
            {saving ? t('common.saving') : t('common.save')}
          </Button>
        </FormActions>
      ) : null}
    </div>
  );
}
