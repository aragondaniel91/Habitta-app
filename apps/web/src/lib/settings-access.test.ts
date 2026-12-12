import { describe, expect, it } from 'vitest';
import { settingsAccess } from './settings-access';

describe('role-aware settings (Epic #515 point 17)', () => {
  it('gives an owner only personal sections and resident events', () => {
    const access = settingsAccess(['owner']);
    expect(access.isStaff).toBe(false);
    expect(access.canManageRules).toBe(false);
    expect(access.sections).toEqual(['notificaciones', 'cuenta']);
    expect(access.notificationTypes('payment_submitted')).toBe(false);
    expect(access.notificationTypes('opening_balance_created')).toBe(false);
    expect(access.notificationTypes('payment_approved')).toBe(true);
    expect(access.notificationTypes('receivable_due_soon')).toBe(true);
  });

  it('does not offer payment events to a tenant-only member who cannot see payments', () => {
    const access = settingsAccess(['tenant']);
    expect(access.notificationTypes('payment_approved')).toBe(false);
    expect(access.notificationTypes('receivable_overdue')).toBe(true);
  });

  it('keeps every section for the condominium administrator', () => {
    const access = settingsAccess(['condominium_admin', 'owner']);
    expect(access.sections).toEqual([
      'notificaciones',
      'cuenta',
      'condominio',
      'facturacion',
      'respaldo',
      'seguridad',
    ]);
    expect(access.canManageRules).toBe(true);
    expect(access.notificationTypes('payment_submitted')).toBe(true);
  });

  it('lets accounting manage rules and collections, but not the profile or deletion', () => {
    expect(settingsAccess(['accountant']).sections).toEqual([
      'notificaciones',
      'cuenta',
      'facturacion',
    ]);
    expect(settingsAccess(['board_member']).sections).toEqual(['notificaciones', 'cuenta']);
    expect(settingsAccess(['board_member']).isStaff).toBe(true);
  });

  it('offers nothing beyond personal sections without a role (no elevation by default)', () => {
    expect(settingsAccess([]).sections).toEqual(['notificaciones', 'cuenta']);
    expect(settingsAccess([]).canManageRules).toBe(false);
  });
});
