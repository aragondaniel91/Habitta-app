import { Hono } from 'hono';
import type { Context } from 'hono';
import { z } from 'zod';
import { uuidSchema } from '@habitta/validation';
import type { NotificationBindings } from './notifications/types';

/*
 * Epic #515 Release C3: roles, permissions and delegations (P15, P16, P19-P23).
 *
 * Every route forwards the caller's own credentials; authorization is decided by the database
 * (RLS and SECURITY DEFINER gates). The Worker only validates shapes and turns the database's
 * stable error codes into messages a person can act on.
 */
type Variables = { token: string; userId: string };
type RolesContext = Context<{ Bindings: NotificationBindings; Variables: Variables }>;

export const c3RolesRoutes = new Hono<{ Bindings: NotificationBindings; Variables: Variables }>();

const CAPABILITY_CODES = [
  'unit.finance_read',
  'unit.payments_submit',
  'community.announcements_manage',
  'community.requests_manage',
  'board.reports_read',
] as const;

export const capabilityGrantSchema = z
  .object({
    capability: z.enum(CAPABILITY_CODES),
    unitId: uuidSchema.optional(),
    startsAt: z.string().datetime({ offset: true }).optional(),
    endsAt: z.string().datetime({ offset: true }).optional(),
    note: z.string().trim().max(300).optional(),
  })
  .refine((value) => !value.endsAt || !value.startsAt || value.endsAt > value.startsAt, {
    message: 'endsAt must follow startsAt',
    path: ['endsAt'],
  });

const revokeSchema = z.object({ reason: z.string().trim().max(300).optional() });
const primaryOwnerSchema = z.object({ ownershipId: uuidSchema });
export const buildingBillingSchema = z.object({
  buildings: z
    .array(z.string().trim().min(1).max(40))
    .min(1)
    .max(500)
    .refine(
      (names) => new Set(names.map((name) => name.toLowerCase())).size === names.length,
      'Building names must be unique',
    ),
});

/** Stable database error codes and the message shown for each. */
export const roleErrorMessages: Record<string, { status: 403 | 404 | 409 | 422; message: string }> =
  {
    capability_grant_requires_administrator: {
      status: 403,
      message: 'Solo la administración del condominio puede otorgar o revocar capacidades.',
    },
    capability_self_grant_forbidden: {
      status: 403,
      message: 'Nadie puede otorgarse capacidades a sí mismo.',
    },
    unknown_capability: { status: 422, message: 'Esa capacidad no existe en el catálogo.' },
    person_not_eligible: {
      status: 409,
      message: 'La persona debe estar activa en este condominio.',
    },
    capability_requires_unit: { status: 422, message: 'Selecciona la unidad de la capacidad.' },
    capability_requires_current_link: {
      status: 409,
      message:
        'La persona necesita una relación vigente con esa unidad (propiedad, ocupación o responsable del hogar).',
    },
    capability_scope_mismatch: {
      status: 422,
      message: 'Esa capacidad no se otorga sobre una unidad.',
    },
    capability_period_invalid: {
      status: 422,
      message: 'La fecha de fin debe ser posterior al inicio.',
    },
    capability_already_granted: {
      status: 409,
      message: 'La persona ya tiene esa capacidad vigente en ese alcance.',
    },
    capability_grant_not_found: { status: 404, message: 'La capacidad no existe.' },
    board_appointment_requires_administrator: {
      status: 403,
      message: 'Solo la administración del condominio designa miembros de la Junta.',
    },
    board_not_available_for_single_home: {
      status: 409,
      message: 'Una casa individual no tiene Junta. Usa responsables del hogar.',
    },
    household_responsible_requires_single_home: {
      status: 409,
      message: 'Los responsables del hogar solo existen en una casa individual.',
    },
    board_term_cannot_start_in_future: {
      status: 409,
      message: 'Registra el periodo de Junta cuando comience; puedes indicar el fin previsto.',
    },
    board_term_end_cannot_be_future: {
      status: 409,
      message:
        'Cierra el periodo de Junta el día en que termina; el acceso termina en ese momento.',
    },
    owner_occupant_requires_ownership: {
      status: 409,
      message:
        'Para registrarla como propietario ocupante, la persona debe ser propietaria vigente.',
    },
    'current ownership required': {
      status: 409,
      message: 'Solo una propiedad vigente puede ser responsable principal.',
    },
    'condominium structure administrator required': {
      status: 403,
      message: 'Solo la administración del condominio configura la estructura.',
    },
    'whole-building billing requires a multi-building condominium': {
      status: 409,
      message: 'El cobro por edificio completo solo aplica a condominios de varios edificios.',
    },
    'charge scope cannot change after units exist': {
      status: 409,
      message: 'El modo de cobro no puede cambiar cuando ya existen unidades.',
    },
    'building names must be unique and between 1 and 40 characters': {
      status: 422,
      message: 'Los nombres de edificio deben ser únicos y tener entre 1 y 40 caracteres.',
    },
    'permission denied': { status: 403, message: 'No tienes permiso para esta acción.' },
  };

export function mapRoleError(message: string) {
  const known = Object.entries(roleErrorMessages).find(([code]) => message.includes(code));
  return known ? { code: known[0], ...known[1] } : null;
}

function rest(c: RolesContext, path: string, init: RequestInit = {}) {
  return fetch(`${c.env.SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: c.env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${c.get('token')}`,
      Prefer: 'return=representation',
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
}

async function respond(c: RolesContext, response: Response, successStatus: 200 | 201 = 200) {
  const result: unknown = await response.json().catch(() => null);
  if (response.ok)
    return c.json(Array.isArray(result) ? (result[0] ?? null) : result, successStatus);
  const message =
    typeof result === 'object' && result !== null && 'message' in result
      ? String(result.message)
      : '';
  const mapped = mapRoleError(message);
  if (mapped) return c.json({ error: mapped.message, code: mapped.code }, mapped.status);
  return c.json({ error: 'No se pudo completar la acción.' }, 400);
}

async function parseBody<T extends z.ZodTypeAny>(c: RolesContext, schema: T) {
  const parsed = schema.safeParse(await c.req.json().catch(() => ({})));
  return parsed.success
    ? (parsed.data as z.infer<T>)
    : c.json({ error: 'Datos inválidos.', details: parsed.error.flatten() }, 400);
}

/** Topology, charge scope and buildings: what the people and onboarding screens adapt to. */
c3RolesRoutes.get('/:id/roles/context', async (c) => {
  const condominiumId = uuidSchema.parse(c.req.param('id'));
  const [profile, buildings] = await Promise.all([
    rest(c, `condominiums?id=eq.${condominiumId}&select=id,property_topology,charge_scope`),
    rest(c, `buildings?condominium_id=eq.${condominiumId}&select=id,name&order=name.asc`),
  ]);
  if (!profile.ok || !buildings.ok) return c.json({ error: 'No autorizado.' }, 403);
  const row = ((await profile.json()) as Array<Record<string, unknown>>)[0];
  if (!row) return c.json({ error: 'Condominio no encontrado.' }, 404);
  return c.json({
    propertyTopology: row.property_topology,
    chargeScope: row.charge_scope,
    buildings: await buildings.json(),
  });
});

/** Board, building representatives and household responsibles, current and past (D5, D6). */
c3RolesRoutes.get('/:id/board', async (c) => {
  const condominiumId = uuidSchema.parse(c.req.param('id'));
  const response = await rest(
    c,
    `condominium_person_relationships?condominium_id=eq.${condominiumId}` +
      '&relationship_type=in.(board_member,representative,household_responsible)' +
      '&select=id,person_id,relationship_type,title,starts_at,ends_at,term_ends_on,revoked_at,building_id,' +
      'people(id,first_name,last_name,email),buildings(id,name)' +
      '&order=ends_at.desc.nullsfirst,starts_at.desc',
  );
  if (!response.ok) return c.json({ error: 'No autorizado.' }, 403);
  return c.json({ members: await response.json() });
});

c3RolesRoutes.get('/:id/capabilities/catalog', async (c) => {
  uuidSchema.parse(c.req.param('id'));
  const response = await rest(
    c,
    'person_capability_catalog?select=code,scope_kind,label,description&order=sort_order.asc',
  );
  if (!response.ok) return c.json({ error: 'No autorizado.' }, 403);
  return c.json({ capabilities: await response.json() });
});

c3RolesRoutes.get('/:id/people/:personId/capabilities', async (c) => {
  const condominiumId = uuidSchema.parse(c.req.param('id'));
  const personId = uuidSchema.parse(c.req.param('personId'));
  const response = await rest(
    c,
    `person_capability_grants?condominium_id=eq.${condominiumId}&person_id=eq.${personId}` +
      '&select=id,capability_code,unit_id,starts_at,ends_at,note,granted_by,created_at,revoked_at,revoked_by,revocation_reason,units(id,code,buildings(id,name))' +
      '&order=created_at.desc',
  );
  if (!response.ok) return c.json({ error: 'No autorizado.' }, 403);
  return c.json({ grants: await response.json() });
});

c3RolesRoutes.post('/:id/people/:personId/capabilities', async (c) => {
  const condominiumId = uuidSchema.parse(c.req.param('id'));
  const personId = uuidSchema.parse(c.req.param('personId'));
  const parsed = await parseBody(c, capabilityGrantSchema);
  if (parsed instanceof Response) return parsed;
  const response = await rest(c, 'rpc/grant_person_capability', {
    method: 'POST',
    body: JSON.stringify({
      target: condominiumId,
      target_person: personId,
      capability: parsed.capability,
      target_unit: parsed.unitId ?? null,
      starts_on: parsed.startsAt ?? null,
      ends_on: parsed.endsAt ?? null,
      grant_note: parsed.note ?? null,
    }),
  });
  return respond(c, response, 201);
});

c3RolesRoutes.post('/:id/capability-grants/:grantId/revoke', async (c) => {
  const condominiumId = uuidSchema.parse(c.req.param('id'));
  const grantId = uuidSchema.parse(c.req.param('grantId'));
  const parsed = await parseBody(c, revokeSchema);
  if (parsed instanceof Response) return parsed;
  const response = await rest(c, 'rpc/revoke_person_capability', {
    method: 'POST',
    body: JSON.stringify({
      target: condominiumId,
      target_grant: grantId,
      reason: parsed.reason ?? null,
    }),
  });
  return respond(c, response);
});

/** Principal responsible among the co-owners of a unit (D6), audited. */
c3RolesRoutes.post('/:id/units/:unitId/primary-owner', async (c) => {
  const condominiumId = uuidSchema.parse(c.req.param('id'));
  const unitId = uuidSchema.parse(c.req.param('unitId'));
  const parsed = await parseBody(c, primaryOwnerSchema);
  if (parsed instanceof Response) return parsed;
  const response = await rest(c, 'rpc/designate_unit_primary_owner', {
    method: 'POST',
    body: JSON.stringify({
      target: condominiumId,
      target_unit: unitId,
      target_assignment: parsed.ownershipId,
    }),
  });
  return respond(c, response);
});

/** Known participation per unit, for the "incomplete participation" warning (D3). */
c3RolesRoutes.get('/:id/participation', async (c) => {
  const condominiumId = uuidSchema.parse(c.req.param('id'));
  const response = await rest(c, 'rpc/get_unit_participation_status', {
    method: 'POST',
    body: JSON.stringify({ target: condominiumId }),
  });
  if (!response.ok) return c.json({ error: 'No autorizado.' }, 403);
  return c.json({ units: await response.json() });
});

/** Whole-building billing accounts, one per building, created together (P15). */
c3RolesRoutes.post('/:id/building-billing-accounts', async (c) => {
  const condominiumId = uuidSchema.parse(c.req.param('id'));
  const parsed = await parseBody(c, buildingBillingSchema);
  if (parsed instanceof Response) return parsed;
  const response = await rest(c, 'rpc/provision_building_billing_accounts', {
    method: 'POST',
    body: JSON.stringify({ target: condominiumId, building_names: parsed.buildings }),
  });
  return respond(c, response, 201);
});
