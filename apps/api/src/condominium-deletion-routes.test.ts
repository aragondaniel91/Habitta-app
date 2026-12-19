import { readFile } from 'node:fs/promises';
import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  condominiumDeletionRoutes,
  platformCondominiumDeletionRoutes,
} from './condominium-deletion-routes';

const routeUrl = new URL('./condominium-deletion-routes.ts', import.meta.url);
const wrapperUrl = new URL('./operations-routes.ts', import.meta.url);

describe('condominium deletion API contract', () => {
  it('mounts the danger-zone route under authenticated condominium operations', async () => {
    const source = await readFile(wrapperUrl, 'utf8');
    expect(source).toContain(
      "import { condominiumDeletionRoutes } from './condominium-deletion-routes'",
    );
    expect(source).toContain("baseOperationsRoutes.route('/', condominiumDeletionRoutes)");
  });

  it('delegates destructive authorization to the owner-only RPC and never uses service role', async () => {
    const source = await readFile(routeUrl, 'utf8');
    expect(source).toContain("deleteCondominium('request_condominium_deletion')");
    expect(source).toContain('rpc(c, deletionRpc,');
    expect(source).toContain("rpc(c, 'finish_condominium_deletion_storage_cleanup'");
    expect(source).toContain("rpc(c, 'get_condominium_deletion_storage_keys'");
    expect(source).not.toContain('SUPABASE_SERVICE_ROLE_KEY');
  });

  it('deletes R2 objects in bounded batches and never returns storage keys to the browser', async () => {
    const source = await readFile(routeUrl, 'utf8');
    expect(source).toContain('index += 1000');
    expect(source).toContain('PAYMENT_PROOFS.delete');
    expect(source).not.toContain('storageKeys: job.storage_keys');
  });
});

// HAB-418 (2026-12-19): the Super Admin's own entry point runs the same flow with its own RPC.
describe('condominium deletion entry points', () => {
  afterEach(() => vi.unstubAllGlobals());

  const run = async (
    routes: typeof condominiumDeletionRoutes,
    path: string,
    keys: string[] = ['proofs/a.pdf', 'docs/b.pdf'],
  ) => {
    const calls: Array<{ name: string; authorization: string | null; body: unknown }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        const name = String(url).split('/rpc/')[1] ?? '';
        calls.push({
          name,
          authorization: new Headers(init.headers).get('Authorization'),
          body: JSON.parse(String(init.body)),
        });
        if (name.endsWith('condominium_deletion')) {
          return Response.json([
            {
              job_id: '00000000-0000-4000-8000-0000000000j1',
              deleted_condominium_id: '00000000-0000-4000-8000-0000000000c1',
              deleted_condominium_name: 'Torre Uno',
              storage_object_count: keys.length,
              storage_keys: keys,
            },
          ]);
        }
        return Response.json(true);
      }),
    );
    const deleted: string[][] = [];
    const app = new Hono<{ Variables: { token: string; userId: string } }>();
    app.use('*', async (c, next) => {
      c.set('token', 'session-of-the-caller');
      c.set('userId', 'caller');
      await next();
    });
    app.route('/', routes as never);
    const response = await app.request(
      path,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmation: 'ELIMINAR Torre Uno' }),
      },
      {
        SUPABASE_URL: 'https://project.example.invalid',
        SUPABASE_ANON_KEY: 'anon',
        PAYMENT_PROOFS: { delete: async (batch: string[]) => void deleted.push(batch) },
      },
    );
    return { response, calls, deleted };
  };

  it('the platform route asks the platform RPC, as the caller, and cleans exactly the reported keys', async () => {
    const { response, calls, deleted } = await run(
      platformCondominiumDeletionRoutes,
      '/condominiums/00000000-0000-4000-8000-0000000000c1/delete',
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      deleted: true,
      storageCleanup: 'completed',
      deletedStorageObjects: 2,
    });
    expect(calls.map((call) => call.name)).toEqual([
      'platform_request_condominium_deletion',
      'finish_condominium_deletion_storage_cleanup',
    ]);
    expect(calls.every((call) => call.authorization === 'Bearer session-of-the-caller')).toBe(true);
    expect(calls[0]!.body).toEqual({
      target_condominium_id: '00000000-0000-4000-8000-0000000000c1',
      confirmation_value: 'ELIMINAR Torre Uno',
    });
    expect(deleted).toEqual([['proofs/a.pdf', 'docs/b.pdf']]);
  });

  it('the danger zone keeps the owner RPC', async () => {
    const { response, calls } = await run(
      condominiumDeletionRoutes,
      '/00000000-0000-4000-8000-0000000000c1/danger-zone/delete',
      [],
    );
    expect(response.status).toBe(200);
    expect(calls[0]!.name).toBe('request_condominium_deletion');
  });

  it('mounts the platform route under /v1/platform', async () => {
    const source = await readFile(new URL('./index.ts', import.meta.url), 'utf8');
    expect(source).toContain("app.route('/v1/platform', platformCondominiumDeletionRoutes)");
  });
});
