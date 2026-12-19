import { Hono } from 'hono';
import type { Context } from 'hono';
import { z } from 'zod';
import {
  condominiumInputSchema,
  organizationInputSchema,
  personInputSchema,
  ownerInputSchema,
  occupancyInputSchema,
  invitationInputSchema,
  chargeConceptSchema,
  receivableSchema,
  batchSchema,
  chargeWithInstallmentPlansSchema,
  openingBalancesSchema,
  reverseReceivableSchema,
  paymentMethodSchema,
  paymentMethodUpdateSchema,
  sanitizePaymentMethodDetails,
  paymentDraftSchema,
  paymentUpdateSchema,
  paymentReasonSchema,
  approvePaymentSchema,
  paymentAllocationIntentSchema,
  notificationPreferencesSchema,
  notificationSettingsSchema,
  lateFeeSettingsSchema,
  serviceRequestCategoryInputSchema,
  serviceRequestCategoryUpdateSchema,
  serviceRequestCreateSchema,
  serviceRequestUpdateSchema,
  serviceRequestCommentSchema,
  serviceRequestCancelSchema,
  serviceRequestListQuerySchema,
  announcementCreateSchema,
  announcementUpdateSchema,
  announcementListQuerySchema,
  announcementScheduleSchema,
  announcementActionSchema,
  uuidSchema,
} from '@habitta/validation';
import { adminInvitationRoutes } from './admin-invitations';
import { customerInvitationRoutes } from './customer-invitation-routes';
import { platformCondominiumDeletionRoutes } from './condominium-deletion-routes';
import { operationsRoutes } from './operations-routes';
import { importRoutes } from './import-routes';
import { privateDocumentRoutes } from './private-document-routes';
import { treasuryRoutes } from './treasury-routes';
import { financialExportRoutes } from './financial-export-routes';
import { dataExportRoutes } from './data-export-routes';
import { peopleRelationshipRoutes } from './people-relationships-routes';
import { recurringDuesRoutes } from './recurring-dues-routes';
import { receivablesC2Routes } from './receivables-c2-routes';
import { unitsDirectoryRoutes } from './units-directory-routes';
import { c3RolesRoutes } from './c3-roles-routes';
import { tenancyRoutes } from './tenancy-routes';
import { paymentProviderRoutes } from './payment-provider-routes';
import { legalRoutes } from './legal-routes';
import { platformUserRoutes } from './platform-user-routes';
import { recoveryObjectRoutes } from './recovery-object-routes';
import { withinRateLimit } from './http-security';
import { attachPaymentActorNames } from './payment-actor-names';
import { attachPaymentChargeConceptNames } from './payment-charge-concepts';
import { buildReviewQueueQuery } from './payment-review-query';
import { registerPaymentAgreementRoutes } from './payment-agreement-routes';
import { consumeNotificationQueue, runScheduled } from './notifications/worker';
import type { NotificationBindings, NotificationQueueMessage } from './notifications/types';
import {
  paymentReceiptSpec,
  unitStatementSpec,
  type ReceiptData,
  type UnitStatementRow,
} from './documents/financial-specs';
import { documentResponse, parseDocumentFormat } from './documents/render';

type Bindings = NotificationBindings;
type Variables = { token: string; userId: string };
export const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();
app.onError((error, c) =>
  c.json(
    { error: error.name === 'ZodError' ? 'Invalid identifier' : 'Request failed' },
    error.name === 'ZodError' ? 400 : 500,
  ),
);
app.get('/health', (c) =>
  c.json({
    status: 'ok' as const,
    environment: c.env?.APP_ENV ?? 'development',
    commit: c.env?.BUILD_COMMIT ?? 'unknown',
    version: c.env?.APP_VERSION ?? 'unknown',
    buildTimestamp: c.env?.BUILD_TIMESTAMP ?? 'unknown',
    notificationsEmailMode: c.env?.NOTIFICATIONS_EMAIL_MODE ?? 'disabled',
  }),
);
app.use('/v1/*', async (c, n) => {
  const token = c.req.header('Authorization')?.replace('Bearer ', '');
  if (!token) return c.json({ error: 'Unauthorized' }, 401);
  const r = await fetch(`${c.env.SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: c.env.SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` },
  });
  if (!r.ok) return c.json({ error: 'Unauthorized' }, 401);
  c.set('token', token);
  c.set('userId', ((await r.json()) as { id: string }).id);
  await n();
});
app.route('/', tenancyRoutes);
app.route('/v1/condominiums', adminInvitationRoutes);
app.route('/v1/platform', customerInvitationRoutes);
app.route('/v1/platform', platformUserRoutes);
app.route('/v1/platform', recoveryObjectRoutes);
app.route('/v1/platform', platformCondominiumDeletionRoutes);
app.route('/v1/legal', legalRoutes);
app.route('/v1/condominiums', operationsRoutes);
app.route('/v1/condominiums', importRoutes);
app.route('/v1/condominiums', privateDocumentRoutes);
app.route('/v1/condominiums', treasuryRoutes);
app.route('/v1/condominiums', financialExportRoutes);
app.route('/v1/condominiums', dataExportRoutes);
app.route('/v1/condominiums', peopleRelationshipRoutes);
app.route('/v1/condominiums', recurringDuesRoutes);
// Before the generic /receivables/:receivableId route below, so its static paths win.
app.route('/v1/condominiums', receivablesC2Routes);
app.route('/v1/condominiums', unitsDirectoryRoutes);
app.route('/v1/condominiums', c3RolesRoutes);
// Commercial Readiness CR-P: condominium payment providers (Stripe Connect direct charges).
app.route('/v1/condominiums', paymentProviderRoutes);
registerPaymentAgreementRoutes(app.basePath('/v1/condominiums'));
const rest = (
  c: Context<{ Bindings: Bindings; Variables: Variables }>,
  path: string,
  init: RequestInit = {},
) =>
  fetch(`${c.env.SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: c.env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${c.get('token')}`,
      Prefer: 'return=representation',
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
// Zod schemas are intentionally supplied by each route; this keeps the response helper generic.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (c: any, s: any) => {
  const p = s.safeParse(await c.req.json());
  return p.success ? p.data : c.json({ error: p.error.flatten() }, 400);
};
// The web app needs the caller's own roles to decide which modules to offer. RLS already limits
// both tables to the caller's rows, so this exposes nothing the browser could not read directly.
app.get('/v1/memberships', async (c) => {
  const [condominium, organization] = await Promise.all([
    rest(c, 'condominium_memberships?select=condominium_id,role'),
    rest(c, 'organization_memberships?select=organization_id,role'),
  ]);
  if (!condominium.ok || !organization.ok) return c.json({ error: 'Request failed' }, 403);
  return c.json({
    condominiums: await condominium.json(),
    organizations: await organization.json(),
  });
});
app.get('/v1/organizations', async (c) =>
  c.json(await (await rest(c, 'organizations?select=*&order=created_at')).json()),
);
app.post('/v1/organizations', async (c) => {
  const p = await body(c, organizationInputSchema);
  if (p instanceof Response) return p;
  const r = await fetch(`${c.env.SUPABASE_URL}/rest/v1/rpc/create_organization_with_condominium`, {
    method: 'POST',
    headers: {
      apikey: c.env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${c.get('token')}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      organization_name: p.name,
      condominium_name: p.condominiumName ?? null,
    }),
  });
  return c.json(await r.json(), r.ok ? 201 : 400);
});
app.get('/v1/condominiums', async (c) =>
  c.json(await (await rest(c, 'condominiums?select=*&order=name')).json()),
);
app.post('/v1/condominiums', async (c) => {
  const p = await body(c, condominiumInputSchema);
  if (p instanceof Response) return p;
  const r = await fetch(`${c.env.SUPABASE_URL}/rest/v1/rpc/create_condominium`, {
    method: 'POST',
    headers: {
      apikey: c.env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${c.get('token')}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      target_organization_id: p.organizationId,
      condominium_name: p.name,
    }),
  });
  const result = await r.json();
  return c.json(result, r.ok ? 201 : 400);
});
app.get('/v1/condominiums/:id', async (c) =>
  c.json(
    await (
      await rest(c, `condominiums?id=eq.${uuidSchema.parse(c.req.param('id'))}&select=*`)
    ).json(),
  ),
);
const collectionConnectorCreateSchema = z.object({
  providerKey: z.string().regex(/^[a-z0-9][a-z0-9_-]{1,31}$/),
  countryCode: z.string().regex(/^[A-Z]{2}$/),
  displayLabel: z.string().trim().min(1).max(120),
  environment: z.enum(['sandbox', 'production']),
  condominiumIds: z.array(uuidSchema).min(1).max(100),
});
// Metadata-only connector endpoints. Database RPCs authorize and audit each mutation; the API
// forwards the caller token and never possesses provider credentials or a service-role path.
app.get('/v1/condominiums/:id/collection-connectors/catalog', async (c) => {
  uuidSchema.parse(c.req.param('id'));
  const r = await rest(
    c,
    'collection_provider_catalog?select=provider_key,country_code,display_name,capabilities,lifecycle_status,reviewed_at&order=display_name,country_code',
  );
  return c.json(await r.json(), r.ok ? 200 : 403);
});
app.get('/v1/condominiums/:id/collection-connectors', async (c) => {
  const condominiumId = uuidSchema.parse(c.req.param('id'));
  const r = await rest(
    c,
    `condominium_collection_provider_connection_assignments?condominium_id=eq.${condominiumId}&select=condominium_collection_provider_connections(id,provider_key,display_label,environment,connection_status,connector_country_code,created_at)`,
  );
  return c.json(await r.json(), r.ok ? 200 : 403);
});
app.post('/v1/condominiums/:id/collection-connectors', async (c) => {
  const p = await body(c, collectionConnectorCreateSchema);
  if (p instanceof Response) return p;
  const condominiumId = uuidSchema.parse(c.req.param('id'));
  if (!p.condominiumIds.includes(condominiumId))
    return c.json({ error: 'Selected condominium is required' }, 400);
  const organization = await rest(c, `condominiums?id=eq.${condominiumId}&select=organization_id`);
  const organizations = (await organization.json()) as { organization_id?: string }[];
  if (!organization.ok || !organizations[0]?.organization_id)
    return c.json({ error: 'Condominium not found' }, 404);
  const r = await rest(c, 'rpc/create_collection_provider_connection', {
    method: 'POST',
    body: JSON.stringify({
      target_organization: organizations[0].organization_id,
      target_provider_key: p.providerKey,
      target_country_code: p.countryCode,
      target_display_label: p.displayLabel,
      target_environment: p.environment,
      target_condominiums: p.condominiumIds,
    }),
  });
  return c.json(await r.json(), r.ok ? 201 : 403);
});
app.post('/v1/condominiums/:id/collection-connectors/:connectionId/disable', async (c) => {
  uuidSchema.parse(c.req.param('id'));
  const r = await rest(c, 'rpc/disable_collection_provider_connection', {
    method: 'POST',
    body: JSON.stringify({ target_connection: uuidSchema.parse(c.req.param('connectionId')) }),
  });
  return c.json(await r.json(), r.ok ? 200 : 403);
});
// NOTE (HAB-483 cleanup): the legacy inline buildings/units GET+POST+PATCH handlers that used to
// live here were removed — they were dead code, unreachable because `structure-routes.ts` (mounted
// via `adminInvitationRoutes` earlier in this file) already registers the same paths and Hono
// dispatches to the first matching handler. `structure-routes.ts` is the live implementation and
// also handles unit-code conflicts (409) and not-found (404), which this dead copy never did.
const unitExistsInCondominium = async (
  c: Context<{ Bindings: Bindings; Variables: Variables }>,
  condominiumId: string,
  unitId: string,
) => {
  const response = await rest(
    c,
    `units?id=eq.${unitId}&condominium_id=eq.${condominiumId}&select=id`,
  );
  if (!response.ok) return false;
  return Boolean(((await response.json()) as unknown[])[0]);
};

const listUnitRelationships =
  (table: 'unit_owners' | 'unit_occupancies') =>
  async (c: Context<{ Bindings: Bindings; Variables: Variables }>) => {
    const condominiumId = uuidSchema.parse(c.req.param('id'));
    const unitId = uuidSchema.parse(c.req.param('unitId'));
    if (!(await unitExistsInCondominium(c, condominiumId, unitId)))
      return c.json({ error: 'Unit not found' }, 404);
    const response = await rest(c, `${table}?unit_id=eq.${unitId}&select=*`);
    return c.json(await response.json(), response.ok ? 200 : 400);
  };
// NOTE (HAB-483 cleanup): the legacy `app.get('/v1/condominiums/:id/people', list(...))` that used
// to live here was removed. It was dead code: `admin-invitations.ts` registers the same path earlier
// (see the comment there) specifically to shadow this generic list helper.
app.post('/v1/condominiums/:id/people', async (c) => {
  const p = await body(c, personInputSchema);
  if (p instanceof Response) return p;
  const r = await rest(c, 'people', {
    method: 'POST',
    body: JSON.stringify({
      condominium_id: uuidSchema.parse(c.req.param('id')),
      first_name: p.firstName,
      last_name: p.lastName,
      email: p.email ?? null,
      phone: p.phone ?? null,
      document_type: p.documentType === '' ? null : (p.documentType ?? null),
      document_number: p.documentNumber === '' ? null : (p.documentNumber ?? null),
      status: p.status,
      created_by: c.get('userId'),
    }),
  });
  return c.json(await r.json(), r.ok ? 201 : 400);
});
app.get('/v1/condominiums/:id/people/:personId', async (c) => {
  const r = await rest(
    c,
    `people?id=eq.${uuidSchema.parse(c.req.param('personId'))}&condominium_id=eq.${uuidSchema.parse(c.req.param('id'))}&select=*`,
  );
  return c.json(await r.json(), r.ok ? 200 : 400);
});
app.patch('/v1/condominiums/:id/people/:personId', async (c) => {
  const p = await body(c, personInputSchema.partial());
  if (p instanceof Response) return p;
  const r = await rest(
    c,
    `people?id=eq.${uuidSchema.parse(c.req.param('personId'))}&condominium_id=eq.${uuidSchema.parse(c.req.param('id'))}`,
    {
      method: 'PATCH',
      body: JSON.stringify({
        first_name: p.firstName,
        last_name: p.lastName,
        email: p.email,
        phone: p.phone,
        document_type: p.documentType === '' ? null : p.documentType,
        document_number: p.documentNumber === '' ? null : p.documentNumber,
        status: p.status,
      }),
    },
  );
  return c.json(await r.json(), r.ok ? 200 : 400);
});
app.get('/v1/condominiums/:id/units/:unitId/owners', listUnitRelationships('unit_owners'));
app.post('/v1/condominiums/:id/units/:unitId/owners', async (c) => {
  const p = await body(c, ownerInputSchema);
  if (p instanceof Response) return p;
  const condominiumId = uuidSchema.parse(c.req.param('id'));
  const unitId = uuidSchema.parse(c.req.param('unitId'));
  if (!(await unitExistsInCondominium(c, condominiumId, unitId)))
    return c.json({ error: 'Unit not found' }, 404);
  const r = await rest(c, 'unit_owners', {
    method: 'POST',
    body: JSON.stringify({
      unit_id: unitId,
      person_id: p.personId,
      ownership_percentage: p.ownershipPercentage ?? null,
      is_primary_contact: p.isPrimaryContact,
      starts_at: p.startsAt ?? undefined,
      created_by: c.get('userId'),
    }),
  });
  return c.json(await r.json(), r.ok ? 201 : 400);
});
app.get(
  '/v1/condominiums/:id/units/:unitId/occupancies',
  listUnitRelationships('unit_occupancies'),
);
app.post('/v1/condominiums/:id/units/:unitId/occupancies', async (c) => {
  const p = await body(c, occupancyInputSchema);
  if (p instanceof Response) return p;
  const condominiumId = uuidSchema.parse(c.req.param('id'));
  const unitId = uuidSchema.parse(c.req.param('unitId'));
  if (!(await unitExistsInCondominium(c, condominiumId, unitId)))
    return c.json({ error: 'Unit not found' }, 404);
  const r = await rest(c, 'unit_occupancies', {
    method: 'POST',
    body: JSON.stringify({
      unit_id: unitId,
      person_id: p.personId,
      occupancy_type: p.occupancyType,
      is_primary_contact: p.isPrimaryContact,
      starts_at: p.startsAt ?? undefined,
      created_by: c.get('userId'),
    }),
  });
  return c.json(await r.json(), r.ok ? 201 : 400);
});
const assignmentPatchSchema = z.object({
  isPrimaryContact: z.boolean().optional(),
  ownershipPercentage: z.number().positive().max(100).optional(),
  occupancyType: z
    .enum(['owner_occupant', 'tenant', 'family_member', 'authorized_occupant'])
    .optional(),
  endsAt: z.string().date().optional(),
});
async function patchAssignment(
  c: Context<{ Bindings: Bindings; Variables: Variables }>,
  table: 'unit_owners' | 'unit_occupancies',
  owner: boolean,
) {
  const p = await body(c, assignmentPatchSchema);
  if (p instanceof Response) return p;
  const assignmentId = uuidSchema.parse(c.req.param('assignmentId'));
  const condominiumId = uuidSchema.parse(c.req.param('id'));
  const check = await rest(
    c,
    `${table}?id=eq.${assignmentId}&select=unit_id,starts_at,units!inner(condominium_id)`,
  );
  const rows = (await check.json()) as {
    unit_id: string;
    starts_at: string;
    units: { condominium_id: string };
  }[];
  if (!check.ok || !rows[0] || rows[0].units.condominium_id !== condominiumId)
    return c.json({ error: 'Assignment not found' }, 404);
  if (p.endsAt && p.endsAt < rows[0].starts_at)
    return c.json({ error: 'ends_at must not precede starts_at' }, 400);
  // Attribute corrections are deliberately routed through audited database functions.  A close
  // remains a lifecycle event and is the only operation that supplies an end date.
  if (owner && p.ownershipPercentage !== undefined) {
    const r = await rest(c, 'rpc/correct_unit_owner_percentage', {
      method: 'POST',
      body: JSON.stringify({
        target: condominiumId,
        target_assignment: assignmentId,
        next_percentage: p.ownershipPercentage,
      }),
    });
    const result: unknown = await r.json().catch(() => null);
    const message =
      typeof result === 'object' && result !== null && 'message' in result
        ? String(result.message)
        : '';
    if (
      message.includes('unit ownership percentage total cannot exceed 100') ||
      message.includes('unit ownership percentage total above 100 must be strictly reduced')
    ) {
      return c.json(
        {
          error:
            'Los porcentajes conocidos de propiedad de esta unidad superan 100%. Corrige una relación existente reduciendo su porcentaje antes de aumentar o agregar otra.',
        },
        409,
      );
    }
    return c.json(result, r.ok ? 200 : 400);
  }
  if (!owner && p.occupancyType !== undefined) {
    const r = await rest(c, 'rpc/correct_unit_occupancy_type', {
      method: 'POST',
      body: JSON.stringify({
        target: condominiumId,
        target_assignment: assignmentId,
        next_type: p.occupancyType,
      }),
    });
    return c.json(await r.json(), r.ok ? 200 : 400);
  }
  const r = await rest(c, `${table}?id=eq.${assignmentId}`, {
    method: 'PATCH',
    body: JSON.stringify({
      is_primary_contact: p.isPrimaryContact,
      ends_at: p.endsAt,
      ...(owner ? { ownership_percentage: p.ownershipPercentage } : {}),
    }),
  });
  return c.json(await r.json(), r.ok ? 200 : 400);
}
app.patch('/v1/condominiums/:id/unit-owners/:assignmentId', (c) =>
  patchAssignment(c, 'unit_owners', true),
);
app.patch('/v1/condominiums/:id/unit-occupancies/:assignmentId', (c) =>
  patchAssignment(c, 'unit_occupancies', false),
);
app.post('/v1/condominiums/:id/invitations', async (c) => {
  if (!(await withinRateLimit(c.env.INVITATION_LIMIT, c.get('userId'))))
    return c.json({ error: 'Too many requests' }, 429);
  const p = await body(c, invitationInputSchema);
  if (p instanceof Response) return p;
  const token = crypto.randomUUID().replaceAll('-', '');
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  const tokenHash = [...new Uint8Array(hash)].map((x) => x.toString(16).padStart(2, '0')).join('');
  const r = await rest(c, 'invitations', {
    method: 'POST',
    body: JSON.stringify({
      condominium_id: uuidSchema.parse(c.req.param('id')),
      person_id: p.personId,
      unit_id: p.unitId ?? null,
      email: p.email,
      intended_role: p.intendedRole,
      token_hash: tokenHash,
      expires_at: p.expiresAt ?? new Date(Date.now() + 604800000).toISOString(),
      invited_by: c.get('userId'),
    }),
  });
  const result = await r.json();
  return c.json(
    {
      invitation: result,
      developmentUrl: c.env.SUPABASE_URL.includes('localhost') ? `/invite/${token}` : undefined,
    },
    r.ok ? 201 : 400,
  );
});
app.post('/v1/invitations/:token/accept', async (c) => {
  const r = await fetch(`${c.env.SUPABASE_URL}/rest/v1/rpc/accept_invitation`, {
    method: 'POST',
    headers: {
      apikey: c.env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${c.get('token')}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ raw_token: c.req.param('token') }),
  });
  return c.json(await r.json(), r.ok ? 200 : 400);
});
app.post('/v1/condominiums/:id/people/import/preview', async (c) => {
  const { csv } = (await c.req.json()) as { csv: string };
  const [header, ...rows] = csv
    .trim()
    .split(/\r?\n/)
    .map((row) => row.split(',').map((cell) => cell.trim()));
  const expected = [
    'unit_code',
    'first_name',
    'last_name',
    'email',
    'phone',
    'relationship',
    'ownership_percentage',
  ];
  if (!header || expected.some((value, index) => header[index] !== value))
    return c.json({ error: 'Invalid CSV headers' }, 400);
  const units = (await (
    await rest(c, `units?condominium_id=eq.${uuidSchema.parse(c.req.param('id'))}&select=code`)
  ).json()) as { code: string }[];
  const known = new Set(units.map((unit) => unit.code));
  const seen = new Set<string>();
  const valid: unknown[] = [];
  const errors: unknown[] = [];
  rows.forEach((row, index) => {
    const email = row[3]?.toLowerCase();
    const issue = !known.has(row[0] ?? '')
      ? 'Unknown unit'
      : !row[1] || !row[2]
        ? 'Missing name'
        : email && seen.has(email)
          ? 'Duplicate email'
          : undefined;
    if (issue) errors.push({ row: index + 2, error: issue });
    else {
      if (email) seen.add(email);
      valid.push(row);
    }
  });
  return c.json({ valid, errors });
});
app.post('/v1/condominiums/:id/people/import/commit', async (c) => {
  const payload = (await c.req.json()) as { rows: unknown[]; idempotencyKey: string };
  if (!Array.isArray(payload.rows) || !payload.idempotencyKey)
    return c.json({ error: 'rows and idempotencyKey are required' }, 400);
  const r = await fetch(`${c.env.SUPABASE_URL}/rest/v1/rpc/import_people_csv`, {
    method: 'POST',
    headers: {
      apikey: c.env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${c.get('token')}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      target: uuidSchema.parse(c.req.param('id')),
      rows: payload.rows,
      key: payload.idempotencyKey,
    }),
  });
  return c.json(await r.json(), r.ok ? 200 : 400);
});
// NOTE (HAB-483 cleanup): the `financeList` helper and the GET handlers it backed here
// (charge-concepts, receivables, charge-batches, payment-methods, payments) were removed — all dead
// code, shadowed by `financial-list-routes.ts` (mounted via `treasuryRoutes` earlier in this file),
// which is the live, paginated implementation of each of those list endpoints.
app.post('/v1/condominiums/:id/charge-concepts', async (c) => {
  const p = await body(c, chargeConceptSchema);
  if (p instanceof Response) return p;
  const r = await rest(c, 'charge_concepts', {
    method: 'POST',
    body: JSON.stringify({
      condominium_id: uuidSchema.parse(c.req.param('id')),
      code: p.code,
      name: p.name,
      description: p.description,
      category: p.category,
      default_currency_code: p.defaultCurrencyCode,
      default_amount: p.defaultAmount,
      is_active: p.isActive ?? true,
      created_by: c.get('userId'),
    }),
  });
  return c.json(await r.json(), r.ok ? 201 : 403);
});
app.patch('/v1/condominiums/:id/charge-concepts/:conceptId', async (c) => {
  const p = await body(c, chargeConceptSchema.partial());
  if (p instanceof Response) return p;
  const r = await rest(
    c,
    `charge_concepts?id=eq.${uuidSchema.parse(c.req.param('conceptId'))}&condominium_id=eq.${uuidSchema.parse(c.req.param('id'))}`,
    {
      method: 'PATCH',
      body: JSON.stringify({
        code: p.code,
        name: p.name,
        description: p.description,
        category: p.category,
        default_currency_code: p.defaultCurrencyCode,
        default_amount: p.defaultAmount,
        is_active: p.isActive,
      }),
    },
  );
  return c.json(await r.json(), r.ok ? 200 : 403);
});
// NOTE (HAB-483 cleanup): the legacy `financeList`-backed receivables GET was removed here too — see
// the note above `charge-concepts`.
app.post('/v1/condominiums/:id/receivables', async (c) => {
  const p = await body(c, receivableSchema);
  if (p instanceof Response) return p;
  const r = await rest(c, 'rpc/create_receivable_item', {
    method: 'POST',
    body: JSON.stringify({
      target: uuidSchema.parse(c.req.param('id')),
      target_unit: p.unitId,
      target_concept: p.conceptId ?? null,
      item_description: p.description,
      item_amount: p.amount,
      item_currency: p.currencyCode,
      item_issue: p.issueDate,
      item_due: p.dueDate ?? null,
    }),
  });
  return c.json(await r.json(), r.ok ? 201 : 403);
});
app.post('/v1/condominiums/:id/receivables/:receivableId/reverse', async (c) => {
  const p = await body(c, reverseReceivableSchema);
  if (p instanceof Response) return p;
  const r = await rest(c, 'rpc/reverse_receivable_item', {
    method: 'POST',
    body: JSON.stringify({
      target: uuidSchema.parse(c.req.param('id')),
      target_item: uuidSchema.parse(c.req.param('receivableId')),
      reason: p.reason,
    }),
  });
  const result: unknown = await r.json().catch(() => null);
  if (
    !r.ok &&
    typeof result === 'object' &&
    result !== null &&
    'message' in result &&
    result.message === 'receivable_has_active_payment_credit'
  ) {
    return c.json(
      {
        error: 'receivable_payment_conflict',
        publicMessage:
          'Este cargo tiene un pago aprobado aplicado. Reversa primero el pago y luego intenta nuevamente.',
      },
      409,
    );
  }
  if (
    !r.ok &&
    typeof result === 'object' &&
    result !== null &&
    'message' in result &&
    result.message === 'receivable_has_active_credit_application'
  ) {
    return c.json(
      {
        error: 'receivable_credit_application_conflict',
        publicMessage:
          'Este cargo recibió un saldo a favor. Reversa o descarta primero esa aplicación en Cuentas por cobrar.',
      },
      409,
    );
  }
  return c.json(result, r.ok ? 200 : 403);
});
// NOTE (HAB-483 cleanup): the legacy `financeList`-backed charge-batches GET was removed here too —
// see the note above `charge-concepts`.
app.post('/v1/condominiums/:id/charge-batches/preview', async (c) => {
  const p = await body(c, batchSchema);
  if (p instanceof Response) return p;
  const r = await rest(c, 'rpc/preview_charge_batch', {
    method: 'POST',
    body: JSON.stringify({
      target: uuidSchema.parse(c.req.param('id')),
      target_concept: p.conceptId,
      batch_currency: p.currencyCode,
      issue_on: p.issueDate,
      due_on: p.dueDate,
      method: p.distributionMethod,
      rows: p.rows.map((x: { unitId: string; amount?: string }) => ({
        unit_id: x.unitId,
        amount: x.amount,
      })),
      fixed_amount: p.fixedAmount ?? null,
    }),
  });
  return c.json(await r.json(), r.ok ? 200 : 400);
});
app.post('/v1/condominiums/:id/charge-batches/commit', async (c) => {
  const p = await body(c, batchSchema);
  if (p instanceof Response) return p;
  const r = await rest(c, 'rpc/post_charge_batch', {
    method: 'POST',
    body: JSON.stringify({
      target: uuidSchema.parse(c.req.param('id')),
      target_concept: p.conceptId,
      batch_name: p.name,
      batch_currency: p.currencyCode,
      issue_on: p.issueDate,
      due_on: p.dueDate,
      method: p.distributionMethod,
      rows: p.rows.map((x: { unitId: string; amount?: string }) => ({
        unit_id: x.unitId,
        amount: x.amount,
      })),
      key: p.idempotencyKey,
      fixed_amount: p.fixedAmount ?? null,
    }),
  });
  return c.json(await r.json(), r.ok ? 201 : 403);
});
app.post('/v1/condominiums/:id/charge-installment-plans/preview', async (c) => {
  const p = await body(c, chargeWithInstallmentPlansSchema);
  if (p instanceof Response) return p;
  const r = await rest(c, 'rpc/preview_charge_installment_plans', {
    method: 'POST',
    body: JSON.stringify({
      target: uuidSchema.parse(c.req.param('id')),
      target_concept: p.conceptId,
      batch_currency: p.currencyCode,
      issue_on: p.issueDate,
      due_on: p.dueDate,
      fixed_amount: p.fixedAmount,
      rows: p.rows.map((row: { unitId: string }) => ({ unit_id: row.unitId })),
      target_schedule: p.installments.map((item: { dueDate: string; amount: string }) => ({
        due_date: item.dueDate,
        amount: item.amount,
        currency_code: p.currencyCode,
      })),
    }),
  });
  return c.json(await r.json(), r.ok ? 200 : 400);
});
app.post('/v1/condominiums/:id/charge-installment-plans/publish', async (c) => {
  const p = await body(c, chargeWithInstallmentPlansSchema);
  if (p instanceof Response) return p;
  const r = await rest(c, 'rpc/post_charge_installment_plans', {
    method: 'POST',
    body: JSON.stringify({
      target: uuidSchema.parse(c.req.param('id')),
      target_concept: p.conceptId,
      batch_name: p.name,
      batch_currency: p.currencyCode,
      issue_on: p.issueDate,
      due_on: p.dueDate,
      fixed_amount: p.fixedAmount,
      rows: p.rows.map((row: { unitId: string }) => ({ unit_id: row.unitId })),
      target_schedule: p.installments.map((item: { dueDate: string; amount: string }) => ({
        due_date: item.dueDate,
        amount: item.amount,
        currency_code: p.currencyCode,
      })),
      key: p.idempotencyKey,
    }),
  });
  return c.json(await r.json(), r.ok ? 201 : 400);
});
app.post('/v1/condominiums/:id/opening-balances/preview', async (c) => {
  const p = await body(c, openingBalancesSchema);
  if (p instanceof Response) return p;
  const r = await rest(c, 'rpc/preview_opening_balances', {
    method: 'POST',
    body: JSON.stringify({ target: uuidSchema.parse(c.req.param('id')), rows: p.rows }),
  });
  return c.json(await r.json(), r.ok ? 200 : 400);
});
app.post('/v1/condominiums/:id/opening-balances/commit', async (c) => {
  const p = await body(c, openingBalancesSchema);
  if (p instanceof Response) return p;
  const r = await rest(c, 'rpc/import_opening_balances', {
    method: 'POST',
    body: JSON.stringify({
      target: uuidSchema.parse(c.req.param('id')),
      rows: p.rows,
      key: p.idempotencyKey,
      import_filename: p.filename ?? null,
    }),
  });
  return c.json(await r.json(), r.ok ? 201 : 403);
});
app.get('/v1/condominiums/:id/units/:unitId/statement', async (c) => {
  const id = uuidSchema.parse(c.req.param('id')),
    unit = uuidSchema.parse(c.req.param('unitId'));
  const r = await rest(c, 'rpc/get_unit_statement', {
    method: 'POST',
    body: JSON.stringify({ target: id, target_unit: unit }),
  });
  return c.json(await r.json(), r.ok ? 200 : 400);
});
app.get('/v1/condominiums/:id/units/:unitId/statement/export', async (c) => {
  const format = parseDocumentFormat(c.req.query('format'));
  if (!format) return c.json({ error: 'invalid_format' }, 400);
  const id = uuidSchema.parse(c.req.param('id')),
    unit = uuidSchema.parse(c.req.param('unitId'));
  const [statement, units, condominiums] = await Promise.all([
    rest(c, 'rpc/get_unit_statement', {
      method: 'POST',
      body: JSON.stringify({ target: id, target_unit: unit }),
    }),
    rest(c, `units?id=eq.${unit}&condominium_id=eq.${id}&select=code`),
    rest(c, `condominiums?id=eq.${id}&select=name`),
  ]);
  if (!statement.ok)
    return c.json({ error: 'statement_forbidden' }, statement.status === 403 ? 403 : 400);
  const unitRows = units.ok ? ((await units.json()) as Array<{ code?: string }>) : [];
  const condominiumRows = condominiums.ok
    ? ((await condominiums.json()) as Array<{ name?: string }>)
    : [];
  const spec = unitStatementSpec(
    {
      condominiumName: condominiumRows[0]?.name || 'Condominio',
      unitCode: unitRows[0]?.code || 'unidad',
      rows: (await statement.json()) as UnitStatementRow[],
    },
    new Date(),
  );
  return documentResponse(spec, format);
});
app.get('/v1/condominiums/:id/receivables/summary', async (c) => {
  const r = await rest(c, 'rpc/get_receivables_summary', {
    method: 'POST',
    body: JSON.stringify({ target: uuidSchema.parse(c.req.param('id')) }),
  });
  return c.json(await r.json(), r.ok ? 200 : 403);
});
// HAB-427: the resident's own units, one row per unit per currency. Same shape of route as the
// summary above and the same authorization -- the caller's token, never the service role -- so the
// RPC decides which units come back and this only forwards the answer.
app.get('/v1/condominiums/:id/resident-financial-units', async (c) => {
  const r = await rest(c, 'rpc/get_resident_financial_units', {
    method: 'POST',
    body: JSON.stringify({ target: uuidSchema.parse(c.req.param('id')) }),
  });
  return c.json(await r.json(), r.ok ? 200 : 403);
});
app.get('/v1/condominiums/:id/receivables/aging', async (c) => {
  const r = await rest(c, 'rpc/get_receivables_aging', {
    method: 'POST',
    body: JSON.stringify({ target: uuidSchema.parse(c.req.param('id')) }),
  });
  return c.json(await r.json(), r.ok ? 200 : 403);
});
// HAB-519: authorized/unapplied credit available per unit and currency, so the collections
// workspace can list it without the caller already knowing which unit to open a statement for.
app.get('/v1/condominiums/:id/receivables/credit-balances', async (c) => {
  const r = await rest(c, 'rpc/get_unit_credit_balances', {
    method: 'POST',
    body: JSON.stringify({ target: uuidSchema.parse(c.req.param('id')) }),
  });
  return c.json(await r.json(), r.ok ? 200 : 403);
});
app.get('/v1/condominiums/:id/receivables/:receivableId', async (c) => {
  const r = await rest(
    c,
    `receivable_balances?id=eq.${uuidSchema.parse(c.req.param('receivableId'))}&condominium_id=eq.${uuidSchema.parse(c.req.param('id'))}&select=*`,
  );
  return c.json(await r.json(), r.ok ? 200 : 400);
});
const rpc = (
  c: Context<{ Bindings: Bindings; Variables: Variables }>,
  name: string,
  payload: unknown,
) => rest(c, `rpc/${name}`, { method: 'POST', body: JSON.stringify(payload) });
const rpcAllocations = (
  allocations: {
    receivableItemId: string;
    paymentAmount: string;
    receivableAmount: string;
    paymentCurrencyCode: string;
    receivableCurrencyCode: string;
    receivablePerPaymentRate?: string;
    fxRateSource?: string;
    fxRateAt?: string;
  }[],
) =>
  allocations.map((allocation) => ({
    receivable_item_id: allocation.receivableItemId,
    payment_amount: allocation.paymentAmount,
    receivable_amount: allocation.receivableAmount,
    payment_currency_code: allocation.paymentCurrencyCode,
    receivable_currency_code: allocation.receivableCurrencyCode,
    receivable_per_payment_rate: allocation.receivablePerPaymentRate ?? null,
    fx_rate_source: allocation.fxRateSource ?? null,
    fx_rate_at: allocation.fxRateAt ?? null,
  }));
// Domain failures raised by the payment RPCs that the client can explain to the administrator.
// Only these exact messages are forwarded as `reason`; anything else stays opaque.
const readableFailureReasons = new Set([
  'payment cannot be submitted',
  'payment reference required',
  'payment proof required',
  'payment update denied',
  'invalid payment draft',
  'invalid payment method or unit',
  'invalid payment method or currency',
  'invalid represented person',
  'invalid transition',
  'invalid payment status',
  'invalid payment allocations',
  'payment not found',
  'payment not reversible',
  'reversal reason required',
  'treasury account can only be selected while payment is under review',
  'payment method not found',
  'payment method in use',
  'idempotency conflict',
  'independent payment approval required',
  'designated payment approver required',
]);
// HAB-629: why the caller cannot approve a payment, so the review UI can say who must approve it.
// Advisory only; the database trigger remains the authorization boundary.
const approvalRequirementReasons = new Set([
  'independent payment approval required',
  'designated payment approver required',
]);
const approvalRequirement = async (
  c: Context<{ Bindings: Bindings; Variables: Variables }>,
  condominiumId: string,
  paymentId: unknown,
) => {
  try {
    const response = await rpc(c, 'payment_approval_requirement', {
      target: condominiumId,
      target_payment: paymentId,
    });
    if (!response.ok) return undefined;
    const value: unknown = await response.json();
    return typeof value === 'string' && approvalRequirementReasons.has(value) ? value : undefined;
  } catch {
    return undefined;
  }
};
const responseJson = async (
  c: Context<{ Bindings: Bindings; Variables: Variables }>,
  response: Response,
  successStatus: 200 | 201 = 200,
  failureStatus: 400 | 403 | 404 | 409 = 409,
) => {
  const value = (await response.json()) as { code?: string; message?: string };
  if (response.ok) return c.json(value, successStatus);
  const status: 400 | 403 | 404 | 409 =
    response.status === 401 || response.status === 403 || value.code === '42501'
      ? 403
      : value.code === '23505'
        ? 409
        : failureStatus;
  const reason =
    typeof value.message === 'string' && readableFailureReasons.has(value.message)
      ? value.message
      : undefined;
  if (status === 403) return c.json({ error: 'Forbidden', ...(reason ? { reason } : {}) }, status);
  return c.json({ error: 'Request conflict', ...(reason ? { reason } : {}) }, status);
};

app.get('/v1/condominiums/:id/announcements', async (c) => {
  const query = announcementListQuerySchema.safeParse({
    status: c.req.query('status') || undefined,
    priority: c.req.query('priority') || undefined,
    audience: c.req.query('audience') || undefined,
  });
  if (!query.success) return c.json({ error: query.error.flatten() }, 400);
  const id = uuidSchema.parse(c.req.param('id'));
  const filters = [
    `condominium_id=eq.${id}`,
    query.data.status ? `status=eq.${query.data.status}` : '',
    query.data.priority ? `priority=eq.${query.data.priority}` : '',
    query.data.audience ? `audience=eq.${query.data.audience}` : '',
  ].filter(Boolean);
  const r = await rest(c, `announcements?${filters.join('&')}&select=*&order=updated_at.desc`);
  return c.json(await r.json(), r.ok ? 200 : 403);
});
app.post('/v1/condominiums/:id/announcements', async (c) => {
  const p = await body(c, announcementCreateSchema);
  if (p instanceof Response) return p;
  const r = await rpc(c, 'create_announcement', {
    target_condominium: uuidSchema.parse(c.req.param('id')),
    announcement_title: p.title,
    announcement_summary: p.summary,
    announcement_body: p.body,
    announcement_priority: p.priority,
    announcement_audience: p.audience,
    target_building: p.buildingId ?? null,
    target_unit: p.unitId ?? null,
    acknowledgement_required: p.requiresAcknowledgement,
    expires_on: p.expiresAt ?? null,
  });
  return responseJson(c, r, 201, 409);
});
app.get('/v1/condominiums/:id/announcements/:announcementId', async (c) => {
  const id = uuidSchema.parse(c.req.param('id'));
  const announcementId = uuidSchema.parse(c.req.param('announcementId'));
  const r = await rest(c, `announcements?id=eq.${announcementId}&condominium_id=eq.${id}&select=*`);
  if (!r.ok) return c.json({ error: 'Announcement failed' }, r.status === 403 ? 403 : 404);
  const rows = (await r.json()) as unknown[];
  return rows.length ? c.json(rows[0]) : c.json({ error: 'Announcement not found' }, 404);
});
app.patch('/v1/condominiums/:id/announcements/:announcementId', async (c) => {
  const p = await body(c, announcementUpdateSchema);
  if (p instanceof Response) return p;
  const r = await rpc(c, 'update_announcement', {
    target_condominium: uuidSchema.parse(c.req.param('id')),
    target_announcement: uuidSchema.parse(c.req.param('announcementId')),
    next_title: p.title ?? null,
    next_summary: p.summary ?? null,
    next_body: p.body ?? null,
    next_priority: p.priority ?? null,
    next_audience: p.audience ?? null,
    target_building: p.buildingId ?? null,
    target_unit: p.unitId ?? null,
    next_requires_acknowledgement: p.requiresAcknowledgement ?? null,
    expires_on: p.expiresAt ?? null,
    clear_expires: p.clearExpires ?? false,
    expected_version: p.expectedVersion ?? null,
  });
  return responseJson(c, r, 200, 409);
});
app.post('/v1/condominiums/:id/announcements/:announcementId/schedule', async (c) => {
  const p = await body(c, announcementScheduleSchema);
  if (p instanceof Response) return p;
  const r = await rpc(c, 'schedule_announcement', {
    target_condominium: uuidSchema.parse(c.req.param('id')),
    target_announcement: uuidSchema.parse(c.req.param('announcementId')),
    publish_on: p.publishAt,
    expected_version: p.expectedVersion ?? null,
  });
  return responseJson(c, r, 200, 409);
});
app.post('/v1/condominiums/:id/announcements/:announcementId/unschedule', async (c) => {
  const p = await body(c, announcementActionSchema);
  if (p instanceof Response) return p;
  const r = await rpc(c, 'unschedule_announcement', {
    target_condominium: uuidSchema.parse(c.req.param('id')),
    target_announcement: uuidSchema.parse(c.req.param('announcementId')),
    expected_version: p.expectedVersion ?? null,
  });
  return responseJson(c, r, 200, 409);
});
app.post('/v1/condominiums/:id/announcements/:announcementId/publish', async (c) => {
  const p = await body(c, announcementActionSchema);
  if (p instanceof Response) return p;
  const r = await rpc(c, 'publish_announcement', {
    target_condominium: uuidSchema.parse(c.req.param('id')),
    target_announcement: uuidSchema.parse(c.req.param('announcementId')),
    expected_version: p.expectedVersion ?? null,
  });
  return responseJson(c, r, 200, 409);
});
app.post('/v1/condominiums/:id/announcements/:announcementId/archive', async (c) => {
  const p = await body(c, announcementActionSchema);
  if (p instanceof Response) return p;
  const r = await rpc(c, 'archive_announcement', {
    target_condominium: uuidSchema.parse(c.req.param('id')),
    target_announcement: uuidSchema.parse(c.req.param('announcementId')),
    expected_version: p.expectedVersion ?? null,
  });
  return responseJson(c, r, 200, 409);
});
app.post('/v1/condominiums/:id/announcements/:announcementId/read', async (c) => {
  const r = await rpc(c, 'mark_announcement_read', {
    target_condominium: uuidSchema.parse(c.req.param('id')),
    target_announcement: uuidSchema.parse(c.req.param('announcementId')),
  });
  return responseJson(c, r, 200, 404);
});
app.post('/v1/condominiums/:id/announcements/:announcementId/acknowledge', async (c) => {
  const r = await rpc(c, 'acknowledge_announcement', {
    target_condominium: uuidSchema.parse(c.req.param('id')),
    target_announcement: uuidSchema.parse(c.req.param('announcementId')),
  });
  return responseJson(c, r, 200, 409);
});
app.get('/v1/condominiums/:id/announcements/:announcementId/recipients', async (c) => {
  const id = uuidSchema.parse(c.req.param('id'));
  const announcementId = uuidSchema.parse(c.req.param('announcementId'));
  const r = await rest(
    c,
    `announcement_recipients?condominium_id=eq.${id}&announcement_id=eq.${announcementId}&select=*&order=created_at.asc,user_id.asc`,
  );
  return c.json(await r.json(), r.ok ? 200 : 403);
});
app.get('/v1/condominiums/:id/announcements/:announcementId/events', async (c) => {
  const id = uuidSchema.parse(c.req.param('id'));
  const announcementId = uuidSchema.parse(c.req.param('announcementId'));
  const r = await rest(
    c,
    `announcement_events?condominium_id=eq.${id}&announcement_id=eq.${announcementId}&select=*&order=created_at.asc,id.asc`,
  );
  return c.json(await r.json(), r.ok ? 200 : 403);
});
app.get('/v1/condominiums/:id/announcements/:announcementId/attachments', async (c) => {
  const id = uuidSchema.parse(c.req.param('id'));
  const announcementId = uuidSchema.parse(c.req.param('announcementId'));
  const r = await rest(
    c,
    `announcement_attachments?condominium_id=eq.${id}&announcement_id=eq.${announcementId}&select=*&order=created_at.asc,id.asc`,
  );
  return c.json(await r.json(), r.ok ? 200 : 403);
});

app.get('/v1/condominiums/:id/request-categories', async (c) => {
  const id = uuidSchema.parse(c.req.param('id'));
  const r = await rest(
    c,
    `service_request_categories?condominium_id=eq.${id}&select=*&order=sort_order.asc,name.asc`,
  );
  return c.json(await r.json(), r.ok ? 200 : 403);
});
app.post('/v1/condominiums/:id/request-categories', async (c) => {
  const p = await body(c, serviceRequestCategoryInputSchema);
  if (p instanceof Response) return p;
  const r = await rest(c, 'service_request_categories', {
    method: 'POST',
    body: JSON.stringify({
      condominium_id: uuidSchema.parse(c.req.param('id')),
      code: p.code,
      name: p.name,
      description: p.description ?? null,
      sort_order: p.sortOrder,
      is_active: p.isActive,
      created_by: c.get('userId'),
    }),
  });
  return responseJson(c, r, 201, 409);
});
app.patch('/v1/condominiums/:id/request-categories/:categoryId', async (c) => {
  const p = await body(c, serviceRequestCategoryUpdateSchema);
  if (p instanceof Response) return p;
  const r = await rest(
    c,
    `service_request_categories?id=eq.${uuidSchema.parse(c.req.param('categoryId'))}&condominium_id=eq.${uuidSchema.parse(c.req.param('id'))}`,
    {
      method: 'PATCH',
      body: JSON.stringify({
        name: p.name,
        description: p.description,
        sort_order: p.sortOrder,
        is_active: p.isActive,
        updated_at: new Date().toISOString(),
      }),
    },
  );
  return responseJson(c, r, 200, 409);
});
app.get('/v1/condominiums/:id/requests', async (c) => {
  const query = serviceRequestListQuerySchema.safeParse({
    status: c.req.query('status') || undefined,
    priority: c.req.query('priority') || undefined,
    unitId: c.req.query('unitId') || undefined,
    categoryId: c.req.query('categoryId') || undefined,
    assignedToUserId: c.req.query('assignedToUserId') || undefined,
  });
  if (!query.success) return c.json({ error: query.error.flatten() }, 400);
  const id = uuidSchema.parse(c.req.param('id'));
  const filters = [
    `condominium_id=eq.${id}`,
    query.data.status ? `status=eq.${query.data.status}` : '',
    query.data.priority ? `priority=eq.${query.data.priority}` : '',
    query.data.unitId ? `unit_id=eq.${query.data.unitId}` : '',
    query.data.categoryId ? `category_id=eq.${query.data.categoryId}` : '',
    query.data.assignedToUserId ? `assigned_to_user_id=eq.${query.data.assignedToUserId}` : '',
  ].filter(Boolean);
  const r = await rest(c, `service_requests?${filters.join('&')}&select=*&order=updated_at.desc`);
  return c.json(await r.json(), r.ok ? 200 : 403);
});
app.post('/v1/condominiums/:id/requests', async (c) => {
  if (!(await withinRateLimit(c.env.REQUEST_LIMIT, c.get('userId'))))
    return c.json({ error: 'Too many requests' }, 429);
  const p = await body(c, serviceRequestCreateSchema);
  if (p instanceof Response) return p;
  const r = await rpc(c, 'create_service_request', {
    target_condominium: uuidSchema.parse(c.req.param('id')),
    target_unit: p.unitId ?? null,
    target_category: p.categoryId,
    request_title: p.title,
    request_description: p.description,
    request_priority: p.priority,
    target_requester: p.requesterPersonId ?? null,
  });
  return responseJson(c, r, 201, 409);
});
app.get('/v1/condominiums/:id/requests/:requestId', async (c) => {
  const r = await rest(
    c,
    `service_requests?id=eq.${uuidSchema.parse(c.req.param('requestId'))}&condominium_id=eq.${uuidSchema.parse(c.req.param('id'))}&select=*`,
  );
  if (!r.ok) return c.json({ error: 'Request failed' }, r.status === 403 ? 403 : 404);
  const rows = (await r.json()) as unknown[];
  return rows.length ? c.json(rows[0]) : c.json({ error: 'Service request not found' }, 404);
});
app.patch('/v1/condominiums/:id/requests/:requestId', async (c) => {
  const p = await body(c, serviceRequestUpdateSchema);
  if (p instanceof Response) return p;
  const r = await rpc(c, 'update_service_request', {
    target_condominium: uuidSchema.parse(c.req.param('id')),
    target_request: uuidSchema.parse(c.req.param('requestId')),
    next_status: p.status ?? null,
    next_priority: p.priority ?? null,
    target_category: p.categoryId ?? null,
    target_assignee: p.assignedToUserId ?? null,
    clear_assignee: p.clearAssignee ?? false,
    due_on: p.dueAt ?? null,
    clear_due: p.clearDue ?? false,
    resolution: p.resolution ?? null,
    expected_version: p.expectedVersion ?? null,
  });
  return responseJson(c, r, 200, 409);
});
app.post('/v1/condominiums/:id/requests/:requestId/cancel', async (c) => {
  const p = await body(c, serviceRequestCancelSchema);
  if (p instanceof Response) return p;
  const r = await rpc(c, 'cancel_service_request', {
    target_condominium: uuidSchema.parse(c.req.param('id')),
    target_request: uuidSchema.parse(c.req.param('requestId')),
    reason: p.reason,
  });
  return responseJson(c, r, 200, 409);
});
app.get('/v1/condominiums/:id/requests/:requestId/comments', async (c) => {
  const id = uuidSchema.parse(c.req.param('id'));
  const requestId = uuidSchema.parse(c.req.param('requestId'));
  const r = await rest(
    c,
    `service_request_comments?condominium_id=eq.${id}&request_id=eq.${requestId}&select=*&order=created_at.asc,id.asc`,
  );
  return c.json(await r.json(), r.ok ? 200 : 403);
});
app.post('/v1/condominiums/:id/requests/:requestId/comments', async (c) => {
  const p = await body(c, serviceRequestCommentSchema);
  if (p instanceof Response) return p;
  const r = await rpc(c, 'add_service_request_comment', {
    target_condominium: uuidSchema.parse(c.req.param('id')),
    target_request: uuidSchema.parse(c.req.param('requestId')),
    comment_body: p.body,
    comment_visibility: p.visibility,
  });
  return responseJson(c, r, 201, 409);
});
app.get('/v1/condominiums/:id/requests/:requestId/events', async (c) => {
  const id = uuidSchema.parse(c.req.param('id'));
  const requestId = uuidSchema.parse(c.req.param('requestId'));
  const r = await rest(
    c,
    `service_request_events?condominium_id=eq.${id}&request_id=eq.${requestId}&select=*&order=created_at.asc,id.asc`,
  );
  return c.json(await r.json(), r.ok ? 200 : 403);
});
app.get('/v1/condominiums/:id/requests/:requestId/attachments', async (c) => {
  const id = uuidSchema.parse(c.req.param('id'));
  const requestId = uuidSchema.parse(c.req.param('requestId'));
  const r = await rest(
    c,
    `service_request_attachments?condominium_id=eq.${id}&request_id=eq.${requestId}&select=*&order=created_at.asc,id.asc`,
  );
  return c.json(await r.json(), r.ok ? 200 : 403);
});
// NOTE (HAB-483 cleanup): the legacy `financeList`-backed payment-methods GET was removed here too —
// see the note above `charge-concepts`.
app.post('/v1/condominiums/:id/payment-methods', async (c) => {
  const p = await body(c, paymentMethodSchema);
  if (p instanceof Response) return p;
  // The sanitizer is the single source of truth for which details belong to a method type: it
  // nulls out whatever the UI hid for this type instead of trusting the client to have done so.
  const details = sanitizePaymentMethodDetails(p);
  const r = await rest(c, 'condominium_payment_methods', {
    method: 'POST',
    body: JSON.stringify({
      condominium_id: uuidSchema.parse(c.req.param('id')),
      method_type: p.methodType,
      display_name: p.displayName,
      currency_code: p.currencyCode,
      account_holder: details.accountHolder,
      bank_name: details.bankName,
      account_identifier_masked: details.accountIdentifierMasked,
      phone_masked: details.phoneMasked,
      email_masked: details.emailMasked,
      instructions: details.instructions,
      requires_reference: p.requiresReference ?? false,
      requires_proof: p.requiresProof ?? false,
      is_active: p.isActive ?? true,
      created_by: c.get('userId'),
    }),
  });
  return c.json(await r.json(), r.ok ? 201 : 403);
});
app.patch('/v1/condominiums/:id/payment-methods/:methodId', async (c) => {
  // Empty strings are clear operations only for editable optional details. Creation continues to
  // require a valid email when one is supplied.
  const p = await body(c, paymentMethodUpdateSchema);
  if (p instanceof Response) return p;
  // A patch that omits methodType (e.g. the active-toggle) only touches the fields it sends.
  let details: Partial<ReturnType<typeof sanitizePaymentMethodDetails>> = {
    accountHolder: p.accountHolder === '' ? null : p.accountHolder,
    bankName: p.bankName === '' ? null : p.bankName,
    accountIdentifierMasked: p.accountIdentifierMasked === '' ? null : p.accountIdentifierMasked,
    phoneMasked: p.phoneMasked === '' ? null : p.phoneMasked,
    emailMasked: p.emailMasked === '' ? null : p.emailMasked,
    instructions: p.instructions === '' ? null : p.instructions,
  };
  // A patch that changes the method type always carries the full form, so it is re-validated
  // against the strict per-type schema and re-sanitized: the client cannot leave a prior type's
  // field behind by omission once the type itself changes.
  if (p.methodType) {
    const candidate = paymentMethodSchema.safeParse({
      methodType: p.methodType,
      displayName: p.displayName ?? '',
      currencyCode: p.currencyCode ?? '',
      accountHolder: p.accountHolder,
      bankName: p.bankName,
      accountIdentifierMasked: p.accountIdentifierMasked,
      phoneMasked: p.phoneMasked,
      emailMasked: p.emailMasked === '' ? undefined : p.emailMasked,
      instructions: p.instructions,
    });
    if (!candidate.success)
      return c.json({ error: candidate.error.issues[0]?.message ?? 'Invalid payment method' }, 400);
    details = sanitizePaymentMethodDetails(candidate.data);
  }
  const r = await rest(
    c,
    `condominium_payment_methods?id=eq.${uuidSchema.parse(c.req.param('methodId'))}&condominium_id=eq.${uuidSchema.parse(c.req.param('id'))}`,
    {
      method: 'PATCH',
      body: JSON.stringify({
        method_type: p.methodType,
        display_name: p.displayName,
        currency_code: p.currencyCode,
        account_holder: details.accountHolder,
        bank_name: details.bankName,
        account_identifier_masked: details.accountIdentifierMasked,
        phone_masked: details.phoneMasked,
        email_masked: details.emailMasked,
        instructions: details.instructions,
        requires_reference: p.requiresReference,
        requires_proof: p.requiresProof,
        is_active: p.isActive,
        updated_at: new Date().toISOString(),
      }),
    },
  );
  if (!r.ok) return responseJson(c, r, 200, 409);
  // RLS hides rows the caller may not update, so an empty result is either a missing method or a
  // caller without payment-method management rights; neither leaks which one.
  const rows = (await r.json()) as unknown[];
  return rows.length ? c.json(rows[0]) : c.json({ error: 'Payment method not found' }, 404);
});
app.delete('/v1/condominiums/:id/payment-methods/:methodId', async (c) => {
  const r = await rpc(c, 'delete_payment_method', {
    target: uuidSchema.parse(c.req.param('id')),
    target_method: uuidSchema.parse(c.req.param('methodId')),
  });
  return responseJson(c, r, 200, 409);
});
// Authoritative summaries use the requester's JWT/RLS; no service role, no full row download.
app.get('/v1/condominiums/:id/payments/summary', async (c) => {
  const condominiumId = uuidSchema.parse(c.req.param('id'));
  const result = await rpc(c, 'get_payment_metrics', { target: condominiumId });
  if (!result.ok) {
    return c.json({ error: 'Payment indicators unavailable' }, result.status === 403 ? 403 : 502);
  }
  return c.json(await result.json());
});
app.get('/v1/condominiums/:id/payments/review-queue', async (c) => {
  const condominiumId = uuidSchema.parse(c.req.param('id'));
  const allowed = await rpc(c, 'can_review_payments', {
    target: condominiumId,
  });
  if (!allowed.ok || (await allowed.json()) !== true) return c.json({ error: 'Forbidden' }, 403);
  // Legacy callers without pagination still receive an array. New clients use
  // bounded, globally filtered pages with an RLS-scoped exact count.
  const paginated = c.req.query('page') !== undefined || c.req.query('pageSize') !== undefined;
  const query = paginated ? buildReviewQueueQuery(condominiumId, c.req.query()) : null;
  if (query && !query.ok) return c.json({ error: query.error }, 400);
  const r = await rest(
    c,
    query?.ok
      ? query.path
      : `payments?condominium_id=eq.${condominiumId}&status=in.(submitted,under_review)&select=*&order=submitted_at.asc`,
    query?.ok ? { headers: { Prefer: 'count=exact' } } : {},
  );
  if (!r.ok) return c.json({ error: 'Review queue unavailable' }, r.status === 403 ? 403 : 502);
  const payments = (await r.json()) as Array<Record<string, unknown>>;
  const matched = query?.ok ? r.headers.get('content-range')?.match(/\/(\d+)$/) : null;
  const total = matched ? Number.parseInt(matched[1]!, 10) : null;
  if (query?.ok && (total === null || !Array.isArray(payments))) {
    return c.json({ error: 'Review queue pagination metadata unavailable' }, 502);
  }
  const withApprovalCapability = await Promise.all(
    payments.map(async (payment) => {
      const capability = await rpc(c, 'can_approve_payment', {
        target: condominiumId,
        target_payment: payment.id,
      });
      const canApprove = capability.ok && (await capability.json()) === true;
      const requirement = canApprove
        ? undefined
        : await approvalRequirement(c, condominiumId, payment.id);
      return {
        ...payment,
        can_approve: canApprove,
        ...(requirement ? { approval_requirement: requirement } : {}),
      };
    }),
  );
  const enriched = await attachPaymentChargeConceptNames(
    condominiumId,
    await attachPaymentActorNames(condominiumId, withApprovalCapability, (name, payload) =>
      rpc(c, name, payload),
    ),
    (path) => rest(c, path),
  );
  if (!query?.ok) return c.json(enriched);
  const { page, pageSize } = query;
  const itemCount = total ?? 0;
  const totalPages = itemCount === 0 ? 0 : Math.ceil(itemCount / pageSize);
  return c.json({
    items: enriched,
    page,
    pageSize,
    total: itemCount,
    totalPages,
    hasNextPage: page < totalPages,
    hasPreviousPage: page > 1,
  });
});
// NOTE (HAB-483 cleanup): the legacy `financeList`-backed payments GET was removed here too — see the
// note above `charge-concepts`.
app.post('/v1/condominiums/:id/payments', async (c) => {
  const p = await body(c, paymentDraftSchema);
  if (p instanceof Response) return p;
  const r = await rpc(c, 'create_payment_draft', {
    target: uuidSchema.parse(c.req.param('id')),
    target_unit: p.unitId,
    target_method: p.paymentMethodId,
    submitted_for: p.submittedForPersonId ?? null,
    payment_on: p.paymentDate,
    amount: p.originalAmount,
    currency: p.originalCurrencyCode,
    payer: p.payerName,
    reference_value: p.reference ?? null,
    notes_value: p.notes ?? null,
    key: p.idempotencyKey,
  });
  return responseJson(c, r, 201, 409);
});
app.get('/v1/condominiums/:id/payments/:paymentId', async (c) => {
  const condominiumId = uuidSchema.parse(c.req.param('id'));
  const paymentId = uuidSchema.parse(c.req.param('paymentId'));
  const r = await rest(
    c,
    `payments?id=eq.${paymentId}&condominium_id=eq.${condominiumId}&select=*`,
  );
  if (!r.ok) return c.json({ error: 'Request failed' }, r.status === 403 ? 403 : 404);
  const rows = (await r.json()) as unknown[];
  if (!rows.length) return c.json({ error: 'Payment not found' }, 404);
  const capability = await rpc(c, 'can_approve_payment', {
    target: condominiumId,
    target_payment: paymentId,
  });
  const [withActorNames] = await attachPaymentActorNames(
    condominiumId,
    [rows[0] as Record<string, unknown>],
    (name, payload) => rpc(c, name, payload),
  );
  const paymentWithActors = withActorNames ?? (rows[0] as Record<string, unknown>);
  const [withChargeConcept] = await attachPaymentChargeConceptNames(
    condominiumId,
    [paymentWithActors],
    (path) => rest(c, path),
  );
  const canApprove = capability.ok && (await capability.json()) === true;
  const requirement = canApprove
    ? undefined
    : await approvalRequirement(c, condominiumId, paymentId);
  return c.json({
    ...(withChargeConcept ?? paymentWithActors),
    can_approve: canApprove,
    ...(requirement ? { approval_requirement: requirement } : {}),
  });
});
app.patch('/v1/condominiums/:id/payments/:paymentId', async (c) => {
  const p = await body(c, paymentUpdateSchema);
  if (p instanceof Response) return p;
  const r = await rpc(c, 'update_payment_draft', {
    target: uuidSchema.parse(c.req.param('id')),
    target_payment: uuidSchema.parse(c.req.param('paymentId')),
    target_method: p.paymentMethodId,
    payment_on: p.paymentDate,
    amount: p.originalAmount,
    currency: p.originalCurrencyCode,
    payer: p.payerName,
    reference_value: p.reference ?? null,
    notes_value: p.notes ?? null,
  });
  return responseJson(c, r, 200, 409);
});
app.post('/v1/condominiums/:id/payments/:paymentId/submit', async (c) => {
  const r = await rpc(c, 'submit_payment', {
    target: uuidSchema.parse(c.req.param('id')),
    target_payment: uuidSchema.parse(c.req.param('paymentId')),
  });
  return responseJson(c, r, 200, 409);
});
const paymentTransition =
  (state: 'under_review' | 'correction_requested' | 'rejected') =>
  async (c: Context<{ Bindings: Bindings; Variables: Variables }>) => {
    const p = state === 'under_review' ? {} : await body(c, paymentReasonSchema);
    if (p instanceof Response) return p;
    const r = await rpc(c, 'payment_transition', {
      target: uuidSchema.parse(c.req.param('id')),
      target_payment: uuidSchema.parse(c.req.param('paymentId')),
      next_status: state,
      reason: 'reason' in p ? p.reason : null,
    });
    return responseJson(c, r, 200, 409);
  };
app.post(
  '/v1/condominiums/:id/payments/:paymentId/start-review',
  paymentTransition('under_review'),
);
app.post(
  '/v1/condominiums/:id/payments/:paymentId/request-correction',
  paymentTransition('correction_requested'),
);
app.post('/v1/condominiums/:id/payments/:paymentId/reject', paymentTransition('rejected'));
app.post('/v1/condominiums/:id/payments/:paymentId/approve', async (c) => {
  const p = await body(c, approvePaymentSchema);
  if (p instanceof Response) return p;
  const r = await rpc(c, 'approve_payment', {
    target: uuidSchema.parse(c.req.param('id')),
    target_payment: uuidSchema.parse(c.req.param('paymentId')),
    allocations: rpcAllocations(p.allocations),
  });
  return responseJson(c, r, 200, 409);
});
app.post('/v1/condominiums/:id/payments/:paymentId/reverse', async (c) => {
  const p = await body(c, paymentReasonSchema);
  if (p instanceof Response) return p;
  const r = await rpc(c, 'reverse_payment', {
    target: uuidSchema.parse(c.req.param('id')),
    target_payment: uuidSchema.parse(c.req.param('paymentId')),
    reason: p.reason,
  });
  // Epic #515 point 13: the payment's unapplied credit was applied to charges afterwards.
  const failure = r.ok
    ? null
    : await r
        .clone()
        .json()
        .catch(() => null);
  if (failure && (failure as { message?: unknown }).message === 'payment_credit_already_applied') {
    return c.json(
      {
        error: 'payment_credit_already_applied',
        publicMessage:
          'El saldo a favor de este pago ya se aplicó a otros cargos. Reversa primero esa aplicación en Cuentas por cobrar.',
      },
      409,
    );
  }
  return responseJson(c, r, 200, 409);
});
app.post('/v1/condominiums/:id/payments/:paymentId/allocation-preview', async (c) => {
  const p = await body(c, approvePaymentSchema);
  if (p instanceof Response) return p;
  const r = await rpc(c, 'preview_payment_allocation', {
    target: uuidSchema.parse(c.req.param('id')),
    target_payment: uuidSchema.parse(c.req.param('paymentId')),
    allocations: rpcAllocations(p.allocations),
  });
  return responseJson(c, r, 200, 409);
});
app.put('/v1/condominiums/:id/payments/:paymentId/allocation-intent', async (c) => {
  const p = await body(c, paymentAllocationIntentSchema);
  if (p instanceof Response) return p;
  const r = await rpc(c, 'save_payment_allocation_intent', {
    target: uuidSchema.parse(c.req.param('id')),
    target_payment: uuidSchema.parse(c.req.param('paymentId')),
    proposals: rpcAllocations(p.allocations),
  });
  return responseJson(c, r, 200, 409);
});
app.get('/v1/condominiums/:id/payments/:paymentId/allocation-intent', async (c) => {
  const r = await rpc(c, 'get_payment_allocation_intent', {
    target: uuidSchema.parse(c.req.param('id')),
    target_payment: uuidSchema.parse(c.req.param('paymentId')),
  });
  return responseJson(c, r, 200, 404);
});
app.get('/v1/condominiums/:id/payments/:paymentId/receipt', async (c) => {
  const r = await rest(
    c,
    `payment_receipts?payment_id=eq.${uuidSchema.parse(c.req.param('paymentId'))}&condominium_id=eq.${uuidSchema.parse(c.req.param('id'))}&select=*`,
  );
  if (!r.ok) return c.json({ error: 'Request failed' }, r.status === 403 ? 403 : 404);
  const rows = (await r.json()) as unknown[];
  return rows.length ? c.json(rows[0]) : c.json({ error: 'Receipt not found' }, 404);
});
// The receipt as a document (PDF, Excel or CSV), from the snapshot frozen at approval. Read with
// the caller's token, so the same people who can see the receipt can download it; a reversed
// payment is marked as such.
app.get('/v1/condominiums/:id/payments/:paymentId/receipt/export', async (c) => {
  const format = parseDocumentFormat(c.req.query('format') ?? 'pdf');
  if (!format) return c.json({ error: 'invalid_format' }, 400);
  const id = uuidSchema.parse(c.req.param('id'));
  const paymentId = uuidSchema.parse(c.req.param('paymentId'));
  // Release F (#639): paper size for the PDF ("carta" is the usual size in Venezuela).
  const paper = c.req.query('paper') === 'letter' ? 'letter' : 'a4';
  const [receipts, payments, condominiums] = await Promise.all([
    rest(
      c,
      `payment_receipts?payment_id=eq.${paymentId}&condominium_id=eq.${id}&select=receipt_number,issued_at,snapshot`,
    ),
    rest(
      c,
      `payments?id=eq.${paymentId}&condominium_id=eq.${id}&select=id,status,submitted_by_user_id,approved_by`,
    ),
    rest(
      c,
      `condominiums?id=eq.${id}&select=legal_name,legal_id_type,legal_id_number,address_line1,city,state_region`,
    ),
  ]);
  if (!receipts.ok) return c.json({ error: 'Request failed' }, receipts.status === 403 ? 403 : 404);
  const receipt = ((await receipts.json()) as ReceiptData[])[0];
  if (!receipt) return c.json({ error: 'Receipt not found' }, 404);
  type ReceiptPaymentRow = {
    id?: string;
    status?: string;
    submitted_by_user_id?: string | null;
    approved_by?: string | null;
    actor_names?: Record<string, string>;
  };
  const paymentRows = payments.ok ? ((await payments.json()) as ReceiptPaymentRow[]) : [];
  // Same narrow lookup the payment list uses: only names of actors recorded on this payment.
  const [named] = (await attachPaymentActorNames(id, paymentRows, (name, payload) =>
    rpc(c, name, payload),
  )) as ReceiptPaymentRow[];
  const status = named?.status ?? null;
  const actorName = (userId?: string | null) =>
    userId ? (named?.actor_names?.[userId] ?? null) : null;
  const profile = condominiums.ok
    ? ((await condominiums.json()) as Array<Record<string, string | null>>)[0]
    : undefined;
  const legalId =
    profile?.legal_id_number && profile.legal_id_type
      ? `${profile.legal_id_type} ${profile.legal_id_number}`
      : (profile?.legal_id_number ?? null);
  const address =
    [profile?.address_line1, profile?.city, profile?.state_region]
      .filter((part) => typeof part === 'string' && part.trim())
      .join(', ') || null;
  const itemIds = [
    ...new Set(
      (receipt.snapshot.approval?.allocations ?? []).map((item) => item.receivable_item_id),
    ),
  ].filter((value) => uuidSchema.safeParse(value).success);
  const items = new Map<string, { description: string; due_date?: string | null }>();
  if (itemIds.length) {
    const response = await rest(
      c,
      `receivable_items?id=in.(${itemIds.join(',')})&condominium_id=eq.${id}&select=id,description,due_date`,
    );
    if (response.ok)
      for (const item of (await response.json()) as Array<{
        id: string;
        description: string;
        due_date?: string | null;
      }>)
        items.set(item.id, item);
  }
  return documentResponse(
    paymentReceiptSpec(
      receipt,
      {
        paymentStatus: status,
        items,
        actors: {
          registeredBy: actorName(named?.submitted_by_user_id),
          approvedBy: actorName(named?.approved_by),
        },
        identity: { legalName: profile?.legal_name ?? null, legalId, address },
        paper,
      },
      new Date(),
    ),
    format,
  );
});
app.get('/v1/condominiums/:id/payments/:paymentId/events', async (c) => {
  const id = uuidSchema.parse(c.req.param('id'));
  const paymentId = uuidSchema.parse(c.req.param('paymentId'));
  const r = await rest(
    c,
    `payment_events?condominium_id=eq.${id}&payment_id=eq.${paymentId}&select=*&order=sequence_number.asc`,
  );
  return c.json(await r.json(), r.ok ? 200 : 403);
});
const safeName = (name: string) => name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 100) || 'proof';
app.put('/v1/condominiums/:id/payments/:paymentId/proof', async (c) => {
  // Checked before reading the body so a flood cannot make the Worker buffer 10 MB each time.
  if (!(await withinRateLimit(c.env.PROOF_UPLOAD_LIMIT, c.get('userId'))))
    return c.json({ error: 'Too many requests' }, 429);
  const type = c.req.header('Content-Type') ?? '';
  if (!['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(type))
    return c.json({ error: 'Unsupported proof type' }, 415);
  const bytes = await c.req.raw.arrayBuffer();
  if (bytes.byteLength === 0) return c.json({ error: 'Proof is empty' }, 400);
  if (bytes.byteLength > 10485760) return c.json({ error: 'Proof exceeds 10 MB' }, 413);
  const id = uuidSchema.parse(c.req.param('id')),
    payment = uuidSchema.parse(c.req.param('paymentId')),
    hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
      .map((x) => x.toString(16).padStart(2, '0'))
      .join(''),
    proofId = crypto.randomUUID(),
    key = `payments/${proofId}`;
  const allowed = await rpc(c, 'can_upload_payment_proof', {
    target: id,
    target_payment: payment,
  });
  if (!allowed.ok || (await allowed.json()) !== true) return c.json({ error: 'Forbidden' }, 403);
  await c.env.PAYMENT_PROOFS.put(key, bytes, {
    httpMetadata: { contentType: type },
    // This bucket is shared by several private-document features. Keep enough
    // server-only scope on the object to make an orphaned object auditable
    // without making a client-controlled storage key part of this route.
    customMetadata: {
      condominiumId: id,
      paymentId: payment,
      proofId,
      scope: 'payment-proof',
    },
  });
  const r = await rpc(c, 'record_payment_proof', {
    target: id,
    target_payment: payment,
    target_proof: proofId,
    key_value: key,
    filename: safeName(c.req.header('X-Filename') ?? 'proof'),
    mime: type,
    bytes: bytes.byteLength,
    hash,
  });
  if (!r.ok) {
    await c.env.PAYMENT_PROOFS.delete(key);
    return c.json({ error: 'Proof metadata could not be saved' }, 403);
  }
  return c.json({ id: ((await r.json()) as { id: string }).id }, 201);
});
app.get('/v1/condominiums/:id/payments/:paymentId/proof', async (c) => {
  const id = uuidSchema.parse(c.req.param('id')),
    payment = uuidSchema.parse(c.req.param('paymentId'));
  const r = await rest(
    c,
    `payment_proofs?condominium_id=eq.${id}&payment_id=eq.${payment}&superseded_at=is.null&select=id,original_filename,content_type`,
  );
  if (!r.ok) return c.json({ error: 'Forbidden' }, r.status === 401 ? 401 : 403);
  const rows = (await r.json()) as {
    id: string;
    original_filename: string;
    content_type: string;
  }[];
  // An authorized payment without an uploaded proof is an expected empty state, not a broken resource.
  if (!rows[0]) return new Response(null, { status: 204 });
  const object = await c.env.PAYMENT_PROOFS.get(`payments/${rows[0].id}`);
  if (!object) return c.json({ error: 'Proof unavailable' }, 404);
  return new Response(object.body, {
    headers: {
      'Content-Type': rows[0].content_type,
      'Content-Disposition': `attachment; filename="${safeName(rows[0].original_filename)}"`,
      'Cache-Control': 'private, no-store, max-age=0',
      'X-Content-Type-Options': 'nosniff',
    },
  });
});

// History is scoped by the caller's RLS privileges; storage paths and file digests stay private.
app.get('/v1/condominiums/:id/payments/:paymentId/proof/history', async (c) => {
  const id = uuidSchema.parse(c.req.param('id'));
  const payment = uuidSchema.parse(c.req.param('paymentId'));
  const response = await rest(
    c,
    `payment_proofs?condominium_id=eq.${id}&payment_id=eq.${payment}&select=id,original_filename,created_at,superseded_at&order=created_at.desc,id.desc`,
  );
  if (!response.ok) return c.json({ error: 'Forbidden' }, response.status === 401 ? 401 : 403);
  return c.json(await response.json());
});

app.get('/v1/notifications', async (c) => {
  const condominiumId = c.req.query('condominiumId');
  const unreadOnly = c.req.query('unreadOnly') === 'true';
  const cursorAt = c.req.query('cursorAt') ?? null;
  if (condominiumId) uuidSchema.parse(condominiumId);
  const r = await rpc(c, 'get_my_notifications', {
    target_condominium: condominiumId ?? null,
    unread_only: unreadOnly,
    limit_count: c.req.query('limit') ?? '30',
    cursor_at: cursorAt,
  });
  return responseJson(c, r, 200, 403);
});
app.get('/v1/notifications/unread-count', async (c) => {
  const r = await rpc(c, 'get_my_unread_notification_count', {});
  return responseJson(c, r, 200, 403);
});
app.post('/v1/notifications/read-all', async (c) => {
  const condominiumId = c.req.query('condominiumId');
  if (condominiumId) uuidSchema.parse(condominiumId);
  const r = await rpc(c, 'mark_all_notifications_read', {
    target_condominium: condominiumId ?? null,
  });
  return responseJson(c, r, 200, 403);
});
app.post('/v1/notifications/:id/read', async (c) => {
  const r = await rpc(c, 'mark_notification_read', { target: uuidSchema.parse(c.req.param('id')) });
  return responseJson(c, r, 200, 404);
});
app.post('/v1/notifications/:id/archive', async (c) => {
  const r = await rpc(c, 'archive_notification', { target: uuidSchema.parse(c.req.param('id')) });
  return responseJson(c, r, 200, 404);
});
app.get('/v1/notification-preferences', async (c) => {
  const condominiumId = c.req.query('condominiumId');
  if (condominiumId) uuidSchema.parse(condominiumId);
  const r = await rpc(c, 'get_my_notification_preferences', {
    target_condominium: condominiumId ?? null,
  });
  return responseJson(c, r, 200, 403);
});
app.put('/v1/notification-preferences/:condominiumId', async (c) => {
  const p = await body(c, notificationPreferencesSchema);
  if (p instanceof Response) return p;
  const r = await rpc(c, 'update_my_notification_preferences', {
    target_condominium: uuidSchema.parse(c.req.param('condominiumId')),
    target_type: p.notificationType,
    target_email_enabled: p.emailEnabled,
    target_in_app_enabled: p.inAppEnabled,
  });
  return responseJson(c, r, 200, 403);
});
app.patch('/v1/notification-preferences', async (c) => {
  const parsed = notificationPreferencesSchema
    .extend({ condominiumId: uuidSchema })
    .safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);
  const r = await rpc(c, 'update_my_notification_preferences', {
    target_condominium: parsed.data.condominiumId,
    target_type: parsed.data.notificationType,
    target_email_enabled: parsed.data.emailEnabled,
    target_in_app_enabled: parsed.data.inAppEnabled,
  });
  return responseJson(c, r, 200, 403);
});
app.get('/v1/condominiums/:id/notification-settings', async (c) => {
  const r = await rpc(c, 'get_condominium_notification_settings', {
    target_condominium: uuidSchema.parse(c.req.param('id')),
  });
  return responseJson(c, r, 200, 403);
});
app.put('/v1/condominiums/:id/notification-settings', async (c) => {
  const p = await body(c, notificationSettingsSchema);
  if (p instanceof Response) return p;
  const r = await rpc(c, 'update_condominium_notification_settings', {
    target_condominium: uuidSchema.parse(c.req.param('id')),
    target_email_enabled: p.emailEnabled,
    target_due_soon_enabled: p.dueSoonEnabled,
    target_due_soon_days: p.dueSoonDays,
    target_overdue_enabled: p.overdueEnabled,
    target_timezone: p.timezone,
  });
  return responseJson(c, r, 200, 403);
});
app.patch('/v1/condominiums/:id/notification-settings', async (c) => {
  const p = await body(c, notificationSettingsSchema);
  if (p instanceof Response) return p;
  const r = await rpc(c, 'update_condominium_notification_settings', {
    target_condominium: uuidSchema.parse(c.req.param('id')),
    target_email_enabled: p.emailEnabled,
    target_due_soon_enabled: p.dueSoonEnabled,
    target_due_soon_days: p.dueSoonDays,
    target_overdue_enabled: p.overdueEnabled,
    target_timezone: p.timezone,
  });
  return responseJson(c, r, 200, 403);
});
app.get('/v1/condominiums/:id/late-fee-settings', async (c) => {
  const r = await rpc(c, 'get_late_fee_settings', {
    target_condominium: uuidSchema.parse(c.req.param('id')),
  });
  return responseJson(c, r, 200, 403);
});
app.put('/v1/condominiums/:id/late-fee-settings', async (c) => {
  const p = await body(c, lateFeeSettingsSchema);
  if (p instanceof Response) return p;
  const r = await rpc(c, 'update_late_fee_settings', {
    target_condominium: uuidSchema.parse(c.req.param('id')),
    target_enabled: p.enabled,
    target_rate_percent: p.ratePercent,
    target_grace_period_days: p.gracePeriodDays,
    target_cap_percent: p.capPercent,
    target_local_currency_code: p.localCurrencyCode,
    target_applies_to_foreign_currency: p.appliesToForeignCurrency,
  });
  return responseJson(c, r, 200, 403);
});
// Explicit admin action, never a cron: this database is shared between dev and prod today.
app.post('/v1/condominiums/:id/late-fees/apply', async (c) => {
  const r = await rpc(c, 'apply_late_fees', {
    target_condominium: uuidSchema.parse(c.req.param('id')),
  });
  return responseJson(c, r, 200, 403);
});
export default {
  fetch: app.fetch,
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(runScheduled(env));
  },
  async queue(batch, env) {
    await consumeNotificationQueue(batch, env);
  },
} satisfies ExportedHandler<Bindings, NotificationQueueMessage>;
