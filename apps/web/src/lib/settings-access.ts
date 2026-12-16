import type { CondominiumRole } from './roles';
import { canAccessResidentPayments } from './roles';
import type { NotificationType } from './settings';

/**
 * Epic #515 point 17: Configuración offers each person only what their role can use.
 *
 * This decides presentation only. Authority stays on the server: notification rules, the
 * condominium profile, billing, connectors and deletion are each re-authorized by the API/RLS,
 * and personal preferences are written through `update_my_notification_preferences`, which only
 * ever touches the caller's own rows. Nothing here can grant a role or widen a permission.
 */
export type SettingsSection =
  'notificaciones' | 'cuenta' | 'condominio' | 'facturacion' | 'respaldo' | 'seguridad';

export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  'notificaciones',
  'cuenta',
  'condominio',
  'facturacion',
  'respaldo',
  'seguridad',
];

const STAFF_ROLES: readonly CondominiumRole[] = [
  'condominium_admin',
  'accountant',
  'assistant',
  'payment_reviewer',
  'board_member',
];

/** Events about the administration's own work queue; a resident never receives them. */
const STAFF_ONLY_EVENTS: readonly NotificationType[] = [
  'payment_submitted',
  'opening_balance_created',
];
/** Events about payments; meaningless for someone who cannot see payments (tenant-only pilot). */
const PAYMENT_EVENTS: readonly NotificationType[] = [
  'payment_correction_requested',
  'payment_rejected',
  'payment_approved',
  'payment_reversed',
  'payment_receipt_issued',
];

export const roleLabels: Record<CondominiumRole, string> = {
  condominium_admin: 'Administración del condominio',
  accountant: 'Contabilidad',
  assistant: 'Asistente administrativo',
  payment_reviewer: 'Revisión de pagos',
  board_member: 'Junta de condominio',
  owner: 'Propietario',
  tenant: 'Inquilino',
  family_member: 'Familiar',
  authorized_occupant: 'Ocupante autorizado',
};

export type SettingsAccess = {
  isStaff: boolean;
  /** Edits the condominium-wide reminder rules (server: can_manage_receivables). */
  canManageRules: boolean;
  sections: SettingsSection[];
  notificationTypes: (type: NotificationType) => boolean;
};

export function settingsAccess(roles: readonly CondominiumRole[]): SettingsAccess {
  const isStaff = roles.some((role) => STAFF_ROLES.includes(role));
  const isAdmin = roles.includes('condominium_admin');
  const canManageRules = isAdmin || roles.includes('accountant');
  const seesPayments = isStaff || canAccessResidentPayments([...roles]);
  const sections: SettingsSection[] = ['notificaciones', 'cuenta'];
  if (isAdmin) sections.push('condominio');
  if (canManageRules) sections.push('facturacion');
  // BDR: the condominium's data export (server: can_export_condominium_data).
  if (isAdmin) sections.push('respaldo');
  if (isAdmin) sections.push('seguridad');
  return {
    isStaff,
    canManageRules,
    sections,
    notificationTypes: (type) => {
      if (STAFF_ONLY_EVENTS.includes(type)) return isStaff;
      if (PAYMENT_EVENTS.includes(type)) return seesPayments;
      return true;
    },
  };
}
