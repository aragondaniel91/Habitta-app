import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { Session } from '@supabase/supabase-js';
import { FormActions, FormGrid } from '../../components/FormLayout';
import { CheckCircleIcon, SettingsIcon } from '../../components/icons';
import { Badge, Button, EmptyState, Field, Select, Skeleton, Surface } from '../../components/ui';
import {
  isValidEmail,
  loadMyProfile,
  profileDraftChanged,
  profileDraftFrom,
  requestEmailChange,
  saveMyProfile,
  validateProfileDraft,
  type MyProfile,
  type ProfileDraft,
  type SettingsLanguage,
} from '../../lib/account';
import type { CondominiumRole } from '../../lib/roles';
import { useSettingsI18n } from './i18n';

type Props = {
  session: Session;
  condominiumName: string;
  roles: readonly CondominiumRole[];
  /** Applies a saved language to the whole Settings module at once. */
  onLanguageSaved: (language: SettingsLanguage) => void;
  /** Lets the page warn before leaving the section with unsaved edits. */
  onDirtyChange: (dirty: boolean) => void;
};

function initials(value: string) {
  const words = value.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  return (
    (words[0]?.[0] ?? '') + (words.length > 1 ? (words.at(-1)?.[0] ?? '') : '')
  ).toUpperCase();
}

export function MyAccountSection({
  session,
  condominiumName,
  roles,
  onLanguageSaved,
  onDirtyChange,
}: Props) {
  const { t, roleLabel } = useSettingsI18n();
  const [profile, setProfile] = useState<MyProfile | null>(null);
  const [saved, setSaved] = useState<ProfileDraft | null>(null);
  const [draft, setDraft] = useState<ProfileDraft | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const userId = session.user.id;
  const ownsRequest = useRef(userId);
  ownsRequest.current = userId;
  // A token refresh hands a new session object for the same person; it must not reload the form.
  const latestSession = useRef(session);
  latestSession.current = session;

  const load = useCallback(async () => {
    const requestedFor = userId;
    setLoadError(false);
    try {
      const value = await loadMyProfile(latestSession.current);
      if (ownsRequest.current !== requestedFor) return;
      setProfile(value);
      setSaved(profileDraftFrom(value));
      setDraft(profileDraftFrom(value));
    } catch {
      if (ownsRequest.current === requestedFor) setLoadError(true);
    }
  }, [userId]);

  useEffect(() => {
    void load();
  }, [load]);

  const dirty = Boolean(saved && draft && profileDraftChanged(saved, draft));
  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  const errors = useMemo(() => (draft ? validateProfileDraft(draft) : {}), [draft]);
  const visibleErrors = submitted ? errors : {};

  const update = (patch: Partial<ProfileDraft>) => {
    setNotice('');
    setError('');
    setDraft((current) => (current ? { ...current, ...patch } : current));
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft || !dirty) return;
    setSubmitted(true);
    if (Object.keys(errors).length) return;
    setSaving(true);
    setNotice('');
    setError('');
    try {
      const result = await saveMyProfile(session, draft);
      setProfile(result.profile);
      const next = profileDraftFrom(result.profile);
      setSaved(next);
      setDraft(next);
      setSubmitted(false);
      onLanguageSaved(result.profile.preferred_language);
      setNotice(result.metadataSynced ? 'account.saved' : 'account.savedPartial');
    } catch {
      setError('account.error.save');
    } finally {
      setSaving(false);
    }
  };

  const fieldError = (field: 'fullName' | 'phone') => {
    const kind = visibleErrors[field];
    if (!kind) return undefined;
    return field === 'fullName'
      ? t(
          kind === 'required'
            ? 'account.error.fullName.required'
            : 'account.error.fullName.invalid',
        )
      : t('account.error.phone.invalid');
  };

  const profileCard = loadError ? (
    <Surface className="settings-panel">
      <EmptyState
        actionLabel={t('common.retry')}
        description={t('account.error.load')}
        icon={<SettingsIcon size={26} />}
        onAction={() => void load()}
        title={t('section.cuenta')}
      />
    </Surface>
  ) : !profile || !draft || !saved ? (
    <Surface aria-busy="true" aria-label={t('common.loadingSection')} className="settings-panel">
      <Skeleton className="settings-panel-skeleton" />
    </Surface>
  ) : (
    <Surface className="settings-panel">
      <form className="ux-form settings-form" noValidate onSubmit={(event) => void submit(event)}>
        <div className="settings-section-heading">
          <div>
            <span className="settings-kicker">{t('account.kicker')}</span>
            <h2>{t('section.cuenta')}</h2>
            <p className="settings-muted">{t('account.description')}</p>
          </div>
        </div>

        <div className="settings-account-profile">
          <span aria-hidden="true">{initials(draft.fullName || profile.email || '')}</span>
          <div>
            <strong>{saved.fullName || profile.email}</strong>
            <small>{t('account.avatarHint')}</small>
          </div>
        </div>

        <FormGrid>
          <Field
            error={fieldError('fullName')}
            hint={t('account.fullName.hint')}
            label={t('account.fullName')}
            required
          >
            <input
              autoComplete="name"
              className="input"
              maxLength={120}
              onChange={(event) => update({ fullName: event.target.value })}
              value={draft.fullName}
            />
          </Field>
          <Field
            error={fieldError('phone')}
            hint={t('account.phone.hint')}
            label={t('account.phone')}
          >
            <input
              autoComplete="tel"
              className="input"
              inputMode="tel"
              maxLength={40}
              onChange={(event) => update({ phone: event.target.value })}
              type="tel"
              value={draft.phone}
            />
          </Field>
          <Field hint={t('account.language.hint')} label={t('account.language')}>
            <Select
              onChange={(event) => update({ language: event.target.value as SettingsLanguage })}
              value={draft.language}
            >
              <option value="es">{t('language.es')}</option>
              <option value="en">{t('language.en')}</option>
            </Select>
          </Field>
        </FormGrid>

        {notice ? (
          <div className="settings-success-alert" role="status">
            <CheckCircleIcon size={17} /> {t(notice as 'account.saved')}
          </div>
        ) : null}
        {error ? (
          <div className="settings-inline-alert" role="alert">
            {t(error as 'account.error.save')}
          </div>
        ) : null}

        {dirty ? (
          <FormActions className="settings-form-actions">
            <span className="settings-save-state" role="status">
              {t('common.unsaved')}
            </span>
            <Button
              disabled={saving}
              onClick={() => {
                setDraft(saved);
                setSubmitted(false);
                setError('');
              }}
              type="button"
              variant="ghost"
            >
              {t('common.discard')}
            </Button>
            <Button aria-busy={saving || undefined} disabled={saving} type="submit">
              {saving ? t('common.saving') : t('common.save')}
            </Button>
          </FormActions>
        ) : null}
      </form>
    </Surface>
  );

  return (
    <div className="settings-section-stack">
      {profileCard}

      <EmailChangeCard session={session} />

      <Surface className="settings-panel settings-access-card">
        <div className="settings-section-heading">
          <div>
            <span className="settings-kicker">{t('account.roles.condominium')}</span>
            <h2>{t('account.roles.title')}</h2>
            <p className="settings-muted">{t('account.roles.description')}</p>
          </div>
        </div>
        <dl className="settings-account-details">
          <div>
            <dt>{t('account.roles.condominium')}</dt>
            <dd>{condominiumName}</dd>
          </div>
        </dl>
        {roles.length ? (
          <ul className="settings-role-list">
            {[...new Set(roles)].map((role) => (
              <li key={role}>
                <Badge tone="info">{roleLabel(role)}</Badge>
              </li>
            ))}
          </ul>
        ) : (
          <p className="settings-muted">{t('account.roles.none')}</p>
        )}
      </Surface>
    </div>
  );
}

function EmailChangeCard({ session }: { session: Session }) {
  const { t } = useSettingsI18n();
  const current = session.user.email ?? '';
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [fieldError, setFieldError] = useState('');
  const [error, setError] = useState('');
  const [sentTo, setSentTo] = useState('');
  const pending = sentTo || session.user.new_email || '';

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const next = value.trim().toLowerCase();
    setError('');
    if (!isValidEmail(next)) {
      setFieldError(t('account.email.invalid'));
      return;
    }
    if (next === current.toLowerCase()) {
      setFieldError(t('account.email.same'));
      return;
    }
    setFieldError('');
    setBusy(true);
    try {
      await requestEmailChange(next);
      setSentTo(next);
      setEditing(false);
      setValue('');
    } catch {
      setError(t('account.email.error'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Surface className="settings-panel">
      <div className="settings-section-heading">
        <div>
          <span className="settings-kicker">{t('account.email.title')}</span>
          <h2>{t('account.email.title')}</h2>
          <p className="settings-muted">{t('account.email.description')}</p>
        </div>
      </div>
      <dl className="settings-account-details">
        <div>
          <dt>{t('account.email.current')}</dt>
          <dd>{current || '—'}</dd>
        </div>
      </dl>
      {sentTo ? (
        <div className="settings-success-alert" role="status">
          <CheckCircleIcon size={17} /> {t('account.email.sent', { email: sentTo })}
        </div>
      ) : pending ? (
        <div className="settings-inline-alert settings-inline-alert--info" role="status">
          {t('account.email.pending', { email: pending })}
        </div>
      ) : null}
      {error ? (
        <div className="settings-inline-alert" role="alert">
          {error}
        </div>
      ) : null}
      {editing ? (
        <form className="ux-form settings-form" noValidate onSubmit={(event) => void submit(event)}>
          <Field
            error={fieldError || undefined}
            hint={t('account.email.hint')}
            label={t('account.email.new')}
            required
          >
            <input
              autoCapitalize="none"
              autoComplete="email"
              autoFocus
              className="input"
              inputMode="email"
              onChange={(event) => {
                setValue(event.target.value);
                setFieldError('');
              }}
              type="email"
              value={value}
            />
          </Field>
          <FormActions>
            <Button
              disabled={busy}
              onClick={() => {
                setEditing(false);
                setValue('');
                setFieldError('');
              }}
              type="button"
              variant="ghost"
            >
              {t('common.cancel')}
            </Button>
            <Button aria-busy={busy || undefined} disabled={busy} type="submit">
              {busy ? t('account.email.sending') : t('account.email.send')}
            </Button>
          </FormActions>
        </form>
      ) : (
        <FormActions>
          <Button onClick={() => setEditing(true)} type="button" variant="secondary">
            {t('account.email.change')}
          </Button>
        </FormActions>
      )}
    </Surface>
  );
}
