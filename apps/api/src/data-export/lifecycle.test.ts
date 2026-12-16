// Regression tests for the export lifecycle defects of PR #655 (Codex mem_Vuwrc2UbmHVf and
// mem_1JVVJTBTJFNn):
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
    head: async () => null,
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

// ---- Orphan cleanup against a model of R2 multipart semantics (Codex mem_1JVVJTBTJFNn) -------
// The model follows the documented guarantees: abort() resolves only once the upload is aborted;
// any operation on an upload that no longer exists (completed, aborted, expired) fails with a
// message ending in "(10024)" (NoSuchUpload); complete() writes the object; delete() is strongly
// consistent and deleting a missing key succeeds. Local workerd (Miniflare R2) instead resolves
// abort() on an upload that was already completed or aborted; `closedAbort: 'resolves'` models
// that, and both behaviours must lead to the same outcome.
type UploadState = 'active' | 'completed' | 'aborted';
const NO_SUCH_UPLOAD = 'Multipart upload does not exist or was aborted. (10024)';
function r2Model(closedAbort: 'no_such_upload' | 'resolves' = 'no_such_upload') {
  const uploads = new Map<string, { key: string; state: UploadState }>();
  const objects = new Set<string>();
  const faults = { abort: [] as unknown[], delete: [] as unknown[], head: [] as unknown[] };
  const calls: string[] = [];
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  const handle = (key: string, uploadId: string) => ({
    abort: async () => {
      calls.push(`abort ${uploadId}`);
      await tick();
      if (faults.abort.length) throw faults.abort.shift();
      const upload = uploads.get(uploadId);
      if (upload && upload.key === key && upload.state === 'active') upload.state = 'aborted';
      else if (!upload || closedAbort === 'no_such_upload')
        throw new Error(`abortMultipartUpload: ${NO_SUCH_UPLOAD}`);
    },
    complete: async () => {
      calls.push(`complete ${uploadId}`);
      await tick();
      const upload = uploads.get(uploadId);
      if (!upload || upload.state !== 'active')
        throw new Error(`completeMultipartUpload: ${NO_SUCH_UPLOAD}`);
      upload.state = 'completed';
      objects.add(key);
    },
  });
  const bucket = {
    resumeMultipartUpload: (key: string, uploadId: string) => handle(key, uploadId),
    delete: async (key: string) => {
      calls.push(`delete ${key}`);
      await tick();
      if (faults.delete.length) throw faults.delete.shift();
      objects.delete(key);
    },
    head: async (key: string) => {
      calls.push(`head ${key}`);
      await tick();
      if (faults.head.length) throw faults.head.shift();
      return objects.has(key) ? { key } : null;
    },
  };
  return {
    bucket,
    uploads,
    objects,
    faults,
    calls,
    /** An upload begun by an export attempt (state as given). */
    begin(key: string, uploadId: string, state: UploadState = 'active') {
      uploads.set(uploadId, { key, state });
      if (state === 'completed') objects.add(key);
      return handle(key, uploadId);
    },
  };
}
/** The orphan queue as the settle RPC keeps it: a reference goes only with p_deleted = true. */
function orphanQueue(items: Array<{ object_key: string; upload_id: string | null }>) {
  const queue = new Map(
    items.map((item) => [item.object_key, { ...item, last_error: null as string | null }]),
  );
  const settles: Array<Record<string, unknown>> = [];
  const validExports = new Set<string>();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const name = String(url).split('/rpc/')[1]!;
      const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
      if (name !== 'service_settle_data_export_orphan_v1')
        return new Response(null, { status: 204 });
      settles.push(body);
      const key = String(body.p_object_key);
      if (validExports.has(key))
        return Response.json(
          { code: '55000', message: 'object belongs to a valid export' },
          { status: 400 },
        );
      if (body.p_deleted === true) return Response.json(queue.delete(key));
      const row = queue.get(key);
      if (row) row.last_error = String(body.p_error);
      return Response.json(false);
    }),
  );
  return { queue, settles, validExports };
}

describe('orphan cleanup confirms the multipart upload is closed (mem_1JVVJTBTJFNn)', () => {
  const key = 'exports/c/j/a-1.zip';
  const item = { object_key: key, upload_id: 'u1' };
  const bindings = (bucket: unknown) => ({ ...env, PAYMENT_PROOFS: bucket }) as never;
  const transient = new Error('abortMultipartUpload: We encountered an internal error. (10001)');

  it.each([
    ['an R2 internal error', transient],
    ['a network failure', new TypeError('Network connection lost.')],
    ['an error without an R2 code', new Error('abortMultipartUpload: something went wrong')],
    ['a non-Error rejection', 'boom'],
  ])('abort() failing with %s keeps the reference even if delete() succeeds', async (_, fault) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const r2 = r2Model();
    r2.begin(key, 'u1', 'active');
    r2.faults.abort.push(fault);
    const db = orphanQueue([item]);
    expect(await cleanupObject(bindings(r2.bucket), item)).toBe(false);
    expect(r2.calls).toEqual(['abort u1', `delete ${key}`]);
    expect(db.settles).toEqual([
      { p_object_key: key, p_deleted: false, p_error: 'abort_unconfirmed' },
    ]);
    // The reference and its upload id stay queued for a later attempt.
    expect(db.queue.get(key)).toMatchObject({ upload_id: 'u1', last_error: 'abort_unconfirmed' });
  });

  it('abort() and delete() both failing keeps the reference as abort_unconfirmed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const r2 = r2Model();
    r2.begin(key, 'u1', 'active');
    r2.faults.abort.push(transient);
    r2.faults.delete.push(new Error('delete: internal error (10001)'));
    const db = orphanQueue([item]);
    expect(await cleanupObject(bindings(r2.bucket), item)).toBe(false);
    expect(db.queue.get(key)).toMatchObject({ upload_id: 'u1', last_error: 'abort_unconfirmed' });
  });

  it('an expired run that completes after an unconfirmed cleanup is caught by the retry', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const r2 = r2Model();
    const staleRun = r2.begin(key, 'u1', 'active');
    r2.faults.abort.push(transient);
    const db = orphanQueue([item]);
    // First pass: abort unknown, delete succeeds, reference kept.
    expect(await cleanupObject(bindings(r2.bucket), item)).toBe(false);
    expect(r2.objects.has(key)).toBe(false);
    // The run whose lease expired was still alive and completes its upload afterwards.
    await staleRun.complete();
    expect(r2.objects.has(key)).toBe(true);
    // Retry (the queue leases the same reference again, with its upload id).
    const retry = db.queue.get(key)!;
    expect(retry.upload_id).toBe('u1');
    expect(await cleanupObject(bindings(r2.bucket), retry)).toBe(true);
    expect(r2.objects.has(key)).toBe(false);
    expect(db.queue.has(key)).toBe(false);
    expect(db.settles.at(-1)).toEqual({ p_object_key: key, p_deleted: true });
  });

  it('a confirmed abort stops an expired run from completing the object later', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const r2 = r2Model();
    const staleRun = r2.begin(key, 'u1', 'active');
    const db = orphanQueue([item]);
    expect(await cleanupObject(bindings(r2.bucket), item)).toBe(true);
    expect(r2.calls).toEqual(['abort u1', `delete ${key}`, `head ${key}`]);
    expect(r2.uploads.get('u1')?.state).toBe('aborted');
    await expect(staleRun.complete()).rejects.toThrow('(10024)');
    expect(r2.objects.has(key)).toBe(false);
    expect(db.queue.has(key)).toBe(false);
  });

  it.each([
    ['completed', 'no_such_upload'],
    ['aborted', 'no_such_upload'],
    ['completed', 'resolves'],
    ['aborted', 'resolves'],
  ] as const)(
    'an upload already %s (abort %s) is deleted and settled',
    async (state, closedAbort) => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const r2 = r2Model(closedAbort);
      r2.begin(key, 'u1', state);
      const db = orphanQueue([item]);
      expect(await cleanupObject(bindings(r2.bucket), item)).toBe(true);
      expect(r2.objects.has(key)).toBe(false);
      expect(db.settles).toEqual([{ p_object_key: key, p_deleted: true }]);
      expect(console.error).not.toHaveBeenCalled();
    },
  );

  it('an upload id R2 no longer knows (expired) counts as closed', async () => {
    const r2 = r2Model();
    const db = orphanQueue([item]);
    expect(await cleanupObject(bindings(r2.bucket), item)).toBe(true);
    expect(db.queue.has(key)).toBe(false);
  });

  it('a key recorded before its upload existed is deleted without an abort', async () => {
    const r2 = r2Model();
    const pending = { object_key: key, upload_id: null };
    const db = orphanQueue([pending]);
    expect(await cleanupObject(bindings(r2.bucket), pending)).toBe(true);
    expect(r2.calls).toEqual([`delete ${key}`, `head ${key}`]);
    expect(db.queue.has(key)).toBe(false);
  });

  it('a failed delete after a confirmed abort keeps the reference as delete_failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const r2 = r2Model();
    r2.begin(key, 'u1', 'completed');
    r2.faults.delete.push(new Error('delete: internal error (10001)'));
    const db = orphanQueue([item]);
    expect(await cleanupObject(bindings(r2.bucket), item)).toBe(false);
    expect(r2.objects.has(key)).toBe(true);
    expect(db.queue.get(key)).toMatchObject({ upload_id: 'u1', last_error: 'delete_failed' });
  });

  it('an object still present after the delete, or an unanswered check, is not forgotten', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const r2 = r2Model();
    r2.begin(key, 'u1', 'completed');
    const db = orphanQueue([item]);
    const recreating = {
      ...r2.bucket,
      delete: async () => undefined, // R2 answers but the object is there again (a racing write)
    };
    expect(await cleanupObject(bindings(recreating), item)).toBe(false);
    expect(db.queue.get(key)).toMatchObject({ last_error: 'object_still_present' });
    r2.faults.head.push(new TypeError('Network connection lost.'));
    expect(await cleanupObject(bindings(r2.bucket), item)).toBe(false);
    expect(db.queue.get(key)).toMatchObject({ last_error: 'delete_failed' });
    expect(await cleanupObject(bindings(r2.bucket), item)).toBe(true);
    expect(db.queue.has(key)).toBe(false);
  });

  it.each(['no_such_upload', 'resolves'] as const)(
    'concurrent cleanups and a racing expired run leave no object nor completable upload (%s)',
    async (closedAbort) => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      for (let round = 0; round < 25; round++) {
        const r2 = r2Model(closedAbort);
        const staleRun = r2.begin(key, 'u1', 'active');
        const db = orphanQueue([item]);
        const order = [
          () => cleanupObject(bindings(r2.bucket), item),
          () => cleanupObject(bindings(r2.bucket), item),
          () =>
            staleRun.complete().then(
              () => 'completed',
              () => 'rejected',
            ),
        ];
        // Different interleavings: start the racers in a rotating order.
        const rotated = [...order.slice(round % 3), ...order.slice(0, round % 3)];
        const results = await Promise.all(rotated.map((start) => start()));
        const cleanups = results.filter((result) => typeof result === 'boolean');
        // Every cleanup that reported success found the upload closed and the key gone.
        expect(cleanups.every((result) => result === true)).toBe(true);
        expect(r2.uploads.get('u1')?.state).not.toBe('active');
        // A completion that won the race before the abort was then deleted; otherwise it failed.
        expect(r2.objects.has(key)).toBe(false);
        await expect(staleRun.complete()).rejects.toThrow('(10024)');
        expect(db.queue.has(key)).toBe(false);
      }
    },
  );

  it('the key of a valid export is never reported as forgotten', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const r2 = r2Model();
    r2.begin(key, 'u1', 'completed');
    const db = orphanQueue([item]);
    db.validExports.add(key);
    await expect(cleanupObject(bindings(r2.bucket), item)).rejects.toThrow();
    expect(db.queue.has(key)).toBe(true);
  });
});
