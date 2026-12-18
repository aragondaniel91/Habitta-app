export type Payment = {
  id: string;
  status: string;
  original_amount: string;
  original_currency_code: string;
  payment_date: string;
  payer_name: string;
  unit_id: string;
  treasury_account_id?: string | null;
  correction_reason?: string;
  rejection_reason?: string;
  reversal_reason?: string;
  reference?: string;
  notes?: string;
  payment_method_id: string;
  submitted_for_person_id?: string;
  submitted_by_user_id?: string;
  reviewed_by?: string | null;
  approved_by?: string | null;
  rejected_by?: string | null;
  reversed_by?: string | null;
  actor_names?: Record<string, string>;
  can_approve?: boolean;
  /** HAB-629: why the viewer cannot approve, when the API knows it. */
  approval_requirement?: string;
};

/**
 * Copy for a payment the viewer cannot approve. The default is the HAB-455 independent-reviewer
 * rule; `designated payment approver required` is the HAB-629 rule for several administrators
 * without a payment reviewer.
 */
export const approvalBlockCopy = (requirement?: string) =>
  requirement === 'designated payment approver required'
    ? {
        title: 'Requiere aprobación de un administrador autorizado',
        detail:
          'Este pago debe aprobarlo otro administrador autorizado por el propietario de la organización.',
        nextStep:
          'Próximo paso: otro administrador autorizado por el propietario de la organización debe validar y aprobar este pago. Quien lo registró no puede aprobarlo cuando el condominio tiene varios administradores.',
        captureNextStep:
          'Próximo paso: otro administrador autorizado debe validar y aprobar el pago.',
      }
    : {
        title: 'Requiere aprobación de otro revisor',
        detail: 'Este pago debe aprobarlo otro revisor.',
        nextStep:
          'Próximo paso: otro revisor debe validar y aprobar este pago. El registrador no puede aprobarlo cuando existe un revisor independiente.',
        captureNextStep: 'Próximo paso: otro revisor debe validar y aprobar el pago.',
      };

/** Payments persist actor ids; names are resolved from the payment-authorized API surface. */
export const paymentActorLabel = (
  actorUserId: string | null | undefined,
  payment?: Pick<Payment, 'actor_names'>,
  currentUser?: { id?: string; user_metadata?: { full_name?: unknown } },
) => {
  if (!actorUserId) return null;
  const currentName =
    actorUserId === currentUser?.id && typeof currentUser.user_metadata?.full_name === 'string'
      ? currentUser.user_metadata.full_name.trim()
      : '';
  return currentName || payment?.actor_names?.[actorUserId] || 'Nombre no disponible';
};
export type PaymentMethod = {
  id: string;
  display_name: string;
  currency_code: string;
  instructions?: string;
  requires_proof: boolean;
  requires_reference: boolean;
  method_type: string;
  is_active: boolean;
  account_holder?: string | null;
  bank_name?: string | null;
  account_identifier_masked?: string | null;
  phone_masked?: string | null;
  email_masked?: string | null;
};
export type ChargeConcept = {
  id: string;
  name: string;
  category:
    | 'regular_dues'
    | 'extraordinary_dues'
    | 'service'
    | 'penalty'
    | 'adjustment'
    | 'opening_balance'
    | 'other';
  is_active: boolean;
};
export type Receivable = {
  id: string;
  unit_id: string;
  concept_id?: string | null;
  due_date?: string | null;
  description: string;
  currency_code: string;
  outstanding_amount?: string;
};
export type AllocationInput = {
  receivableItemId: string;
  paymentAmount: string;
  receivableAmount: string;
  paymentCurrencyCode: string;
  receivableCurrencyCode: string;
  receivablePerPaymentRate?: string;
};
export type PaymentAllocationIntent = {
  payment_id: string;
  proposals: Array<{
    receivable_item_id: string;
    payment_amount: string;
    receivable_amount: string;
    payment_currency_code: string;
    receivable_currency_code: string;
  }>;
  updated_at: string;
};
export type AllocationPreview = {
  total_used: string;
  remaining: string;
  errors: string[];
  warnings: string[];
  recognized_by_currency: Record<string, string>;
  allocations: unknown[];
};
export type PaymentReceipt = {
  receipt_number: string;
  issued_at: string;
  snapshot: {
    condominium: { id: string; name: string };
    unit: { id: string; code: string };
    method: { display_name: string; currency_code: string };
    payment: {
      payer: string;
      amount: string;
      currency_code: string;
      date: string;
      reference?: string | null;
      submitted_for_person?: { name: string } | null;
    };
    approval: { allocations: unknown[]; unapplied_credit: string };
  };
};
