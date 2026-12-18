// @vitest-environment jsdom

/*
 * Release F (#639): the payment receipt document. It shows only the approval snapshot and the
 * actors' names and keeps the "label / value" pairs the E2E suites read. Its paper copy is the
 * API's PDF through «Guardar PDF»; direct printing and the paper selector were removed.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Session } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PaymentReceiptDocument } from './features/payments/PaymentReceiptDocument';
import type { Payment, PaymentReceipt } from './features/payments/types';

vi.mock('./supabase', () => ({ supabase: null }));
const { PaymentsDrawerHost } = await import('./pages/PaymentsDrawers');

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

const render = (status = 'approved') =>
  act(() =>
    root.render(
      <PaymentReceiptDocument
        approvedBy="Carlos Revisor"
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

  it('offers no paper selector on the receipt', () => {
    render();
    expect(host.querySelector('select')).toBeNull();
    expect(host.textContent).not.toContain('Papel');
  });

  it('saves the receipt as the API PDF from a single «Guardar PDF» button, never printing', async () => {
    vi.stubGlobal('URL', { ...URL, createObjectURL: () => 'blob:x', revokeObjectURL: () => {} });
    const saved: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      saved.push(this.download);
    });
    const fetch = vi.fn(
      async () =>
        new Response('%PDF-1.4', {
          headers: {
            'Content-Type': 'application/pdf',
            'Content-Disposition': 'attachment; filename="recibo-REC-2026-000042.pdf"',
          },
        }),
    );
    vi.stubGlobal('fetch', fetch);
    const print = vi.fn();
    window.print = print;
    const payment = {
      id: 'p-1',
      status: 'approved',
      submitted_by_user_id: 'u-1',
      approved_by: 'u-2',
    } as unknown as Payment;
    act(() =>
      root.render(
        <PaymentsDrawerHost
          buildingNameById={{}}
          condominiumId="c-1"
          drawer={{ type: 'receipt', payment, receipt }}
          methods={[]}
          onChanged={async () => {}}
          onClose={() => {}}
          receivables={[]}
          session={{ access_token: 'session-1', user: { id: 'u-9' } } as unknown as Session}
          units={[]}
        />,
      ),
    );
    const buttons = [...document.querySelectorAll('[role="dialog"] button')].map(
      (button) => button.textContent,
    );
    expect(buttons).toContain('Guardar PDF');
    expect(buttons.filter((name) => /PDF|Excel|CSV|Imprimir/.test(name ?? ''))).toEqual([
      'Guardar PDF',
    ]);
    expect(document.querySelector('[role="dialog"] select')).toBeNull();

    const save = [...document.querySelectorAll('[role="dialog"] button')].find(
      (button) => button.textContent === 'Guardar PDF',
    ) as HTMLButtonElement;
    await act(async () => {
      save.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(fetch).toHaveBeenCalledOnce();
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(
      /\/v1\/condominiums\/c-1\/payments\/p-1\/receipt\/export\?format=pdf&paper=letter$/,
    );
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer session-1');
    expect(saved).toEqual(['recibo-REC-2026-000042.pdf']);
    expect(print).not.toHaveBeenCalled();
    expect(document.body.className).toBe('');
  });
});
