// Private download of a finished condominium data export. The database authorizes every download
// with the caller's own session (so a revoked role loses access at once, and the attempt is
// audited); the Worker then streams the object from private R2. No public or signed URL exists.
import { Hono } from 'hono';
import type { Context } from 'hono';
import { uuidSchema } from '@habitta/validation';
import type { NotificationBindings } from './notifications/types';

type Variables = { token: string; userId: string };
type Environment = { Bindings: NotificationBindings; Variables: Variables };
type AppContext = Context<Environment>;
type Authorization = {
  condominium_id: string;
  object_key: string;
  file_name: string | null;
  byte_size: number | null;
  sha256: string;
};

const authorize = (c: AppContext, jobId: string) =>
  fetch(`${c.env.SUPABASE_URL}/rest/v1/rpc/authorize_condominium_data_export_download_v1`, {
    method: 'POST',
    headers: {
      apikey: c.env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${c.get('token')}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ p_job: jobId }),
  });

const attachmentName = (value: string | null) =>
  (value ?? 'habitta-datos.zip').replace(/[^\w.-]+/g, '_').slice(0, 120) || 'habitta-datos.zip';

export const dataExportRoutes = new Hono<Environment>();

dataExportRoutes.get('/:id/data-exports/:jobId/download', async (c) => {
  const condominiumId = uuidSchema.parse(c.req.param('id'));
  const jobId = uuidSchema.parse(c.req.param('jobId'));
  const response = await authorize(c, jobId);
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { hint?: string } | null;
    if (body?.hint === 'export_expired') return c.json({ error: 'Export expired' }, 410);
    return c.json({ error: 'Forbidden' }, response.status === 401 ? 401 : 403);
  }
  const grant = (await response.json()) as Authorization;
  // The route's condominium must be the export's; the key must sit under that condominium.
  if (
    grant.condominium_id !== condominiumId ||
    !grant.object_key.startsWith(`exports/${condominiumId}/${jobId}/`)
  )
    return c.json({ error: 'Forbidden' }, 403);
  const object = await c.env.PAYMENT_PROOFS.get(grant.object_key);
  if (!object) return c.json({ error: 'Export unavailable' }, 410);
  if (grant.byte_size !== null && object.size !== grant.byte_size)
    return c.json({ error: 'Export integrity check failed' }, 409);
  return new Response(object.body, {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Length': String(object.size),
      'Content-Disposition': `attachment; filename="${attachmentName(grant.file_name)}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Habitta-Export-SHA256': grant.sha256,
    },
  });
});
