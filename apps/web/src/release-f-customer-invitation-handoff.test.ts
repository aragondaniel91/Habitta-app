import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('./supabase', () => ({ supabase: null }));

import {
  customerInvitationHandoff,
  freePilotLabel,
  freePilotMonths,
  freePilotMonthsFromMetadata,
  hasInvitationHandoff,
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

describe('Release F: the handoff of a pilot that comes without a billing period', () => {
  // PostgreSQL gives a pilot no billing period, so a web app earlier than Release F never builds
  // a trial intent from it. The current app must still hand the pilot off to the wizard.
  const pilot = {
    found: true,
    id: 'inv-1',
    plan_code: 'esencial',
    commercial_condition: 'free_pilot' as const,
    pilot_months: 6,
  };

  it('hands off a pilot without a billing period, with its months and no trial intent', () => {
    expect(hasInvitationHandoff(pilot)).toBe(true);
    const data = customerInvitationHandoff(pilot);
    expect(freePilotMonthsFromMetadata(data)).toBe(6);
    expect(selfServiceTrialIntentFromMetadata(data)).toBeNull();
  });

  it('keeps requiring a billing period for a standard invitation', () => {
    expect(
      hasInvitationHandoff({ ...pilot, commercial_condition: 'standard', pilot_months: null }),
    ).toBe(false);
    expect(
      hasInvitationHandoff({
        ...pilot,
        commercial_condition: 'standard',
        pilot_months: null,
        billing_period: 'monthly',
      }),
    ).toBe(true);
    expect(hasInvitationHandoff(null)).toBe(false);
  });

  it('the acceptance in main.tsx decides the handoff with that rule', () => {
    const main = readFileSync(resolve(process.cwd(), 'src/main.tsx'), 'utf8');
    expect(main).toContain('if (hasInvitationHandoff(invitation)) {');
    expect(main).not.toContain('invitation?.plan_code && invitation.billing_period');
  });
});
