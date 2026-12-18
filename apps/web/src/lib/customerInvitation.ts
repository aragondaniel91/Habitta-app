import { supabase } from '../supabase';
import type { SelfServiceBillingPeriod, SelfServiceTrialIntent } from './selfServiceOnboarding';

export type CustomerInvitationStatus = 'pending' | 'accepted';

export type CustomerInvitationPreview = {
  found: boolean;
  status?: CustomerInvitationStatus;
  id?: string;
  email?: string;
  plan_code?: string;
  billing_period?: SelfServiceBillingPeriod;
  commercial_condition?: CustomerCommercialCondition;
  pilot_months?: number | null;
  expires_at?: string;
  onboarding_completed?: boolean;
};

/** Release F: 'free_pilot' is activated by Habitta without a self-service trial or any charge. */
export type CustomerCommercialCondition = 'standard' | 'free_pilot';

export type CustomerOnboardingInvitation = {
  found: boolean;
  id?: string;
  email?: string;
  plan_code?: string;
  billing_period?: SelfServiceBillingPeriod;
  commercial_condition?: CustomerCommercialCondition;
  pilot_months?: number | null;
  accepted_at?: string;
};

export type AcceptedCustomerInvitation = {
  id: string;
  email: string;
  planCode: string;
  billingPeriod: SelfServiceBillingPeriod;
  onboardingCompleted: boolean;
};

const requireSupabase = () => {
  if (!supabase) throw new Error('La configuración de acceso no está disponible.');
  return supabase;
};

export async function getCustomerInvitationPreview(rawToken: string) {
  const client = requireSupabase();
  const result = await client.rpc('get_customer_invitation_preview_v2', { raw_token: rawToken });
  if (result.error) throw new Error('No se pudo validar la invitación de cliente.');
  return result.data as CustomerInvitationPreview;
}

export async function acceptCustomerInvitation(
  rawToken: string,
): Promise<AcceptedCustomerInvitation> {
  const client = requireSupabase();
  const result = await client.rpc('accept_customer_invitation_v2', { raw_token: rawToken });
  if (result.error) {
    const message = result.error.message.toLowerCase();
    if (message.includes('another email')) {
      throw new Error('Esta invitación pertenece a otro correo electrónico.');
    }
    if (message.includes('invalid invitation')) {
      throw new Error('Esta invitación venció, fue revocada o ya no está disponible.');
    }
    throw new Error('No se pudo aceptar la invitación de cliente.');
  }

  const data = result.data as {
    id?: string;
    email?: string;
    plan_code?: string;
    billing_period?: SelfServiceBillingPeriod;
    onboarding_completed?: boolean;
  };
  if (!data.id || !data.email || !data.plan_code || !data.billing_period) {
    throw new Error('La invitación no contiene el contexto comercial requerido.');
  }
  return {
    id: data.id,
    email: data.email,
    planCode: data.plan_code,
    billingPeriod: data.billing_period,
    onboardingCompleted: Boolean(data.onboarding_completed),
  };
}

export async function getMyCustomerOnboardingInvitation(): Promise<CustomerOnboardingInvitation | null> {
  const client = requireSupabase();
  const result = await client.rpc('get_my_customer_onboarding_invitation');
  if (result.error) throw new Error('No se pudo recuperar la invitación de onboarding.');
  const data = result.data as CustomerOnboardingInvitation;
  return data?.found ? data : null;
}

export function invitationTrialIntent(
  invitation: Pick<CustomerOnboardingInvitation, 'plan_code' | 'billing_period'> | null,
): SelfServiceTrialIntent | null {
  if (!invitation?.billing_period) return null;
  if (invitation.plan_code !== 'esencial' && invitation.plan_code !== 'comunidad') return null;
  return { planCode: invitation.plan_code, billingPeriod: invitation.billing_period };
}

/** Months of a free pilot, or null for a standard invitation. */
export function freePilotMonths(
  invitation: Pick<CustomerInvitationPreview, 'commercial_condition' | 'pilot_months'> | null,
): number | null {
  if (invitation?.commercial_condition !== 'free_pilot') return null;
  const months = Number(invitation.pilot_months);
  return Number.isInteger(months) && months >= 1 && months <= 12 ? months : null;
}

export function freePilotLabel(months: number) {
  return `Piloto gratuito de ${months} ${months === 1 ? 'mes' : 'meses'}`;
}

/**
 * The handoff written to the user's own metadata after acceptance. A free pilot clears the plan
 * intent, so the onboarding wizard creates the workspace on the guided path and never starts the
 * self-service trial. Presentation only: Postgres enforces the plan and the activation.
 */
export function customerInvitationHandoff(invitation: CustomerOnboardingInvitation) {
  const months = freePilotMonths(invitation);
  if (months) {
    return {
      habitta_plan_intent: null,
      habitta_billing_period_intent: null,
      habitta_customer_invitation_id: invitation.id,
      habitta_free_pilot_months: months,
    };
  }
  return {
    habitta_plan_intent: invitation.plan_code,
    habitta_billing_period_intent: invitation.billing_period,
    habitta_customer_invitation_id: invitation.id,
    habitta_free_pilot_months: null,
  };
}

/**
 * Whether the accepted invitation carries a commercial context to hand off to the wizard: a plan
 * with its billing period, or a free pilot. A pilot comes without a billing period (so a web app
 * earlier than Release F never turns it into a trial intent), but it still has to be handed off.
 */
export function hasInvitationHandoff(
  invitation: CustomerOnboardingInvitation | null,
): invitation is CustomerOnboardingInvitation {
  return Boolean(
    invitation?.plan_code && (invitation.billing_period || freePilotMonths(invitation)),
  );
}

/** Pilot months recorded at acceptance, read back by the onboarding wizard. */
export function freePilotMonthsFromMetadata(metadata: Record<string, unknown> | null | undefined) {
  const months = Number(metadata?.habitta_free_pilot_months);
  return Number.isInteger(months) && months >= 1 && months <= 12 ? months : null;
}

export function customerPlanLabel(planCode?: string | null) {
  if (planCode === 'esencial') return 'Habitta Esencial';
  if (planCode === 'comunidad') return 'Habitta Comunidad';
  if (planCode === 'pro') return 'Habitta Pro';
  return planCode ? `Habitta ${planCode}` : 'Plan Habitta';
}

export function customerBillingPeriodLabel(period?: string | null) {
  return period === 'annual' ? 'anual' : 'mensual';
}
