// PDF documents for Habitta, generated from structured data inside the Worker. No browser, no
// screenshots and no dependency: real text in the standard Helvetica fonts (selectable, searchable
// and tiny), drawn page by page with measured widths so amounts line up and long text wraps.
import { HELVETICA_BOLD_WIDTHS, HELVETICA_WIDTHS } from './font-metrics';
import { zlibDeflate, concatChunks } from './deflate';

export type PdfFont = 'regular' | 'bold';
export type Rgb = readonly [number, number, number];

const encoder = new TextEncoder();

// ---- text encoding ------------------------------------------------------------------------------
// WinAnsiEncoding bytes 0x80-0x9F carry these Unicode characters; 0xA0-0xFF match Latin-1.
const WIN_ANSI_HIGH: Record<number, number> = {
  0x20ac: 0x80,
  0x201a: 0x82,
  0x0192: 0x83,
  0x201e: 0x84,
  0x2026: 0x85,
  0x2020: 0x86,
  0x2021: 0x87,
  0x02c6: 0x88,
  0x2030: 0x89,
  0x0160: 0x8a,
  0x2039: 0x8b,
  0x0152: 0x8c,
  0x017d: 0x8e,
  0x2018: 0x91,
  0x2019: 0x92,
  0x201c: 0x93,
  0x201d: 0x94,
  0x2022: 0x95,
  0x2013: 0x96,
  0x2014: 0x97,
  0x02dc: 0x98,
  0x2122: 0x99,
  0x0161: 0x9a,
  0x203a: 0x9b,
  0x0153: 0x9c,
  0x017e: 0x9e,
  0x0178: 0x9f,
};

const winAnsiByte = (codePoint: number): number | null => {
  if (codePoint >= 0x20 && codePoint <= 0x7e) return codePoint;
  if (codePoint >= 0xa0 && codePoint <= 0xff) return codePoint;
  return WIN_ANSI_HIGH[codePoint] ?? null;
};

/**
 * Bytes of a string in WinAnsi. Characters outside it fall back to their base letter (ő -> o) or
 * a question mark; control characters become spaces. Spanish text is fully covered.
 */
export function toWinAnsi(text: string): number[] {
  const bytes: number[] = [];
  for (const character of text) {
    const code = character.codePointAt(0)!;
    if (code < 0x20 || code === 0x7f) {
      bytes.push(0x20);
      continue;
    }
    if (code === 0x2212) {
      bytes.push(0x2d); // minus sign
      continue;
    }
    const direct = winAnsiByte(code);
    if (direct !== null) {
      bytes.push(direct);
      continue;
    }
    const base = character.normalize('NFKD').replace(/[̀-ͯ]/g, '');
    const folded = [...base].map((c) => winAnsiByte(c.codePointAt(0)!));
    if (base && folded.every((b) => b !== null)) bytes.push(...(folded as number[]));
    else bytes.push(0x3f);
  }
  return bytes;
}

const widthsFor = (font: PdfFont) => (font === 'bold' ? HELVETICA_BOLD_WIDTHS : HELVETICA_WIDTHS);

export const textWidth = (text: string, font: PdfFont, size: number) => {
  const widths = widthsFor(font);
  let units = 0;
  for (const byte of toWinAnsi(text)) units += widths[byte] ?? 556;
  return (units * size) / 1000;
};

const pdfString = (text: string) => {
  let out = '(';
  for (const byte of toWinAnsi(text)) {
    if (byte === 0x28 || byte === 0x29 || byte === 0x5c) out += `\\${String.fromCharCode(byte)}`;
    else if (byte < 0x20 || byte > 0x7e) out += `\\${byte.toString(8).padStart(3, '0')}`;
    else out += String.fromCharCode(byte);
  }
  return `${out})`;
};

const num = (value: number) => (Math.round(value * 100) / 100).toString();
const color = (rgb: Rgb) => rgb.map((c) => num(c / 255)).join(' ');

/** Splits text into lines that fit `width`; words longer than a line are broken. */
export function wrapText(text: string, font: PdfFont, size: number, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (textWidth(candidate, font, size) <= width) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      line = '';
      let rest = word;
      while (textWidth(rest, font, size) > width && rest.length > 1) {
        let cut = rest.length - 1;
        while (cut > 1 && textWidth(rest.slice(0, cut), font, size) > width) cut -= 1;
        lines.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      }
      line = rest;
    }
    lines.push(line);
  }
  return lines.length ? lines : [''];
}

// ---- pages --------------------------------------------------------------------------------------
export class PdfPage {
  readonly ops: string[] = [];
  constructor(
    readonly width: number,
    readonly height: number,
  ) {}

  /** Draws text with its baseline at y (points from the bottom of the page). */
  text(
    x: number,
    y: number,
    value: string,
    options: {
      font?: PdfFont;
      size?: number;
      color?: Rgb;
      align?: 'left' | 'right' | 'center';
      width?: number;
    } = {},
  ) {
    if (!value) return;
    const font = options.font ?? 'regular';
    const size = options.size ?? 9;
    let left = x;
    if (options.align && options.align !== 'left' && options.width !== undefined) {
      const measured = textWidth(value, font, size);
      left =
        options.align === 'right'
          ? x + options.width - measured
          : x + (options.width - measured) / 2;
    }
    this.ops.push(
      `BT /${font === 'bold' ? 'F2' : 'F1'} ${num(size)} Tf ${color(options.color ?? [31, 41, 51])} rg ${num(left)} ${num(y)} Td ${pdfString(value)} Tj ET`,
    );
  }

  rect(x: number, y: number, width: number, height: number, fill: Rgb) {
    this.ops.push(`${color(fill)} rg ${num(x)} ${num(y)} ${num(width)} ${num(height)} re f`);
  }

  line(x1: number, y1: number, x2: number, y2: number, stroke: Rgb, width = 0.5) {
    this.ops.push(
      `${color(stroke)} RG ${num(width)} w ${num(x1)} ${num(y1)} m ${num(x2)} ${num(y2)} l S`,
    );
  }
}

export type PdfInfo = { title: string; author: string; subject?: string; created: Date };

const pdfDate = (date: Date) => {
  const iso = date.toISOString();
  return `D:${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}Z`;
};

/** Serializes pages into a PDF 1.4 file with compressed content streams and an exact xref. */
export async function serializePdf(pages: PdfPage[], info: PdfInfo): Promise<Uint8Array> {
  const objects: Array<Uint8Array | string> = [];
  const reserve = () => objects.push('') - 1;
  const catalog = reserve();
  const pagesNode = reserve();
  const fontRegular = reserve();
  const fontBold = reserve();
  const infoNode = reserve();
  objects[fontRegular] =
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objects[fontBold] =
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
  const pageIds: number[] = [];
  for (const page of pages) {
    const content = await zlibDeflate(encoder.encode(page.ops.join('\n')));
    const contentId = objects.length;
    objects.push(
      concatChunks([
        encoder.encode(`<< /Length ${content.length} /Filter /FlateDecode >>\nstream\n`),
        content,
        encoder.encode('\nendstream'),
      ]),
    );
    const pageId = objects.length;
    objects.push(
      `<< /Type /Page /Parent ${pagesNode + 1} 0 R /MediaBox [0 0 ${num(page.width)} ${num(page.height)}] /Resources << /Font << /F1 ${fontRegular + 1} 0 R /F2 ${fontBold + 1} 0 R >> >> /Contents ${contentId + 1} 0 R >>`,
    );
    pageIds.push(pageId);
  }
  objects[pagesNode] =
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id + 1} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;
  objects[catalog] =
    `<< /Type /Catalog /Pages ${pagesNode + 1} 0 R /Lang (es-VE) /ViewerPreferences << /DisplayDocTitle true >> >>`;
  objects[infoNode] =
    `<< /Title ${pdfString(info.title)} /Author ${pdfString(info.author)}${info.subject ? ` /Subject ${pdfString(info.subject)}` : ''} /Creator (Habitta) /Producer (Habitta) /CreationDate (${pdfDate(info.created)}) >>`;

  // Header plus a comment of high bytes, which marks the file as binary for transfer tools.
  const header = Uint8Array.from([...encoder.encode('%PDF-1.4\n%'), 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]);
  const chunks: Uint8Array[] = [header];
  let offset = header.length;
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(offset);
    const head = encoder.encode(`${index + 1} 0 obj\n`);
    const data = typeof body === 'string' ? encoder.encode(body) : body;
    const tail = encoder.encode('\nendobj\n');
    chunks.push(head, data, tail);
    offset += head.length + data.length + tail.length;
  });
  const xref = [
    'xref',
    `0 ${objects.length + 1}`,
    '0000000000 65535 f ',
    ...offsets.map((value) => `${value.toString().padStart(10, '0')} 00000 n `),
    'trailer',
    `<< /Size ${objects.length + 1} /Root ${catalog + 1} 0 R /Info ${infoNode + 1} 0 R >>`,
    'startxref',
    String(offset),
    '%%EOF',
    '',
  ].join('\n');
  chunks.push(encoder.encode(xref));
  return concatChunks(chunks);
}
