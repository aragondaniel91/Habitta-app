// One entry point for every generated document: a DocumentSpec becomes a PDF, an Excel workbook
// or CSV (a ZIP of CSV files when the document has several tables), with the same figures.
import { ZipStreamWriter } from '../data-export/zip-stream';
import { cellText } from '../data-export/format';
import { parseDecimal, decimalText, formatDateTimeEs } from './decimal';
import { concatChunks, deflateEntry } from './deflate';
import {
  DOCUMENT_FORMATS,
  cellCurrency,
  documentFileName,
  totalsRows,
  type DocColumn,
  type DocumentFormat,
  type DocumentSpec,
  type TableSection,
} from './model';
import { PdfTooLarge, renderPdf } from './pdf-document';
import { XlsxWorkbook, type XlsxColumn } from './xlsx';

export { PdfTooLarge };

const CONTENT_TYPES: Record<DocumentFormat | 'zip', string> = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv; charset=utf-8',
  zip: 'application/zip',
};

/** Largest document a request may return; bigger data goes through the data export. */
export const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024;

export class DocumentTooLarge extends Error {
  constructor() {
    super('document_too_large');
  }
}

export const parseDocumentFormat = (value: string | undefined | null): DocumentFormat | null =>
  (DOCUMENT_FORMATS as readonly string[]).includes(value ?? '') ? (value as DocumentFormat) : null;

// ---- Excel --------------------------------------------------------------------------------------
const xlsxColumn = (column: DocColumn): XlsxColumn => ({
  header:
    column.kind === 'money' && column.currency
      ? `${column.label} (${column.currency})`
      : column.label,
  kind: column.kind ?? 'text',
  ...(column.currency ? { currency: column.currency } : {}),
});

export async function renderXlsx(spec: DocumentSpec): Promise<Uint8Array> {
  const workbook = new XlsxWorkbook({
    title: `${spec.title} · ${spec.issuer}`,
    ...(spec.subtitle ? { subject: spec.subtitle } : {}),
    created: spec.generatedAt,
  });
  const subtitle = [
    spec.issuer,
    ...(spec.subtitle ? [spec.subtitle] : []),
    `Generado el ${formatDateTimeEs(spec.generatedAt.toISOString())} por Habitta`,
  ];
  // Fields and notes go to a first "Resumen" sheet; each table gets its own sheet.
  const summaryItems = spec.sections.flatMap((section) =>
    section.kind === 'fields'
      ? [
          ...(section.title ? [{ label: section.title, value: '', heading: true }] : []),
          ...section.items.map((item) => ({ ...item, heading: false })),
        ]
      : section.kind === 'note'
        ? [{ label: section.title ?? 'Nota', value: section.text, heading: false }]
        : [],
  );
  const tables = spec.sections.filter(
    (section): section is TableSection => section.kind === 'table',
  );
  if (summaryItems.length || !tables.length) {
    const sheet = workbook.sheet('Resumen', [{ header: 'Concepto' }, { header: 'Detalle' }], {
      title: spec.title,
      subtitle,
    });
    for (const item of summaryItems)
      await sheet.addRow([item.label, item.value], item.heading ? 'label' : undefined);
    if (!tables.length && !summaryItems.length) await sheet.addRow(['Sin datos', '']);
    await sheet.close();
  }
  for (const section of tables) {
    const columns = section.columns;
    const sheet = workbook.sheet(section.sheet ?? section.title, columns.map(xlsxColumn), {
      title: section.title,
      subtitle,
      landscape: spec.orientation === 'landscape' || columns.length > 6,
    });
    for (const item of [...section.rows, ...totalsRows(section)]) {
      await sheet.addRow(
        columns.map((column) => item.cells[column.key]),
        item.style,
        columns.map((column) => ({
          currency: column.kind === 'money' ? cellCurrency(column, item.cells) : null,
        })),
      );
    }
    if (!section.rows.length)
      await sheet.addRow([section.emptyText ?? 'Sin registros para este periodo.']);
    await sheet.close();
  }
  return workbook.finish();
}

// ---- CSV ----------------------------------------------------------------------------------------
const BOM = '\uFEFF';
const csvField = (value: string) =>
  /[",\r\n;]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
const guard = (value: string) => (/^[=+\-@\t\r]/.test(value) ? `'${value}` : value);

/** CSV keeps machine-readable values: exact decimals with a dot, ISO dates, no totals rows. */
export function csvCellValue(column: DocColumn, value: unknown) {
  if (value === null || value === undefined) return '';
  if (column.kind === 'money' || column.kind === 'number' || column.kind === 'integer') {
    const decimal = parseDecimal(value);
    if (decimal) return decimalText(decimal, column.kind === 'money' ? 2 : 0);
  }
  if (typeof value === 'boolean') return value ? 'Sí' : 'No';
  return guard(cellText(value));
}

export function renderCsvTable(section: TableSection) {
  const header = section.columns.map((column) => {
    const label =
      column.kind === 'money' && column.currency
        ? `${column.label} (${column.currency})`
        : column.label;
    return csvField(guard(label));
  });
  const lines = [header.join(',')];
  for (const item of section.rows)
    lines.push(
      section.columns
        .map((column) => csvField(csvCellValue(column, item.cells[column.key])))
        .join(','),
    );
  return `${BOM}${lines.join('\r\n')}\r\n`;
}

async function renderCsv(spec: DocumentSpec): Promise<{ bytes: Uint8Array; zip: boolean }> {
  const tables = spec.sections.filter(
    (section): section is TableSection => section.kind === 'table' && section.csv !== false,
  );
  if (tables.length === 1)
    return { bytes: new TextEncoder().encode(renderCsvTable(tables[0]!)), zip: false };
  const chunks: Uint8Array[] = [];
  const zip = new ZipStreamWriter(async (chunk) => {
    chunks.push(chunk);
  }, spec.generatedAt);
  const used = new Set<string>();
  for (const section of tables) {
    let name = documentFileName(section.sheet ?? section.title, 'csv');
    for (let n = 2; used.has(name); n += 1)
      name = documentFileName(`${section.sheet ?? section.title}-${n}`, 'csv');
    used.add(name);
    await zip.addPrepared(name, await deflateEntry(renderCsvTable(section)));
  }
  await zip.finish();
  return { bytes: concatChunks(chunks), zip: true };
}

// ---- entry points -------------------------------------------------------------------------------
export type RenderedDocument = { bytes: Uint8Array; contentType: string; fileName: string };

export async function renderDocument(
  spec: DocumentSpec,
  format: DocumentFormat,
): Promise<RenderedDocument> {
  let rendered: RenderedDocument;
  if (format === 'pdf') {
    rendered = {
      bytes: await renderPdf(spec),
      contentType: CONTENT_TYPES.pdf,
      fileName: documentFileName(spec.fileBase, 'pdf'),
    };
  } else if (format === 'xlsx') {
    rendered = {
      bytes: await renderXlsx(spec),
      contentType: CONTENT_TYPES.xlsx,
      fileName: documentFileName(spec.fileBase, 'xlsx'),
    };
  } else {
    const csv = await renderCsv(spec);
    rendered = {
      bytes: csv.bytes,
      contentType: csv.zip ? CONTENT_TYPES.zip : CONTENT_TYPES.csv,
      fileName: documentFileName(spec.fileBase, csv.zip ? 'zip' : 'csv'),
    };
  }
  if (rendered.bytes.length > MAX_DOCUMENT_BYTES) throw new DocumentTooLarge();
  return rendered;
}

/** Content-Disposition with an ASCII fallback and the UTF-8 name (RFC 6266 / 5987). */
export const attachmentHeader = (fileName: string) =>
  `attachment; filename="${fileName.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;

export function documentHttpResponse(document: RenderedDocument) {
  return new Response(document.bytes as Uint8Array<ArrayBuffer>, {
    headers: {
      'Content-Type': document.contentType,
      'Content-Disposition': attachmentHeader(document.fileName),
      'Content-Length': String(document.bytes.length),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

/**
 * Renders a spec for an HTTP request. Size problems answer 413 with a code the web app explains
 * (and the format to use instead); anything else is left to the caller's error handling.
 */
export async function documentResponse(spec: DocumentSpec, format: DocumentFormat) {
  try {
    return documentHttpResponse(await renderDocument(spec, format));
  } catch (error) {
    if (error instanceof PdfTooLarge)
      return Response.json({ error: 'pdf_too_large', suggestion: 'xlsx' }, { status: 413 });
    if (error instanceof DocumentTooLarge)
      return Response.json({ error: 'document_too_large' }, { status: 413 });
    throw error;
  }
}
