import { describe, expect, it } from 'vitest';
import {
  SETTINGS_GROUPS,
  SETTINGS_SECTIONS,
  legacySettingsSection,
  settingsAccess,
} from './settings-access';

const PERSONAL = ['cuenta', 'seguridad', 'notificaciones'];

describe('role-aware settings (Epic #515 point 17, Release E groups)', () => {
  it('groups the sections into personal account, condominium administration and Habitta services', () => {
    expect(SETTINGS_GROUPS.map((group) => group.id)).toEqual([
      'personal',
      'condominium',
      'habitta',
    ]);
    expect(SETTINGS_SECTIONS).toEqual([
      'cuenta',
      'seguridad',
      'notificaciones',
      'condominio',
      'usuarios',
      'cobros',
      'respaldo',
      'plan',
      'soporte',
    ]);
  });

  it('gives an owner only personal sections and resident events', () => {
    const access = settingsAccess(['owner']);
    expect(access.isStaff).toBe(false);
    expect(access.canManageRules).toBe(false);
    expect(access.sections).toEqual(PERSONAL);
    expect(access.notificationTypes('payment_submitted')).toBe(false);
    expect(access.notificationTypes('opening_balance_created')).toBe(false);
    expect(access.notificationTypes('payment_approved')).toBe(true);
    expect(access.notificationTypes('receivable_due_soon')).toBe(true);
  });

  it('does not offer payment events to a tenant-only member who cannot see payments', () => {
    const access = settingsAccess(['tenant']);
    expect(access.sections).toEqual(PERSONAL);
    expect(access.notificationTypes('payment_approved')).toBe(false);
    expect(access.notificationTypes('receivable_overdue')).toBe(true);
  });

  it('keeps every section for the condominium administrator', () => {
    const access = settingsAccess(['condominium_admin', 'owner']);
    expect(access.sections).toEqual([...SETTINGS_SECTIONS]);
    expect(access.canManageRules).toBe(true);
    expect(access.notificationTypes('payment_submitted')).toBe(true);
  });

  it('lets accounting manage collections and support, but not the profile, team, export or plan', () => {
    expect(settingsAccess(['accountant']).sections).toEqual([...PERSONAL, 'cobros', 'soporte']);
  });

  it('gives other staff Habitta support only, on top of their personal sections', () => {
    for (const role of ['assistant', 'payment_reviewer', 'board_member'] as const) {
      const access = settingsAccess([role]);
      expect(access.sections, role).toEqual([...PERSONAL, 'soporte']);
      expect(access.isStaff, role).toBe(true);
      expect(access.canManageRules, role).toBe(false);
    }
  });

  it('offers nothing beyond personal sections without a role (no elevation by default)', () => {
    expect(settingsAccess([]).sections).toEqual(PERSONAL);
    expect(settingsAccess([]).canManageRules).toBe(false);
    expect(settingsAccess([]).isAdmin).toBe(false);
  });

  it('keeps links written before Release E working', () => {
    expect(legacySettingsSection('?tab=facturacion')).toBe('plan');
    expect(legacySettingsSection('?tab=facturacion&providerReturn=1&condominium=c1')).toBe(
      'cobros',
    );
    expect(legacySettingsSection('?tab=facturacion&providerRefresh=1')).toBe('cobros');
    expect(legacySettingsSection('?tab=cuenta')).toBeNull();
    expect(legacySettingsSection('')).toBeNull();
  });
});
