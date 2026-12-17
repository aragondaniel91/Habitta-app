import { describe, expect, it, vi } from 'vitest';

vi.mock('./supabase', () => ({ supabase: null }));

import {
  customerInvitationHandoff,
  freePilotLabel,
  freePilotMonths,
  freePilotMonthsFromMetadata,
} from './lib/customerInvitation';
import { selfServiceTrialIntentFromMetadata } from './lib/selfServiceOnboarding';

describe('Release F: customer invitation handoff for a free pilot', () => {
  it('a free pilot clears the trial intent, so the wizard never starts the self-service trial', () => {
    const data = customerInvitationHandoff({
      found: true,
      id: 'inv-1',
      plan_code: 'esencial',
      billing_period: 'monthly',
      commercial_condition: 'free_pilot',
      pilot_months: 6,
    });
    expect(data).toEqual({
      habitta_plan_intent: null,
      habitta_billing_period_intent: null,
      habitta_customer_invitation_id: 'inv-1',
      habitta_free_pilot_months: 6,
    });
    expect(selfServiceTrialIntentFromMetadata(data)).toBeNull();
    expect(freePilotMonthsFromMetadata(data)).toBe(6);
  });

  it('a standard invitation keeps the existing plan intent', () => {
    const data = customerInvitationHandoff({
      found: true,
      id: 'inv-2',
      plan_code: 'comunidad',
      billing_period: 'annual',
      commercial_condition: 'standard',
      pilot_months: null,
    });
    expect(data.habitta_plan_intent).toBe('comunidad');
    expect(data.habitta_billing_period_intent).toBe('annual');
    expect(data.habitta_free_pilot_months).toBeNull();
    expect(selfServiceTrialIntentFromMetadata(data)).toEqual({
      planCode: 'comunidad',
      billingPeriod: 'annual',
    });
  });

  it('ignores missing or out-of-range pilot data', () => {
    expect(freePilotMonths({ commercial_condition: 'standard', pilot_months: 6 })).toBeNull();
    expect(freePilotMonths({ commercial_condition: 'free_pilot', pilot_months: 0 })).toBeNull();
    expect(freePilotMonths({ commercial_condition: 'free_pilot', pilot_months: 13 })).toBeNull();
    expect(freePilotMonthsFromMetadata({ habitta_free_pilot_months: '3' })).toBe(3);
    expect(freePilotMonthsFromMetadata(null)).toBeNull();
    expect(freePilotLabel(1)).toBe('Piloto gratuito de 1 mes');
    expect(freePilotLabel(6)).toBe('Piloto gratuito de 6 meses');
  });
});
