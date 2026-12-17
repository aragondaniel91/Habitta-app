import type { Session } from '@supabase/supabase-js';
import { apiRequest } from './api';
import { supabase } from '../supabase';

export type AdministrativeRole =
  'condominium_admin' | 'accountant' | 'assistant' | 'payment_reviewer';

export type TeamMemberStatus = 'active' | 'suspended';

export type TeamMember = {
  user_id: string;
  email: string;
  full_name: string | null;
  role: AdministrativeRole;
  status: TeamMemberStatus;
  joined_at: string;
  changed_at: string;
  /** HAB-629: authorized by the organization owner to approve administrators' payments. */
  payment_approval_designated?: boolean;
};

/** HAB-629: which payment-approval rule applies to the condominium right now. */
export type PaymentApprovalPolicy = {
  mode: 'sole_administrator' | 'independent_reviewer' | 'designated_administrators';
  administrator_count: number;
  reviewer_count: number;
  designated_count: number;
  can_designate: boolean;
};

export type TeamAccessLanguage = 'es' | 'en';

type PolicyCopy = { title: string; description: string; warning: string };

const POLICY_COPY: Record<
  TeamAccessLanguage,
  Record<PaymentApprovalPolicy['mode'] | 'no_designated', string | PolicyCopy>
> = {
  es: {
    independent_reviewer: {
      title: 'Aprobación por revisor de pagos',
      description:
        'Hay un revisor de pagos en este condominio: quien registra un pago no puede aprobarlo, y los pagos que registran los administradores solo los aprueba un revisor de pagos.',
      warning: '',
    },
    designated_administrators: {
      title: 'Aprobación por administradores autorizados',
      description:
        'Hay varios administradores y ningún revisor de pagos: un pago registrado por un administrador debe aprobarlo otro administrador autorizado por el propietario de la organización. Ser propietario no da permiso de aprobación: el propietario aprueba solo si también es administrador de este condominio y está autorizado.',
      warning: '',
    },
    no_designated:
      'Aún no hay administradores autorizados. Hasta que el propietario de la organización autorice al menos a uno, nadie puede aprobar los pagos que registren los administradores.',
    sole_administrator: {
      title: 'Aprobación por administrador único',
      description:
        'Hay un único administrador y ningún revisor de pagos: el administrador puede aprobar los pagos que registra.',
      warning: '',
    },
  },
  en: {
    independent_reviewer: {
      title: 'Approval by a payment reviewer',
      description:
        'This condominium has a payment reviewer: whoever records a payment cannot approve it, and payments recorded by administrators are approved only by a payment reviewer.',
      warning: '',
    },
    designated_administrators: {
      title: 'Approval by authorized administrators',
      description:
        'There are several administrators and no payment reviewer: a payment recorded by an administrator must be approved by another administrator authorized by the organization owner. Being the owner does not grant approval rights: the owner approves only when they are also an authorized administrator of this condominium.',
      warning: '',
    },
    no_designated:
      'No administrator is authorized yet. Until the organization owner authorizes at least one, nobody can approve the payments that administrators record.',
    sole_administrator: {
      title: 'Approval by the sole administrator',
      description:
        'There is a single administrator and no payment reviewer: the administrator can approve the payments they record.',
      warning: '',
    },
  },
};

/** Plain-language explanation of the founder's payment-approval rules for the Team screen. */
export function paymentApprovalPolicyCopy(
  policy: PaymentApprovalPolicy,
  language: TeamAccessLanguage = 'es',
): PolicyCopy {
  const copy = POLICY_COPY[language];
  const mode =
    policy.mode === 'independent_reviewer' || policy.mode === 'designated_administrators'
      ? policy.mode
      : 'sole_administrator';
  const base = copy[mode] as PolicyCopy;
  if (mode === 'designated_administrators' && policy.designated_count === 0) {
    return { ...base, warning: copy.no_designated as string };
  }
  return { ...base };
}

export type AdminInvitation = {
  id: string;
  condominium_id: string;
  email: string;
  intended_role: AdministrativeRole;
  status: 'pending' | 'accepted' | 'expired' | 'revoked';
  expires_at: string;
  accepted_at: string | null;
  revoked_at: string | null;
  created_at: string;
};

export type AdminInvitationPreview = {
  id: string;
  email: string;
  condominium_id: string;
  condominium_name: string;
  intended_role: AdministrativeRole;
  status: AdminInvitation['status'];
  expires_at: string;
};

export type AdminInvitationDelivery = {
  status: 'disabled' | 'sent' | 'failed';
  recipient: string | null;
  provider: string;
  mode: string;
  providerId?: string;
  errorCode?: string;
};

export type CreatedAdminInvitation = {
  invitation: AdminInvitation;
  invitationUrl: string;
  emailDelivery: AdminInvitationDelivery;
};

export type TeamMemberLifecycleResult = {
  user_id: string;
  role: AdministrativeRole;
  status: 'active' | 'suspended' | 'removed';
  changed_at: string;
  changed: boolean;
};

type AdministrativeRoleOption = {
  value: AdministrativeRole;
  label: string;
  description: string;
};

const ROLE_OPTIONS: Record<TeamAccessLanguage, AdministrativeRoleOption[]> = {
  es: [
    {
      value: 'condominium_admin',
      label: 'Administrador del condominio',
      description: 'Control completo de estructura, equipo y configuración operativa.',
    },
    {
      value: 'accountant',
      label: 'Contabilidad',
      description: 'Acceso financiero para cuotas, pagos, saldos y reportes.',
    },
    {
      value: 'assistant',
      label: 'Asistente administrativo',
      description: 'Gestión operativa de residentes, unidades y comunicaciones.',
    },
    {
      value: 'payment_reviewer',
      label: 'Revisor de pagos',
      description: 'Revisión y aprobación de comprobantes sin administrar el equipo.',
    },
  ],
  en: [
    {
      value: 'condominium_admin',
      label: 'Condominium administrator',
      description: 'Full control of structure, team and operational settings.',
    },
    {
      value: 'accountant',
      label: 'Accounting',
      description: 'Financial access to charges, payments, balances and reports.',
    },
    {
      value: 'assistant',
      label: 'Administrative assistant',
      description: 'Day-to-day management of residents, units and communications.',
    },
    {
      value: 'payment_reviewer',
      label: 'Payment reviewer',
      description: 'Reviews and approves payment proofs without managing the team.',
    },
  ],
};

export const ADMINISTRATIVE_ROLE_OPTIONS: AdministrativeRoleOption[] = ROLE_OPTIONS.es;

export function administrativeRoleOptions(language: TeamAccessLanguage = 'es') {
  return ROLE_OPTIONS[language];
}

export function administrativeRoleLabel(
  role: AdministrativeRole,
  language: TeamAccessLanguage = 'es',
) {
  return ROLE_OPTIONS[language].find((option) => option.value === role)?.label ?? role;
}

function requireSupabase() {
  if (!supabase) throw new Error('La configuración de Supabase no está disponible.');
  return supabase;
}

export type TeamErrorCode =
  | 'owner_required'
  | 'admin_membership_required'
  | 'last_administrator'
  | 'not_administrator'
  | 'member_not_active'
  | 'member_not_suspended'
  | 'member_already_active'
  | 'member_not_found'
  | 'invalid_role'
  | 'invalid_action'
  | 'invalid_email'
  | 'invalid_expiration'
  | 'invalid_invitation'
  | 'invitation_not_pending'
  | 'unknown';

const TEAM_ERRORS: Record<TeamAccessLanguage, Record<TeamErrorCode, string>> = {
  es: {
    owner_required:
      'Solo el propietario de la organización puede autorizar administradores para aprobar pagos.',
    admin_membership_required:
      'Solo puedes autorizar a administradores activos de este condominio.',
    last_administrator:
      'Debe permanecer al menos un administrador activo del condominio. Asigna primero otro administrador y vuelve a intentarlo.',
    not_administrator: 'No tienes permisos para administrar el equipo de este condominio.',
    member_not_active: 'Este miembro ya no tiene un acceso administrativo activo.',
    member_not_suspended: 'Solo puedes reactivar miembros que estén suspendidos.',
    member_already_active: 'Este miembro ya tiene acceso activo.',
    member_not_found: 'No encontramos ese miembro en el equipo del condominio.',
    invalid_role: 'Selecciona un rol administrativo válido.',
    invalid_action: 'La acción de equipo solicitada no es válida.',
    invalid_email: 'Introduce un correo electrónico válido.',
    invalid_expiration: 'La expiración debe estar entre una hora y 90 días.',
    invalid_invitation: 'La invitación no existe, venció o pertenece a otro correo.',
    invitation_not_pending: 'La invitación ya no está pendiente.',
    unknown: 'No pudimos completar la operación de equipo. Intenta nuevamente.',
  },
  en: {
    owner_required: 'Only the organization owner can authorize administrators to approve payments.',
    admin_membership_required: 'You can only authorize active administrators of this condominium.',
    last_administrator:
      'The condominium must keep at least one active administrator. Assign another administrator first and try again.',
    not_administrator: 'You do not have permission to manage this condominium’s team.',
    member_not_active: 'This member no longer has active administrative access.',
    member_not_suspended: 'You can only reactivate members who are suspended.',
    member_already_active: 'This member already has active access.',
    member_not_found: 'We could not find that member in the condominium’s team.',
    invalid_role: 'Choose a valid administrative role.',
    invalid_action: 'The requested team action is not valid.',
    invalid_email: 'Enter a valid email address.',
    invalid_expiration: 'The expiration must be between one hour and 90 days.',
    invalid_invitation: 'The invitation does not exist, has expired or belongs to another email.',
    invitation_not_pending: 'The invitation is no longer pending.',
    unknown: 'We could not complete the team operation. Please try again.',
  },
};

export function teamErrorCode(error: { message: string }): TeamErrorCode {
  const message = error.message.toLowerCase();
  if (message.includes('organization owner required')) return 'owner_required';
  if (message.includes('condominium administrator membership required')) {
    return 'admin_membership_required';
  }
  // 'administrator required' is a substring of 'last condominium administrator required', so the
  // specific rule has to be tested first or the last-administrator guard reads as a permission
  // error and tells the administrator they lack access to their own condominium.
  if (message.includes('last condominium administrator required')) return 'last_administrator';
  if (message.includes('administrator required')) return 'not_administrator';
  if (message.includes('active team member required')) return 'member_not_active';
  if (message.includes('suspended team member required')) return 'member_not_suspended';
  if (message.includes('team member already active')) return 'member_already_active';
  if (message.includes('team member not found')) return 'member_not_found';
  if (message.includes('invalid administrative role')) return 'invalid_role';
  if (message.includes('invalid team action')) return 'invalid_action';
  if (message.includes('invalid email')) return 'invalid_email';
  if (message.includes('invalid expiration')) return 'invalid_expiration';
  if (message.includes('invalid invitation')) return 'invalid_invitation';
  if (message.includes('not pending')) return 'invitation_not_pending';
  return 'unknown';
}

export function teamErrorMessage(code: TeamErrorCode, language: TeamAccessLanguage = 'es') {
  return TEAM_ERRORS[language][code];
}

/** A refused team operation: the message is Spanish, the code lets a screen word it in English. */
export class TeamAccessError extends Error {
  readonly code: TeamErrorCode;

  constructor(code: TeamErrorCode) {
    super(teamErrorMessage(code, 'es'));
    this.name = 'TeamAccessError';
    this.code = code;
  }
}

function translateTeamError(error: { message: string }) {
  return new TeamAccessError(teamErrorCode(error));
}

export async function loadTeamAccess(condominiumId: string) {
  const client = requireSupabase();
  const [teamResult, invitationResult, policyResult] = await Promise.all([
    client.rpc('list_condominium_team_access', { target_condominium_id: condominiumId }),
    client
      .from('admin_invitations')
      .select(
        'id,condominium_id,email,intended_role,status,expires_at,accepted_at,revoked_at,created_at',
      )
      .eq('condominium_id', condominiumId)
      .order('created_at', { ascending: false }),
    client.rpc('get_payment_approval_policy', { target_condominium_id: condominiumId }),
  ]);

  if (teamResult.error) throw translateTeamError(teamResult.error);
  if (invitationResult.error) throw translateTeamError(invitationResult.error);

  return {
    members: (teamResult.data ?? []) as TeamMember[],
    invitations: (invitationResult.data ?? []) as AdminInvitation[],
    // The policy explains approvals; the team screen stays usable if it cannot be read.
    paymentApprovalPolicy: policyResult.error
      ? null
      : ((policyResult.data ?? null) as PaymentApprovalPolicy | null),
  };
}

export async function setPaymentApprovalDesignation({
  condominiumId,
  userId,
  designated,
}: {
  condominiumId: string;
  userId: string;
  designated: boolean;
}) {
  const client = requireSupabase();
  const result = await client.rpc('set_payment_approval_designation', {
    target_condominium_id: condominiumId,
    target_user_id: userId,
    designated,
  });
  if (result.error) throw translateTeamError(result.error);
  return result.data as { user_id: string; payment_approval_designated: boolean; changed: boolean };
}

export async function manageTeamMember({
  condominiumId,
  userId,
  action,
  role,
}: {
  condominiumId: string;
  userId: string;
  action: 'change_role' | 'suspend' | 'reactivate' | 'remove';
  role?: AdministrativeRole | undefined;
}) {
  const client = requireSupabase();
  const result = await client.rpc('manage_condominium_team_member', {
    target_condominium_id: condominiumId,
    target_user_id: userId,
    target_action: action,
    target_role: role ?? null,
  });
  if (result.error) throw translateTeamError(result.error);
  return result.data as TeamMemberLifecycleResult;
}

export async function createAdminInvitation({
  session,
  condominiumId,
  email,
  role,
  expiresAt,
}: {
  session: Session;
  condominiumId: string;
  email: string;
  role: AdministrativeRole;
  expiresAt?: string;
}) {
  const result = await apiRequest<CreatedAdminInvitation>(
    `/v1/condominiums/${condominiumId}/admin-invitations`,
    session,
    {
      method: 'POST',
      body: JSON.stringify({
        email: email.trim().toLowerCase(),
        role,
        expiresAt: expiresAt || undefined,
      }),
    },
  );
  if (result.emailDelivery.status === 'failed') {
    console.error('Habitta administrator invitation email failed', {
      provider: result.emailDelivery.provider,
      mode: result.emailDelivery.mode,
      errorCode: result.emailDelivery.errorCode ?? 'unknown',
      providerId: result.emailDelivery.providerId ?? null,
    });
  }
  return result;
}

export async function revokeAdminInvitation(invitationId: string) {
  const client = requireSupabase();
  const result = await client.rpc('revoke_admin_invitation', {
    target_invitation_id: invitationId,
  });
  if (result.error) throw translateTeamError(result.error);
}

export async function getAdminInvitationPreview(rawToken: string) {
  const client = requireSupabase();
  const result = await client.rpc('get_admin_invitation_preview', { raw_token: rawToken });
  if (result.error) throw translateTeamError(result.error);
  return result.data as AdminInvitationPreview;
}

export async function acceptAdminInvitation(rawToken: string) {
  const client = requireSupabase();
  const result = await client.rpc('accept_admin_invitation', { raw_token: rawToken });
  if (result.error) throw translateTeamError(result.error);
  return result.data as AdminInvitation;
}
