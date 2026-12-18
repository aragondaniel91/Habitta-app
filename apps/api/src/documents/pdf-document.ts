// Lays a DocumentSpec out on A4 pages: a header with the condominium and the document title, the
// sections in order, tables whose header repeats on every page, and a footer with the generation
// time and "Página X de Y". Amounts are right-aligned and printed from their exact decimal text.
import { formatDateEs, formatDateTimeEs, formatDecimalEs, formatMoneyEs } from './decimal';
import {
  cellCurrency,
  totalsRows,
  type DocColumn,
  type DocRow,
  type DocumentSpec,
  type FieldsSection,
  type NoteSection,
  type TableSection,
} from './model';
import { PdfPage, serializePdf, textWidth, wrapText, type PdfFont, type Rgb } from './pdf';

const A4: [number, number] = [595.28, 841.89];
const LETTER: [number, number] = [612, 792];
const MARGIN_X = 40;
const MARGIN_TOP = 40;
const MARGIN_BOTTOM = 48;
const BODY = 8.5;
const LINE = 11;
const PAD = 4;
const MAX_CELL_LINES = 14;
const MIN_COLUMN = 44;
const SLACK = 1;

const INK: Rgb = [31, 41, 51];
const MUTED: Rgb = [91, 107, 123];
const NAVY: Rgb = [13, 27, 42];
const BLUE: Rgb = [27, 79, 114];
const WHITE: Rgb = [255, 255, 255];
const ZEBRA: Rgb = [245, 247, 250];
const TOTAL: Rgb = [230, 240, 250];
const RULE: Rgb = [208, 215, 222];

/** Rows a single PDF may hold; larger exports belong in Excel or CSV. */
export const MAX_PDF_ROWS = 6_000;

export class PdfTooLarge extends Error {
  constructor() {
    super('pdf_too_large');
  }
}

const NUMERIC = new Set(['money', 'number', 'integer']);

export function displayValue(column: DocColumn, cells: Record<string, unknown>): string {
  const value = cells[column.key];
  if (value === null || value === undefined || value === '') return '';
  switch (column.kind) {
    case 'money':
      return formatMoneyEs(value, column.currency ? null : cellCurrency(column, cells as never));
    case 'number':
      return formatDecimalEs(value, 0);
    case 'integer':
      return formatDecimalEs(value, 0);
    case 'date':
      return formatDateEs(value);
    case 'datetime':
      return typeof value === 'string' && value.length > 10
        ? formatDateTimeEs(value)
        : formatDateEs(value);
    default:
      return typeof value === 'boolean' ? (value ? 'Sí' : 'No') : String(value);
  }
}

const headerLabel = (column: DocColumn) =>
  column.kind === 'money' && column.currency
    ? `${column.label} (${column.currency})`
    : column.label;

class Layout {
  readonly pages: PdfPage[] = [];
  page!: PdfPage;
  y = 0;
  readonly width: number;
  readonly height: number;
  readonly contentWidth: number;

  constructor(private readonly spec: DocumentSpec) {
    const paper = spec.paper === 'letter' ? LETTER : A4;
    [this.width, this.height] = spec.orientation === 'landscape' ? [paper[1], paper[0]] : paper;
    this.contentWidth = this.width - 2 * MARGIN_X;
    this.newPage();
  }

  newPage() {
    this.page = new PdfPage(this.width, this.height);
    this.pages.push(this.page);
    const top = this.height - MARGIN_TOP;
    const first = this.pages.length === 1;
    const generated = `Generado el ${formatDateTimeEs(this.spec.generatedAt.toISOString())}`;
    if (first) {
      this.page.rect(MARGIN_X, top + 6, 36, 3, BLUE);
      this.page.text(MARGIN_X, top - 6, this.spec.issuer, { font: 'bold', size: 10, color: MUTED });
      const titleLines = wrapText(this.spec.title, 'bold', 17, this.contentWidth * 0.68);
      let y = top - 28;
      for (const line of titleLines) {
        this.page.text(MARGIN_X, y, line, { font: 'bold', size: 17, color: NAVY });
        y -= 20;
      }
      this.page.text(MARGIN_X, top - 6, generated, {
        size: 8,
        color: MUTED,
        align: 'right',
        width: this.contentWidth,
      });
      if (this.spec.subtitle) {
        for (const line of wrapText(this.spec.subtitle, 'regular', 9.5, this.contentWidth)) {
          this.page.text(MARGIN_X, y + 4, line, { size: 9.5, color: INK });
          y -= 13;
        }
      }
      this.page.line(MARGIN_X, y, this.width - MARGIN_X, y, RULE, 0.8);
      this.y = y - 16;
    } else {
      this.page.text(MARGIN_X, top - 6, `${this.spec.issuer} · ${this.spec.title}`, {
        font: 'bold',
        size: 9,
        color: MUTED,
      });
      this.page.line(MARGIN_X, top - 12, this.width - MARGIN_X, top - 12, RULE, 0.6);
      this.y = top - 28;
    }
  }

  /** Starts a new page unless `height` still fits above the footer. */
  ensure(height: number) {
    if (this.y - height < MARGIN_BOTTOM + 8) {
      this.newPage();
      return true;
    }
    return false;
  }

  footers() {
    const total = this.pages.length;
    const note =
      this.spec.footerNote ?? 'Documento generado por Habitta a partir de sus registros.';
    this.pages.forEach((page, index) => {
      page.line(MARGIN_X, MARGIN_BOTTOM - 10, this.width - MARGIN_X, MARGIN_BOTTOM - 10, RULE, 0.6);
      const noteLines = wrapText(note, 'regular', 7, this.contentWidth - 90);
      noteLines
        .slice(0, 2)
        .forEach((line, lineIndex) =>
          page.text(MARGIN_X, MARGIN_BOTTOM - 21 - lineIndex * 9, line, { size: 7, color: MUTED }),
        );
      page.text(MARGIN_X, MARGIN_BOTTOM - 21, `Página ${index + 1} de ${total}`, {
        size: 7.5,
        font: 'bold',
        color: MUTED,
        align: 'right',
        width: this.contentWidth,
      });
    });
  }

  sectionTitle(title: string) {
    this.ensure(40);
    this.page.text(MARGIN_X, this.y, title, { font: 'bold', size: 11, color: NAVY });
    this.y -= 15;
  }

  fields(section: FieldsSection) {
    if (section.title) this.sectionTitle(section.title);
    const columns = section.items.length > 4 ? 3 : Math.max(1, Math.min(2, section.items.length));
    const gap = 14;
    const cellWidth = (this.contentWidth - gap * (columns - 1)) / columns;
    for (let start = 0; start < section.items.length; start += columns) {
      const items = section.items.slice(start, start + columns);
      const wrapped = items.map((item) => wrapText(item.value || '—', 'bold', 9.5, cellWidth));
      const height = 12 + Math.max(...wrapped.map((lines) => lines.length)) * 12 + 6;
      this.ensure(height);
      items.forEach((item, index) => {
        const x = MARGIN_X + index * (cellWidth + gap);
        this.page.text(x, this.y, item.label.toUpperCase(), {
          size: 7,
          color: MUTED,
          font: 'bold',
        });
        wrapped[index]!.forEach((line, lineIndex) =>
          this.page.text(x, this.y - 12 - lineIndex * 12, line, {
            font: 'bold',
            size: 9.5,
            color: INK,
          }),
        );
      });
      this.y -= height;
    }
    this.y -= 6;
  }

  note(section: NoteSection) {
    if (section.title) this.sectionTitle(section.title);
    for (const line of wrapText(section.text, 'regular', 8.5, this.contentWidth)) {
      this.ensure(LINE);
      this.page.text(MARGIN_X, this.y, line, { size: 8.5, color: MUTED });
      this.y -= LINE;
    }
    this.y -= 8;
  }

  private columnWidths(columns: DocColumn[], rows: DocRow[]) {
    const sample = rows.slice(0, 400);
    const longestWord = (text: string, font: PdfFont) =>
      Math.max(0, ...text.split(/\s+/).map((word) => textWidth(word, font, BODY)));
    const measured = columns.map((column) => {
      const label = headerLabel(column);
      let content = 0;
      let word = 0;
      for (const item of sample) {
        const text = displayValue(column, item.cells);
        const font = item.style ? 'bold' : 'regular';
        content = Math.max(content, textWidth(text, font, BODY));
        word = Math.max(word, longestWord(text, font));
      }
      return {
        header: textWidth(label, 'bold', BODY),
        headerWord: longestWord(label, 'bold'),
        content,
        word,
      };
    });
    // Amounts and dates never wrap: they take their natural width. Each text column gets at least
    // its longest header word (and a reasonable share of its longest content word), then the space
    // left is shared in proportion to how much more each would like, times its weight.
    const fixed = columns.map(
      (column) =>
        NUMERIC.has(column.kind ?? '') || column.kind === 'date' || column.kind === 'datetime',
    );
    // SLACK absorbs rounding, so a word that fits exactly is never split across two lines.
    const minimum = measured.map((item, index) =>
      fixed[index]
        ? Math.max(item.content, item.headerWord) + 2 * PAD + SLACK
        : Math.max(MIN_COLUMN, item.headerWord + 2 * PAD, Math.min(item.word, 90) + 2 * PAD) +
          SLACK,
    );
    // Amount and date headers may take up to ~90 pt before wrapping, so they rarely need 3 lines.
    const preferred = measured.map((item, index) =>
      fixed[index]
        ? Math.max(minimum[index]!, Math.min(item.header, 90) + 2 * PAD + SLACK)
        : Math.max(
            minimum[index]!,
            Math.min(Math.max(item.content, Math.min(item.header, 110)), 280) + 2 * PAD,
          ),
    );
    const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
    const available = this.contentWidth;
    if (sum(minimum) >= available)
      return minimum.map((width) => (width * available) / sum(minimum));
    const growth = preferred.map(
      (width, index) => (width - minimum[index]!) * (columns[index]!.weight ?? 1),
    );
    const spare = available - sum(minimum);
    if (sum(preferred) <= available) {
      // Everything fits: text columns also share the leftover, in proportion to their preference.
      const leftover = available - sum(preferred);
      const share = preferred.map((width, index) =>
        fixed[index] ? 0 : width * (columns[index]!.weight ?? 1),
      );
      const total = sum(share) || 1;
      return preferred.map((width, index) => width + (leftover * share[index]!) / total);
    }
    const totalGrowth = sum(growth) || 1;
    return minimum.map((width, index) => width + (spare * growth[index]!) / totalGrowth);
  }

  table(section: TableSection) {
    const columns = section.columns.filter((column) => column.pdf !== false);
    const rows = [...section.rows, ...totalsRows(section)];
    this.sectionTitle(section.title);
    if (!section.rows.length) {
      this.note({ kind: 'note', text: section.emptyText ?? 'Sin registros para este periodo.' });
      return;
    }
    const widths = this.columnWidths(columns, rows);
    const headerLines = columns.map((column, index) =>
      wrapText(headerLabel(column), 'bold', BODY, widths[index]! - 2 * PAD),
    );
    const headerHeight = Math.max(...headerLines.map((lines) => lines.length)) * LINE + 2 * PAD;
    const drawHeader = () => {
      this.page.rect(
        MARGIN_X,
        this.y - headerHeight + LINE - 2,
        this.contentWidth,
        headerHeight,
        BLUE,
      );
      let x = MARGIN_X;
      columns.forEach((column, index) => {
        const width = widths[index]!;
        const align = NUMERIC.has(column.kind ?? '') ? 'right' : 'left';
        headerLines[index]!.forEach((line, lineIndex) =>
          this.page.text(x + PAD, this.y - PAD + 2 - lineIndex * LINE, line, {
            font: 'bold',
            size: BODY,
            color: WHITE,
            align,
            width: width - 2 * PAD,
          }),
        );
        x += width;
      });
      this.y -= headerHeight;
    };
    if (this.y - headerHeight - LINE * 2 < MARGIN_BOTTOM + 8) this.newPage();
    drawHeader();
    rows.forEach((item, rowIndex) => {
      const font: PdfFont = item.style ? 'bold' : 'regular';
      const cellLines = columns.map((column, index) => {
        const text = displayValue(column, item.cells);
        const lines = NUMERIC.has(column.kind ?? '')
          ? [text]
          : wrapText(text, font, BODY, widths[index]! - 2 * PAD);
        return lines.length > MAX_CELL_LINES
          ? [...lines.slice(0, MAX_CELL_LINES - 1), `${lines[MAX_CELL_LINES - 1]}…`]
          : lines;
      });
      const height = Math.max(...cellLines.map((lines) => lines.length)) * LINE + PAD;
      if (this.ensure(height + 2)) drawHeader();
      const top = this.y + LINE - 3;
      if (item.style === 'total') {
        this.page.rect(MARGIN_X, top - height, this.contentWidth, height, TOTAL);
        this.page.line(MARGIN_X, top, MARGIN_X + this.contentWidth, top, BLUE, 0.8);
      } else if (rowIndex % 2 === 1) {
        this.page.rect(MARGIN_X, top - height, this.contentWidth, height, ZEBRA);
      }
      let x = MARGIN_X;
      columns.forEach((column, index) => {
        const width = widths[index]!;
        const align = NUMERIC.has(column.kind ?? '') ? 'right' : 'left';
        cellLines[index]!.forEach((line, lineIndex) =>
          this.page.text(x + PAD, this.y - lineIndex * LINE, line, {
            font,
            size: BODY,
            color: INK,
            align,
            width: width - 2 * PAD,
          }),
        );
        x += width;
      });
      this.y -= height;
    });
    this.page.line(
      MARGIN_X,
      this.y + LINE - 3,
      MARGIN_X + this.contentWidth,
      this.y + LINE - 3,
      RULE,
      0.6,
    );
    this.y -= 14;
  }
}

export async function renderPdf(spec: DocumentSpec): Promise<Uint8Array> {
  const rows = spec.sections.reduce(
    (total, section) => total + (section.kind === 'table' ? section.rows.length : 0),
    0,
  );
  if (rows > MAX_PDF_ROWS) throw new PdfTooLarge();
  const layout = new Layout(spec);
  for (const section of spec.sections) {
    if (section.kind === 'fields') layout.fields(section);
    else if (section.kind === 'note') layout.note(section);
    else layout.table(section);
  }
  layout.footers();
  return serializePdf(layout.pages, {
    title: `${spec.title} · ${spec.issuer}`,
    author: spec.issuer,
    ...(spec.subtitle ? { subject: spec.subtitle } : {}),
    created: spec.generatedAt,
  });
}
