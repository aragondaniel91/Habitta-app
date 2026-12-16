// Excel workbooks for every Habitta export. Dependency-free and Workers-compatible: each sheet is
// written row by row into a deflate stream, so memory holds compressed XML, not cell objects.
//
// Presentation: a title block, a styled header row that stays frozen and filterable, measured
// column widths, real dates, amounts as numbers with the currency in their format, totals per
// currency, and a print setup that fits the width of the page and repeats the header.
import { ZipStreamWriter } from '../data-export/zip-stream';
import { Deflater, concatChunks, deflateEntry, type PreparedEntry } from './deflate';
import { parseDecimal, decimalText, formatDecimalEs } from './decimal';

export type XlsxKind = 'text' | 'money' | 'number' | 'integer' | 'percent' | 'date' | 'datetime';
export type XlsxColumn = { header: string; kind?: XlsxKind; currency?: string | null };
export type XlsxValue = string | number | boolean | null | undefined;
export type XlsxRowStyle = 'total' | 'emphasis' | 'label';
export type XlsxCellOptions = { currency?: string | null };

// Characters XML 1.0 forbids; a stray one in a description would make Excel refuse the file.
// eslint-disable-next-line no-control-regex -- matching control characters is the point here
const XML_INVALID = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;
const MAX_CELL_TEXT = 32_000;
const SAMPLE_ROWS = 200;
const MIN_WIDTH = 8;
const MAX_WIDTH = 60;

export const escapeXml = (value: string) =>
  value
    .replace(XML_INVALID, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export const columnName = (index: number) => {
  let value = '';
  for (let current = index; current >= 0; current = Math.floor(current / 26) - 1)
    value = String.fromCharCode(65 + (current % 26)) + value;
  return value;
};

const DAY_MS = 86_400_000;
const EXCEL_EPOCH_OFFSET = 25_569; // 1970-01-01 in the 1900 date system
const dateSerial = (iso: string) => {
  const time = Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(time) ? null : time / DAY_MS + EXCEL_EPOCH_OFFSET;
};
const dateTimeSerial = (value: string) => {
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : time / DAY_MS + EXCEL_EPOCH_OFFSET;
};

/** Sheet names: 31 characters, none of []:*?/\, unique regardless of case. */
export function sheetNameFor(label: string, used: Set<string>) {
  const base =
    label
      .replace(/[[\]:*?/\\]/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^'+|'+$/g, '')
      .trim()
      .slice(0, 31) || 'Hoja';
  let name = base;
  for (let n = 2; used.has(name.toLowerCase()); n += 1) {
    const suffix = ` (${n})`;
    name = `${base.slice(0, 31 - suffix.length)}${suffix}`;
  }
  used.add(name.toLowerCase());
  return name;
}

// ---- styles -------------------------------------------------------------------------------------
const FONTS = [
  '<font><sz val="10"/><color rgb="FF1F2933"/><name val="Calibri"/><family val="2"/></font>',
  '<font><b/><sz val="10"/><color rgb="FF1F2933"/><name val="Calibri"/><family val="2"/></font>',
  '<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font>',
  '<font><b/><sz val="14"/><color rgb="FF0D1B2A"/><name val="Calibri"/><family val="2"/></font>',
  '<font><i/><sz val="9"/><color rgb="FF5B6B7B"/><name val="Calibri"/><family val="2"/></font>',
];
const FILLS = [
  '<fill><patternFill patternType="none"/></fill>',
  '<fill><patternFill patternType="gray125"/></fill>',
  '<fill><patternFill patternType="solid"><fgColor rgb="FF1B4F72"/><bgColor indexed="64"/></patternFill></fill>',
  '<fill><patternFill patternType="solid"><fgColor rgb="FFE6F0FA"/><bgColor indexed="64"/></patternFill></fill>',
  '<fill><patternFill patternType="solid"><fgColor rgb="FFF5F7FA"/><bgColor indexed="64"/></patternFill></fill>',
];
const BORDERS = [
  '<border><left/><right/><top/><bottom/><diagonal/></border>',
  '<border><left/><right/><top/><bottom style="thin"><color rgb="FF0D1B2A"/></bottom><diagonal/></border>',
  '<border><left/><right/><top style="thin"><color rgb="FF1B4F72"/></top><bottom/><diagonal/></border>',
];
const FONT = { regular: 0, bold: 1, header: 2, title: 3, note: 4 } as const;
const FILL = { none: 0, header: 2, total: 3, label: 4 } as const;
const BORDER = { none: 0, header: 1, total: 2 } as const;
// percent shows the stored value with a % sign (12.5 → 12,50 %), it never divides by 100.
const NUMFMT = {
  general: 0,
  integer: 3,
  date: 164,
  datetime: 165,
  decimal: 166,
  percent: 167,
} as const;
const FIRST_CURRENCY_FORMAT = 168;

type XfKey = {
  font: number;
  fill: number;
  border: number;
  numFmt: number;
  wrap?: boolean;
  quote?: boolean;
  align?: 'left' | 'right' | 'center';
};

class StyleRegistry {
  private readonly xfs: XfKey[] = [{ font: 0, fill: 0, border: 0, numFmt: 0 }];
  private readonly index = new Map<string, number>([['0|0|0|0|||', 0]]);
  private readonly currencyFormats = new Map<string, number>();

  money(currency: string | null | undefined) {
    if (!currency || !/^[A-Z]{3}$/.test(currency)) return NUMFMT.decimal;
    let id = this.currencyFormats.get(currency);
    if (id === undefined) {
      id = FIRST_CURRENCY_FORMAT + this.currencyFormats.size;
      this.currencyFormats.set(currency, id);
    }
    return id;
  }

  get(id: number) {
    return this.xfs[id] ?? this.xfs[0]!;
  }

  xf(key: XfKey) {
    const id = `${key.font}|${key.fill}|${key.border}|${key.numFmt}|${key.wrap ? 1 : ''}|${key.quote ? 1 : ''}|${key.align ?? ''}`;
    let value = this.index.get(id);
    if (value === undefined) {
      value = this.xfs.length;
      this.xfs.push(key);
      this.index.set(id, value);
    }
    return value;
  }

  xml() {
    const formats = [
      `<numFmt numFmtId="${NUMFMT.date}" formatCode="dd/mm/yyyy"/>`,
      `<numFmt numFmtId="${NUMFMT.datetime}" formatCode="dd/mm/yyyy hh:mm"/>`,
      `<numFmt numFmtId="${NUMFMT.decimal}" formatCode="#,##0.00"/>`,
      `<numFmt numFmtId="${NUMFMT.percent}" formatCode="${escapeXml('#,##0.00##" %"')}"/>`,
      ...[...this.currencyFormats].map(
        ([code, id]) =>
          `<numFmt numFmtId="${id}" formatCode="${escapeXml(`"${code} "#,##0.00;"${code} "\\-#,##0.00`)}"/>`,
      ),
    ];
    const xfs = this.xfs.map((xf) => {
      const alignment =
        xf.wrap || xf.align
          ? `<alignment${xf.align ? ` horizontal="${xf.align}"` : ''} vertical="${xf.wrap ? 'top' : 'center'}"${xf.wrap ? ' wrapText="1"' : ''}/>`
          : '';
      return `<xf numFmtId="${xf.numFmt}" fontId="${xf.font}" fillId="${xf.fill}" borderId="${xf.border}" xfId="0"${xf.numFmt ? ' applyNumberFormat="1"' : ''}${xf.font ? ' applyFont="1"' : ''}${xf.fill ? ' applyFill="1"' : ''}${xf.border ? ' applyBorder="1"' : ''}${alignment ? ' applyAlignment="1"' : ''}${xf.quote ? ' quotePrefix="1"' : ''}>${alignment}</xf>`;
    });
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="${formats.length}">${formats.join('')}</numFmts><fonts count="${FONTS.length}">${FONTS.join('')}</fonts><fills count="${FILLS.length}">${FILLS.join('')}</fills><borders count="${BORDERS.length}">${BORDERS.join('')}</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  }
}

// ---- sheets -------------------------------------------------------------------------------------
type SheetRecord = {
  name: string;
  entry: PreparedEntry;
  filter: string | null;
  printTitles: string | null;
  order: number;
};

export type SheetOptions = {
  /** Large title in the first row. */
  title?: string;
  /** Lines under the title (condominium, period, generation time). */
  subtitle?: string[];
  /** Position in the workbook's tab order (lower first); defaults to insertion order. */
  order?: number;
  landscape?: boolean;
};

const valueText = (value: XlsxValue) =>
  value === null || value === undefined
    ? ''
    : typeof value === 'boolean'
      ? value
        ? 'Sí'
        : 'No'
      : String(value);

/** Writes one worksheet; rows are buffered only until column widths are known. */
export class XlsxSheetWriter {
  private readonly deflater = new Deflater();
  private readonly widths: number[];
  private buffered: Array<{
    values: XlsxValue[];
    style?: XlsxRowStyle;
    options?: XlsxCellOptions[];
  }> = [];
  private started = false;
  private rowNumber: number;
  private readonly headerRow: number;
  private lastDataRow: number;
  private dataRows = 0;

  constructor(
    private readonly styles: StyleRegistry,
    readonly name: string,
    private readonly columns: XlsxColumn[],
    private readonly options: SheetOptions,
    private readonly onClose: (record: Omit<SheetRecord, 'order'>) => void,
  ) {
    const preamble = (options.title ? 1 : 0) + (options.subtitle?.length ?? 0);
    this.headerRow = preamble ? preamble + 2 : 1;
    this.rowNumber = this.headerRow;
    this.lastDataRow = this.headerRow;
    this.widths = columns.map((column) => Math.min(column.header.length + 2, 40));
  }

  private measure(values: XlsxValue[], options?: XlsxCellOptions[]) {
    values.forEach((value, index) => {
      const column = this.columns[index];
      if (!column) return;
      let text = valueText(value);
      if (column.kind === 'money') {
        const currency = options?.[index]?.currency ?? column.currency;
        text = `${currency ? `${currency} ` : ''}${formatDecimalEs(value)}`;
      } else if (column.kind === 'percent') text = `${formatDecimalEs(value)} %`;
      else if (column.kind === 'date') text = '00/00/0000';
      else if (column.kind === 'datetime') text = '00/00/0000 00:00';
      const longest = text.split('\n').reduce((max, line) => Math.max(max, line.length), 0);
      this.widths[index] = Math.max(this.widths[index] ?? 0, longest + 2);
    });
  }

  /** Adds a data row (style 'total' or 'emphasis' for summary rows). */
  async addRow(values: XlsxValue[], style?: XlsxRowStyle, options?: XlsxCellOptions[]) {
    if (!this.started) {
      this.measure(values, options);
      this.buffered.push({ values, ...(style ? { style } : {}), ...(options ? { options } : {}) });
      if (this.buffered.length >= SAMPLE_ROWS) await this.start();
      return;
    }
    await this.writeRow(values, style, options);
  }

  private async start() {
    this.started = true;
    const cols = this.widths
      .map(
        (width, index) =>
          `<col min="${index + 1}" max="${index + 1}" width="${Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, width)).toFixed(1)}" customWidth="1"/>`,
      )
      .join('');
    const frozen = `<pane ySplit="${this.headerRow}" topLeftCell="A${this.headerRow + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${this.headerRow + 1}" sqref="A${this.headerRow + 1}"/>`;
    await this.deflater.write(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView workbookViewId="0" zoomScale="100">${frozen}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${cols}</cols><sheetData>`,
    );
    let row = 1;
    const titleStyle = this.styles.xf({ font: FONT.title, fill: 0, border: 0, numFmt: 0 });
    const noteStyle = this.styles.xf({ font: FONT.note, fill: 0, border: 0, numFmt: 0 });
    if (this.options.title) {
      await this.deflater.write(
        `<row r="${row}" ht="22" customHeight="1">${this.textCell(`A${row}`, this.options.title, titleStyle)}</row>`,
      );
      row += 1;
    }
    for (const line of this.options.subtitle ?? []) {
      await this.deflater.write(
        `<row r="${row}">${this.textCell(`A${row}`, line, noteStyle)}</row>`,
      );
      row += 1;
    }
    const headerStyle = this.styles.xf({
      font: FONT.header,
      fill: FILL.header,
      border: BORDER.header,
      numFmt: 0,
      wrap: true,
      align: 'center',
    });
    await this.deflater.write(
      `<row r="${this.headerRow}" ht="30" customHeight="1">${this.columns
        .map((column, index) =>
          this.textCell(`${columnName(index)}${this.headerRow}`, column.header, headerStyle),
        )
        .join('')}</row>`,
    );
    const pending = this.buffered;
    this.buffered = [];
    for (const item of pending) await this.writeRow(item.values, item.style, item.options);
  }

  private textCell(reference: string, value: string, style: number, quote = false) {
    let text = value.replace(XML_INVALID, '');
    if (text.length > MAX_CELL_TEXT) text = `${text.slice(0, MAX_CELL_TEXT)}…`;
    const needsQuote = quote || /^[=+\-@]/.test(text);
    const styleId = needsQuote ? this.withQuote(style) : style;
    return `<c r="${reference}"${styleId ? ` s="${styleId}"` : ''} t="inlineStr"><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`;
  }

  private readonly quoted = new Map<number, number>();
  private withQuote(style: number) {
    // quotePrefix keeps a value that starts like a formula as text, even after it is edited.
    let id = this.quoted.get(style);
    if (id === undefined) {
      id = this.styles.xf({ ...this.styles.get(style), quote: true });
      this.quoted.set(style, id);
    }
    return id;
  }

  private cellStyle(numFmt: number, rowStyle?: XlsxRowStyle) {
    const bold = rowStyle === 'total' || rowStyle === 'emphasis' || rowStyle === 'label';
    return this.styles.xf({
      font: bold ? FONT.bold : FONT.regular,
      fill: rowStyle === 'total' ? FILL.total : rowStyle === 'label' ? FILL.label : FILL.none,
      border: rowStyle === 'total' ? BORDER.total : BORDER.none,
      numFmt,
    });
  }

  private async writeRow(values: XlsxValue[], style?: XlsxRowStyle, options?: XlsxCellOptions[]) {
    this.rowNumber += 1;
    const r = this.rowNumber;
    if (style !== 'total') {
      this.lastDataRow = r;
      this.dataRows += 1;
    }
    const cells: string[] = [];
    values.forEach((value, index) => {
      if (value === null || value === undefined || value === '') {
        if (style === 'total' || style === 'label')
          cells.push(
            `<c r="${columnName(index)}${r}" s="${this.cellStyle(NUMFMT.general, style)}"/>`,
          );
        return;
      }
      const column = this.columns[index] ?? { header: '', kind: 'text' as const };
      const ref = `${columnName(index)}${r}`;
      const kind = column.kind ?? 'text';
      if (kind === 'money' || kind === 'number' || kind === 'integer' || kind === 'percent') {
        const decimal = parseDecimal(value);
        if (decimal) {
          const numFmt =
            kind === 'money'
              ? this.styles.money(options?.[index]?.currency ?? column.currency)
              : kind === 'integer'
                ? NUMFMT.integer
                : kind === 'percent'
                  ? NUMFMT.percent
                  : NUMFMT.general;
          // The decimal text from the database goes straight into the file, never via a float.
          cells.push(
            `<c r="${ref}" s="${this.cellStyle(numFmt, style)}"><v>${decimalText(decimal, 0)}</v></c>`,
          );
          return;
        }
      }
      if ((kind === 'date' || kind === 'datetime') && typeof value === 'string') {
        const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
        const serial =
          kind === 'date' || dateOnly
            ? /^\d{4}-\d{2}-\d{2}/.test(value)
              ? dateSerial(value)
              : null
            : dateTimeSerial(value);
        if (serial !== null) {
          const numFmt = kind === 'date' || dateOnly ? NUMFMT.date : NUMFMT.datetime;
          cells.push(`<c r="${ref}" s="${this.cellStyle(numFmt, style)}"><v>${serial}</v></c>`);
          return;
        }
      }
      cells.push(this.textCell(ref, valueText(value), this.cellStyle(0, style)));
    });
    await this.deflater.write(`<row r="${r}">${cells.join('')}</row>`);
  }

  get rowCount() {
    return this.dataRows + this.buffered.length;
  }

  async close() {
    if (!this.started) await this.start();
    const lastColumn = columnName(Math.max(0, this.columns.length - 1));
    const filter =
      this.dataRows > 0 && this.columns.length
        ? `A${this.headerRow}:${lastColumn}${this.lastDataRow}`
        : null;
    await this.deflater.write(
      `</sheetData>${filter ? `<autoFilter ref="${filter}"/>` : ''}<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="${this.options.landscape ? 'landscape' : 'portrait'}" fitToWidth="1" fitToHeight="0"/><headerFooter><oddFooter>&amp;L${escapeXml(this.name)}&amp;RPágina &amp;P de &amp;N</oddFooter></headerFooter></worksheet>`,
    );
    this.onClose({
      name: this.name,
      entry: await this.deflater.close(),
      filter: filter ? `$A$${this.headerRow}:$${lastColumn}$${this.lastDataRow}` : null,
      printTitles: `$${this.headerRow}:$${this.headerRow}`,
    });
  }
}

export type WorkbookProperties = { title: string; subject?: string; created: Date };

export class XlsxWorkbook {
  private readonly styles = new StyleRegistry();
  private readonly sheets: SheetRecord[] = [];
  private readonly usedNames = new Set<string>();
  private opened = 0;

  constructor(private readonly properties: WorkbookProperties) {}

  /** Opens a sheet; call addRow for each row and close() when done. */
  sheet(label: string, columns: XlsxColumn[], options: SheetOptions = {}) {
    const name = sheetNameFor(label, this.usedNames);
    const order = options.order ?? this.opened;
    this.opened += 1;
    return new XlsxSheetWriter(this.styles, name, columns, options, (record) =>
      this.sheets.push({ ...record, order }),
    );
  }

  get sheetCount() {
    return this.sheets.length;
  }

  async finish(): Promise<Uint8Array> {
    if (!this.sheets.length) throw new Error('xlsx_without_sheets');
    const sheets = [...this.sheets].sort((a, b) => a.order - b.order);
    const created = this.properties.created.toISOString().replace(/\.\d{3}Z$/, 'Z');
    const definedNames = sheets
      .flatMap((sheet, index) => {
        const quoted = `'${sheet.name.replace(/'/g, "''")}'`;
        return [
          sheet.filter
            ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${index}" hidden="1">${escapeXml(`${quoted}!${sheet.filter}`)}</definedName>`
            : '',
          sheet.printTitles
            ? `<definedName name="_xlnm.Print_Titles" localSheetId="${index}">${escapeXml(`${quoted}!${sheet.printTitles}`)}</definedName>`
            : '',
        ];
      })
      .join('');
    const parts: Array<[string, string | PreparedEntry]> = [
      [
        '[Content_Types].xml',
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>${sheets.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
      ],
      [
        '_rels/.rels',
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`,
      ],
      [
        'docProps/core.xml',
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${escapeXml(this.properties.title)}</dc:title>${this.properties.subject ? `<dc:subject>${escapeXml(this.properties.subject)}</dc:subject>` : ''}<dc:creator>Habitta</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${created}</dcterms:created></cp:coreProperties>`,
      ],
      [
        'docProps/app.xml',
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Habitta</Application></Properties>`,
      ],
      [
        'xl/workbook.xml',
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><workbookPr date1904="0"/><bookViews><workbookView activeTab="0"/></bookViews><sheets>${sheets.map((sheet, index) => `<sheet name="${escapeXml(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join('')}</sheets>${definedNames ? `<definedNames>${definedNames}</definedNames>` : ''}</workbook>`,
      ],
      [
        'xl/_rels/workbook.xml.rels',
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
      ],
      ['xl/styles.xml', this.styles.xml()],
      ...sheets.map(
        (sheet, index) =>
          [`xl/worksheets/sheet${index + 1}.xml`, sheet.entry] as [string, PreparedEntry],
      ),
    ];
    const chunks: Uint8Array[] = [];
    const zip = new ZipStreamWriter(async (chunk) => {
      chunks.push(chunk);
    }, this.properties.created);
    for (const [path, contents] of parts)
      await zip.addPrepared(
        path,
        typeof contents === 'string' ? await deflateEntry(contents) : contents,
      );
    await zip.finish();
    return concatChunks(chunks);
  }
}
