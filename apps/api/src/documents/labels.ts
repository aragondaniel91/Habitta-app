// Spanish labels for the status codes that appear in documents, worded as in the web app.
export const paymentStatusLabels: Record<string, string> = {
  draft: 'Borrador',
  submitted: 'Enviado',
  under_review: 'En revisión',
  correction_requested: 'Corrección solicitada',
  approved: 'Aprobado',
  rejected: 'Rechazado',
  reversed: 'Reversado',
};

export const receivableStatusLabels: Record<string, string> = {
  open: 'Pendiente',
  partially_paid: 'Pago parcial',
  paid: 'Pagado',
  settled: 'Saldado',
  reversed: 'Reversado',
};

export const expenseStatusLabels: Record<string, string> = {
  draft: 'Borrador',
  pending_approval: 'Pendiente de aprobación',
  approved: 'Aprobado',
  paid: 'Pagado',
  void: 'Anulado',
};

export const movementDirectionLabels: Record<string, string> = {
  debit: 'Débito (egreso)',
  credit: 'Crédito (ingreso)',
};

export const treasuryMovementKindLabels: Record<string, string> = {
  opening_balance: 'Saldo inicial',
  deposit: 'Depósito',
  withdrawal: 'Retiro',
  fee: 'Comisión',
  adjustment: 'Ajuste',
  transfer_in: 'Transferencia recibida',
  transfer_out: 'Transferencia enviada',
  reversal: 'Reverso',
};

/** Statement entry types; a payment credit without a charge is credit, never paid dues. */
export function statementEntryLabel(entry: {
  entry_type: string;
  receivable_item_id?: string | null;
  debit?: unknown;
}) {
  switch (entry.entry_type) {
    case 'charge':
      return 'Cargo';
    case 'opening_debit':
      return 'Saldo inicial (débito)';
    case 'opening_credit':
      return 'Saldo inicial (crédito)';
    case 'adjustment_debit':
      return 'Ajuste (débito)';
    case 'adjustment_credit':
      return 'Ajuste (crédito)';
    case 'payment_credit':
      return entry.receivable_item_id === null ? 'Crédito sin aplicar' : 'Pago aplicado';
    case 'late_fee_charge':
      return 'Recargo por mora';
    case 'credit_application':
      return entry.receivable_item_id === null
        ? 'Saldo a favor utilizado'
        : 'Saldo a favor aplicado';
    case 'reversal':
      return entry.debit != null ? 'Reversión (débito)' : 'Reversión (crédito)';
    default:
      return entry.entry_type;
  }
}

export const label = (labels: Record<string, string>, value: unknown) =>
  typeof value === 'string' ? (labels[value] ?? value) : value == null ? '' : String(value);
