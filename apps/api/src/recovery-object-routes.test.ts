// Regression tests for the document restore defect of PR #655 (Codex mem_Vuwrc2UbmHVf): a REC
// reference is not an authorization, and a restore never overwrites what exists at the key.
import { createHash } from 'node:crypto';
import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { recoveryObjectRoutes } from './recovery-object-routes';

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const document = new TextEncoder().encode('%PDF-1.4 soporte original');
const KEY = 'requests/b2000000-0000-4000-8000-00000000000a/acta.pdf';
const REFERENCE = 'REC-1A2B3C4D';

type Stored = { bytes: Uint8Array; sha256?: string | undefined };
type Mode = 'ok' | 'throw_before_write' | 'throw_after_write';
/**
 * R2's conditional create as Miniflare implements it: If-None-Match: * passes only when no object
 * exists, and the check and the write happen together (no await in between), as in R2.
 */
function bucket(initial: Record<string, Stored> = {}, mode: Mode = 'ok', headFails = false) {
  const objects = new Map(Object.entries(initial));
  const puts: Array<{ key: string; conditional: boolean }> = [];
  return {
    objects,
    puts,
    async put(key: string, value: Uint8Array, options: { onlyIf?: Headers; sha256?: string } = {}) {
      const conditional = options.onlyIf?.get('If-None-Match') === '*';
      puts.push({ key, conditional });
      if (!conditional) throw new Error('unconditional put attempted');
      if (mode === 'throw_before_write') throw new TypeError('network connection lost');
      if (objects.has(key)) return null;
      objects.set(key, { bytes: value, sha256: options.sha256 });
      if (mode === 'throw_after_write') throw new TypeError('network connection lost');
      return { etag: 'etag-1' };
    },
    async head(key: string) {
      if (headFails) throw new TypeError('network connection lost');
      const object = objects.get(key);
      if (!object) return null;
      return {
        checksums: {
          sha256: object.sha256
            ? new Uint8Array(Buffer.from(object.sha256, 'hex')).buffer
            : undefined,
        },
      };
    },
  };
}

type Grant = { status: number; body: unknown };
function database(grant: Grant = { status: 200, body: { sha256: sha(document) } }) {
  const calls: Array<{ name: string; body: Record<string, unknown>; auth: string | null }> = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const name = String(url).split('/rpc/')[1]!;
      calls.push({
        name,
        body: JSON.parse(String(init.body)),
        auth: new Headers(init.headers).get('Authorization'),
      });
      if (name === 'platform_authorize_object_restore_v1')
        return Response.json(
          grant.status === 200
            ? { request_id: 'r', reference: REFERENCE, object_key: KEY, ...(grant.body as object) }
            : grant.body,
          { status: grant.status },
        );
      return new Response(null, { status: 204 });
    }),
  );
  return calls;
}

const app = (store: ReturnType<typeof bucket>) => {
  const router = new Hono<{ Variables: { token: string; userId: string } }>();
  router.use('*', async (c, next) => {
    c.set('token', 'super-admin-token');
    c.set('userId', 'admin');
    await next();
  });
  router.route('/', recoveryObjectRoutes as never);
  const env = {
    SUPABASE_URL: 'http://db.invalid',
    SUPABASE_ANON_KEY: 'anon',
    PAYMENT_PROOFS: store,
  };
  return (
    query = `reference=${REFERENCE}&key=${encodeURIComponent(KEY)}`,
    body: Uint8Array = document,
  ) =>
    router.request(
      `/recovery/objects/restore?${query}`,
      { method: 'POST', body: new Blob([body as Uint8Array<ArrayBuffer>]) },
      env,
    );
};
const json = async (response: Response) => (await response.json()) as Record<string, unknown>;
const results = (calls: ReturnType<typeof database>) =>
  calls
    .filter((call) => call.name === 'platform_record_object_restore_v1')
    .map((call) => call.body.p_result);

afterEach(() => vi.unstubAllGlobals());

describe('restore of one document: authorization comes from the database', () => {
  it('refuses malformed references and keys before asking anyone', async () => {
    const calls = database();
    const store = bucket();
    const send = app(store);
    for (const query of [
      `reference=REC-1234&key=${KEY}`,
      `reference=${REFERENCE}&key=exports/x/y.zip`,
      `reference=${REFERENCE}&key=requests/../payments/x.pdf`,
      `reference=${REFERENCE}&key=requests//x.pdf`,
    ])
      expect((await send(query)).status).toBe(400);
    expect(calls).toEqual([]);
    expect(store.puts).toEqual([]);
  });

  it.each([
    [403, { code: '42501', message: 'platform administrator required' }, 403],
    [400, { code: '22023', hint: 'request_not_found' }, 409],
    [409, { code: '55000', hint: 'request_not_authorized' }, 409],
    [409, { code: '55000', hint: 'request_expired' }, 409],
    [400, { code: '22023', hint: 'object_out_of_scope' }, 409],
  ])(
    'a well-formed REC reference is not enough: database %i %j',
    async (status, body, expected) => {
      const calls = database({ status, body });
      const store = bucket();
      const response = await app(store)();
      expect(response.status).toBe(expected);
      expect(store.puts).toEqual([]);
      expect(calls[0]!.auth).toBe('Bearer super-admin-token');
      expect(calls[0]!.body).toEqual({ p_reference: REFERENCE, p_object_key: KEY });
    },
  );

  it('writes only bytes that match the checksum the database recorded', async () => {
    const calls = database();
    const store = bucket();
    const response = await app(store)(undefined, new TextEncoder().encode('otro contenido'));
    expect(response.status).toBe(409);
    expect((await json(response)).error).toBe('checksum_mismatch');
    expect(store.puts).toEqual([]);
    expect(results(calls)).toEqual(['checksum_mismatch']);
  });
});

describe('restore of one document: conditional create, never an overwrite', () => {
  it('creates the object when nothing exists, with a conditional write', async () => {
    const calls = database();
    const store = bucket();
    const response = await app(store)();
    expect(response.status).toBe(201);
    expect(await json(response)).toMatchObject({ result: 'restored', sha256: sha(document) });
    expect(store.puts).toEqual([{ key: KEY, conditional: true }]);
    expect(store.objects.get(KEY)!.bytes).toEqual(document);
    expect(results(calls)).toEqual(['restored']);
  });

  it('never replaces an existing object (it is evidence)', async () => {
    const calls = database();
    const damaged = { bytes: new TextEncoder().encode('dañado'), sha256: undefined };
    const store = bucket({ [KEY]: damaged });
    const response = await app(store)();
    expect(response.status).toBe(409);
    expect((await json(response)).error).toBe('object_exists');
    expect(store.objects.get(KEY)).toBe(damaged);
    expect(results(calls)).toEqual(['refused_existing']);
  });

  it('is idempotent: the same document already in place is reported, not written again', async () => {
    database();
    const store = bucket({ [KEY]: { bytes: document, sha256: sha(document) } });
    const response = await app(store)();
    expect(response.status).toBe(200);
    expect((await json(response)).result).toBe('already_present');
  });

  it('two restores racing: exactly one writes', async () => {
    database();
    const store = bucket();
    const send = app(store);
    const [first, second] = await Promise.all([send(), send()]);
    expect([first.status, second.status].sort()).toEqual([200, 201]);
    expect(store.puts.every((put) => put.conditional)).toBe(true);
  });

  it('a transport error before the write: nothing written, never retried unconditionally', async () => {
    const calls = database();
    const store = bucket({}, 'throw_before_write');
    const response = await app(store)();
    expect(response.status).toBe(503);
    expect((await json(response)).error).toBe('storage_unavailable_not_written');
    expect(store.puts).toHaveLength(1);
    expect(store.objects.has(KEY)).toBe(false);
    expect(results(calls)).toEqual(['uncertain']);
  });

  it('a transport error after the write: the object is verified, not written again', async () => {
    database();
    const store = bucket({}, 'throw_after_write');
    const response = await app(store)();
    expect(response.status).toBe(200);
    expect((await json(response)).result).toBe('already_present');
    expect(store.puts).toHaveLength(1);
  });

  it('when the storage cannot say what happened, it stops', async () => {
    database();
    const store = bucket({}, 'throw_before_write', true);
    const response = await app(store)();
    expect(response.status).toBe(503);
    expect((await json(response)).error).toBe('restore_uncertain');
    expect(store.puts).toHaveLength(1);
  });
});
