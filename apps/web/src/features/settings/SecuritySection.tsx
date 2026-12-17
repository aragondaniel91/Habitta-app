import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import type { Session } from '@supabase/supabase-js';
import { ConfirmDialog } from '../../components/Dialog';
import { FormActions } from '../../components/FormLayout';
import { CheckCircleIcon } from '../../components/icons';
import { Button, Field, Surface } from '../../components/ui';
import {
  changePassword,
  sendPasswordRecovery,
  signOutEverywhere,
  signOutOtherSessions,
} from '../../lib/account';
import { assessPassword } from '../../lib/auth';
import { useSettingsI18n, type SettingsMessageKey } from './i18n';

/*
 * Release E — Security. Only controls that work end to end are offered: a password change that
 * re-checks the current password, the existing recovery e-mail, and Supabase's own session
 * revocation. Two-step verification is intentionally not offered here: Habitta's API and database
 * policies do not yet require a second factor, so enrolling one would look like protection without
 * being enforced (see docs/release/RELEASE-E-SETTINGS.md).
 */

function PasswordInput({
  label,
  value,
  onChange,
  autoComplete,
  error,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  error?: string | undefined;
}) {
  const { t } = useSettingsI18n();
  const [visible, setVisible] = useState(false);
  return (
    <Field error={error} label={label} required>
      <span className="password-input">
        <input
          aria-invalid={error ? true : undefined}
          autoComplete={autoComplete}
          className="input"
          onChange={(event) => onChange(event.target.value)}
          type={visible ? 'text' : 'password'}
          value={value}
        />
        <button
          aria-label={visible ? t('security.hide') : t('security.show')}
          aria-pressed={visible}
          className="password-input__toggle"
          onClick={() => setVisible((current) => !current)}
          type="button"
        >
          {visible ? t('security.hideShort') : t('security.showShort')}
        </button>
      </span>
    </Field>
  );
}

function PasswordRequirements({ password }: { password: string }) {
  const { t } = useSettingsI18n();
  const assessment = useMemo(() => assessPassword(password), [password]);
  const keys = ['minimumLength', 'uppercase', 'lowercase', 'number'] as const;
  return (
    <div aria-live="polite" className="password-strength">
      <div
        aria-label={t('security.strength', { score: assessment.score })}
        className="password-strength__meter"
        role="img"
      >
        {[1, 2, 3, 4].map((segment) => (
          <span data-active={segment <= assessment.score || undefined} key={segment} />
        ))}
      </div>
      <div className="password-strength__requirements">
        {keys.map((key) => (
          <span data-complete={assessment[key] || undefined} key={key}>
            <CheckCircleIcon size={14} />
            {t(`security.req.${key}`)}
          </span>
        ))}
      </div>
    </div>
  );
}

type PasswordErrors = Partial<Record<'current' | 'next' | 'confirm', SettingsMessageKey>>;

export function passwordFormErrors(current: string, next: string, confirm: string): PasswordErrors {
  const errors: PasswordErrors = {};
  if (!current) errors.current = 'security.error.current';
  if (!assessPassword(next).valid) errors.next = 'security.error.requirements';
  else if (next === current) errors.next = 'security.error.same';
  if (confirm !== next) errors.confirm = 'security.error.mismatch';
  return errors;
}

function authFailureKey(error: unknown): SettingsMessageKey {
  const message = (error instanceof Error ? error.message : String(error ?? '')).toLowerCase();
  if (message === 'current_password_invalid') return 'security.error.currentInvalid';
  if (message === 'identity_mismatch') return 'security.error.identity';
  if (message.includes('current_password')) return 'security.error.currentInvalid';
  if (message.includes('reauthentication')) return 'security.error.reauth';
  if (message.includes('same password') || message.includes('different from the old'))
    return 'security.error.same';
  if (message.includes('rate limit') || message.includes('too many')) return 'security.error.rate';
  if (message.includes('weak') || message.includes('at least'))
    return 'security.error.requirements';
  return 'security.error.generic';
}

function formatDateTime(value: string | undefined, locale: string) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '—'
    : new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

export function SecuritySection({ session }: { session: Session }) {
  const { t, locale } = useSettingsI18n();
  const email = session.user.email ?? '';
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [failure, setFailure] = useState<SettingsMessageKey | null>(null);
  const [recovery, setRecovery] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [sessionAction, setSessionAction] = useState<'others' | 'everywhere' | null>(null);
  const [sessionBusy, setSessionBusy] = useState(false);
  const [sessionNotice, setSessionNotice] = useState('');
  const [sessionError, setSessionError] = useState('');

  const errors = passwordFormErrors(current, next, confirm);
  const visible = submitted ? errors : {};
  const touched = Boolean(current || next || confirm);
  const provider = session.user.app_metadata?.provider;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitted(true);
    setNotice('');
    setFailure(null);
    if (Object.keys(errors).length) return;
    setBusy(true);
    try {
      const result = await changePassword(session, current, next);
      setCurrent('');
      setNext('');
      setConfirm('');
      setSubmitted(false);
      if (result.otherSessionsClosed) setNotice(t('security.success'));
      else setFailure('security.successSessionsOpen');
    } catch (error) {
      setFailure(authFailureKey(error));
    } finally {
      setBusy(false);
    }
  };

  const sendRecovery = async () => {
    if (!email) return;
    setRecovery('sending');
    try {
      await sendPasswordRecovery(email);
      setRecovery('sent');
    } catch {
      setRecovery('error');
    }
  };

  const runSessionAction = async () => {
    if (!sessionAction) return;
    setSessionBusy(true);
    setSessionError('');
    setSessionNotice('');
    try {
      if (sessionAction === 'others') {
        await signOutOtherSessions(session);
        setSessionNotice(t('security.sessions.othersDone'));
      } else {
        // Ends this session too, then reloads on the sign-in screen.
        await signOutEverywhere(session);
      }
      setSessionAction(null);
    } catch {
      setSessionError(t('security.sessions.error'));
    } finally {
      setSessionBusy(false);
    }
  };

  return (
    <div className="settings-section-stack">
      <Surface className="settings-panel">
        <form className="ux-form settings-form" noValidate onSubmit={(event) => void submit(event)}>
          <div className="settings-section-heading">
            <div>
              <span className="settings-kicker">{t('section.seguridad')}</span>
              <h2>{t('security.password.title')}</h2>
              <p className="settings-muted">{t('security.password.description')}</p>
            </div>
          </div>
          <input autoComplete="username" hidden readOnly type="email" value={email} />
          <PasswordInput
            autoComplete="current-password"
            error={visible.current ? t(visible.current) : undefined}
            label={t('security.current')}
            onChange={(value) => {
              setCurrent(value);
              setFailure(null);
            }}
            value={current}
          />
          <PasswordInput
            autoComplete="new-password"
            error={visible.next ? t(visible.next) : undefined}
            label={t('security.new')}
            onChange={setNext}
            value={next}
          />
          <PasswordRequirements password={next} />
          <PasswordInput
            autoComplete="new-password"
            error={visible.confirm ? t(visible.confirm) : undefined}
            label={t('security.confirm')}
            onChange={setConfirm}
            value={confirm}
          />
          {notice ? (
            <div className="settings-success-alert" role="status">
              <CheckCircleIcon size={17} /> {notice}
            </div>
          ) : null}
          {failure ? (
            <div className="settings-inline-alert" role="alert">
              {t(failure)}
            </div>
          ) : null}
          <FormActions>
            <Button aria-busy={busy || undefined} disabled={busy || !touched} type="submit">
              {busy ? t('security.submitting') : t('security.submit')}
            </Button>
          </FormActions>
        </form>
        {email ? (
          <div className="settings-subsection">
            <h3>{t('security.recovery.title')}</h3>
            <p className="settings-muted">{t('security.recovery.description', { email })}</p>
            {recovery === 'sent' ? (
              <div className="settings-success-alert" role="status">
                <CheckCircleIcon size={17} /> {t('security.recovery.sent', { email })}
              </div>
            ) : null}
            {recovery === 'error' ? (
              <div className="settings-inline-alert" role="alert">
                {t('security.recovery.error')}
              </div>
            ) : null}
            <Button
              disabled={recovery === 'sending' || recovery === 'sent'}
              onClick={() => void sendRecovery()}
              type="button"
              variant="secondary"
            >
              {recovery === 'sending'
                ? t('security.recovery.sending')
                : t('security.recovery.send')}
            </Button>
          </div>
        ) : null}
      </Surface>

      <Surface className="settings-panel">
        <div className="settings-section-heading">
          <div>
            <span className="settings-kicker">{t('section.seguridad')}</span>
            <h2>{t('security.sessions.title')}</h2>
            <p className="settings-muted">{t('security.sessions.description')}</p>
          </div>
        </div>
        <dl className="settings-account-details">
          <div>
            <dt>{t('security.sessions.lastSignIn')}</dt>
            <dd>{formatDateTime(session.user.last_sign_in_at, locale)}</dd>
          </div>
          <div>
            <dt>{t('security.sessions.method')}</dt>
            <dd>
              {provider === 'email' || !provider
                ? t('security.sessions.method.email')
                : t('security.sessions.method.other')}
            </dd>
          </div>
          <div>
            <dt>{t('security.sessions.verified')}</dt>
            <dd>{session.user.email_confirmed_at ? t('common.yes') : t('common.no')}</dd>
          </div>
          <div>
            <dt>{t('security.sessions.inactivity')}</dt>
            <dd>{t('security.sessions.inactivityValue')}</dd>
          </div>
        </dl>
        {sessionNotice ? (
          <div className="settings-success-alert" role="status">
            <CheckCircleIcon size={17} /> {sessionNotice}
          </div>
        ) : null}
        {sessionError ? (
          <div className="settings-inline-alert" role="alert">
            {sessionError}
          </div>
        ) : null}
        <div className="settings-session-actions">
          <div>
            <Button onClick={() => setSessionAction('others')} type="button" variant="secondary">
              {t('security.sessions.others')}
            </Button>
            <small>{t('security.sessions.othersHint')}</small>
          </div>
          <div>
            <Button onClick={() => setSessionAction('everywhere')} type="button" variant="ghost">
              {t('security.sessions.everywhere')}
            </Button>
            <small>{t('security.sessions.everywhereHint')}</small>
          </div>
        </div>
      </Surface>

      {sessionAction ? (
        <ConfirmDialog
          busy={sessionBusy}
          busyLabel={t('common.saving')}
          cancelLabel={t('common.cancel')}
          confirmLabel={
            sessionAction === 'others'
              ? t('security.sessions.others')
              : t('security.sessions.everywhere')
          }
          description={
            sessionAction === 'others'
              ? t('security.sessions.confirmOthers.body')
              : t('security.sessions.confirmEverywhere.body')
          }
          onCancel={() => setSessionAction(null)}
          onConfirm={() => void runSessionAction()}
          title={
            sessionAction === 'others'
              ? t('security.sessions.others')
              : t('security.sessions.everywhere')
          }
        />
      ) : null}
    </div>
  );
}
