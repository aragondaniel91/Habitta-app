/*
 * Website & Marketing: the one read mihabitta.com makes to render itself. It combines the public
 * commercial catalogue (plans, trial length, promotions marked for the website) with the content
 * version that is live now. Both come from anon-callable, public-by-design RPCs; drafts and
 * scheduled versions are unreachable from here. The site falls back to /public/v1/plans and to its
 * static Spanish copy when this endpoint is unavailable, so a failure never blanks the website.
 */
import { Hono } from 'hono';
import { z } from 'zod';
import type { NotificationBindings } from './notifications/types';

const capabilitySchema = z.object({
  code: z.string().min(1),
  domain: z.string().min(1),
  name: z.string().min(1),
});

const planSchema = z.object({
  code: z.string().min(1),
  name: z.string().min(1),
  catalog_monthly_usd: z.number().positive(),
  catalog_annual_usd: z.number().positive(),
  default_unit_limit: z.number().int().positive(),
  sort_order: z.number().int(),
  self_service: z.boolean(),
  capabilities: z.array(capabilitySchema),
});

const promotionSchema = z.object({
  code: z.string().regex(/^[A-Z0-9][A-Z0-9_-]{2,31}$/),
  kind: z.enum(['percentage', 'fixed']),
  percentage_off: z.number().positive().max(100).nullable(),
  fixed_amount: z.number().positive().nullable(),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .nullable(),
  duration_months: z.number().int().min(1).max(24),
  valid_until: z.string().nullable(),
  eligible_plan_codes: z.array(z.string()).nullable(),
  eligible_billing_periods: z.array(z.enum(['monthly', 'annual'])).nullable(),
  label_es: z.string().min(1),
  label_en: z.string().nullable(),
  // Computed by the database with the checkout's own discount function.
  prices: z.array(
    z.object({
      plan_code: z.string().min(1),
      billing_period: z.enum(['monthly', 'annual']),
      amount: z.number().nonnegative(),
    }),
  ),
});

const catalogSchema = z.object({
  currency: z.literal('USD'),
  trial_days: z.number().int().min(1).max(365),
  plans: z.array(planSchema),
  promotions: z.array(promotionSchema),
});

const contentSchema = z
  .object({
    version_number: z.number().int().positive(),
    published_at: z.string(),
    content: z.record(z.unknown()),
  })
  .nullable();

export type PublicWebsitePayload = {
  catalog: z.infer<typeof catalogSchema>;
  content: z.infer<typeof contentSchema>;
};

export const publicWebsiteRoutes = new Hono<{ Bindings: NotificationBindings }>();

const callPublicRpc = (env: NotificationBindings, name: string) =>
  fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: {
      apikey: env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${env.SUPABASE_ANON_KEY}`,
      'Content-Type': 'application/json',
    },
    body: '{}',
  });

const readJson = async (response: Response): Promise<unknown> => {
  if (!response.ok) throw new Error(`rpc ${response.status}`);
  return response.json();
};

publicWebsiteRoutes.get('/v1/website', async (c) => {
  const [catalogResult, contentResult] = await Promise.allSettled([
    callPublicRpc(c.env, 'get_public_commercial_catalog_v1').then(readJson),
    callPublicRpc(c.env, 'get_published_website_content_v1').then(readJson),
  ]);

  const catalog =
    catalogResult.status === 'fulfilled' ? catalogSchema.safeParse(catalogResult.value) : null;
  if (!catalog?.success) {
    c.header('Cache-Control', 'no-store');
    return c.json({ error: 'Website catalogue unavailable' }, 503);
  }

  // Content is optional: without a valid live version the site keeps its static copy.
  const content =
    contentResult.status === 'fulfilled' ? contentSchema.safeParse(contentResult.value) : null;

  // Always revalidated: a publication, a scheduled version reaching its time, a price change or a
  // deactivated promotion must be what the next visitor (and the founder checking it) sees.
  c.header('Cache-Control', 'public, max-age=0, must-revalidate');
  return c.json({
    catalog: catalog.data,
    content: content?.success ? content.data : null,
  } satisfies PublicWebsitePayload);
});
