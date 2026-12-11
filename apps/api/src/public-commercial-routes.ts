/*
 * CR-D: the website's demo request form. Anonymous by design, so it is rate-limited per caller in
 * the Worker and bounded per email in Postgres (submit_demo_request).
 */
import { Hono } from 'hono';
import { z } from 'zod';
import { withinRateLimit } from './http-security';
import type { NotificationBindings } from './notifications/types';

const demoSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(320),
  phone: z.string().trim().min(5).max(40).optional().or(z.literal('')),
  company: z.string().trim().min(2).max(160).optional().or(z.literal('')),
  units: z.coerce.number().int().min(1).max(100000).optional(),
  message: z.string().trim().max(2000).optional().or(z.literal('')),
  // Honeypot: real people leave it empty.
  website: z.string().max(0).optional().or(z.literal('')),
});

export const publicCommercialRoutes = new Hono<{ Bindings: NotificationBindings }>();

publicCommercialRoutes.post('/v1/demo-requests', async (c) => {
  const caller = c.req.header('CF-Connecting-IP') ?? 'unknown';
  if (!(await withinRateLimit(c.env.REQUEST_LIMIT, `demo:${caller}`))) {
    return c.json({ error: 'too_many_requests' }, 429);
  }
  const parsed = demoSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'invalid_request' }, 400);
  const input = parsed.data;
  if (input.website) return c.json({ received: true });
  const response = await fetch(`${c.env.SUPABASE_URL}/rest/v1/rpc/submit_demo_request`, {
    method: 'POST',
    headers: {
      apikey: c.env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${c.env.SUPABASE_ANON_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      p_contact_name: input.name,
      p_contact_email: input.email,
      p_contact_phone: input.phone || null,
      p_company_name: input.company || null,
      p_unit_count_estimate: input.units ?? null,
      p_message: input.message || null,
    }),
  });
  if (response.status === 429 || !response.ok) {
    const payload = (await response.json().catch(() => null)) as { code?: string } | null;
    if (payload?.code === '54000') return c.json({ error: 'too_many_requests' }, 429);
    return c.json({ error: 'demo_request_failed' }, 502);
  }
  return c.json({ received: true, reference: await response.json() });
});
