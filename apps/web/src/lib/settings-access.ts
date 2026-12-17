import type { CondominiumRole } from './roles';
import { canAccessResidentPayments } from './roles';
import type { NotificationType } from './settings';

/**
 * Release E: Configuración is organised in three groups — the person's own account, the
 * administration of the condominium, and the services the condominium contracts with Habitta —
 * and each person is offered only the sections their role can use (Epic #515 point 17).
 *
 * This decides presentation only. Authority stays on the server: the personal profile is written
 * through `update_my_profile_v1` (own row only), notification preferences through
 * `update_my_notification_preferences` (own rows only), and the condominium profile, team,
 * collection methods, export, subscription and support are each re-authorized by the API/RLS.
 * Nothing here can grant a role or widen a permission.
 */
export type SettingsSection =
  | 'cuenta'
  | 'seguridad'
  | 'notificaciones'
  | 'condominio'
  | 'usuarios'
  | 'cobros'
  | 'respaldo'
  | 'plan'
  | 'soporte';

export type SettingsGroup = 'personal' | 'condominium' | 'habitta';

export const SETTINGS_GROUPS: readonly {
  id: SettingsGroup;
  sections: readonly SettingsSection[];
}[] = [
  { id: 'personal', sections: ['cuenta', 'seguridad', 'notificaciones'] },
  { id: 'condominium', sections: ['condominio', 'usuarios', 'cobros', 'respaldo'] },
  { id: 'habitta', sections: ['plan', 'soporte'] },
];

export const SETTINGS_SECTIONS: readonly SettingsSection[] = SETTINGS_GROUPS.flatMap(
  (group) => group.sections,
);

export const DEFAULT_SETTINGS_SECTION: SettingsSection = 'cuenta';

/**
 * Links written before Release E keep working. `facturacion` used to hold the subscription and the
 * condominium's card provider together; Stripe's onboarding return (`providerReturn` /
 * `providerRefresh`) belongs to Payment Collection, everything else to Plan & Billing.
 */
export function legacySettingsSection(search: string): SettingsSection | null {
  const params = new URLSearchParams(search);
  const tab = params.get('tab');
  if (tab === 'facturacion') {
    return params.has('providerReturn') || params.has('providerRefresh') ? 'cobros' : 'plan';
  }
  if (
    tab === 'condominio' &&
    typeof window !== 'undefined' &&
    window.location.hash === '#soporte'
  ) {
    return 'soporte';
  }
  return null;
}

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

export type SettingsAccess = {
  isStaff: boolean;
  isAdmin: boolean;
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
  const allowed = new Set<SettingsSection>(['cuenta', 'seguridad', 'notificaciones']);
  if (isAdmin) {
    // Server: can_manage_condominium_structure (profile, team), can_export_condominium_data.
    allowed.add('condominio');
    allowed.add('usuarios');
    allowed.add('respaldo');
    // Server: my_commercial_summary is answered for the administration of the condominium.
    allowed.add('plan');
  }
  // Server: payment methods and provider connections accept administration and accounting.
  if (canManageRules) allowed.add('cobros');
  // Server: habitta_internal.is_customer_staff (residents use Requests, not Habitta support).
  if (isStaff) allowed.add('soporte');
  return {
    isStaff,
    isAdmin,
    canManageRules,
    sections: SETTINGS_SECTIONS.filter((section) => allowed.has(section)),
    notificationTypes: (type) => {
      if (STAFF_ONLY_EVENTS.includes(type)) return isStaff;
      if (PAYMENT_EVENTS.includes(type)) return seesPayments;
      return true;
    },
  };
}
