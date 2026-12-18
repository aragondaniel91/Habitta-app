import { inflateSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { decimalText, formatDecimalEs, formatMoneyEs, parseDecimal, sumDecimals } from './decimal';
import {
  accountStatementSpec,
  paymentReceiptSpec,
  treasuryLedgerSpec,
  type AccountStatementData,
  type ReceiptData,
} from './financial-specs';
import { documentFileName, row, totalsRows, type DocumentSpec, type TableSection } from './model';
import { MAX_PDF_ROWS } from './pdf-document';
import { textWidth, toWinAnsi, wrapText } from './pdf';
import { attachmentHeader, documentResponse, renderDocument } from './render';
import { readXlsxSheets, readZip, utf8 } from './zip-reader.test-helper';
import { runScheduledJobs } from '../scheduled-jobs';

const generatedAt = new Date('2026-12-15T14:30:00Z');

const table = (rows: TableSection['rows'], extra: Partial<TableSection> = {}): TableSection => ({
  kind: 'table',
  title: 'Movimientos',
  columns: [
    { key: 'date', label: 'Fecha', kind: 'date' },
    { key: 'description', label: 'Descripción' },
    { key: 'currency', label: 'Moneda' },
    { key: 'amount', label: 'Importe', kind: 'money', currencyKey: 'currency' },
  ],
  rows,
  totals: { labelKey: 'description', sumKeys: ['amount'], currencyKey: 'currency' },
  ...extra,
});

const spec = (
  sections: DocumentSpec['sections'],
  extra: Partial<DocumentSpec> = {},
): DocumentSpec => ({
  title: 'Estado de cuenta',
  issuer: 'Residencias Ávila',
  generatedAt,
  fileBase: 'estado-de-cuenta-A-1',
  sections,
  ...extra,
});

/** Text drawn on each page of a PDF produced by the engine (content streams inflated). */
function pdfPages(bytes: Uint8Array) {
  const latin1 = Buffer.from(bytes).toString('latin1');
  const pages: string[] = [];
  const pattern = /<< \/Length (\d+) \/Filter \/FlateDecode >>\nstream\n/g;
  for (let match = pattern.exec(latin1); match; match = pattern.exec(latin1)) {
    const start = match.index + match[0].length;
    const content = inflateSync(bytes.subarray(start, start + Number(match[1]))).toString('latin1');
    pages.push(
      [...content.matchAll(/\(((?:\\.|[^\\)])*)\) Tj/g)]
        .map((m) =>
          m[1]!
            .replace(/\\([()\\])/g, '$1')
            .replace(/\\(\d{3})/g, (_, o) => String.fromCharCode(parseInt(o, 8))),
        )
        .join('|'),
    );
  }
  return pages;
}

describe('exact decimals', () => {
  it('adds and prints money without binary floating point', () => {
    expect(decimalText(sumDecimals(['0.10', '0.20', '-0.30']))).toBe('0.00');
    expect(decimalText(sumDecimals(['12345678901234.56', '0.01']))).toBe('12345678901234.57');
    expect(decimalText(parseDecimal('1.2345678901')!)).toBe('1.2345678901');
    expect(formatDecimalEs('-1234567.5')).toBe('-1.234.567,50');
    expect(formatMoneyEs('1000', 'USD')).toBe('USD 1.000,00');
    expect(parseDecimal('1e5')).toBeNull();
  });

  it('totals every currency apart and never mixes them', () => {
    const rows = totalsRows(
      table([
        row({ currency: 'USD', amount: '10.10' }),
        row({ currency: 'VES', amount: '100.00' }),
        row({ currency: 'USD', amount: '0.20' }),
        row({ currency: '', amount: '999' }),
      ]),
    );
    expect(rows.map((item) => item.cells)).toEqual([
      { description: 'Total USD', currency: 'USD', amount: '10.30' },
      { description: 'Total VES', currency: 'VES', amount: '100.00' },
    ]);
  });
});

describe('Excel rendering', () => {
  it('writes a styled, filterable, frozen workbook with typed cells', async () => {
    const document = await renderDocument(
      spec([
        { kind: 'fields', title: 'Cuenta', items: [{ label: 'Unidad', value: 'A-1' }] },
        table([
          row({
            date: '2026-12-01',
            description: '=HYPERLINK("x")',
            currency: 'USD',
            amount: '-12.50',
          }),
          row({
            date: '2026-12-02',
            description: 'Cuota\u0001 diciembre',
            currency: 'VES',
            amount: '1500.00',
          }),
        ]),
      ]),
      'xlsx',
    );
    expect(document.fileName).toBe('estado-de-cuenta-a-1.xlsx');
    const { sheets, styles, workbook, parts } = readXlsxSheets(document.bytes);
    expect([...sheets.keys()]).toEqual(['Resumen', 'Movimientos']);
    const sheet = sheets.get('Movimientos')!;
    expect(sheet).toContain('state="frozen"');
    expect(sheet).toMatch(/<autoFilter ref="A5:D7"\/>/); // header row 5, data rows 6-7, totals after
    expect(sheet).toContain('<cols>');
    expect(sheet).toContain('<v>-12.5</v>');
    expect(sheet).toContain('<v>46357</v>'); // 2026-12-01 as an Excel date serial
    expect(sheet).toContain('Total USD');
    expect(sheet).not.toContain('<f>');
    expect(sheet).not.toContain('\u0001');
    expect(sheet).toContain('fitToWidth="1"');
    expect(styles).toContain('&quot;USD &quot;#,##0.00');
    expect(styles).toContain('&quot;VES &quot;#,##0.00');
    expect(styles).toContain('quotePrefix="1"');
    expect(styles).toContain('formatCode="dd/mm/yyyy"');
    expect(workbook).toContain('_xlnm.Print_Titles');
    expect(utf8(parts.get('docProps/core.xml'))).toContain('<dc:creator>Habitta</dc:creator>');
  });
});

describe('CSV rendering', () => {
  it('keeps exact machine-readable values, guards formulas and leaves totals out', async () => {
    const document = await renderDocument(
      spec([
        table([
          row({ date: '2026-12-01', description: '@SUM(A1)', currency: 'USD', amount: '-0.10' }),
        ]),
      ]),
      'csv',
    );
    expect(document.contentType).toContain('text/csv');
    const csv = utf8(document.bytes);
    expect([...document.bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // UTF-8 BOM for Excel
    expect(csv).toContain("2026-12-01,'@SUM(A1),USD,-0.10\r\n");
    expect(csv).not.toContain('Total');
  });

  it('packs several tables as a ZIP of CSV files', async () => {
    const document = await renderDocument(
      spec([table([row({ currency: 'USD', amount: '1' })]), table([], { title: 'Pagos' })]),
      'csv',
    );
    expect(document.fileName).toBe('estado-de-cuenta-a-1.zip');
    expect([...readZip(document.bytes).keys()]).toEqual(['movimientos.csv', 'pagos.csv']);
  });
});

describe('PDF rendering', () => {
  it('produces a valid paginated PDF with selectable text and an exact xref', async () => {
    const rows = Array.from({ length: 180 }, (_, index) =>
      row({
        date: '2026-12-01',
        description: `Cuota de mantenimiento ${index + 1} — señalización y jardinería`,
        currency: index % 2 ? 'USD' : 'VES',
        amount: `${index + 1}.25`,
      }),
    );
    const document = await renderDocument(spec([table(rows)], { subtitle: 'Unidad A-1' }), 'pdf');
    const bytes = document.bytes;
    const latin1 = Buffer.from(bytes).toString('latin1');
    expect(latin1.startsWith('%PDF-1.4')).toBe(true);
    expect(latin1.trimEnd().endsWith('%%EOF')).toBe(true);
    // Every xref offset points at the object it names.
    const xref = Number(/startxref\n(\d+)/.exec(latin1)![1]);
    expect(latin1.slice(xref, xref + 4)).toBe('xref');
    const offsets = [...latin1.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) =>
      Number(m[1]),
    );
    offsets.forEach((offset, index) =>
      expect(latin1.slice(offset, offset + 12)).toMatch(new RegExp(`^${index + 1} 0 obj`)),
    );
    const pages = pdfPages(bytes);
    expect(pages.length).toBeGreaterThan(3);
    expect(pages[0]).toContain('Estado de cuenta');
    expect(pages[0]).toContain('Residencias Ávila');
    expect(pages.at(-1)).toContain(`Página ${pages.length} de ${pages.length}`);
    // The table header is repeated on every page, and totals are per currency.
    for (const page of pages) expect(page).toContain('Descripción');
    const all = pages.join('|');
    expect(all).toContain('Total USD');
    expect(all).toContain('Total VES');
    expect(all).toContain('USD 2,25');
    expect(latin1).toContain('/BaseFont /Helvetica');
    expect(latin1).not.toMatch(/\/Subtype \/Image/);
  });

  it('refuses to paginate more rows than a PDF should hold', async () => {
    const rows = Array.from({ length: MAX_PDF_ROWS + 1 }, () =>
      row({ currency: 'USD', amount: '1' }),
    );
    const response = await documentResponse(spec([table(rows)]), 'pdf');
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: 'pdf_too_large', suggestion: 'xlsx' });
  });

  it('encodes Spanish text in WinAnsi and measures it', () => {
    expect(toWinAnsi('Año €')).toEqual([0x41, 0xf1, 0x6f, 0x20, 0x80]);
    expect(toWinAnsi('ő→')).toEqual([0x6f, 0x3f]);
    expect(textWidth('Aa', 'regular', 10)).toBeCloseTo(12.23, 2);
    expect(wrapText('uno dos tres cuatro', 'regular', 10, 40)).toEqual([
      'uno dos',
      'tres',
      'cuatro',
    ]);
  });
});

describe('financial document specs', () => {
  const statement: AccountStatementData = {
    account: { condominium_name: 'Residencias Ávila', unit_code: 'A-1' },
    period: { from: '2026-11-01', to: '2026-11-30' },
    owners: [{ name: 'Ana Pérez', ownership_percentage: '100.00' }],
    opening_balances: [{ currency_code: 'USD', amount: '50.00' }],
    movements: [
      {
        effective_date: '2026-11-01',
        description: 'Cuota',
        entry_type: 'charge',
        debit: '40.00',
        credit: null,
        running_balance: '90.00',
        currency_code: 'USD',
        receivable_item_id: 'r1',
      },
      {
        effective_date: '2026-11-03',
        description: 'Pago',
        entry_type: 'payment_credit',
        debit: null,
        credit: '30.00',
        running_balance: '60.00',
        currency_code: 'USD',
        receivable_item_id: null,
      },
    ],
    closing_balances: [{ currency_code: 'USD', amount: '60.00' }],
  };

  it('builds the account statement with exact period activity', () => {
    const document = accountStatementSpec(statement, generatedAt);
    const summary = document.sections.find(
      (section) => section.kind === 'table' && section.title === 'Resumen por moneda',
    ) as TableSection;
    expect(summary.rows[0]!.cells).toEqual({
      currency: 'USD',
      opening: '50.00',
      debit: '40.00',
      credit: '30.00',
      closing: '60.00',
    });
    const movements = document.sections.find(
      (section) => section.kind === 'table' && section.title === 'Movimientos',
    ) as TableSection;
    expect(movements.rows.map((item) => item.cells.type)).toEqual(['Cargo', 'Crédito sin aplicar']);
    expect(document.fileBase).toBe('estado-de-cuenta-A-1-2026-11-30');
  });

  it('marks a reversed payment on its receipt', () => {
    const receipt: ReceiptData = {
      receipt_number: 'R-2026-000123',
      issued_at: '2026-12-01T10:00:00Z',
      snapshot: {
        condominium: { name: 'Residencias Ávila' },
        unit: { code: 'A-1' },
        method: { display_name: 'Transferencia' },
        payment: { payer: 'Ana Pérez', amount: '40.00', currency_code: 'USD', date: '2026-12-01' },
        approval: {
          allocations: [
            {
              receivable_item_id: 'r1',
              payment_amount: '40.00',
              receivable_amount: '40.00',
              payment_currency_code: 'USD',
              receivable_currency_code: 'USD',
            },
          ],
          unapplied_credit: '0.00',
        },
      },
    };
    const document = paymentReceiptSpec(
      receipt,
      { paymentStatus: 'reversed', items: new Map([['r1', { description: 'Cuota noviembre' }]]) },
      generatedAt,
    );
    expect(document.title).toBe('Recibo de pago (reversado)');
    expect(document.sections[0]).toMatchObject({ kind: 'note', title: 'Pago reversado' });
    const allocations = document.sections.find(
      (section) => section.kind === 'table',
    ) as TableSection;
    expect(allocations.rows[0]!.cells.item).toBe('Cuota noviembre');
  });

  it('Release F (#639): prints the condominium identity, who registered and approved, on letter paper', async () => {
    const receipt: ReceiptData = {
      receipt_number: 'REC-2026-000007',
      issued_at: '2026-12-17T10:00:00Z',
      snapshot: {
        condominium: { name: 'Residencias Ávila' },
        unit: { code: 'A-1' },
        method: { display_name: 'Transferencia' },
        payment: { payer: 'Ana Pérez', amount: '40.00', currency_code: 'USD', date: '2026-12-15' },
        approval: { allocations: [], unapplied_credit: '40.00' },
      },
    };
    const document = paymentReceiptSpec(
      receipt,
      {
        paymentStatus: 'approved',
        items: new Map(),
        actors: { registeredBy: 'Ana Pérez', approvedBy: 'Carlos Revisor' },
        identity: {
          legalName: 'Junta de Condominio Ávila',
          legalId: 'RIF J-00000000-0',
          address: null,
        },
        paper: 'letter',
      },
      generatedAt,
    );
    expect(document.sections[0]).toEqual({
      kind: 'fields',
      items: [
        { label: 'Razón social', value: 'Junta de Condominio Ávila' },
        { label: 'Identificación fiscal', value: 'RIF J-00000000-0' },
      ],
    });
    const fields = document.sections[1] as { items: Array<{ label: string; value: string }> };
    expect(fields.items).toEqual(
      expect.arrayContaining([
        { label: 'Registrado por', value: 'Ana Pérez' },
        { label: 'Aprobado por', value: 'Carlos Revisor' },
      ]),
    );
    expect(document.paper).toBe('letter');
    const pdf = await renderDocument(document, 'pdf');
    const text = Buffer.from(pdf.bytes).toString('latin1');
    expect(text).toContain('/MediaBox [0 0 612 792]');
  });

  it('keeps A4 and the previous fields when nothing else is known', () => {
    const document = paymentReceiptSpec(
      {
        receipt_number: 'REC-1',
        issued_at: '2026-12-17T10:00:00Z',
        snapshot: {
          condominium: { name: 'Residencias Ávila' },
          unit: { code: 'A-1' },
          method: { display_name: 'Efectivo' },
          payment: { payer: 'Ana', amount: '1.00', currency_code: 'USD', date: '2026-12-15' },
        },
      },
      { paymentStatus: 'approved', items: new Map() },
      generatedAt,
    );
    expect(document.paper).toBe('a4');
    const labels = (document.sections[0] as { items: Array<{ label: string }> }).items.map(
      (item) => item.label,
    );
    expect(labels).not.toContain('Registrado por');
    expect(labels[0]).toBe('Recibo');
  });

  it('builds the treasury book with opening and closing balances', () => {
    const document = treasuryLedgerSpec(
      {
        account: { name: 'Banco', currency_code: 'USD' },
        opening_balance: '100.00',
        closing_balance: '70.00',
        rows: [
          {
            occurred_on: '2026-11-02',
            description: 'Pago luz',
            reference: null,
            movement_kind: 'withdrawal',
            source_type: 'expense',
            debit: '30.00',
            credit: null,
            running_balance: '70.00',
            reconciliation_status: null,
            late_entry: false,
          },
        ],
      },
      { condominiumName: 'Residencias Ávila', from: '2026-11-01', to: '2026-11-30' },
      generatedAt,
    );
    const book = document.sections.find((section) => section.kind === 'table') as TableSection;
    expect(book.rows.at(-1)!.cells).toMatchObject({
      description: 'Saldo final',
      debit: '30.00',
      credit: '0.00',
      balance: '70.00',
    });
    expect(book.rows[1]!.cells.kind).toBe('Retiro');
  });
});

describe('download headers', () => {
  it('names files safely and keeps the UTF-8 name', () => {
    expect(documentFileName('Estado de cuenta: Torre Ávila / 2026', 'pdf')).toBe(
      'estado-de-cuenta-torre-avila-2026.pdf',
    );
    expect(attachmentHeader('recibo-ñ.pdf')).toBe(
      `attachment; filename="recibo-_.pdf"; filename*=UTF-8''recibo-%C3%B1.pdf`,
    );
  });
});

describe('scheduled jobs', () => {
  it('runs every job even when another one fails', async () => {
    const calls: string[] = [];
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await runScheduledJobs({} as never, [
      [
        'notifications',
        async () => {
          calls.push('notifications');
          throw new Error('rpc_publish_due_announcements_failed');
        },
      ],
      [
        'data_exports',
        async () => {
          await new Promise((resolve) => setTimeout(resolve, 20));
          calls.push('data_exports');
        },
      ],
    ]);
    expect(calls).toEqual(['notifications', 'data_exports']);
    expect(error).toHaveBeenCalledWith('scheduled_job_failed', {
      job: 'notifications',
      error: 'rpc_publish_due_announcements_failed',
    });
    error.mockRestore();
  });
});
