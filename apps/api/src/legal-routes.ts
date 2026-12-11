/*
 * CR-B legal documents. Two independent switches must both say 'enforced' before anything is
 * recorded: the Worker's LEGAL_ACCEPTANCE_MODE (absent = 'off', which is how production ships)
 * and the database setting managed from Super Admin. The database also refuses drafts on its own.
 */
import { Hono } from 'hono';
import type { Context } from 'hono';
import { z } from 'zod';
import type { NotificationBindings } from './notifications/types';

export type LegalBindings = NotificationBindings;
type LegalMode = 'off' | 'preview' | 'enforced';

const MODES: LegalMode[] = ['off', 'preview', 'enforced'];
const normalizeMode = (value: string | null | undefined): LegalMode => {
  const mode = (value ?? '').trim().toLowerCase();
  return (MODES as string[]).includes(mode) ? (mode as LegalMode) : 'off';
};

/** The stricter of the two switches wins ('off' < 'preview' < 'enforced'). */
export const effectiveLegalMode = (workerMode: string | undefined, databaseMode: string | null) => {
  const worker = normalizeMode(workerMode);
  const database = normalizeMode(databaseMode);
  return MODES[Math.min(MODES.indexOf(worker), MODES.indexOf(database))] as LegalMode;
};

const anonRpc = (env: LegalBindings, name: string, body: unknown) =>
  fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: {
      apikey: env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${env.SUPABASE_ANON_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

const databaseMode = async (env: LegalBindings) => {
  const response = await anonRpc(env, 'get_legal_acceptance_mode', {});
  if (!response.ok) return 'off';
  return ((await response.json().catch(() => 'off')) as string) ?? 'off';
};

/* Public: what the website and the signup screens show. Never drafts. */
export const publicLegalRoutes = new Hono<{ Bindings: LegalBindings }>();

publicLegalRoutes.get('/v1/legal/current', async (c) => {
  const language = z.enum(['es', 'en']).catch('es').parse(c.req.query('lang'));
  const [documents, mode] = await Promise.all([
    anonRpc(c.env, 'get_current_legal_documents', { p_language: language }),
    databaseMode(c.env),
  ]);
  if (!documents.ok) {
    c.header('Cache-Control', 'no-store');
    return c.json({ error: 'legal_unavailable' }, 503);
  }
  c.header('Cache-Control', 'public, max-age=300');
  return c.json({
    mode: effectiveLegalMode(c.env.LEGAL_ACCEPTANCE_MODE, mode),
    documents: await documents.json(),
  });
});

type Variables = { token: string; userId: string };
type AuthedContext = Context<{ Bindings: LegalBindings; Variables: Variables }>;

const userRpc = (c: AuthedContext, name: string, body: unknown) =>
  fetch(`${c.env.SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: {
      apikey: c.env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${c.get('token')}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

export const legalRoutes = new Hono<{ Bindings: LegalBindings; Variables: Variables }>();

legalRoutes.get('/status', async (c) => {
  const response = await userRpc(c, 'get_my_legal_acceptance_status', { p_language: 'es' });
  if (!response.ok) return c.json({ error: 'legal_status_failed' }, 400);
  const rows = (await response.json()) as { enforcement: string; needs_acceptance: boolean }[];
  const mode = effectiveLegalMode(
    c.env.LEGAL_ACCEPTANCE_MODE,
    rows[0]?.enforcement ?? (await databaseMode(c.env)),
  );
  return c.json({
    mode,
    documents: rows.map((row) => ({
      ...row,
      needs_acceptance: mode === 'enforced' && row.needs_acceptance,
    })),
  });
});

const acceptanceSchema = z.object({
  documentIds: z.array(z.string().uuid()).min(1).max(4),
  context: z.enum([
    'signup',
    'admin_invitation',
    'customer_invitation',
    'resident_invitation',
    'reacceptance',
  ]),
  invitationId: z.string().uuid().optional(),
});

legalRoutes.post('/acceptances', async (c) => {
  const input = acceptanceSchema.parse(await c.req.json());
  if (effectiveLegalMode(c.env.LEGAL_ACCEPTANCE_MODE, await databaseMode(c.env)) !== 'enforced') {
    // Switched off (production today): nothing is recorded and nothing is claimed.
    return c.json({ recorded: false, mode: 'not_enforced' });
  }
  const response = await userRpc(c, 'accept_legal_documents', {
    p_document_ids: input.documentIds,
    p_context: input.context,
    // Minimal browser information, stored only if the database setting allows it (CR-D03).
    p_user_agent: (c.req.header('User-Agent') ?? '').slice(0, 300) || null,
    p_invitation: input.invitationId ?? null,
  });
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { message?: string } | null;
    return c.json({ error: payload?.message ?? 'legal_acceptance_failed' }, 400);
  }
  return c.json({ recorded: true, acceptances: await response.json() });
});
