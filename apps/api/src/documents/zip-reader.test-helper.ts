// Test-only ZIP reader: walks the central directory, checks each local header against it, inflates
// deflated entries and verifies every CRC against the uncompressed bytes.
import { inflateRawSync } from 'node:zlib';
import { expect } from 'vitest';
import { crc32 } from '../data-export/zip-stream';

export function readZip(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  expect(view.getUint32(end, true)).toBe(0x06054b50);
  const count = view.getUint16(end + 10, true);
  const size = view.getUint32(end + 12, true);
  let cursor = view.getUint32(end + 16, true);
  expect(cursor + size).toBe(end);
  const entries = new Map<string, Uint8Array>();
  const decoder = new TextDecoder();
  for (let index = 0; index < count; index += 1) {
    expect(view.getUint32(cursor, true)).toBe(0x02014b50);
    const method = view.getUint16(cursor + 10, true);
    const crc = view.getUint32(cursor + 16, true);
    const compressed = view.getUint32(cursor + 20, true);
    const length = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const local = view.getUint32(cursor + 42, true);
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength));
    expect(view.getUint32(local, true)).toBe(0x04034b50);
    expect(view.getUint16(local + 8, true)).toBe(method);
    const localName = view.getUint16(local + 26, true);
    const raw = bytes.subarray(local + 30 + localName, local + 30 + localName + compressed);
    expect([0, 8]).toContain(method);
    const data = method === 8 ? new Uint8Array(inflateRawSync(raw)) : raw;
    expect(data.length).toBe(length);
    expect(crc32(data)).toBe(crc);
    entries.set(name, data);
    cursor += 46 + nameLength;
  }
  return entries;
}

export const utf8 = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes);

/** Every worksheet XML of an XLSX, keyed by sheet name. */
export function readXlsxSheets(bytes: Uint8Array) {
  const parts = readZip(bytes);
  const workbook = utf8(parts.get('xl/workbook.xml'));
  const names = [...workbook.matchAll(/<sheet name="([^"]+)" sheetId="(\d+)"/g)].map((m) => m[1]!);
  const sheets = new Map<string, string>();
  names.forEach((name, index) =>
    sheets.set(name, utf8(parts.get(`xl/worksheets/sheet${index + 1}.xml`))),
  );
  return { parts, sheets, styles: utf8(parts.get('xl/styles.xml')), workbook };
}
