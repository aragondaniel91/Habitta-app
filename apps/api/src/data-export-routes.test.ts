import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dataExportRoutes } from './data-export-routes';
import type { NotificationBindings } from './notifications/types';

const CONDO = '33333333-3333-4333-8333-333333333333';
const OTHER = '44444444-4444-4444-8444-444444444444';
const JOB = '11111111-1111-4111-8111-111111111111';
const KEY = `exports/${CONDO}/${JOB}/Condo-1.zip`;

function harness(
  grant: { status: number; body: unknown },
  stored: Record<string, Uint8Array> = {},
) {
  const reads: string[] = [];
  const rpcBodies: unknown[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      expect(String(url)).toContain('/rpc/authorize_condominium_data_export_download_v1');
      // The download is authorized with the caller's own session, never the service role.
      expect((init.headers as Record<string, string>).Authorization).toBe('Bearer user-token');
      rpcBodies.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify(grant.body), { status: grant.status });
    }),
  );
  const app = new Hono<{
    Bindings: NotificationBindings;
    Variables: { token: string; userId: string };
  }>();
  app.use('*', async (c, next) => {
    c.set('token', 'user-token');
    await next();
  });
  app.route('/v1/condominiums', dataExportRoutes);
  const env = {
    SUPABASE_URL: 'http://db.invalid',
    SUPABASE_ANON_KEY: 'anon',
    PAYMENT_PROOFS: {
      get: async (key: string) => {
        reads.push(key);
        const bytes = stored[key];
        return bytes
          ? { body: new Blob([bytes as Uint8Array<ArrayBuffer>]).stream(), size: bytes.length }
          : null;
      },
    },
  } as unknown as NotificationBindings;
  return {
    reads,
    rpcBodies,
    get: (condominium = CONDO, job = JOB) =>
      app.request(`/v1/condominiums/${condominium}/data-exports/${job}/download`, {}, env),
  };
}

const zip = new Uint8Array([0x50, 0x4b, 5, 6, 0, 0, 0, 0]);
const granted = (overrides: Record<string, unknown> = {}) => ({
  status: 200,
  body: {
    condominium_id: CONDO,
    object_key: KEY,
    file_name: 'Condo-datos-20261212.zip',
    byte_size: zip.length,
    sha256: 'a'.repeat(64),
    ...overrides,
  },
});

afterEach(() => vi.unstubAllGlobals());

describe('private data export download', () => {
  it('streams an authorized export as a private, uncached attachment', async () => {
    const h = harness(granted(), { [KEY]: zip });
    const response = await h.get();
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/zip');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('content-disposition')).toBe(
      'attachment; filename="Condo-datos-20261212.zip"',
    );
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(zip);
    expect(h.rpcBodies).toEqual([{ p_job: JOB }]);
  });

  it('refuses without touching storage when the database denies the caller', async () => {
    const h = harness({ status: 403, body: { message: 'export not found' } }, { [KEY]: zip });
    expect((await h.get()).status).toBe(403);
    expect(h.reads).toEqual([]);
  });

  it('answers 410 once the export has expired', async () => {
    const h = harness({ status: 400, body: { hint: 'export_expired' } }, { [KEY]: zip });
    expect((await h.get()).status).toBe(410);
    expect(h.reads).toEqual([]);
  });

  it('refuses an export of another condominium even if the database granted it', async () => {
    const h = harness(granted(), { [KEY]: zip });
    expect((await h.get(OTHER)).status).toBe(403);
    expect(h.reads).toEqual([]);
  });

  it('refuses a storage key outside the export folder of that condominium and job', async () => {
    const h = harness(granted({ object_key: `exports/${CONDO}/other/x.zip` }), { [KEY]: zip });
    expect((await h.get()).status).toBe(403);
    expect(h.reads).toEqual([]);
  });

  it('reports a missing object and a size that does not match the record', async () => {
    expect((await harness(granted()).get()).status).toBe(410);
    expect((await harness(granted({ byte_size: 999 }), { [KEY]: zip }).get()).status).toBe(409);
  });

  it('rejects identifiers that are not UUIDs', async () => {
    const h = harness(granted(), { [KEY]: zip });
    const response = await h.get(CONDO, '..%2F..%2Fetc');
    expect(response.status).not.toBe(200);
    expect(h.reads).toEqual([]);
  });
});
