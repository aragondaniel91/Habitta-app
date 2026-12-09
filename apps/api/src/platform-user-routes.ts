/*
 * CR-C Super Admin account support. Postgres authorizes the Platform Admin and writes the audit
 * (platform_authorize_user_action) before the Worker touches Supabase Auth with the service role.
 * No suspension of platform admins or of oneself; recovery reuses the app's own reset flow.
 */
import { Hono } from 'hono';
import type { Context } from 'hono';
import { z } from 'zod';
import type { NotificationBindings } from './notifications/types';

type Variables = { token: string; userId: string };
type AppEnvironment = { Bindings: NotificationBindings; Variables: Variables };

const authorize = async (
  c: Context<AppEnvironment>,
  userId: string,
  action: string,
  reason: string | null,
) => {
  const response = await fetch(`${c.env.SUPABASE_URL}/rest/v1/rpc/platform_authorize_user_action`, {
    method: 'POST',
    headers: {
      apikey: c.env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${c.get('token')}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ p_user: userId, p_action: action, p_reason: reason }),
  });
  const payload = (await response.json().catch(() => null)) as string | { message?: string } | null;
  if (!response.ok || typeof payload !== 'string') {
    const message = payload && typeof payload === 'object' ? (payload.message ?? '') : '';
    return {
      ok: false as const,
      status: message.includes('platform administrator required') ? 403 : 400,
      message,
    };
  }
  return { ok: true as const, email: payload };
};

const reasonSchema = z.object({ reason: z.string().trim().max(300).optional() });

export const platformUserRoutes = new Hono<AppEnvironment>();

platformUserRoutes.post('/users/:userId/recovery', async (c) => {
  const userId = z.string().uuid().parse(c.req.param('userId'));
  const { reason } = reasonSchema.parse(await c.req.json().catch(() => ({})));
  const authorized = await authorize(c, userId, 'password_recovery', reason ?? null);
  if (!authorized.ok)
    return c.json({ error: authorized.message || 'not_allowed' }, authorized.status as 400 | 403);
  const redirect = new URL(
    '/reset-password',
    c.env.APP_BASE_URL || 'https://app.mihabitta.com',
  ).toString();
  const response = await fetch(
    `${c.env.SUPABASE_URL}/auth/v1/recover?redirect_to=${encodeURIComponent(redirect)}`,
    {
      method: 'POST',
      headers: { apikey: c.env.SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: authorized.email }),
    },
  );
  if (!response.ok) return c.json({ error: 'recovery_email_failed' }, 502);
  return c.json({ sent: true });
});

const setBan = async (c: Context<AppEnvironment>, userId: string, banDuration: string) =>
  fetch(`${c.env.SUPABASE_URL}/auth/v1/admin/users/${userId}`, {
    method: 'PUT',
    headers: {
      apikey: c.env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${c.env.SUPABASE_SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ ban_duration: banDuration }),
  });

platformUserRoutes.post('/users/:userId/suspend', async (c) => {
  const userId = z.string().uuid().parse(c.req.param('userId'));
  const { reason } = z
    .object({ reason: z.string().trim().min(5).max(300) })
    .parse(await c.req.json());
  const authorized = await authorize(c, userId, 'suspend', reason);
  if (!authorized.ok)
    return c.json({ error: authorized.message || 'not_allowed' }, authorized.status as 400 | 403);
  // Long ban rather than deletion: reversible, and the account's history stays intact.
  const response = await setBan(c, userId, '876000h');
  if (!response.ok) return c.json({ error: 'suspend_failed' }, 502);
  return c.json({ suspended: true });
});

platformUserRoutes.post('/users/:userId/reactivate', async (c) => {
  const userId = z.string().uuid().parse(c.req.param('userId'));
  const { reason } = reasonSchema.parse(await c.req.json().catch(() => ({})));
  const authorized = await authorize(c, userId, 'reactivate', reason ?? null);
  if (!authorized.ok)
    return c.json({ error: authorized.message || 'not_allowed' }, authorized.status as 400 | 403);
  const response = await setBan(c, userId, 'none');
  if (!response.ok) return c.json({ error: 'reactivate_failed' }, 502);
  return c.json({ reactivated: true });
});
