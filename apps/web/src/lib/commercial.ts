import { supabase } from '../supabase';
import { grantedTrialDays } from './trialLength';

export type CommercialSummary = {
  found: boolean;
  has_term?: boolean;
  condominium_id: string;
  status?: 'trialing' | 'active' | 'past_due' | 'suspended' | 'cancelled';
  commercial_status?: 'not_yet_confirmed' | 'confirmed';
  plan_code?: string;
  plan_name?: string;
  billing_period?: 'monthly' | 'annual';
  currency?: string;
  catalog_reference_amount?: number;
  contracted_period_amount?: number;
  current_effective_period_amount?: number;
  next_period_amount?: number;
  trial_starts_at?: string | null;
  trial_ends_at?: string | null;
  next_billing_date?: string | null;
  adjustment_source?: 'coupon' | 'gift' | null;
  adjustment_kind?: 'percentage' | 'fixed' | 'free' | null;
  adjustment_ends_at?: string | null;
  auto_bill_enabled?: boolean;
  billing_consent_recorded?: boolean;
  billing_method_ready?: boolean;
};

export type CommercialCheckoutPromotion = {
  code: string;
  kind: 'percentage' | 'fixed';
  percentage_off: number | null;
  fixed_amount: number | null;
  currency: string | null;
  duration_months: number;
  starts_on: string;
  ends_on: string;
  effective_period_amount: number;
};

export type CommercialCheckoutPreview = {
  condominium_id: string;
  subscription_id: string;
  status: 'trialing';
  commercial_status: 'not_yet_confirmed' | 'confirmed';
  plan_code: string;
  plan_name: string;
  billing_period: 'monthly' | 'annual';
  currency: string;
  catalog_period_amount: number;
  contracted_period_amount: number;
  amount_due_today: number;
  trial_ends_at: string;
  first_billing_at: string;
  first_billing_date: string;
  first_period_amount: number;
  post_promotion_period_amount: number;
  promotion: CommercialCheckoutPromotion | null;
  billing_consent_recorded: boolean;
  billing_method_ready: boolean;
  auto_bill_enabled: boolean;
  terms_fingerprint: string;
  billing_consent_at?: string;
  idempotent_replay?: boolean;
};

export async function loadCommercialSummary(condominiumId: string) {
  if (!supabase) throw new Error('La configuración de Supabase no está disponible.');
  const result = await supabase.rpc('my_commercial_summary', {
    p_condominium_id: condominiumId,
  });
  if (result.error) throw new Error(result.error.message);
  return result.data as CommercialSummary;
}

export async function loadCommercialCheckoutPreview(
  condominiumId: string,
  offerCode?: string | null,
) {
  if (!supabase) throw new Error('La configuración de Supabase no está disponible.');
  const result = await supabase.rpc('get_customer_commercial_checkout_preview_v1', {
    p_condominium_id: condominiumId,
    p_offer_code: offerCode?.trim() || null,
  });
  if (result.error) throw new Error(result.error.message);
  return result.data as CommercialCheckoutPreview;
}

export async function recordCommercialConsent(
  condominiumId: string,
  offerCode: string | null,
  termsFingerprint: string,
) {
  if (!supabase) throw new Error('La configuración de Supabase no está disponible.');
  const result = await supabase.rpc('record_customer_commercial_consent_v1', {
    p_condominium_id: condominiumId,
    p_offer_code: offerCode?.trim() || null,
    p_terms_fingerprint: termsFingerprint,
  });
  if (result.error) throw new Error(result.error.message);
  return result.data as CommercialCheckoutPreview;
}

export function commercialStatusLabel(status: CommercialSummary['status']) {
  if (!status) return 'Sin suscripción';
  return {
    trialing: 'Prueba gratuita',
    active: 'Activa',
    past_due: 'Pago vencido',
    suspended: 'Suspendida',
    cancelled: 'Cancelada',
  }[status];
}

export function commercialBenefitLabel(summary: CommercialSummary) {
  if (summary.status === 'trialing') {
    // The trial this customer was granted, not the current setting for new trials.
    const days = grantedTrialDays(summary.trial_starts_at, summary.trial_ends_at);
    return days ? `${days} días gratis` : 'Prueba gratuita';
  }
  if (summary.adjustment_source === 'gift') return 'Acceso regalado';
  if (summary.adjustment_source === 'coupon') return 'Descuento promocional';
  // The status already has its own badge; the subtitle names the billing period instead.
  return summary.billing_period === 'annual' ? 'Facturación anual' : 'Facturación mensual';
}

/**
 * Release E — the subscription summary shows each amount once. The current, contracted and next
 * amounts are usually the same number; repeating it under three labels read as three different
 * prices. A row is shown only when its amount differs from the current one.
 */
export type CommercialPriceRow = {
  key: 'current' | 'contracted' | 'next';
  amount: number | undefined;
};

export function commercialPriceRows(summary: CommercialSummary): CommercialPriceRow[] {
  const current = summary.current_effective_period_amount;
  const next = summary.next_period_amount;
  const contracted = summary.contracted_period_amount;
  const same = (left: number | undefined, right: number | undefined) =>
    left !== undefined && right !== undefined && Math.abs(left - right) < 0.005;
  const rows: CommercialPriceRow[] = [{ key: 'current', amount: current }];
  if (next !== undefined && !same(next, current)) rows.push({ key: 'next', amount: next });
  if (contracted !== undefined && !same(contracted, current) && !same(contracted, next)) {
    rows.push({ key: 'contracted', amount: contracted });
  }
  return rows;
}

export type CommercialDateRow = {
  label: 'Fin de la prueba' | 'La prueba terminó' | 'Próxima renovación' | 'Próxima fecha';
  value: string | null | undefined;
};

function startOfDay(value: string) {
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00` : value;
  return new Date(normalized);
}

/** Whether a trial end date is already behind us (a trial can outlive its date until activated). */
export function trialHasEnded(summary: CommercialSummary, now = new Date()) {
  if (summary.status !== 'trialing' || !summary.trial_ends_at) return false;
  return startOfDay(summary.trial_ends_at).getTime() < now.getTime();
}

export function commercialDateRow(summary: CommercialSummary, now = new Date()): CommercialDateRow {
  if (summary.status === 'trialing') {
    return {
      label: trialHasEnded(summary, now) ? 'La prueba terminó' : 'Fin de la prueba',
      value: summary.trial_ends_at,
    };
  }
  if (summary.status === 'active')
    return { label: 'Próxima renovación', value: summary.next_billing_date };
  return { label: 'Próxima fecha', value: summary.next_billing_date };
}

/**
 * The closing note always matches the subscription's real state: no trial wording for an active
 * subscription, no "today" promise for a trial that already ended, and the granted trial length
 * instead of a fixed 30 days.
 */
export function commercialStatusNote(summary: CommercialSummary, now = new Date()) {
  const consented = summary.billing_consent_recorded || summary.commercial_status === 'confirmed';
  switch (summary.status) {
    case 'trialing': {
      if (trialHasEnded(summary, now)) {
        return 'Tu período de prueba terminó. Habitta no realiza cobros automáticos sin un método de pago preparado y tu consentimiento; si necesitas ayuda para continuar, escríbenos desde Ayuda y soporte.';
      }
      if (consented) {
        return 'Tu consentimiento comercial ya está registrado. Habitta no intentará un cobro automático mientras no exista también un método de pago preparado y el cobro automático permanezca deshabilitado.';
      }
      const days = grantedTrialDays(summary.trial_starts_at, summary.trial_ends_at);
      return `Estás en tu prueba${days ? ` de ${days} días` : ''}. No se cobra hoy. Habitta no intentará un cobro automático al finalizar sin una configuración y consentimiento explícitos.`;
    }
    case 'active':
      if (summary.adjustment_source === 'gift') {
        return 'Este período fue otorgado sin costo y no representa un pago ni un abono contable.';
      }
      if (summary.adjustment_source === 'coupon') {
        return 'El descuento es temporal. Tu precio contractual base permanece registrado por separado.';
      }
      return 'Tu suscripción está activa. El precio mostrado corresponde al término comercial vigente.';
    case 'past_due':
      return 'Hay un cobro de la suscripción pendiente. Revisa el método de pago de Habitta o escríbenos desde Ayuda y soporte.';
    case 'suspended':
      return 'La suscripción está suspendida. Escríbenos desde Ayuda y soporte para reactivarla.';
    case 'cancelled':
      return 'La suscripción está cancelada. Escríbenos desde Ayuda y soporte si necesitas reactivarla.';
    default:
      return 'No hay una suscripción registrada para este condominio.';
  }
}
