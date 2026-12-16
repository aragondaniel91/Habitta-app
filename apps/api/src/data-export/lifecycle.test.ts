// Regression tests for the export lifecycle defects of PR #655 (Codex mem_Vuwrc2UbmHVf):
//   1. an export never finishes without the tabular data it was asked for (Excel limit);
//   2. every R2 object stays traceable until its deletion is confirmed.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readZip } from '../documents/zip-reader.test-helper';
import type { NotificationBindings } from '../notifications/types';
import {
  ExportFailure,
  buildExportPackage,
  cleanupObject,
  planExport,
  runDataExports,
  type ClaimedJob,
} from './worker';
import { ZipStreamWriter } from './zip-stream';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const dataset = (name: string) => ({
  dataset: name,
  module: 'pagos',
  label_es: name,
  description_es: name,
  has_files: false,
  period_filtered: false,
});
const job = (overrides: Partial<ClaimedJob> = {}): ClaimedJob => ({
  id: '11111111-1111-4111-8111-111111111111',
  lease_id: '22222222-2222-4222-8222-222222222222',
  attempt: 1,
  condominium_id: '33333333-3333-4333-8333-333333333333',
  condominium_name: 'Residencias Ávila',
  scope: 'custom',
  modules: ['pagos'],
  formats: ['xlsx'],
  include_files: false,
  period_from: null,
  period_to: null,
  origin: 'manual',
  created_at: '2026-12-16T00:00:00Z',
  datasets: [dataset('pagos'), dataset('recibos')],
  ...overrides,
});
const env = { SUPABASE_URL: 'http://db.invalid', SUPABASE_SERVICE_ROLE_KEY: 'k' };

/** Two datasets whose row counts add up to `total`; rows are generated on demand. */
function fakeDatabase(
  total: number,
  calls: Array<{ name: string; body: Record<string, unknown> }> = [],
  claimed: ClaimedJob | null = null,
) {
  const counts = { pagos: Math.ceil(total / 2), recibos: Math.floor(total / 2) };
  const columns = [
    { name: 'id', type: 'uuid' },
    { name: 'amount', type: 'numeric' },
    { name: 'currency_code', type: 'text' },
  ];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const name = String(url).split('/rpc/')[1]!;
      const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
      calls.push({ name, body });
      const set = body.p_dataset as 'pagos' | 'recibos';
      if (name === 'service_claim_data_export_job_v1')
        return Response.json({ job: claimed, cleanup: [] });
      if (name === 'service_data_export_dataset_v1')
        return Response.json({ count: counts[set], columns });
      if (name === 'service_data_export_page_v1') {
        const from = body.p_after ? Number(body.p_after) + 1 : 0;
        const to = Math.min(counts[set], from + Number(body.p_limit));
        return Response.json(
          Array.from({ length: to - from }, (_, index) => ({
            k: String(from + index).padStart(7, '0'),
            d: { id: `${set}-${from + index}`, amount: '10.50', currency_code: 'USD' },
            f: null,
          })),
        );
      }
      return new Response(null, { status: 204 });
    }),
  );
  return calls;
}

async function build(target: ClaimedJob) {
  const chunks: Uint8Array[] = [];
  const zip = new ZipStreamWriter(async (chunk) => void chunks.push(chunk), new Date());
  const result = await buildExportPackage(env as never, target, zip, new Date());
  const bytes = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return { result, entries: readZip(bytes) };
}

describe('Excel limit: an export always delivers its tabular data', () => {
  it.each([
    [59_999, true],
    [60_000, true],
    [60_001, false],
  ])('%i rows in all: the workbook fits = %s', async (total, fits) => {
    fakeDatabase(total);
    if (fits) {
      expect(await planExport(env as never, job())).toMatchObject({
        total,
        xlsx: true,
        csv: false,
        csvFallback: false,
      });
    } else {
      // Excel only and no fallback accepted: refused before anything is written.
      const refusal = await planExport(env as never, job()).catch((error: unknown) => error);
      expect(refusal).toBeInstanceOf(ExportFailure);
      expect(refusal).toMatchObject({ code: 'xlsx_too_large', retryable: false });
    }
  });

  it('60.001 rows with the CSV fallback accepted: CSV instead, said everywhere', async () => {
    fakeDatabase(60_001);
    const { result, entries } = await build(job({ csv_fallback: true }));
    expect([...entries.keys()].some((name) => name.endsWith('.xlsx'))).toBe(false);
    const rows = (name: string) =>
      new TextDecoder().decode(entries.get(name)).trim().split('\r\n').length - 1;
    expect(rows('datos/pagos.csv') + rows('datos/recibos.csv')).toBe(60_001);
    expect(result.summary).toMatchObject({ formats: ['csv'], csv_fallback: true, xlsx: false });
    const manifest = JSON.parse(new TextDecoder().decode(entries.get('manifest.json')));
    expect(manifest.scope).toMatchObject({
      formats: ['xlsx'],
      delivered_formats: ['csv'],
      csv_fallback_accepted: true,
      csv_fallback_used: true,
    });
    expect(new TextDecoder().decode(entries.get('LEEME.txt'))).toContain('se entregan en CSV');
  }, 30_000);

  it('60.000 rows: the workbook is delivered with every row', async () => {
    fakeDatabase(60_000);
    const { result, entries } = await build(job());
    expect(result.summary).toMatchObject({
      formats: ['xlsx'],
      csv_fallback: false,
      records: 60_000,
    });
    expect([...entries.keys()].filter((name) => name.endsWith('.xlsx'))).toHaveLength(1);
  }, 30_000);

  it('60.001 rows with Excel and CSV requested: the CSV carries the data, the omission is reported', async () => {
    fakeDatabase(60_001);
    const { result } = await build(job({ formats: ['xlsx', 'csv'] }));
    expect(result.summary).toMatchObject({
      formats: ['csv'],
      xlsx_omitted: true,
      csv_fallback: false,
    });
  }, 30_000);

  it('a refused plan never creates an object and fails without retry', async () => {
    const calls = fakeDatabase(60_001, [], job());
    const created: string[] = [];
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await runDataExports({
      ...env,
      PAYMENT_PROOFS: {
        createMultipartUpload: async (key: string) => void created.push(key),
      },
    } as unknown as NotificationBindings);
    expect(created).toEqual([]);
    const fail = calls.find((call) => call.name === 'service_fail_data_export_job_v1');
    expect(fail?.body).toMatchObject({ p_error_code: 'xlsx_too_large', p_retryable: false });
    expect(calls.map((call) => call.name)).not.toContain('service_record_data_export_upload_v1');
  });
});

// ---- R2 lifecycle ----------------------------------------------------------------------------
type Event = string;
function lifecycleBucket(events: Event[], options: { deleteFails?: boolean } = {}) {
  return {
    createMultipartUpload: async (key: string) => {
      events.push(`create ${key.split('/').pop()}`);
      return {
        uploadId: 'upload-1',
        uploadPart: async (number: number) => {
          events.push('part');
          return { partNumber: number, etag: 'x' };
        },
        complete: async () => void events.push('complete'),
        abort: async () => void events.push('abort'),
      };
    },
    resumeMultipartUpload: () => ({ abort: async () => void events.push('abort orphan') }),
    delete: async (key: string) => {
      if (options.deleteFails) throw new Error('r2 unavailable');
      events.push(`delete ${key}`);
    },
  };
}
function lifecycleDatabase(events: Event[], completion: 'ok' | 'error' | 'network' = 'ok') {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const name = String(url).split('/rpc/')[1]!;
      const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
      if (name === 'service_claim_data_export_job_v1')
        return Response.json({ job: job({ datasets: [dataset('pagos')] }), cleanup: [] });
      if (name === 'service_data_export_dataset_v1')
        return Response.json({ count: 1, columns: [{ name: 'id', type: 'uuid' }] });
      if (name === 'service_data_export_page_v1')
        return Response.json(body.p_after ? [] : [{ k: '1', d: { id: '1' }, f: null }]);
      if (name === 'service_record_data_export_upload_v1') {
        events.push(`record ${body.p_upload_id ?? 'intent'}`);
        return new Response(null, { status: 204 });
      }
      if (name === 'service_complete_data_export_job_v1') {
        events.push('complete rpc');
        if (completion === 'error') return Response.json({ code: '08006' }, { status: 503 });
        if (completion === 'network') throw new TypeError('fetch failed');
        return Response.json({ status: 'succeeded' });
      }
      if (name === 'service_fail_data_export_job_v1') {
        events.push(`fail rpc ${body.p_error_code}`);
        return Response.json({ status: 'queued' });
      }
      return new Response(null, { status: 204 });
    }),
  );
}

describe('R2 object lifecycle', () => {
  it('records the key before the upload exists and its upload id right after', async () => {
    const events: Event[] = [];
    lifecycleDatabase(events);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await runDataExports({ ...env, PAYMENT_PROOFS: lifecycleBucket(events) } as never);
    expect(events.slice(0, 3)).toEqual([
      'record intent',
      'create Residencias-Avila-1.zip',
      'record upload-1',
    ]);
    expect(events).toContain('complete rpc');
    expect(events).not.toContain('abort');
  });

  it.each(['error', 'network'] as const)(
    'a completed upload whose completion RPC fails (%s) is not deleted by the Worker',
    async (completion) => {
      const events: Event[] = [];
      lifecycleDatabase(events, completion);
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      await runDataExports({ ...env, PAYMENT_PROOFS: lifecycleBucket(events) } as never);
      // The object stays: if the completion did commit it is a valid export; if not, the
      // failure RPC hands its key to the orphan queue in the same transaction.
      expect(events).toContain('complete');
      expect(events).not.toContain('abort');
      expect(events.some((event) => event.startsWith('delete'))).toBe(false);
      expect(events.at(-1)).toBe('fail rpc export_generation_failed');
    },
  );

  it('forgets an orphan only after R2 confirms the deletion', async () => {
    const settled: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        settled.push(JSON.parse(String(init.body)));
        return Response.json(true);
      }),
    );
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const events: Event[] = [];
    const item = { object_key: 'exports/c/j/a-1.zip', upload_id: 'u1' };
    expect(
      await cleanupObject({ ...env, PAYMENT_PROOFS: lifecycleBucket(events) } as never, item),
    ).toBe(true);
    expect(events).toEqual(['abort orphan', 'delete exports/c/j/a-1.zip']);
    expect(settled.at(-1)).toEqual({ p_object_key: item.object_key, p_deleted: true });
    // R2 fails: the reference is kept, with the error, for a later attempt.
    expect(
      await cleanupObject(
        { ...env, PAYMENT_PROOFS: lifecycleBucket([], { deleteFails: true }) } as never,
        item,
      ),
    ).toBe(false);
    expect(settled.at(-1)).toEqual({
      p_object_key: item.object_key,
      p_deleted: false,
      p_error: 'delete_failed',
    });
  });

  it('an unconfirmed deletion does not stop the export queue', async () => {
    const events: Event[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const name = String(url).split('/rpc/')[1]!;
        if (name === 'service_claim_data_export_job_v1')
          return Response.json({
            job: null,
            cleanup: [
              { object_key: 'k1', upload_id: null },
              { object_key: 'k2', upload_id: null },
            ],
          });
        if (name === 'service_settle_data_export_orphan_v1') throw new TypeError('fetch failed');
        return new Response(null, { status: 204 });
      }),
    );
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await runDataExports({ ...env, PAYMENT_PROOFS: lifecycleBucket(events) } as never);
    expect(events).toEqual(['delete k1', 'delete k2']);
  });
});
