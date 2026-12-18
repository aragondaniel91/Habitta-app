// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * Release F (Codex NO-GO point 2): PostgreSQL refuses the self-service trial to someone holding a
 * free pilot invitation, writing nothing. The current app then continues on the guided path; any
 * other trial error is still shown as before.
 */
const rpc = vi.hoisted(() => vi.fn());
vi.mock('./supabase', () => ({
  supabase: {
    rpc,
    auth: {
      getUser: async () => ({ data: { user: { id: 'user-1' } }, error: null }),
    },
  },
}));

import {
  createEmptyAdminOnboardingInput,
  isFreePilotTrialRefusal,
  submitAdminOnboarding,
} from './lib/adminOnboarding';

const input = () => ({
  ...createEmptyAdminOnboardingInput(),
  organizationName: 'Junta Piloto',
  condominiumName: 'Residencias Piloto',
  addressLine1: 'Av. Principal',
  city: 'Caracas',
  propertyTopology: 'house_community' as const,
  declaredUnitCount: '12',
});
const intent = { planCode: 'esencial' as const, billingPeriod: 'monthly' as const };
const refusal = {
  data: null,
  error: { message: 'free pilot: selected plan requires guided onboarding, not a trial' },
};
const workspace = {
  data: { organization_id: 'org-1', condominium_id: 'condo-1' },
  error: null,
};

beforeEach(() => {
  rpc.mockReset();
  localStorage.clear();
});

describe('Release F: a free pilot never becomes a trial in the current app', () => {
  it('recognises the refusal returned by PostgreSQL', () => {
    expect(isFreePilotTrialRefusal(refusal.error.message)).toBe(true);
    expect(isFreePilotTrialRefusal('selected plan requires guided onboarding')).toBe(false);
    expect(isFreePilotTrialRefusal(undefined)).toBe(false);
  });

  it('falls back to the guided workspace when the trial is refused for a pilot', async () => {
    rpc.mockResolvedValueOnce(refusal).mockResolvedValueOnce(workspace);
    await submitAdminOnboarding(input(), false, intent);
    expect(rpc.mock.calls.map(([name]) => name)).toEqual([
      'create_self_service_trial_workspace_v1',
      'create_admin_workspace_v2',
    ]);
  });

  it('keeps reporting any other trial error', async () => {
    rpc.mockResolvedValueOnce({
      data: null,
      error: { message: 'selected plan requires guided onboarding' },
    });
    await expect(submitAdminOnboarding(input(), false, intent)).rejects.toThrow(
      'Este plan requiere acompañamiento de Habitta',
    );
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
