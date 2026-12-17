import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { FormActions, FormGrid } from '../../components/FormLayout';
import { CheckCircleIcon, RequestsIcon } from '../../components/icons';
import { Badge, Button, EmptyState, Field, Select, Skeleton, Surface } from '../../components/ui';
import { APP_ROUTES } from '../../navigation';
import { allowedRoutes, type CondominiumRole } from '../../lib/roles';
import { supabase } from '../../supabase';
import { MODULE_HELP } from '../help/module-help';
import { GUIDES_EN, type GuideCopy, type GuideRouteKey } from './guides-en';
import { useSettingsI18n, type SettingsMessageKey } from './i18n';

/*
 * Release E — Help & Support: the customer side of Habitta support (CR-C), out of the condominium
 * profile and into its own centre. Postgres decides everything: create_support_request accepts only
 * the condominium's staff and the organization owner, and a person reads only their own requests
 * (RLS on support_requests, requester_user_id = auth.uid()). Super Admin answers from its Support
 * page; replies land here.
 */

export const SUPPORT_CATEGORIES = [
  'technical',
  'billing',
  'account',
  'onboarding',
  'feature_request',
  'other',
] as const;
export type SupportCategory = (typeof SUPPORT_CATEGORIES)[number];
export type SupportStatus = 'open' | 'in_progress' | 'waiting_customer' | 'resolved' | 'closed';

type SupportRequest = {
  id: string;
  reference: string;
  category: string;
  status: SupportStatus;
  subject: string;
  condominium_id: string | null;
  created_at: string;
  updated_at: string;
};
type ThreadMessage = {
  id: string;
  author_kind: 'customer' | 'platform';
  body: string;
  created_at: string;
};
type Thread = { description: string; created_at: string; messages: ThreadMessage[] };

const STATUS_TONE: Record<SupportStatus, 'neutral' | 'success' | 'info' | 'warning'> = {
  open: 'info',
  in_progress: 'info',
  waiting_customer: 'warning',
  resolved: 'success',
  closed: 'neutral',
};

/** The bounds create_support_request and the table checks enforce, reported before sending. */
export function supportDraftErrors(subject: string, description: string) {
  const errors: Partial<Record<'subject' | 'description', SettingsMessageKey>> = {};
  const s = subject.trim().length;
  const d = description.trim().length;
  if (s < 3 || s > 160) errors.subject = 'support.error.subject';
  if (d < 3 || d > 5000) errors.description = 'support.error.body';
  return errors;
}

function supportErrorKey(message: string): SettingsMessageKey {
  const normalized = message.toLowerCase();
  if (normalized.includes('too many')) return 'support.error.rate';
  return 'support.error.send';
}

type Props = { condominiumId: string; roles: readonly CondominiumRole[] };

export function HelpSupportSection({ condominiumId, roles }: Props) {
  const { t, language, locale } = useSettingsI18n();
  const [requests, setRequests] = useState<SupportRequest[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [category, setCategory] = useState<SupportCategory>('technical');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState('');
  const [sendError, setSendError] = useState<SettingsMessageKey | null>(null);
  const [openRequest, setOpenRequest] = useState<SupportRequest | null>(null);
  const scope = useRef(condominiumId);
  scope.current = condominiumId;

  const formatDate = useCallback(
    (value: string) =>
      new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
        new Date(value),
      ),
    [locale],
  );

  const load = useCallback(async () => {
    const requestedFor = condominiumId;
    setLoadError(false);
    if (!supabase) {
      setLoadError(true);
      return;
    }
    const { data, error } = await supabase.rpc('list_my_support_requests');
    if (scope.current !== requestedFor) return;
    if (error) {
      setLoadError(true);
      return;
    }
    // The RPC lists the caller's requests from every condominium; show this one's only.
    setRequests(
      (Array.isArray(data) ? (data as SupportRequest[]) : []).filter(
        (request) => request.condominium_id === requestedFor,
      ),
    );
  }, [condominiumId]);

  useEffect(() => {
    setRequests(null);
    setOpenRequest(null);
    setNotice('');
    void load();
  }, [load]);

  const errors = supportDraftErrors(subject, description);
  const visibleErrors = submitted ? errors : {};

  const create = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitted(true);
    setNotice('');
    setSendError(null);
    if (Object.keys(errors).length || !supabase) return;
    setSending(true);
    const { data, error } = await supabase.rpc('create_support_request', {
      p_condominium: condominiumId,
      p_category: category,
      p_subject: subject.trim(),
      p_description: description.trim(),
    });
    setSending(false);
    if (error) {
      setSendError(supportErrorKey(error.message));
      return;
    }
    const reference =
      data && typeof data === 'object' && 'reference' in data
        ? String((data as { reference: string }).reference)
        : '';
    setSubject('');
    setDescription('');
    setCategory('technical');
    setSubmitted(false);
    setNotice(t('support.sent', { reference }));
    await load();
  };

  return (
    <div className="settings-section-stack">
      <Surface className="settings-panel">
        <div className="settings-section-heading">
          <div>
            <span className="settings-kicker">{t('support.kicker')}</span>
            <h2>{t('section.soporte')}</h2>
            <p className="settings-muted">{t('support.description')}</p>
          </div>
          <span aria-hidden="true" className="settings-heading-icon">
            <RequestsIcon size={22} />
          </span>
        </div>
      </Surface>

      <div className="settings-support-layout">
        <Surface className="settings-panel">
          <form
            className="ux-form settings-form"
            noValidate
            onSubmit={(event) => void create(event)}
          >
            <h3>{t('support.new.title')}</h3>
            <FormGrid columns={1}>
              <Field label={t('support.category')} required>
                <Select
                  onChange={(event) => setCategory(event.target.value as SupportCategory)}
                  value={category}
                >
                  {SUPPORT_CATEGORIES.map((value) => (
                    <option key={value} value={value}>
                      {t(`support.category.${value}`)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field
                error={visibleErrors.subject ? t(visibleErrors.subject) : undefined}
                hint={t('support.subject.hint')}
                label={t('support.subject')}
                required
              >
                <input
                  className="input"
                  maxLength={160}
                  onChange={(event) => setSubject(event.target.value)}
                  value={subject}
                />
              </Field>
              <Field
                error={visibleErrors.description ? t(visibleErrors.description) : undefined}
                hint={t('support.body.hint')}
                label={t('support.body')}
                required
              >
                <textarea
                  className="input textarea"
                  maxLength={5000}
                  onChange={(event) => setDescription(event.target.value)}
                  rows={6}
                  value={description}
                />
              </Field>
            </FormGrid>
            {notice ? (
              <div className="settings-success-alert" role="status">
                <CheckCircleIcon size={17} /> {notice}
              </div>
            ) : null}
            {sendError ? (
              <div className="settings-inline-alert" role="alert">
                {t(sendError)}
              </div>
            ) : null}
            <FormActions>
              <Button aria-busy={sending || undefined} disabled={sending} type="submit">
                {sending ? t('support.sending') : t('support.send')}
              </Button>
            </FormActions>
          </form>
        </Surface>

        <Surface className="settings-panel" aria-live="polite">
          {openRequest ? (
            <SupportThread
              formatDate={formatDate}
              onBack={() => setOpenRequest(null)}
              onChanged={() => void load()}
              request={openRequest}
            />
          ) : (
            <>
              <h3>{t('support.history.title')}</h3>
              {loadError ? (
                <EmptyState
                  actionLabel={t('common.retry')}
                  description={t('support.error.load')}
                  icon={<RequestsIcon size={24} />}
                  onAction={() => void load()}
                  title={t('support.history.title')}
                />
              ) : requests === null ? (
                <Skeleton className="settings-panel-skeleton" />
              ) : requests.length ? (
                <ul className="settings-support-history">
                  {requests.map((request) => (
                    <li key={request.id}>
                      <button
                        aria-label={t('support.history.open', { reference: request.reference })}
                        className="settings-support-history__item"
                        onClick={() => setOpenRequest(request)}
                        type="button"
                      >
                        <span>
                          <strong>{request.subject}</strong>
                          <small>
                            {request.reference} ·{' '}
                            {(SUPPORT_CATEGORIES as readonly string[]).includes(request.category)
                              ? t(`support.category.${request.category as SupportCategory}`)
                              : request.category}{' '}
                            ·{' '}
                            {t('support.history.updated', { date: formatDate(request.updated_at) })}
                          </small>
                        </span>
                        <Badge tone={STATUS_TONE[request.status] ?? 'neutral'}>
                          {t(`support.status.${request.status}` as SettingsMessageKey)}
                        </Badge>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="settings-muted">{t('support.history.empty')}</p>
              )}
            </>
          )}
        </Surface>
      </div>

      <HelpGuides language={language} roles={roles} />
    </div>
  );
}

function SupportThread({
  request,
  onBack,
  onChanged,
  formatDate,
}: {
  request: SupportRequest;
  onBack: () => void;
  onChanged: () => void;
  formatDate: (value: string) => string;
}) {
  const { t } = useSettingsI18n();
  const [thread, setThread] = useState<Thread | null>(null);
  const [error, setError] = useState(false);
  const [reply, setReply] = useState('');
  const [sending, setSending] = useState(false);
  const [replyError, setReplyError] = useState(false);
  const [status, setStatus] = useState<SupportStatus>(request.status);

  const load = useCallback(async () => {
    if (!supabase) return;
    setError(false);
    const [messages, original] = await Promise.all([
      supabase.rpc('get_support_request_thread', { p_request: request.id }),
      supabase
        .from('support_requests')
        .select('description,created_at,status')
        .eq('id', request.id)
        .maybeSingle(),
    ]);
    if (messages.error) {
      setError(true);
      return;
    }
    const row = (original.data ?? null) as {
      description: string;
      created_at: string;
      status: SupportStatus;
    } | null;
    if (row?.status) setStatus(row.status);
    setThread({
      description: row?.description ?? '',
      created_at: row?.created_at ?? request.created_at,
      messages: Array.isArray(messages.data) ? (messages.data as ThreadMessage[]) : [],
    });
  }, [request.created_at, request.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const send = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!supabase || !reply.trim()) return;
    setSending(true);
    setReplyError(false);
    const { error: sendError } = await supabase.rpc('add_support_request_message', {
      p_request: request.id,
      p_body: reply.trim(),
      p_internal: false,
    });
    setSending(false);
    if (sendError) {
      setReplyError(true);
      return;
    }
    setReply('');
    await load();
    onChanged();
  };

  return (
    <section
      aria-label={`${request.reference} · ${request.subject}`}
      className="settings-support-thread"
    >
      <Button onClick={onBack} size="sm" type="button" variant="ghost">
        ← {t('support.thread.back')}
      </Button>
      <header>
        <h3>{request.subject}</h3>
        <p className="settings-muted">
          {request.reference} ·{' '}
          {t('support.thread.created', { date: formatDate(request.created_at) })}
        </p>
        <Badge tone={STATUS_TONE[status] ?? 'neutral'}>
          {t(`support.status.${status}` as SettingsMessageKey)}
        </Badge>
      </header>
      {error ? (
        <p className="settings-inline-alert" role="alert">
          {t('support.thread.error')}
        </p>
      ) : !thread ? (
        <p className="settings-muted" role="status">
          {t('support.thread.loading')}
        </p>
      ) : (
        <ol className="settings-support-messages">
          {thread.description ? (
            <li data-author="customer">
              <strong>{t('support.thread.original')}</strong>
              <small>{formatDate(thread.created_at)}</small>
              <p>{thread.description}</p>
            </li>
          ) : null}
          {thread.messages.map((item) => (
            <li data-author={item.author_kind} key={item.id}>
              <strong>
                {item.author_kind === 'platform'
                  ? t('support.thread.habitta')
                  : t('support.thread.you')}
              </strong>
              <small>{formatDate(item.created_at)}</small>
              <p>{item.body}</p>
            </li>
          ))}
          {!thread.messages.length ? (
            <li className="settings-muted">{t('support.thread.empty')}</li>
          ) : null}
        </ol>
      )}
      {status === 'closed' ? (
        <p className="settings-muted">{t('support.reply.closed')}</p>
      ) : (
        <form className="ux-form settings-form" onSubmit={(event) => void send(event)}>
          <Field label={t('support.reply')} required>
            <textarea
              className="input textarea"
              maxLength={5000}
              onChange={(event) => setReply(event.target.value)}
              rows={3}
              value={reply}
            />
          </Field>
          {replyError ? (
            <p className="settings-inline-alert" role="alert">
              {t('support.reply.error')}
            </p>
          ) : null}
          <FormActions>
            <Button
              aria-busy={sending || undefined}
              disabled={sending || !reply.trim()}
              type="submit"
              variant="secondary"
            >
              {sending ? t('support.reply.sending') : t('support.reply.send')}
            </Button>
          </FormActions>
        </form>
      )}
    </section>
  );
}

function HelpGuides({ roles, language }: { roles: readonly CondominiumRole[]; language: string }) {
  const { t } = useSettingsI18n();
  const [query, setQuery] = useState('');
  const routes = useMemo(
    () =>
      allowedRoutes(APP_ROUTES, [...roles]).filter((route) => route.key !== 'board-groups-preview'),
    [roles],
  );
  // The guide of each module in the person's language: the module help in Spanish, its English
  // version otherwise.
  const guide = (route: (typeof routes)[number]): GuideCopy & { title: string } => {
    const english = language === 'en' ? GUIDES_EN[route.key as GuideRouteKey] : undefined;
    if (english) return { ...english, title: english.label };
    const help = MODULE_HELP[route.key];
    return {
      label: route.label,
      title: route.title,
      purpose: help.purpose,
      steps: help.steps,
      troubleshooting: help.troubleshooting ?? [],
    };
  };
  const normalized = query.trim().toLowerCase();
  const matches = routes.filter((route) => {
    if (!normalized) return true;
    const copy = guide(route);
    return [copy.label, copy.title, copy.purpose].join(' ').toLowerCase().includes(normalized);
  });

  return (
    <Surface className="settings-panel">
      <div className="settings-section-heading">
        <div>
          <h3>{t('support.guides.title')}</h3>
          <p className="settings-muted">{t('support.guides.description')}</p>
        </div>
      </div>
      <Field label={t('support.guides.search')}>
        <input
          className="input"
          onChange={(event) => setQuery(event.target.value)}
          type="search"
          value={query}
        />
      </Field>
      {matches.length ? (
        <div className="settings-guides">
          {matches.map((route) => {
            const help = guide(route);
            return (
              <details key={route.key}>
                <summary>
                  <strong>{help.label}</strong>
                  <small>{help.purpose}</small>
                </summary>
                <h4>{t('support.guides.steps')}</h4>
                <ol>
                  {help.steps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
                {help.troubleshooting.length ? (
                  <>
                    <h4>{t('support.guides.troubleshooting')}</h4>
                    <ul>
                      {help.troubleshooting.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </>
                ) : null}
              </details>
            );
          })}
        </div>
      ) : (
        <p className="settings-muted">{t('support.guides.none')}</p>
      )}
    </Surface>
  );
}
