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

/** Plain-language explanation of the founder's payment-approval rules for the Team screen. */
export function paymentApprovalPolicyCopy(policy: PaymentApprovalPolicy) {
  if (policy.mode === 'independent_reviewer') {
    return {
      title: 'Aprobación por revisor de pagos',
      description:
        'Hay un revisor de pagos en este condominio: quien registra un pago no puede aprobarlo, y los pagos que registran los administradores solo los aprueba un revisor de pagos.',
      warning: '',
    };
  }
  if (policy.mode === 'designated_administrators') {
    return {
      title: 'Aprobación por administradores autorizados',
      description:
        'Hay varios administradores y ningún revisor de pagos: un pago registrado por un administrador debe aprobarlo otro administrador autorizado por el propietario de la organización. Ser propietario no da permiso de aprobación: el propietario aprueba solo si también es administrador de este condominio y está autorizado.',
      warning:
        policy.designated_count === 0
          ? 'Aún no hay administradores autorizados. Hasta que el propietario de la organización autorice al menos a uno, nadie puede aprobar los pagos que registren los administradores.'
          : '',
    };
  }
  return {
    title: 'Aprobación por administrador único',
    description:
      'Hay un único administrador y ningún revisor de pagos: el administrador puede aprobar los pagos que registra.',
    warning: '',
  };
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

export const ADMINISTRATIVE_ROLE_OPTIONS: Array<{
  value: AdministrativeRole;
  label: string;
  description: string;
}> = [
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
];

export function administrativeRoleLabel(role: AdministrativeRole) {
  return ADMINISTRATIVE_ROLE_OPTIONS.find((option) => option.value === role)?.label ?? role;
}

function requireSupabase() {
  if (!supabase) throw new Error('La configuración de Supabase no está disponible.');
  return supabase;
}

function translateTeamError(error: { message: string }) {
  const message = error.message.toLowerCase();
  if (message.includes('organization owner required')) {
    return 'Solo el propietario de la organización puede autorizar administradores para aprobar pagos.';
  }
  if (message.includes('condominium administrator membership required')) {
    return 'Solo puedes autorizar a administradores activos de este condominio.';
  }
  // 'administrator required' is a substring of 'last condominium administrator required', so the
  // specific rule has to be tested first or the last-administrator guard reads as a permission
  // error and tells the administrator they lack access to their own condominium.
  if (message.includes('last condominium administrator required')) {
    return 'Debe permanecer al menos un administrador activo del condominio. Asigna primero otro administrador y vuelve a intentarlo.';
  }
  if (message.includes('administrator required')) {
    return 'No tienes permisos para administrar el equipo de este condominio.';
  }
  if (message.includes('active team member required')) {
    return 'Este miembro ya no tiene un acceso administrativo activo.';
  }
  if (message.includes('suspended team member required')) {
    return 'Solo puedes reactivar miembros que estén suspendidos.';
  }
  if (message.includes('team member already active')) {
    return 'Este miembro ya tiene acceso activo.';
  }
  if (message.includes('team member not found')) {
    return 'No encontramos ese miembro en el equipo del condominio.';
  }
  if (message.includes('invalid administrative role')) {
    return 'Selecciona un rol administrativo válido.';
  }
  if (message.includes('invalid team action')) {
    return 'La acción de equipo solicitada no es válida.';
  }
  if (message.includes('invalid email')) return 'Introduce un correo electrónico válido.';
  if (message.includes('invalid expiration')) {
    return 'La expiración debe estar entre una hora y 90 días.';
  }
  if (message.includes('invalid invitation')) {
    return 'La invitación no existe, venció o pertenece a otro correo.';
  }
  if (message.includes('not pending')) return 'La invitación ya no está pendiente.';
  return 'No pudimos completar la operación de equipo. Intenta nuevamente.';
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

  if (teamResult.error) throw new Error(translateTeamError(teamResult.error));
  if (invitationResult.error) throw new Error(translateTeamError(invitationResult.error));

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
  if (result.error) throw new Error(translateTeamError(result.error));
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
  if (result.error) throw new Error(translateTeamError(result.error));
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
  if (result.error) throw new Error(translateTeamError(result.error));
}

export async function getAdminInvitationPreview(rawToken: string) {
  const client = requireSupabase();
  const result = await client.rpc('get_admin_invitation_preview', { raw_token: rawToken });
  if (result.error) throw new Error(translateTeamError(result.error));
  return result.data as AdminInvitationPreview;
}

export async function acceptAdminInvitation(rawToken: string) {
  const client = requireSupabase();
  const result = await client.rpc('accept_admin_invitation', { raw_token: rawToken });
  if (result.error) throw new Error(translateTeamError(result.error));
  return result.data as AdminInvitation;
}
