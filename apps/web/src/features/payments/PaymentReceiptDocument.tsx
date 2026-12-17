import '../../payment-receipt.css';
import { useEffect, useState } from 'react';
import { formatDashboardAmount, formatDashboardDate } from '../../lib/dashboard';
import type { PaymentReceipt } from './types';

/**
 * Release F (#639): the payment receipt as a document, on screen and on paper. It renders only the
 * receipt snapshot written when the payment was approved (number, amounts, allocations) plus the
 * actor names the payment API already resolves; it never recomputes or edits financial data.
 * Printing isolates this element (print.css) on the chosen paper, so "Guardar como PDF" in the
 * browser produces the receipt alone, without the application around it.
 */
export type ReceiptPaper = 'letter' | 'a4';

const PAPER_KEY = 'habitta.receipt.paper';

export function preferredReceiptPaper(): ReceiptPaper {
  try {
    return window.localStorage.getItem(PAPER_KEY) === 'a4' ? 'a4' : 'letter';
  } catch {
    return 'letter';
  }
}

function rememberReceiptPaper(paper: ReceiptPaper) {
  try {
    window.localStorage.setItem(PAPER_KEY, paper);
  } catch {
    // Private mode: the choice simply is not remembered.
  }
}

/** Prints only the receipt, on the requested paper, and restores the page afterwards. */
export function printReceipt(paper: ReceiptPaper) {
  const style = document.createElement('style');
  style.dataset.receiptPage = paper;
  style.textContent = `@page { size: ${paper === 'a4' ? 'A4' : 'letter'} portrait; margin: 14mm; }`;
  document.head.append(style);
  document.body.classList.add('habitta-printing-receipt');
  const restore = () => {
    document.body.classList.remove('habitta-printing-receipt');
    style.remove();
    window.removeEventListener('afterprint', restore);
  };
  window.addEventListener('afterprint', restore);
  try {
    window.print();
  } finally {
    // Browsers that print synchronously never fire afterprint after returning.
    window.setTimeout(restore, 1000);
  }
}

function initials(name: string) {
  const words = name
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((word) => word.length > 2 || /\d/.test(word));
  const letters = (words.length ? words : name.split(/\s+/))
    .slice(0, 2)
    .map((word) => word[0] ?? '')
    .join('');
  return letters.toLocaleUpperCase('es') || 'H';
}

type Props = {
  receipt: PaymentReceipt;
  status: string;
  registeredBy: string | null;
  approvedBy: string | null;
  paper: ReceiptPaper;
  onPaperChange: (paper: ReceiptPaper) => void;
};

export function PaymentReceiptDocument({
  receipt,
  status,
  registeredBy,
  approvedBy,
  paper,
  onPaperChange,
}: Props) {
  const { snapshot } = receipt;
  const reversed = status === 'reversed';
  const allocations = (snapshot.approval?.allocations ?? []) as Array<{
    payment_amount?: string;
    payment_currency_code?: string;
  }>;
  const applied = allocations.reduce((total, item) => {
    const value = Number(item.payment_amount);
    return Number.isFinite(value) ? total + Math.round(value * 100) : total;
  }, 0);
  const credit = Number(snapshot.approval?.unapplied_credit ?? 0);
  const currency = snapshot.payment.currency_code;
  const reference = snapshot.payment.reference?.trim();

  const fields: Array<[string, string | null]> = [
    ['Unidad', snapshot.unit.code],
    ['Pagador', snapshot.payment.payer || snapshot.payment.submitted_for_person?.name || '—'],
    ['Fecha del pago', formatDashboardDate(snapshot.payment.date)],
    ['Método', snapshot.method.display_name],
    ['Referencia', reference || null],
    ['Emitido', formatDashboardDate(receipt.issued_at)],
    ['Registrado por', registeredBy],
    ['Aprobado por', approvedBy],
  ];

  return (
    <article
      aria-label={`Recibo ${receipt.receipt_number}`}
      className="receipt-document"
      data-paper={paper}
      data-status={reversed ? 'reversed' : 'approved'}
    >
      {reversed ? (
        <p className="receipt-document__void" role="status">
          Pago reversado: este recibo se conserva como constancia y ya no cuenta para el saldo.
        </p>
      ) : null}

      <header className="receipt-document__header">
        <div className="receipt-document__issuer">
          <span aria-hidden="true" className="receipt-document__monogram">
            {initials(snapshot.condominium.name)}
          </span>
          <div>
            <small>Emitido por</small>
            <strong>{snapshot.condominium.name}</strong>
          </div>
        </div>
        <div className="receipt-document__title">
          <h3>Recibo de pago</h3>
          <dl>
            <div>
              <dt>N.º</dt>
              <dd>{receipt.receipt_number}</dd>
            </div>
          </dl>
          <span className="receipt-document__state">
            {reversed ? 'Reversado' : 'Pago aprobado'}
          </span>
        </div>
      </header>

      <section aria-label="Importe" className="receipt-document__amount">
        <span>Monto confirmado</span>
        <strong>{formatDashboardAmount(snapshot.payment.amount, currency)}</strong>
      </section>

      <section aria-label="Datos del pago" className="receipt-document__fields">
        {fields
          .filter(([, value]) => value)
          .map(([label, value]) => (
            <div key={label}>
              <span>{label}</span>
              <strong>{value}</strong>
            </div>
          ))}
      </section>

      <section aria-label="Aplicación del pago" className="receipt-document__summary">
        <div>
          <span>Aplicado a cuotas</span>
          <strong>
            {allocations.length
              ? `${formatDashboardAmount((applied / 100).toFixed(2), currency)} · ${allocations.length} ${
                  allocations.length === 1 ? 'cuota' : 'cuotas'
                }`
              : 'Sin aplicación a cuotas'}
          </strong>
        </div>
        {Number.isFinite(credit) && credit > 0 ? (
          <div>
            <span>Saldo a favor</span>
            <strong>{formatDashboardAmount(credit.toFixed(2), currency)}</strong>
          </div>
        ) : null}
        <p>El detalle por cuota, con vencimientos y tasas, figura en el PDF descargable.</p>
      </section>

      <footer className="receipt-document__footer">
        <p>
          Recibo generado por Habitta con los datos registrados al aprobar el pago. Su número y su
          contenido no cambian.
        </p>
        <div className="receipt-document__paper">
          <label>
            <span>Papel</span>
            <select
              onChange={(event) => {
                const next = event.target.value === 'a4' ? 'a4' : 'letter';
                rememberReceiptPaper(next);
                onPaperChange(next);
              }}
              value={paper}
            >
              <option value="letter">Carta</option>
              <option value="a4">A4</option>
            </select>
          </label>
        </div>
      </footer>
    </article>
  );
}

export function useReceiptPaper() {
  const [paper, setPaper] = useState<ReceiptPaper>('letter');
  useEffect(() => setPaper(preferredReceiptPaper()), []);
  return [paper, setPaper] as const;
}
