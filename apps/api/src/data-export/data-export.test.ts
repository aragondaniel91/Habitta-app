import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { csvLine, neutralizeFormula, uniqueSheetName } from './format';
import { buildExportPackage, runDataExports, type ClaimedJob } from './worker';
import { Sha256, ZipStreamWriter, crc32, safeZipComponent } from './zip-stream';
import type { NotificationBindings } from '../notifications/types';

// Minimal reader for the archives ZipStreamWriter produces: walks the central directory, checks
// every local header against it and every CRC against the stored bytes.
function readZip(bytes: Uint8Array) {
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
    const crc = view.getUint32(cursor + 16, true);
    const length = view.getUint32(cursor + 20, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const local = view.getUint32(cursor + 42, true);
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength));
    expect(view.getUint32(local, true)).toBe(0x04034b50);
    const localName = view.getUint16(local + 26, true);
    const data = bytes.subarray(local + 30 + localName, local + 30 + localName + length);
    expect(crc32(data)).toBe(crc);
    entries.set(name, data);
    cursor += 46 + nameLength;
  }
  return entries;
}

const text = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes);
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

const job = (overrides: Partial<ClaimedJob> = {}): ClaimedJob => ({
  id: '11111111-1111-4111-8111-111111111111',
  lease_id: '22222222-2222-4222-8222-222222222222',
  attempt: 1,
  condominium_id: '33333333-3333-4333-8333-333333333333',
  condominium_name: 'Residencias Ávila',
  scope: 'custom',
  modules: ['pagos'],
  formats: ['xlsx', 'csv'],
  include_files: true,
  period_from: null,
  period_to: null,
  origin: 'manual',
  created_at: '2026-12-12T00:00:00Z',
  datasets: [
    {
      dataset: 'pagos',
      module: 'pagos',
      label_es: 'Pagos',
      description_es: 'Pagos registrados.',
      has_files: false,
      period_filtered: true,
    },
    {
      dataset: 'comprobantes_pago',
      module: 'pagos',
      label_es: 'Comprobantes de pago',
      description_es: 'Comprobantes.',
      has_files: true,
      period_filtered: true,
    },
  ],
  ...overrides,
});

const proof = new TextEncoder().encode('%PDF-1.4 comprobante sintético');
const pages: Record<string, unknown[]> = {
  pagos: [
    {
      k: 'a0000000-0000-4000-8000-000000000001',
      d: {
        id: 'a0000000-0000-4000-8000-000000000001',
        original_amount: '12345678901234.56',
        original_currency_code: 'USD',
        payer_name: '=HYPERLINK("http://evil.invalid","pagar")',
        payment_date: '2026-11-30',
        reference: '-12',
      },
      f: null,
    },
    {
      k: 'a0000000-0000-4000-8000-000000000002',
      d: {
        id: 'a0000000-0000-4000-8000-000000000002',
        original_amount: '-0.10',
        original_currency_code: 'VES',
        payer_name: 'Ana Pérez',
        payment_date: '2026-12-01',
        reference: '@SUM(A1)',
      },
      f: null,
    },
  ],
  comprobantes_pago: [
    {
      k: 'b0000000-0000-4000-8000-000000000001',
      d: { id: 'b0000000-0000-4000-8000-000000000001', original_filename: '../../etc/passwd' },
      f: { key: 'proofs/ok', name: '../../etc/passwd', sha256: sha(proof) },
    },
    {
      k: 'b0000000-0000-4000-8000-000000000002',
      d: { id: 'b0000000-0000-4000-8000-000000000002', original_filename: 'C:\\Windows\\x.pdf' },
      f: { key: 'proofs/missing', name: 'C:\\Windows\\x.pdf', sha256: null },
    },
  ],
};
const columns: Record<string, unknown> = {
  pagos: {
    count: 2,
    columns: [
      { name: 'id', type: 'uuid' },
      { name: 'original_amount', type: 'numeric(14,2)' },
      { name: 'original_currency_code', type: 'text' },
      { name: 'payer_name', type: 'text' },
      { name: 'payment_date', type: 'date' },
      { name: 'reference', type: 'text' },
    ],
  },
  comprobantes_pago: {
    count: 2,
    columns: [
      { name: 'id', type: 'uuid' },
      { name: 'original_filename', type: 'text' },
    ],
  },
};

function stubDatabase() {
  const calls: Array<{ name: string; body: Record<string, unknown> }> = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const name = String(url).split('/rpc/')[1]!;
      const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
      calls.push({ name, body });
      let result: unknown = null;
      if (name === 'service_data_export_dataset_v1') result = columns[String(body.p_dataset)];
      if (name === 'service_data_export_page_v1')
        result = body.p_after ? [] : pages[String(body.p_dataset)];
      return new Response(JSON.stringify(result), { status: 200 });
    }),
  );
  return calls;
}

const env = (objects: Record<string, Uint8Array>) =>
  ({
    SUPABASE_URL: 'http://db.invalid',
    SUPABASE_SERVICE_ROLE_KEY: 'service-key',
    PAYMENT_PROOFS: {
      get: async (key: string) =>
        objects[key]
          ? { arrayBuffer: async () => objects[key]!.slice().buffer, size: objects[key]!.length }
          : null,
    },
  }) as unknown as NotificationBindings;

async function build(overrides: Partial<ClaimedJob> = {}) {
  const chunks: Uint8Array[] = [];
  const zip = new ZipStreamWriter(
    async (chunk) => void chunks.push(chunk),
    new Date('2026-12-12T10:00:00Z'),
  );
  const result = await buildExportPackage(
    env({ 'proofs/ok': proof }),
    job(overrides),
    zip,
    new Date('2026-12-12T10:00:00Z'),
  );
  const bytes = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return { result, entries: readZip(bytes) };
}

afterEach(() => vi.unstubAllGlobals());

describe('condominium data export package', () => {
  it('produces a valid ZIP with data, originals, manifest, guide and checksums', async () => {
    stubDatabase();
    const { result, entries } = await build();
    expect([...entries.keys()].sort()).toEqual(
      [
        'LEEME.txt',
        'SHA256SUMS.txt',
        'Residencias-Avila-datos.xlsx',
        'archivos/comprobantes_pago/b0000000-0000-4000-8000-000000000001/_.._etc_passwd',
        'datos/comprobantes_pago.csv',
        'datos/pagos.csv',
        'manifest.json',
      ].sort(),
    );
    expect(result.fileName).toBe('Residencias-Avila-datos-20261212.zip');
    expect(result.summary).toMatchObject({
      records: 4,
      files: { listed: 2, included: 1, missing: 1 },
    });
  });

  it('keeps every amount as its exact decimal text', async () => {
    stubDatabase();
    const { entries } = await build();
    const csv = text(entries.get('datos/pagos.csv'));
    expect(csv).toContain('"12345678901234.56"');
    expect(csv).toContain('"-0.10"');
    // A JS number would have printed 12345678901234.56 as 12345678901234.56 only by luck and
    // -0.10 as -0.1; the export never goes through a float.
    expect(csv).not.toContain('"-0.1"');
  });

  it('neutralizes spreadsheet formulas in text but never in amounts', async () => {
    stubDatabase();
    const { entries } = await build();
    const csv = text(entries.get('datos/pagos.csv'));
    expect(csv).toContain(`"'=HYPERLINK(""http://evil.invalid"",""pagar"")"`);
    expect(csv).toContain(`"'@SUM(A1)"`);
    expect(csv).toContain(`"'-12"`); // a reference is text, even when it looks numeric
    expect(csv).toContain('"-0.10"'); // an amount is a number, even when negative
    const sheet = text(entries.get('Residencias-Avila-datos.xlsx'));
    expect(sheet).not.toMatch(/<f>/);
  });

  it('never lets a stored file name escape its folder', async () => {
    stubDatabase();
    const { entries } = await build();
    for (const name of entries.keys()) {
      expect(name.startsWith('/')).toBe(false);
      expect(name.split('/')).not.toContain('..');
      expect(name).not.toContain('\\');
      expect(name).not.toMatch(/^[A-Za-z]:/);
    }
    expect(safeZipComponent('..')).toBe('archivo');
    expect(safeZipComponent('../../x')).toBe('_.._x');
    expect(() => new ZipStreamWriter(async () => undefined).add('../x', 'y')).rejects.toThrow(
      'unsafe_zip_path',
    );
  });

  it('verifies originals against the recorded checksum and reports what is missing', async () => {
    stubDatabase();
    const { entries } = await build();
    const manifest = JSON.parse(text(entries.get('manifest.json')));
    expect(manifest.format_version).toBe('habitta-export/1');
    expect(manifest.files).toMatchObject({ listed: 2, included: 1, missing: 1, mismatched: 0 });
    expect(manifest.files.entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ status: 'verified', sha256: sha(proof) }),
        expect.objectContaining({ status: 'missing', path: null }),
      ]),
    );
    expect(manifest.datasets[0]).toMatchObject({
      dataset: 'pagos',
      records: 2,
      expected_records: 2,
      consistent: true,
    });
    expect(manifest.datasets[0].columns).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'id', label: 'ID' })]),
    );
    expect(manifest.condominium.id).toBe('33333333-3333-4333-8333-333333333333');
  });

  it('lists a checksum for every other file that verifies against the bytes', async () => {
    stubDatabase();
    const { entries } = await build();
    const lines = text(entries.get('SHA256SUMS.txt')).trim().split('\n');
    expect(lines).toHaveLength(entries.size - 1);
    for (const line of lines) {
      const [digest, path] = line.split('  ');
      expect(sha(entries.get(path!)!)).toBe(digest);
    }
  });

  it('asks the database only for the job it holds, never for a condominium', async () => {
    const calls = stubDatabase();
    await build();
    for (const call of calls) {
      expect(call.body).toMatchObject({
        p_job: '11111111-1111-4111-8111-111111111111',
        p_lease: '22222222-2222-4222-8222-222222222222',
      });
      expect(call.body).not.toHaveProperty('p_condominium');
    }
  });

  it('honours the chosen formats and leaves originals out when not requested', async () => {
    stubDatabase();
    const { entries } = await build({ formats: ['csv'], include_files: false });
    expect([...entries.keys()].some((name) => name.endsWith('.xlsx'))).toBe(false);
    expect([...entries.keys()].some((name) => name.startsWith('archivos/'))).toBe(false);
    expect(entries.has('datos/pagos.csv')).toBe(true);
  });

  it('flags a dataset whose rows changed while the export ran', async () => {
    stubDatabase();
    (columns.pagos as { count: number }).count = 3;
    try {
      const { result } = await build();
      expect(result.summary.warnings).toContain('changed_during_export:pagos');
    } finally {
      (columns.pagos as { count: number }).count = 2;
    }
  });
});

describe('export processing in the scheduled handler', () => {
  it('fails a job it cannot finish, aborts the partial upload and asks for a retry', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const name = String(url).split('/rpc/')[1]!;
        calls.push(name);
        if (name === 'service_claim_data_export_job_v1')
          return new Response(JSON.stringify({ job: job(), cleanup: [] }));
        if (name === 'service_data_export_dataset_v1') return new Response('boom', { status: 500 });
        return new Response('null');
      }),
    );
    const aborted: string[] = [];
    const bucket = {
      createMultipartUpload: async (key: string) => ({
        uploadId: 'upload-1',
        uploadPart: async () => ({ partNumber: 1, etag: 'x' }),
        complete: async () => undefined,
        abort: async () => void aborted.push(key),
      }),
      list: async () => ({ objects: [] }),
    };
    await runDataExports({ ...env({}), PAYMENT_PROOFS: bucket } as unknown as NotificationBindings);
    expect(aborted).toHaveLength(1);
    expect(calls).toContain('service_fail_data_export_job_v1');
    expect(calls).not.toContain('service_complete_data_export_job_v1');
  });
});

describe('format helpers', () => {
  it('neutralizes every formula prefix', () => {
    for (const value of ['=1+1', '+1', '-1', '@x', '\t=1', '\r=1'])
      expect(neutralizeFormula(value).startsWith("'")).toBe(true);
    expect(neutralizeFormula('Apto 1-B')).toBe('Apto 1-B');
  });

  it('keeps numeric columns numeric and protects anything else in them', () => {
    const cols = [{ name: 'amount', type: 'numeric' }];
    expect(csvLine(cols, { amount: '-5.25' })).toBe('"-5.25"\r\n');
    expect(csvLine(cols, { amount: '=cmd' })).toBe(`"'=cmd"\r\n`);
  });

  it('keeps sheet names valid and unique', () => {
    const used = new Set<string>();
    expect(uniqueSheetName('Libro de cuentas por cobrar y más cosas largas', used)).toHaveLength(
      31,
    );
    expect(uniqueSheetName('Pagos', used)).toBe('Pagos');
    expect(uniqueSheetName('Pagos', used)).toBe('Pagos 2');
    expect(uniqueSheetName('a/b:c', used)).toBe('a b c');
  });

  it('computes SHA-256 incrementally exactly like a one-shot digest', () => {
    const data = new Uint8Array(200_003).map((_, index) => (index * 31) % 251);
    const incremental = new Sha256();
    for (let offset = 0; offset < data.length; offset += 7_919)
      incremental.update(data.subarray(offset, offset + 7_919));
    expect(incremental.digestHex()).toBe(sha(data));
    expect(new Sha256().digestHex()).toBe(sha(new Uint8Array()));
  });
});
