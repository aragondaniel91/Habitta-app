// @vitest-environment jsdom

/*
 * Release F (#639): the payment receipt document. It shows only the approval snapshot and the
 * actors' names, keeps the "label / value" pairs the E2E suites read, and prints alone on the
 * chosen paper.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PaymentReceiptDocument,
  printReceipt,
  type ReceiptPaper,
} from './features/payments/PaymentReceiptDocument';
import type { PaymentReceipt } from './features/payments/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const receipt: PaymentReceipt = {
  receipt_number: 'REC-2026-000042',
  issued_at: '2026-12-17T14:00:00Z',
  snapshot: {
    condominium: { id: 'c-1', name: 'Residencias El Ávila' },
    unit: { id: 'u-1', code: 'A-101' },
    method: { display_name: 'Transferencia Banco Uno', currency_code: 'USD' },
    payment: {
      payer: 'Ana Pérez',
      amount: '120.00',
      currency_code: 'USD',
      date: '2026-12-15',
      reference: 'TRX-8891',
    },
    approval: {
      allocations: [
        { payment_amount: '50.00', payment_currency_code: 'USD' },
        { payment_amount: '60.00', payment_currency_code: 'USD' },
      ],
      unapplied_credit: '10.00',
    },
  },
};

let root: Root;
let host: HTMLDivElement;

const render = (status = 'approved', paper: ReceiptPaper = 'letter', onPaperChange = vi.fn()) =>
  act(() =>
    root.render(
      <PaymentReceiptDocument
        approvedBy="Carlos Revisor"
        onPaperChange={onPaperChange}
        paper={paper}
        receipt={receipt}
        registeredBy="Ana Pérez"
        status={status}
      />,
    ),
  );

const field = (label: string) =>
  [...host.querySelectorAll('.receipt-document__fields > div')]
    .find((item) => item.querySelector('span')?.textContent === label)
    ?.querySelector('span + strong')?.textContent;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.className = '';
  vi.restoreAllMocks();
});

describe('Release F: payment receipt document', () => {
  it('shows the snapshot with issuer, number, amount and every recorded field', () => {
    render();
    const text = host.textContent ?? '';
    expect(text).toContain('Residencias El Ávila');
    expect(text).toContain('REC-2026-000042');
    expect(text).toContain('Pago aprobado');
    expect(host.querySelector('.receipt-document__monogram')?.textContent).toBe('RÁ');
    expect(field('Unidad')).toBe('A-101');
    expect(field('Referencia')).toBe('TRX-8891');
    expect(field('Método')).toBe('Transferencia Banco Uno');
    expect(field('Registrado por')).toBe('Ana Pérez');
    expect(field('Aprobado por')).toBe('Carlos Revisor');
    // Names appear once, so the E2E "getByText(name, exact)" lookups stay unambiguous.
    expect(text.split('Carlos Revisor').length - 1).toBe(1);
  });

  it('summarises the application recorded at approval without recomputing it', () => {
    render();
    const summary = host.querySelector('.receipt-document__summary')?.textContent ?? '';
    expect(summary).toContain('2 cuotas');
    expect(summary).toMatch(/110[,.]00/);
    expect(summary).toContain('Saldo a favor');
    expect(summary).toMatch(/10[,.]00/);
  });

  it('marks a reversed payment and keeps the receipt as a record', () => {
    render('reversed');
    expect(host.querySelector('.receipt-document')?.getAttribute('data-status')).toBe('reversed');
    expect(host.textContent).toContain('Pago reversado: este recibo se conserva como constancia');
    expect(host.textContent).toContain('Reversado');
  });

  it('lets the reader choose letter or A4 and remembers it', () => {
    const onPaperChange = vi.fn();
    render('approved', 'letter', onPaperChange);
    const select = host.querySelector('select') as HTMLSelectElement;
    expect([...select.options].map((option) => option.textContent)).toEqual(['Carta', 'A4']);
    act(() => {
      select.value = 'a4';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(onPaperChange).toHaveBeenCalledWith('a4');
    expect(localStorage.getItem('habitta.receipt.paper')).toBe('a4');
  });

  it('prints the receipt alone on the chosen paper and restores the page afterwards', () => {
    vi.useFakeTimers();
    const print = vi.fn(() => {
      expect(document.body.classList.contains('habitta-printing-receipt')).toBe(true);
      expect(document.head.querySelector('style[data-receipt-page]')?.textContent).toContain(
        'size: A4 portrait',
      );
    });
    vi.stubGlobal('print', print);
    window.print = print;
    printReceipt('a4');
    expect(print).toHaveBeenCalledOnce();
    window.dispatchEvent(new Event('afterprint'));
    expect(document.body.classList.contains('habitta-printing-receipt')).toBe(false);
    expect(document.head.querySelector('style[data-receipt-page]')).toBeNull();
    vi.runAllTimers();
    vi.useRealTimers();
  });
});
