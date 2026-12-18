// The document model every Habitta export goes through. A module turns its authoritative data
// (the same RPC or query, with the caller's own token) into a DocumentSpec; the engine renders that
// one spec as PDF, Excel or CSV, so the three formats always carry the same figures.
import { addDecimal, parseDecimal, type Decimal, ZERO, decimalText } from './decimal';

export const DOCUMENT_FORMATS = ['pdf', 'xlsx', 'csv'] as const;
export type DocumentFormat = (typeof DOCUMENT_FORMATS)[number];

export type ColumnKind = 'text' | 'money' | 'number' | 'integer' | 'date' | 'datetime';

export type DocColumn = {
  key: string;
  label: string;
  kind?: ColumnKind;
  /** Row key holding the currency of a money cell (each currency is totalled apart). */
  currencyKey?: string;
  /** Fixed currency of a money column. */
  currency?: string;
  /** Relative width in the PDF; measured from the content when absent. */
  weight?: number;
  /** Left out of the PDF (identifiers, technical columns); kept in Excel and CSV. */
  pdf?: boolean;
};

export type DocCell = string | number | boolean | null | undefined;
export type DocRow = { cells: Record<string, DocCell>; style?: 'total' | 'emphasis' };

export type TableTotals = {
  /** Column that shows "Total" (and the currency, when totals are per currency). */
  labelKey: string;
  /** Money or number columns to add up. */
  sumKeys: string[];
  /** Row key holding the currency; one totals row per currency, never mixed. */
  currencyKey?: string;
  label?: string;
};

export type TableSection = {
  kind: 'table';
  title: string;
  /** Excel sheet name (defaults to the title). */
  sheet?: string;
  columns: DocColumn[];
  rows: DocRow[];
  totals?: TableTotals;
  emptyText?: string;
  /** Included in the CSV export (default true). */
  csv?: boolean;
};

export type FieldsSection = {
  kind: 'fields';
  title?: string;
  items: Array<{ label: string; value: string }>;
};

export type NoteSection = { kind: 'note'; title?: string; text: string };

export type DocSection = TableSection | FieldsSection | NoteSection;

export type DocumentSpec = {
  /** "Estado de cuenta", "Recibo de pago"... */
  title: string;
  /** Condominium (or organization) the document belongs to. */
  issuer: string;
  subtitle?: string;
  generatedAt: Date;
  /** File name without extension; sanitized by the engine. */
  fileBase: string;
  orientation?: 'portrait' | 'landscape';
  /** Paper for the PDF; A4 unless a document asks for US Letter ("carta"). */
  paper?: 'a4' | 'letter';
  sections: DocSection[];
  /** Printed under every page's footer line. */
  footerNote?: string;
};

export const row = (cells: Record<string, DocCell>, style?: DocRow['style']): DocRow =>
  style ? { cells, style } : { cells };

/**
 * Totals rows for a table, computed exactly and per currency. A row without a currency (or with a
 * non-decimal amount) never contributes to another currency's total.
 */
export function totalsRows(section: TableSection): DocRow[] {
  const totals = section.totals;
  if (!totals || !section.rows.length) return [];
  const groups = new Map<string, Map<string, Decimal>>();
  for (const item of section.rows) {
    const currency = totals.currencyKey ? String(item.cells[totals.currencyKey] ?? '') : '';
    if (totals.currencyKey && !currency) continue;
    const sums = groups.get(currency) ?? new Map<string, Decimal>();
    for (const key of totals.sumKeys) {
      const value = parseDecimal(item.cells[key]);
      sums.set(key, addDecimal(sums.get(key) ?? ZERO, value ?? ZERO));
    }
    groups.set(currency, sums);
  }
  const label = totals.label ?? 'Total';
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, sums]) => {
      const cells: Record<string, DocCell> = {
        [totals.labelKey]: currency ? `${label} ${currency}` : label,
      };
      if (totals.currencyKey) cells[totals.currencyKey] = currency;
      for (const [key, value] of sums) cells[key] = decimalText(value);
      return { cells, style: 'total' as const };
    });
}

/** Currency of a money cell in a row, if the column declares one. */
export const cellCurrency = (column: DocColumn, cells: Record<string, DocCell>) =>
  column.currency ?? (column.currencyKey ? String(cells[column.currencyKey] ?? '') || null : null);

/** File name safe for Content-Disposition and every desktop OS, accents folded. */
export const documentFileName = (base: string, extension: string) => {
  const cleaned =
    base
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^\w.-]+/g, '-')
      .replace(/-{2,}/g, '-')
      .replace(/^[-_.]+|[-_.]+$/g, '')
      .toLowerCase()
      .slice(0, 90) || 'habitta-documento';
  return `${cleaned}.${extension}`;
};
