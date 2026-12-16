import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { csvLine, neutralizeFormula, uniqueSheetName } from './format';
import { buildExportPackage, runDataExports, type ClaimedJob } from './worker';
import { Sha256, ZipStreamWriter, safeZipComponent } from './zip-stream';
import { readXlsxSheets, readZip } from '../documents/zip-reader.test-helper';
import type { NotificationBindings } from '../notifications/types';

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
        details: { canal: 'móvil', lote: [1, 2] },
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
      { name: 'details', type: 'jsonb' },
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

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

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
    // In Excel a text cell is never a formula; quotePrefix keeps it text even after an edit.
    const { sheets, styles } = readXlsxSheets(entries.get('Residencias-Avila-datos.xlsx')!);
    const xml = [...sheets.values()].join('');
    expect(xml).not.toMatch(/<f>/);
    expect(xml).toContain('=HYPERLINK(&quot;http://evil.invalid&quot;,&quot;pagar&quot;)');
    expect(styles).toContain('quotePrefix="1"');
    // JSON columns stay JSON text in both formats, never "[object Object]".
    // The workbook reads JSON as words; the CSV keeps the JSON itself.
    expect(xml).toContain('Canal: móvil; Lote: (1; 2)');
    expect(xml).not.toContain('[object Object]');
    expect(csv).toContain('"{""canal"":""móvil"",""lote"":[1,2]}"');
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
      expect.arrayContaining([expect.objectContaining({ name: 'id', label: 'Identificador' })]),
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

describe('readable workbook', () => {
  const team = {
    dataset: 'equipo_accesos',
    module: 'personas',
    label_es: 'Equipo y accesos',
    label_en: 'Team and access',
    description_es: 'Roles de acceso al condominio en Habitta.',
    has_files: false,
    period_filtered: false,
  };
  const member = 'c0000000-0000-4000-8000-000000000001';
  const stubTeam = () => {
    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        const name = String(url).split('/rpc/')[1]!;
        const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
        if (name === 'service_data_export_dataset_v1')
          return Response.json({
            count: 1,
            columns: [
              { name: 'id', type: 'uuid' },
              { name: 'condominium_id', type: 'uuid' },
              { name: 'user_id', type: 'uuid' },
              { name: 'role', type: 'public.condominium_role' },
              { name: 'created_at', type: 'timestamp with time zone' },
            ],
          });
        bodies.push(body);
        if (body.p_after) return Response.json([]);
        return Response.json([
          {
            k: 'd0000000-0000-4000-8000-000000000001',
            d: {
              id: 'd0000000-0000-4000-8000-000000000001',
              condominium_id: '33333333-3333-4333-8333-333333333333',
              user_id: member,
              role: 'payment_reviewer',
              created_at: '2026-07-15T03:30:00.5+00:00',
            },
            // Labels exist only when the Worker asked for them.
            l: body.p_refs ? { user_id: 'Ana Pérez' } : null,
            f: null,
          },
        ]);
      }),
    );
    return bodies;
  };

  it('shows names and words instead of identifiers and codes; the CSV keeps both', async () => {
    const bodies = stubTeam();
    const { entries } = await build({
      modules: ['personas'],
      datasets: [team],
      condominium_timezone: 'America/Caracas',
    });
    expect(bodies[0]!.p_refs).toEqual({ user_id: 'user' });
    const { sheets } = readXlsxSheets(entries.get('Residencias-Avila-datos.xlsx')!);
    const sheet = sheets.get('Equipo y accesos')!;
    expect(sheet).toContain('Persona del equipo');
    expect(sheet).toContain('Ana Pérez');
    expect(sheet).toContain('Revisor de pagos');
    expect(sheet).toContain('America/Caracas');
    expect(sheet).not.toContain(member);
    expect(sheet).not.toContain('payment_reviewer');
    expect(sheet).not.toContain('33333333-3333-4333-8333-333333333333');
    const csv = text(entries.get('datos/equipo_accesos.csv'));
    expect(csv).toContain(member);
    expect(csv).toContain('payment_reviewer');
    const glossary = sheets.get('Diccionario')!;
    expect(glossary).toContain('user_id');
    expect(glossary).toContain('Solo en el CSV');
  });

  it('writes the workbook and the guide in English when English is chosen', async () => {
    stubTeam();
    const { entries } = await build({ modules: ['personas'], datasets: [team], language: 'en' });
    expect(entries.has('README.txt')).toBe(true);
    expect(entries.has('LEEME.txt')).toBe(false);
    const { sheets } = readXlsxSheets(entries.get('Residencias-Avila-datos.xlsx')!);
    expect([...sheets.keys()]).toEqual(
      expect.arrayContaining(['Summary', 'Dictionary', 'Team and access']),
    );
    const sheet = sheets.get('Team and access')!;
    expect(sheet).toContain('Team member');
    expect(sheet).toContain('Payment reviewer');
    expect(sheet).toContain('Created on (UTC)');
    const manifest = JSON.parse(text(entries.get('manifest.json')));
    expect(manifest.scope.language).toBe('en');
  });

  it('does not ask for labels when no workbook is requested', async () => {
    const bodies = stubTeam();
    await build({ modules: ['personas'], datasets: [team], formats: ['csv'] });
    expect(bodies[0]).not.toHaveProperty('p_refs');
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
        if (name === 'service_data_export_dataset_v1')
          return Response.json({ count: 1, columns: [{ name: 'id', type: 'uuid' }] });
        // The database stops answering half way through the package.
        if (name === 'service_data_export_page_v1') return new Response('boom', { status: 500 });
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

  // PostgREST 12+ answers a function that returns void with 204 and no body. The Worker used to
  // parse that as JSON, so every export failed right after recording its upload (VM1 preview).
  it('completes an export when the void RPCs answer 204 without a body, as PostgREST does', async () => {
    const calls: Array<{ name: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        const name = String(url).split('/rpc/')[1]!;
        const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
        calls.push({ name, body });
        if (name === 'service_claim_data_export_job_v1')
          return Response.json({ job: job(), cleanup: [] });
        if (
          name === 'service_record_data_export_upload_v1' ||
          name === 'service_mark_data_export_expired_v1'
        )
          return new Response(null, { status: 204 });
        if (name === 'service_data_export_dataset_v1')
          return Response.json(columns[String(body.p_dataset)]);
        if (name === 'service_data_export_page_v1')
          return Response.json(body.p_after ? [] : pages[String(body.p_dataset)]);
        if (name === 'service_list_expired_data_exports_v1') return Response.json([]);
        return Response.json(null);
      }),
    );
    const parts: Uint8Array[] = [];
    const bucket = {
      createMultipartUpload: async () => ({
        uploadId: 'upload-1',
        uploadPart: async (number: number, part: Uint8Array) => {
          parts.push(part);
          return { partNumber: number, etag: 'x' };
        },
        complete: async () => undefined,
        abort: async () => undefined,
      }),
      get: async () => null,
    };
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await runDataExports({ ...env({}), PAYMENT_PROOFS: bucket } as unknown as NotificationBindings);
    expect(errors).not.toHaveBeenCalled();
    const complete = calls.find((call) => call.name === 'service_complete_data_export_job_v1');
    expect(complete).toBeDefined();
    expect(calls.map((call) => call.name)).not.toContain('service_fail_data_export_job_v1');
    const zip = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
    let offset = 0;
    for (const part of parts) {
      zip.set(part, offset);
      offset += part.length;
    }
    expect(complete!.body.p_byte_size).toBe(zip.length);
    expect(complete!.body.p_sha256).toBe(sha(zip));
    const entries = readZip(zip);
    expect([...entries.keys()]).toEqual(
      expect.arrayContaining(['manifest.json', 'SHA256SUMS.txt']),
    );
  });

  it('logs the original cause of a failure, without row data', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const name = String(url).split('/rpc/')[1]!;
        if (name === 'service_claim_data_export_job_v1')
          return Response.json({ job: job(), cleanup: [] });
        if (name === 'service_data_export_dataset_v1')
          return Response.json({ code: '42883', message: 'secret detail' }, { status: 404 });
        return new Response(null, { status: 204 });
      }),
    );
    const bucket = {
      createMultipartUpload: async () => ({
        uploadId: 'upload-1',
        uploadPart: async () => ({ partNumber: 1, etag: 'x' }),
        complete: async () => undefined,
        abort: async () => undefined,
      }),
    };
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await runDataExports({ ...env({}), PAYMENT_PROOFS: bucket } as unknown as NotificationBindings);
    const logged = errors.mock.calls.find(([event]) => event === 'data_export_failed');
    expect(logged?.[1]).toMatchObject({
      code: 'export_generation_failed',
      cause: {
        type: 'ServiceRpcError',
        rpc: 'service_data_export_dataset_v1',
        status: 404,
        code: '42883',
      },
    });
    expect(JSON.stringify(errors.mock.calls)).not.toContain('secret detail');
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
