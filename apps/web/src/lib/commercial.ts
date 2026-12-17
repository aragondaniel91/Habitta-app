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

export type CommercialLanguage = 'es' | 'en';

const STATUS_LABELS: Record<
  CommercialLanguage,
  Record<NonNullable<CommercialSummary['status']> | 'none', string>
> = {
  es: {
    none: 'Sin suscripción',
    trialing: 'Prueba gratuita',
    active: 'Activa',
    past_due: 'Pago vencido',
    suspended: 'Suspendida',
    cancelled: 'Cancelada',
  },
  en: {
    none: 'No subscription',
    trialing: 'Free trial',
    active: 'Active',
    past_due: 'Payment overdue',
    suspended: 'Suspended',
    cancelled: 'Cancelled',
  },
};

export function commercialStatusLabel(
  status: CommercialSummary['status'],
  language: CommercialLanguage = 'es',
) {
  return STATUS_LABELS[language][status ?? 'none'];
}

const BENEFIT_LABELS = {
  es: {
    trialDays: '{days} días gratis',
    trial: 'Prueba gratuita',
    gift: 'Acceso regalado',
    coupon: 'Descuento promocional',
    annual: 'Facturación anual',
    monthly: 'Facturación mensual',
  },
  en: {
    trialDays: '{days} days free',
    trial: 'Free trial',
    gift: 'Gifted access',
    coupon: 'Promotional discount',
    annual: 'Annual billing',
    monthly: 'Monthly billing',
  },
} as const;

export function commercialBenefitLabel(
  summary: CommercialSummary,
  language: CommercialLanguage = 'es',
) {
  const labels = BENEFIT_LABELS[language];
  if (summary.status === 'trialing') {
    // The trial this customer was granted, not the current setting for new trials.
    const days = grantedTrialDays(summary.trial_starts_at, summary.trial_ends_at);
    return days ? labels.trialDays.replace('{days}', String(days)) : labels.trial;
  }
  if (summary.adjustment_source === 'gift') return labels.gift;
  if (summary.adjustment_source === 'coupon') return labels.coupon;
  // The status already has its own badge; the subtitle names the billing period instead.
  return summary.billing_period === 'annual' ? labels.annual : labels.monthly;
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

export type CommercialDateKey = 'trialEnds' | 'trialEnded' | 'renewal' | 'next';

const DATE_LABELS: Record<CommercialLanguage, Record<CommercialDateKey, string>> = {
  es: {
    trialEnds: 'Fin de la prueba',
    trialEnded: 'La prueba terminó',
    renewal: 'Próxima renovación',
    next: 'Próxima fecha',
  },
  en: {
    trialEnds: 'Trial ends',
    trialEnded: 'Trial ended',
    renewal: 'Next renewal',
    next: 'Next date',
  },
};

export type CommercialDateRow = {
  key: CommercialDateKey;
  label: string;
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

export function commercialDateRow(
  summary: CommercialSummary,
  now = new Date(),
  language: CommercialLanguage = 'es',
): CommercialDateRow {
  const row = (key: CommercialDateKey, value: string | null | undefined) => ({
    key,
    label: DATE_LABELS[language][key],
    value,
  });
  if (summary.status === 'trialing') {
    return row(trialHasEnded(summary, now) ? 'trialEnded' : 'trialEnds', summary.trial_ends_at);
  }
  if (summary.status === 'active') return row('renewal', summary.next_billing_date);
  return row('next', summary.next_billing_date);
}

/**
 * The closing note always matches the subscription's real state: no trial wording for an active
 * subscription, no "today" promise for a trial that already ended, and the granted trial length
 * instead of a fixed 30 days.
 */
const STATUS_NOTES = {
  es: {
    trialEnded:
      'Tu período de prueba terminó. Habitta no realiza cobros automáticos sin un método de pago preparado y tu consentimiento; si necesitas ayuda para continuar, escríbenos desde Ayuda y soporte.',
    trialConsented:
      'Tu consentimiento comercial ya está registrado. Habitta no intentará un cobro automático mientras no exista también un método de pago preparado y el cobro automático permanezca deshabilitado.',
    trialDays:
      'Estás en tu prueba de {days} días. No se cobra hoy. Habitta no intentará un cobro automático al finalizar sin una configuración y consentimiento explícitos.',
    trial:
      'Estás en tu prueba. No se cobra hoy. Habitta no intentará un cobro automático al finalizar sin una configuración y consentimiento explícitos.',
    gift: 'Este período fue otorgado sin costo y no representa un pago ni un abono contable.',
    coupon:
      'El descuento es temporal. Tu precio contractual base permanece registrado por separado.',
    active:
      'Tu suscripción está activa. El precio mostrado corresponde al término comercial vigente.',
    past_due:
      'Hay un cobro de la suscripción pendiente. Revisa el método de pago de Habitta o escríbenos desde Ayuda y soporte.',
    suspended: 'La suscripción está suspendida. Escríbenos desde Ayuda y soporte para reactivarla.',
    cancelled:
      'La suscripción está cancelada. Escríbenos desde Ayuda y soporte si necesitas reactivarla.',
    none: 'No hay una suscripción registrada para este condominio.',
  },
  en: {
    trialEnded:
      'Your trial period has ended. Habitta does not charge automatically without a prepared payment method and your consent; if you need help to continue, write to us from Help and support.',
    trialConsented:
      'Your commercial consent is already recorded. Habitta will not attempt an automatic charge until a payment method is also prepared, and automatic billing stays disabled.',
    trialDays:
      'You are in your {days}-day trial. Nothing is charged today. Habitta will not attempt an automatic charge when it ends without explicit setup and consent.',
    trial:
      'You are in your trial. Nothing is charged today. Habitta will not attempt an automatic charge when it ends without explicit setup and consent.',
    gift: 'This period was granted free of charge and is not a payment or an accounting credit.',
    coupon: 'The discount is temporary. Your base contract price remains recorded separately.',
    active: 'Your subscription is active. The price shown is the current commercial term.',
    past_due:
      'A subscription charge is pending. Check Habitta’s payment method or write to us from Help and support.',
    suspended: 'The subscription is suspended. Write to us from Help and support to reactivate it.',
    cancelled:
      'The subscription is cancelled. Write to us from Help and support if you need to reactivate it.',
    none: 'There is no subscription registered for this condominium.',
  },
} as const;

/**
 * The closing note always matches the subscription's real state: no trial wording for an active
 * subscription, no "today" promise for a trial that already ended, and the granted trial length
 * instead of a fixed 30 days.
 */
export function commercialStatusNote(
  summary: CommercialSummary,
  now = new Date(),
  language: CommercialLanguage = 'es',
) {
  const notes = STATUS_NOTES[language];
  const consented = summary.billing_consent_recorded || summary.commercial_status === 'confirmed';
  switch (summary.status) {
    case 'trialing': {
      if (trialHasEnded(summary, now)) return notes.trialEnded;
      if (consented) return notes.trialConsented;
      const days = grantedTrialDays(summary.trial_starts_at, summary.trial_ends_at);
      return days ? notes.trialDays.replace('{days}', String(days)) : notes.trial;
    }
    case 'active':
      if (summary.adjustment_source === 'gift') return notes.gift;
      if (summary.adjustment_source === 'coupon') return notes.coupon;
      return notes.active;
    case 'past_due':
      return notes.past_due;
    case 'suspended':
      return notes.suspended;
    case 'cancelled':
      return notes.cancelled;
    default:
      return notes.none;
  }
}
