import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { Session } from '@supabase/supabase-js';
import { ConfirmDialog } from '../components/Dialog';
import { FormActions, FormGrid } from '../components/FormLayout';
import { CheckCircleIcon, PeopleIcon, SettingsIcon } from '../components/icons';
import {
  Badge,
  Button,
  EmptyState,
  Field,
  InfoHint,
  Select,
  Skeleton,
  Surface,
} from '../components/ui';
import { PageHeader } from '../components/PageHeader';
import {
  administrativeRoleLabel,
  administrativeRoleOptions,
  createAdminInvitation,
  loadTeamAccess,
  manageTeamMember,
  paymentApprovalPolicyCopy,
  revokeAdminInvitation,
  setPaymentApprovalDesignation,
  type AdminInvitation,
  type AdminInvitationDelivery,
  type AdministrativeRole,
  type PaymentApprovalPolicy,
  type TeamMember,
} from '../lib/teamAccess';
import {
  panelTranslate,
  usePanelI18n,
  type PanelMessageKey,
} from '../features/settings/panels-i18n';
import type { SettingsLanguage } from '../lib/account';
import '../team-access.css';

type Props = {
  condominiumId: string;
  condominiumName: string;
  session: Session;
  /**
   * Release E: rendered inside Configuración → Usuarios y accesos. The page then leaves the page
   * title to Settings and shows a section heading instead; data, actions and authorization are the
   * same component and the same server checks.
   */
  embedded?: boolean;
};

type TeamData = {
  members: TeamMember[];
  invitations: AdminInvitation[];
  paymentApprovalPolicy?: PaymentApprovalPolicy | null;
};

/**
 * Release F (#640): every sensitive change is confirmed with its effect before it runs — suspend
 * and remove (as before), and now a role change and granting or withdrawing payment approval.
 * Authorization is unchanged: the same RPCs decide, including HAB-629.
 */
type PendingMemberAction = {
  member: TeamMember;
  action: 'suspend' | 'remove' | 'change_role' | 'grant_approval' | 'revoke_approval';
} | null;

type PendingDialogCopy = {
  title: PanelMessageKey;
  description: PanelMessageKey;
  confirm: PanelMessageKey;
  busy: PanelMessageKey;
  cancel: PanelMessageKey;
  destructive: boolean;
};

const MEMBER_DIALOG: Record<NonNullable<PendingMemberAction>['action'], PendingDialogCopy> = {
  suspend: {
    title: 'team.dialog.suspendTitle',
    description: 'team.dialog.suspendDescription',
    confirm: 'team.dialog.suspend',
    busy: 'team.dialog.suspending',
    cancel: 'team.dialog.keep',
    destructive: true,
  },
  remove: {
    title: 'team.dialog.removeTitle',
    description: 'team.dialog.removeDescription',
    confirm: 'team.dialog.remove',
    busy: 'team.dialog.removing',
    cancel: 'team.dialog.keep',
    destructive: true,
  },
  change_role: {
    title: 'team.dialog.roleTitle',
    description: 'team.dialog.roleDescription',
    confirm: 'team.dialog.role',
    busy: 'team.dialog.roleBusy',
    cancel: 'team.dialog.cancel',
    destructive: false,
  },
  grant_approval: {
    title: 'team.dialog.grantTitle',
    description: 'team.dialog.grantDescription',
    confirm: 'team.dialog.grant',
    busy: 'team.dialog.grantBusy',
    cancel: 'team.dialog.cancel',
    destructive: false,
  },
  revoke_approval: {
    title: 'team.dialog.revokeApprovalTitle',
    description: 'team.dialog.revokeApprovalDescription',
    confirm: 'team.dialog.revokeApproval',
    busy: 'team.dialog.revokeApprovalBusy',
    cancel: 'team.dialog.cancel',
    destructive: true,
  },
};

function dateInputValue(daysFromNow: number) {
  const date = new Date();
  date.setDate(date.getDate() + daysFromNow);
  return date.toISOString().slice(0, 10);
}

function formatDate(value: string, locale = 'es') {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
}

function invitationTone(status: AdminInvitation['status']) {
  if (status === 'accepted') return 'success' as const;
  if (status === 'pending') return 'info' as const;
  return 'warning' as const;
}

export function invitationDeliveryFailureMessage(
  delivery: AdminInvitationDelivery,
  language: SettingsLanguage = 'es',
) {
  const errorCode = delivery.errorCode ?? 'unknown';
  let explanation: PanelMessageKey = 'team.delivery.generic';

  if (errorCode.includes('token_missing')) {
    explanation = 'team.delivery.token_missing';
  } else if (errorCode.includes('sandbox_email_invalid')) {
    explanation = 'team.delivery.sandbox_email_invalid';
  } else if (errorCode.includes('from_email_invalid')) {
    explanation = 'team.delivery.from_email_invalid';
  } else if (errorCode.startsWith('zeptomail_401')) {
    explanation = 'team.delivery.401';
  } else if (errorCode.startsWith('zeptomail_403')) {
    explanation = 'team.delivery.403';
  } else if (errorCode.startsWith('zeptomail_400')) {
    explanation = 'team.delivery.400';
  } else if (errorCode.startsWith('zeptomail_429')) {
    explanation = 'team.delivery.429';
  } else if (errorCode.includes('timeout')) {
    explanation = 'team.delivery.timeout';
  } else if (errorCode.includes('network_error')) {
    explanation = 'team.delivery.network_error';
  }

  const parts = [
    panelTranslate(language, explanation),
    panelTranslate(language, 'team.delivery.code', { code: errorCode }),
  ];
  if (delivery.providerId) {
    parts.push(
      panelTranslate(language, 'team.delivery.reference', { reference: delivery.providerId }),
    );
  }
  return parts.join(' ');
}

export function TeamAccessPage({
  condominiumId,
  condominiumName,
  session,
  embedded = false,
}: Props) {
  const [data, setData] = useState<TeamData | null>(null);
  const [dataScope, setDataScope] = useState<string | null>(condominiumId);
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<AdministrativeRole>('assistant');
  const [expirationDate, setExpirationDate] = useState(() => dateInputValue(7));
  const [creating, setCreating] = useState(false);
  const [revokingId, setRevokingId] = useState('');
  const [memberBusyId, setMemberBusyId] = useState('');
  const [memberRoles, setMemberRoles] = useState<Record<string, AdministrativeRole>>({});
  const [pendingMemberAction, setPendingMemberAction] = useState<PendingMemberAction>(null);
  const [pendingInvitation, setPendingInvitation] = useState<AdminInvitation | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [deliveryWarning, setDeliveryWarning] = useState('');
  const [createdLink, setCreatedLink] = useState('');
  const [createdEmail, setCreatedEmail] = useState('');
  const { t, language, locale, requestError } = usePanelI18n();
  const roleOptions = administrativeRoleOptions(language);

  // A response belongs to the condominium that started it. A session refresh can retain this
  // page's data, but a condominium switch must invalidate every in-flight load so members and
  // invitations from the previous condominium never render under the new header.
  const scopeKeyRef = useRef(condominiumId);
  scopeKeyRef.current = condominiumId;
  const latestRequest = useRef(0);
  const ownsScope = useCallback((requestScope: string) => scopeKeyRef.current === requestScope, []);

  const load = useCallback(async () => {
    const requestScope = condominiumId;
    // Lifecycle handlers retain the scope that started them. Once the user changes
    // condominiums, their post-mutation refresh must be a no-op: advancing the shared
    // generation here would otherwise invalidate the current scope's pending request.
    if (!ownsScope(requestScope)) return;
    const requestId = ++latestRequest.current;
    const ownsRequest = () => ownsScope(requestScope) && requestId === latestRequest.current;
    setLoading(true);
    setError('');
    try {
      const nextData = await loadTeamAccess(condominiumId);
      if (!ownsRequest()) return;
      setDataScope(requestScope);
      setData(nextData);
      setMemberRoles(
        Object.fromEntries(
          nextData.members.map((member) => [member.user_id, member.role]),
        ) as Record<string, AdministrativeRole>,
      );
    } catch (failure) {
      if (!ownsRequest()) return;
      setDataScope(requestScope);
      setError(requestError(failure, 'team.load.error'));
    } finally {
      if (ownsRequest()) setLoading(false);
    }
  }, [condominiumId, ownsScope, requestError]);

  useEffect(() => {
    // This deliberately runs only for a real condominium change. It clears the previous
    // scope before starting the replacement request, while same-scope reloads keep data visible.
    latestRequest.current += 1;
    setDataScope(null);
    setData(null);
    setMemberRoles({});
    setError('');
    setLoading(true);
    setCreatedLink('');
    setCreatedEmail('');
    setMessage('');
    setDeliveryWarning('');
    setCreating(false);
    setRevokingId('');
    setMemberBusyId('');
    setPendingMemberAction(null);
  }, [condominiumId]);

  useEffect(() => {
    void load();
  }, [load]);

  // The effect above clears stale data after a scope change. This render-time binding closes the
  // gap before effects run, so a new header can never paint with a previous condominium's data.
  const scopedData = dataScope === condominiumId ? data : null;

  const pendingInvitations = useMemo(
    () =>
      scopedData?.invitations.filter((invitation) => invitation.status === 'pending').length ?? 0,
    [scopedData?.invitations],
  );
  const activeMembers = useMemo(
    () => scopedData?.members.filter((member) => member.status === 'active').length ?? 0,
    [scopedData?.members],
  );
  const suspendedMembers = useMemo(
    () => scopedData?.members.filter((member) => member.status === 'suspended').length ?? 0,
    [scopedData?.members],
  );
  // The RPC refuses to leave a condominium without an administrator. Knowing that here lets the
  // page explain the rule up front instead of letting the administrator discover it as an error.
  const activeAdministrators = useMemo(
    () =>
      scopedData?.members.filter(
        (member) => member.status === 'active' && member.role === 'condominium_admin',
      ).length ?? 0,
    [scopedData?.members],
  );

  const createInvitation = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const actionScope = condominiumId;
    if (!email.trim()) {
      setError(t('team.invite.emailRequired'));
      return;
    }

    setCreating(true);
    setError('');
    setMessage('');
    setDeliveryWarning('');
    setCreatedLink('');
    try {
      const expiration = new Date(`${expirationDate}T23:59:59`);
      const result = await createAdminInvitation({
        session,
        condominiumId,
        email,
        role,
        expiresAt: expiration.toISOString(),
      });
      if (!ownsScope(actionScope)) return;
      setCreatedLink(result.invitationUrl);
      setCreatedEmail(result.invitation.email);
      if (result.emailDelivery.status === 'sent') {
        setMessage(
          result.emailDelivery.recipient === result.invitation.email
            ? t('team.invite.sent')
            : t('team.invite.sentSandbox'),
        );
      } else if (result.emailDelivery.status === 'failed') {
        setDeliveryWarning(invitationDeliveryFailureMessage(result.emailDelivery, language));
      } else {
        setDeliveryWarning(t('team.invite.deliveryDisabled'));
      }
      setEmail('');
      await load();
    } catch (failure) {
      if (!ownsScope(actionScope)) return;
      setError(requestError(failure, 'team.invite.error'));
    } finally {
      if (ownsScope(actionScope)) setCreating(false);
    }
  };

  const copyLink = async () => {
    if (!createdLink) return;
    const actionScope = condominiumId;
    try {
      await navigator.clipboard.writeText(createdLink);
      if (!ownsScope(actionScope)) return;
      setMessage(t('team.link.copied'));
    } catch {
      if (!ownsScope(actionScope)) return;
      setError(t('team.link.copyError'));
    }
  };

  const openEmail = () => {
    if (!createdLink || !createdEmail) return;
    const subject = encodeURIComponent(t('team.mail.subject', { condominium: condominiumName }));
    const body = encodeURIComponent(
      t('team.mail.body', { condominium: condominiumName, link: createdLink }),
    );
    window.location.href = `mailto:${encodeURIComponent(createdEmail)}?subject=${subject}&body=${body}`;
  };

  const revoke = async (invitationId: string) => {
    const actionScope = condominiumId;
    setRevokingId(invitationId);
    setError('');
    setMessage('');
    setDeliveryWarning('');
    try {
      await revokeAdminInvitation(invitationId);
      if (!ownsScope(actionScope)) return;
      setMessage(t('team.invitation.revoked'));
      setPendingInvitation(null);
      await load();
    } catch (failure) {
      if (!ownsScope(actionScope)) return;
      setError(requestError(failure, 'team.invitation.revokeError'));
    } finally {
      if (ownsScope(actionScope)) setRevokingId('');
    }
  };

  const runMemberAction = async (
    member: TeamMember,
    action: 'change_role' | 'suspend' | 'reactivate' | 'remove',
  ) => {
    const actionScope = condominiumId;
    setMemberBusyId(member.user_id);
    setError('');
    setMessage('');
    setDeliveryWarning('');
    try {
      const selectedRole = memberRoles[member.user_id] ?? member.role;
      await manageTeamMember({
        condominiumId,
        userId: member.user_id,
        action,
        role: action === 'change_role' || action === 'reactivate' ? selectedRole : undefined,
      });
      if (!ownsScope(actionScope)) return;

      setMessage(t(`team.success.${action}`));
      setPendingMemberAction(null);
      await load();
    } catch (failure) {
      if (!ownsScope(actionScope)) return;
      setError(requestError(failure, 'team.member.error'));
    } finally {
      if (ownsScope(actionScope)) setMemberBusyId('');
    }
  };

  // HAB-629: the organization owner authorizes administrators to approve payments that other
  // administrators register. The designation lives on the existing team membership.
  const toggleDesignation = async (member: TeamMember) => {
    const actionScope = condominiumId;
    const designated = !member.payment_approval_designated;
    setMemberBusyId(member.user_id);
    setError('');
    setMessage('');
    setDeliveryWarning('');
    try {
      await setPaymentApprovalDesignation({ condominiumId, userId: member.user_id, designated });
      if (!ownsScope(actionScope)) return;
      setMessage(
        t(designated ? 'team.approval.granted' : 'team.approval.revoked', {
          name: member.full_name ?? member.email,
        }),
      );
      setPendingMemberAction(null);
      await load();
    } catch (failure) {
      if (!ownsScope(actionScope)) return;
      setError(requestError(failure, 'team.approval.error'));
    } finally {
      if (ownsScope(actionScope)) setMemberBusyId('');
    }
  };

  if (!scopedData && (loading || dataScope !== condominiumId)) {
    return (
      <div className="team-access-page" aria-label={t('team.loading')}>
        <Skeleton className="skeleton--title" />
        <Skeleton className="settings-panel-skeleton" />
      </div>
    );
  }

  if (!scopedData) {
    return (
      <Surface className="team-access-load-error">
        <EmptyState
          actionLabel={t('shared.retry')}
          description={error || t('team.unavailable.description')}
          icon={<PeopleIcon size={28} />}
          onAction={() => void load()}
          title={t('team.unavailable')}
        />
      </Surface>
    );
  }

  const approvalPolicy = scopedData.paymentApprovalPolicy ?? null;
  const approvalPolicyCopy = approvalPolicy
    ? paymentApprovalPolicyCopy(approvalPolicy, language)
    : null;
  const pendingMemberName = pendingMemberAction
    ? (pendingMemberAction.member.full_name ?? pendingMemberAction.member.email)
    : '';
  const pendingMemberBusy = pendingMemberAction
    ? memberBusyId === pendingMemberAction.member.user_id
    : false;
  const pendingMemberDialog = pendingMemberAction
    ? MEMBER_DIALOG[pendingMemberAction.action]
    : null;
  const pendingRoleFrom = pendingMemberAction
    ? administrativeRoleLabel(pendingMemberAction.member.role, language)
    : '';
  const pendingRoleTo = pendingMemberAction
    ? administrativeRoleLabel(
        memberRoles[pendingMemberAction.member.user_id] ?? pendingMemberAction.member.role,
        language,
      )
    : '';
  const designatedApprovers = scopedData.members.filter(
    (member) => member.status === 'active' && member.payment_approval_designated,
  ).length;
  const confirmPendingMember = () => {
    if (!pendingMemberAction) return;
    const { member, action } = pendingMemberAction;
    if (action === 'grant_approval' || action === 'revoke_approval') {
      void toggleDesignation(member);
      return;
    }
    void runMemberAction(member, action);
  };

  return (
    <>
      <div className="team-access-page">
        {embedded ? (
          <div className="settings-section-heading team-access-embedded-heading">
            <div>
              <span className="settings-kicker">{t('team.kicker')}</span>
              <h2>{t('team.title')}</h2>
              <p className="settings-muted">
                {t('team.embeddedDescription', { condominium: condominiumName })}
              </p>
            </div>
            <div className="team-access-metrics">
              <span>
                <strong>{activeMembers}</strong> {t('team.metric.active')}
              </span>
              {suspendedMembers ? (
                <span>
                  <strong>{suspendedMembers}</strong> {t('team.metric.suspended')}
                </span>
              ) : null}
              <span>
                <strong>{pendingInvitations}</strong> {t('team.metric.pending')}
              </span>
              {approvalPolicy?.mode === 'designated_administrators' ? (
                <span data-approvers>
                  <strong>{designatedApprovers}</strong> {t('team.metric.approvers')}
                </span>
              ) : null}
            </div>
          </div>
        ) : (
          <PageHeader
            actions={
              <div className="team-access-metrics">
                <span>
                  <strong>{activeMembers}</strong> {t('team.metric.active')}
                </span>
                {suspendedMembers ? (
                  <span>
                    <strong>{suspendedMembers}</strong> {t('team.metric.suspended')}
                  </span>
                ) : null}
                <span>
                  <strong>{pendingInvitations}</strong> {t('team.metric.pending')}
                </span>
                {approvalPolicy?.mode === 'designated_administrators' ? (
                  <span data-approvers>
                    <strong>{designatedApprovers}</strong> {t('team.metric.approvers')}
                  </span>
                ) : null}
              </div>
            }
            description={t('team.pageDescription', { condominium: condominiumName })}
            eyebrow={t('team.kicker')}
            title={t('team.pageTitle')}
          />
        )}

        {error ? <div className="settings-inline-alert">{error}</div> : null}
        {deliveryWarning ? (
          <div className="settings-inline-alert" role="alert">
            <strong>{t('team.deliveryFailedTitle')}</strong> {deliveryWarning}{' '}
            {t('team.deliveryFailedTail')}
          </div>
        ) : null}
        {message ? (
          <div className="settings-success-alert">
            <CheckCircleIcon size={17} /> {message}
          </div>
        ) : null}

        {createdLink ? (
          <Surface className="team-invitation-link-card">
            <div>
              <span className="settings-kicker">{t('team.link.kicker')}</span>
              <h3>{t('team.link.title', { email: createdEmail })}</h3>
              <p>{t('team.link.description')}</p>
            </div>
            <input
              aria-label={t('team.link.label')}
              className="input"
              readOnly
              value={createdLink}
            />
            <div>
              <Button onClick={() => void copyLink()} type="button">
                {t('team.link.copy')}
              </Button>
              <Button onClick={openEmail} type="button" variant="secondary">
                {t('team.link.openEmail')}
              </Button>
            </div>
          </Surface>
        ) : null}

        <section className="team-access-layout">
          <Surface className="team-access-panel">
            <div className="settings-section-heading">
              <div>
                <span className="settings-kicker">{t('team.invite.kicker')}</span>
                <h2>
                  {t('team.invite.title')}
                  <InfoHint label={t('shared.moreInfo', { topic: t('team.invite.hintTopic') })}>
                    {t('team.invite.hint')}
                  </InfoHint>
                </h2>
              </div>
              <SettingsIcon size={22} />
            </div>

            <form className="team-invitation-form ux-form" onSubmit={createInvitation}>
              <FormGrid>
                <Field label={t('team.invite.email')}>
                  <input
                    autoCapitalize="none"
                    autoComplete="email"
                    className="input"
                    inputMode="email"
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder={t('team.invite.emailPlaceholder')}
                    required
                    type="email"
                    value={email}
                  />
                </Field>

                <Field label={t('team.invite.role')}>
                  <Select
                    onChange={(event) => setRole(event.target.value as AdministrativeRole)}
                    value={role}
                  >
                    {roleOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </Select>
                </Field>
              </FormGrid>

              <p className="team-role-description">
                {roleOptions.find((option) => option.value === role)?.description}
              </p>

              <Field hint={t('team.invite.expirationHint')} label={t('team.invite.expiration')}>
                <input
                  className="input"
                  max={dateInputValue(90)}
                  min={dateInputValue(1)}
                  onChange={(event) => setExpirationDate(event.target.value)}
                  required
                  type="date"
                  value={expirationDate}
                />
              </Field>

              <p className="team-role-description">{t('team.invite.deliveryNote')}</p>

              <FormActions>
                <Button disabled={creating} type="submit">
                  {creating ? t('team.invite.creating') : t('team.invite.submit')}
                </Button>
              </FormActions>
            </form>
          </Surface>

          <Surface className="team-access-panel">
            <div className="settings-section-heading">
              <div>
                <span className="settings-kicker">{t('team.members.kicker')}</span>
                <h2>
                  {t('team.members.title')}
                  <InfoHint label={t('shared.moreInfo', { topic: t('team.members.hintTopic') })}>
                    {t('team.members.hint')}
                  </InfoHint>
                </h2>
              </div>
              <Badge tone="success">
                {t('team.members.activeBadge', { count: activeMembers })}
              </Badge>
            </div>

            {approvalPolicyCopy ? (
              <div className="team-payment-approval-policy" role="note">
                <strong>{approvalPolicyCopy.title}</strong>
                {approvalPolicyCopy.warning ? (
                  <p className="team-member-hint">{approvalPolicyCopy.warning}</p>
                ) : null}
                <details>
                  <summary>{t('team.policy.more')}</summary>
                  <p>{approvalPolicyCopy.description}</p>
                </details>
              </div>
            ) : null}

            {scopedData.members.length ? (
              <div className="team-member-list">
                {scopedData.members.map((member) => {
                  const selectedRole = memberRoles[member.user_id] ?? member.role;
                  const busy = memberBusyId === member.user_id;
                  const isLastAdministrator =
                    member.status === 'active' &&
                    member.role === 'condominium_admin' &&
                    activeAdministrators <= 1;
                  const wouldRemoveLastAdministrator =
                    isLastAdministrator && selectedRole !== 'condominium_admin';
                  const isCurrentUser = member.user_id === session.user.id;
                  return (
                    <article
                      className={
                        member.status === 'suspended' ? 'team-member--suspended' : undefined
                      }
                      data-approver={member.payment_approval_designated || undefined}
                      key={member.user_id}
                    >
                      <span>{(member.full_name ?? member.email).slice(0, 2).toUpperCase()}</span>
                      <div className="team-member-identity">
                        <strong>
                          {member.full_name ?? member.email}
                          {isCurrentUser ? t('team.member.you') : ''}
                        </strong>
                        <small>{member.email}</small>
                        <small>
                          {t('team.member.since', { date: formatDate(member.joined_at, locale) })}
                        </small>
                      </div>
                      <div className="team-member-badges">
                        <Badge tone={member.status === 'active' ? 'success' : 'warning'}>
                          {member.status === 'active'
                            ? t('team.member.active')
                            : t('team.member.suspended')}
                        </Badge>
                        {member.payment_approval_designated ? (
                          <Badge tone="info">
                            <CheckCircleIcon size={13} /> {t('team.member.approves')}
                          </Badge>
                        ) : null}
                      </div>

                      <div className="team-member-controls">
                        <div className="team-member-access">
                          <Select
                            aria-label={t('team.member.roleOf', {
                              name: member.full_name ?? member.email,
                            })}
                            className="team-member-role-select"
                            disabled={busy}
                            onChange={(event) =>
                              setMemberRoles((current) => ({
                                ...current,
                                [member.user_id]: event.target.value as AdministrativeRole,
                              }))
                            }
                            value={selectedRole}
                          >
                            {roleOptions.map((option) => (
                              <option key={option.value} value={option.value}>
                                {option.label}
                              </option>
                            ))}
                          </Select>
                          {member.status === 'active' ? (
                            <Button
                              disabled={
                                busy || selectedRole === member.role || wouldRemoveLastAdministrator
                              }
                              onClick={() =>
                                setPendingMemberAction({ member, action: 'change_role' })
                              }
                              size="sm"
                              type="button"
                              variant="secondary"
                            >
                              {t('team.member.saveRole')}
                            </Button>
                          ) : null}
                        </div>

                        {approvalPolicy?.can_designate &&
                        member.status === 'active' &&
                        member.role === 'condominium_admin' ? (
                          <div className="team-member-approval">
                            <small>
                              {member.payment_approval_designated
                                ? t('team.member.approvalOn')
                                : t('team.member.approvalOff')}
                            </small>
                            <Button
                              disabled={busy}
                              onClick={() =>
                                setPendingMemberAction({
                                  member,
                                  action: member.payment_approval_designated
                                    ? 'revoke_approval'
                                    : 'grant_approval',
                                })
                              }
                              size="sm"
                              type="button"
                              variant="secondary"
                            >
                              {member.payment_approval_designated
                                ? t('team.member.revokeApproval')
                                : t('team.member.grantApproval')}
                            </Button>
                          </div>
                        ) : null}

                        <div className="team-member-danger">
                          {member.status === 'active' ? (
                            <Button
                              disabled={busy || isLastAdministrator}
                              onClick={() => setPendingMemberAction({ member, action: 'suspend' })}
                              size="sm"
                              type="button"
                              variant="ghost"
                            >
                              {t('team.member.suspend')}
                            </Button>
                          ) : (
                            <Button
                              disabled={busy}
                              onClick={() => void runMemberAction(member, 'reactivate')}
                              size="sm"
                              type="button"
                              variant="secondary"
                            >
                              {t('team.member.reactivate')}
                            </Button>
                          )}
                          <Button
                            disabled={busy || isLastAdministrator}
                            onClick={() => setPendingMemberAction({ member, action: 'remove' })}
                            size="sm"
                            type="button"
                            variant="ghost"
                          >
                            {t('team.member.remove')}
                          </Button>
                        </div>
                      </div>

                      {isLastAdministrator ? (
                        <p className="team-member-hint">{t('team.member.lastAdmin')}</p>
                      ) : null}
                    </article>
                  );
                })}
              </div>
            ) : (
              <EmptyState
                description={t('team.members.empty.description')}
                icon={<PeopleIcon size={26} />}
                title={t('team.members.empty.title')}
              />
            )}
          </Surface>
        </section>

        <Surface className="team-access-panel">
          <div className="settings-section-heading">
            <div>
              <span className="settings-kicker">{t('team.history.kicker')}</span>
              <h2>
                {t('team.history.title')}
                <InfoHint label={t('shared.moreInfo', { topic: t('team.history.hintTopic') })}>
                  {t('team.history.hint')}
                </InfoHint>
              </h2>
            </div>
          </div>

          {scopedData.invitations.length ? (
            <div className="team-invitation-list">
              {scopedData.invitations.map((invitation) => (
                <article key={invitation.id}>
                  <div>
                    <strong>{invitation.email}</strong>
                    <small>{administrativeRoleLabel(invitation.intended_role, language)}</small>
                  </div>
                  <div>
                    <small>
                      {t('team.history.created', {
                        date: formatDate(invitation.created_at, locale),
                      })}
                    </small>
                    <small>
                      {t('team.history.expires', {
                        date: formatDate(invitation.expires_at, locale),
                      })}
                    </small>
                  </div>
                  <Badge tone={invitationTone(invitation.status)}>
                    {t(`team.invitation.status.${invitation.status}`)}
                  </Badge>
                  {invitation.status === 'pending' ? (
                    <Button
                      disabled={revokingId === invitation.id}
                      onClick={() => setPendingInvitation(invitation)}
                      size="sm"
                      type="button"
                      variant="ghost"
                    >
                      {revokingId === invitation.id
                        ? t('team.history.revoking')
                        : t('team.history.revoke')}
                    </Button>
                  ) : null}
                </article>
              ))}
            </div>
          ) : (
            <EmptyState
              description={t('team.history.empty.description')}
              icon={<PeopleIcon size={26} />}
              title={t('team.history.empty.title')}
            />
          )}
        </Surface>
      </div>

      {pendingMemberAction && pendingMemberDialog ? (
        <ConfirmDialog
          busy={pendingMemberBusy}
          busyLabel={t(pendingMemberDialog.busy)}
          cancelLabel={t(pendingMemberDialog.cancel)}
          confirmLabel={t(pendingMemberDialog.confirm)}
          description={t(pendingMemberDialog.description, {
            name: pendingMemberName,
            condominium: condominiumName,
            from: pendingRoleFrom,
            to: pendingRoleTo,
          })}
          destructive={pendingMemberDialog.destructive}
          onCancel={() => !pendingMemberBusy && setPendingMemberAction(null)}
          onConfirm={confirmPendingMember}
          title={t(pendingMemberDialog.title)}
        />
      ) : null}

      {pendingInvitation ? (
        <ConfirmDialog
          busy={revokingId === pendingInvitation.id}
          busyLabel={t('team.history.revoking')}
          cancelLabel={t('team.dialog.keepInvitation')}
          confirmLabel={t('team.dialog.revokeInvitation')}
          description={t('team.dialog.revokeInvitationDescription', {
            email: pendingInvitation.email,
          })}
          destructive
          onCancel={() => revokingId !== pendingInvitation.id && setPendingInvitation(null)}
          onConfirm={() => void revoke(pendingInvitation.id)}
          title={t('team.dialog.revokeInvitationTitle')}
        />
      ) : null}
    </>
  );
}
