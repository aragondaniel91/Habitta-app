// Restore of one document object from a verified backup copy (BDR, Super Admin only).
//
// A recovery reference is only a name: PostgreSQL decides, for the caller's session, whether the
// request exists, is for documents, is authorized and still valid, and whether the key is a kept
// document of that request's condominium (platform_authorize_object_restore_v1). It returns the
// checksum recorded when the document was uploaded; only bytes that match it are written.
//
// The write is a conditional create in R2 (If-None-Match: *): it succeeds only if no object
// exists at the key, atomically, so an existing document (evidence) is never overwritten, not
// even by two restores racing each other. A failed or unanswered write is never followed by an
// unconditional one: the Worker looks at what is there and reports; if it cannot tell, it stops.
import { Hono } from 'hono';
import type { Context } from 'hono';
import type { NotificationBindings } from './notifications/types';

type Variables = { token: string; userId: string };
type AppEnvironment = { Bindings: NotificationBindings; Variables: Variables };

export const DOCUMENT_PREFIXES = [
  'payments/',
  'community-documents/',
  'maintenance/',
  'expenses/',
  'announcements/',
  'governance/',
  'requests/',
];
// Attachments are at most 20 MiB (size_bytes checks); a little room for larger historic files.
const MAX_RESTORE_BYTES = 25 * 1024 * 1024;

export const isRestorableKey = (key: string) =>
  key.length >= 3 &&
  key.length <= 500 &&
  DOCUMENT_PREFIXES.some((prefix) => key.startsWith(prefix)) &&
  !key.split('/').some((part) => part === '' || part === '.' || part === '..') &&
  // eslint-disable-next-line no-control-regex -- control characters are what is refused
  !/[\u0000-\u001f\u007f\\]/.test(key);

const hex = (buffer: ArrayBuffer) =>
  Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('');

const rpc = (c: Context<AppEnvironment>, name: string, payload: Record<string, unknown>) =>
  fetch(`${c.env.SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: {
      apikey: c.env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${c.get('token')}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

type Grant = { request_id: string; reference: string; object_key: string; sha256: string };
type Outcome =
  'restored' | 'already_present' | 'refused_existing' | 'checksum_mismatch' | 'uncertain';

export const recoveryObjectRoutes = new Hono<AppEnvironment>();

recoveryObjectRoutes.post('/recovery/objects/restore', async (c) => {
  const reference = c.req.query('reference') ?? '';
  const key = c.req.query('key') ?? '';
  if (!/^REC-[A-Z0-9]{8}$/.test(reference)) return c.json({ error: 'invalid_reference' }, 400);
  if (!isRestorableKey(key)) return c.json({ error: 'invalid_key' }, 400);

  // 1. Authorization, validity and scope, decided by the database for this Super Admin.
  const authorization = await rpc(c, 'platform_authorize_object_restore_v1', {
    p_reference: reference,
    p_object_key: key,
  });
  const granted = (await authorization.json().catch(() => null)) as
    (Grant & { code?: string; hint?: string }) | null;
  if (!authorization.ok || !granted || !/^[0-9a-f]{64}$/.test(granted.sha256 ?? '')) {
    const status = authorization.status === 401 || authorization.status === 403 ? 403 : 409;
    return c.json({ error: granted?.hint ?? 'not_authorized' }, status);
  }

  const report = (result: Outcome, sha256?: string) =>
    rpc(c, 'platform_record_object_restore_v1', {
      p_reference: reference,
      p_object_key: key,
      p_result: result,
      p_sha256: sha256 ?? null,
    }).catch(() => undefined);

  // 2. Only the bytes the database recorded.
  const declared = Number(c.req.header('Content-Length') ?? '0');
  if (declared > MAX_RESTORE_BYTES) return c.json({ error: 'too_large' }, 413);
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  if (!bytes.length || bytes.length > MAX_RESTORE_BYTES)
    return c.json({ error: 'invalid_body' }, 400);
  const sha256 = hex(await crypto.subtle.digest('SHA-256', bytes));
  if (sha256 !== granted.sha256) {
    await report('checksum_mismatch', sha256);
    return c.json({ error: 'checksum_mismatch' }, 409);
  }

  // What is at the key now, when the answer matters: null = nothing, undefined = unknown.
  const present = async () => {
    try {
      const head = await c.env.PAYMENT_PROOFS.head(key);
      if (!head) return null;
      const stored = head.checksums?.sha256;
      return { identical: stored ? hex(stored) === sha256 : false };
    } catch {
      return undefined;
    }
  };

  // 3. Conditional create: written only if nothing exists at the key, atomically in R2.
  let written: R2Object | null;
  try {
    written = await c.env.PAYMENT_PROOFS.put(key, bytes, {
      onlyIf: new Headers({ 'If-None-Match': '*' }),
      sha256,
      customMetadata: { recovery_request: reference },
    });
  } catch {
    // Transport error: the write may or may not have happened. Never write again; look.
    const now = await present();
    if (now?.identical) {
      await report('already_present', sha256);
      return c.json({ result: 'already_present', sha256 }, 200);
    }
    await report('uncertain', sha256);
    return c.json(
      {
        error: now === null ? 'storage_unavailable_not_written' : 'restore_uncertain',
        detail:
          now === null
            ? 'Nothing was written; the restore can be retried.'
            : 'The storage did not confirm the result. Stopped without writing again.',
      },
      503,
    );
  }
  if (written === null) {
    // An object exists: it is never replaced. Identical bytes mean the restore already happened.
    const now = await present();
    if (now?.identical) {
      await report('already_present', sha256);
      return c.json({ result: 'already_present', sha256 }, 200);
    }
    await report('refused_existing', sha256);
    return c.json({ error: 'object_exists' }, 409);
  }
  await report('restored', sha256);
  return c.json({ result: 'restored', sha256, etag: written.etag }, 201);
});
