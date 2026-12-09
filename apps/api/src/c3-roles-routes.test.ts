import { afterEach, describe, expect, it, vi } from 'vitest';
import { mapRoleError } from './c3-roles-routes';
import { app as securityApp } from './security-entry';

const CONDOMINIUM = '00000000-0000-4000-8000-000000000c31';
const PERSON = '00000000-0000-4000-8000-000000000c32';
const UNIT = '00000000-0000-4000-8000-000000000c33';
const GRANT = '00000000-0000-4000-8000-000000000c34';
const BUILDING = '00000000-0000-4000-8000-000000000c35';
const OWNERSHIP = '00000000-0000-4000-8000-000000000c36';
const env = {
  SUPABASE_URL: 'https://supabase.test',
  SUPABASE_ANON_KEY: 'anon',
  APP_ENV: 'production',
} as never;

type Call = { url: string; body: unknown; method: string; auth: string | null };

const withUpstream = (handler: (url: string, body: unknown) => Response) => {
  const calls: Call[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.includes('/auth/v1/user'))
      return new Response(JSON.stringify({ id: 'user-1' }), { status: 200 });
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    const headers = new Headers(init?.headers);
    calls.push({ url, body, method: init?.method ?? 'GET', auth: headers.get('Authorization') });
    return handler(url, body);
  });
  return calls;
};

const request = (path: string, init: RequestInit = {}) =>
  securityApp.fetch(
    new Request(`http://api.test/v1/condominiums/${CONDOMINIUM}${path}`, {
      ...init,
      headers: {
        Authorization: 'Bearer token',
        'Content-Type': 'application/json',
        ...(init.headers ?? {}),
      },
    }),
    env,
  );

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => vi.restoreAllMocks());

describe('Release C3 roles API (Epic #515 P15, P16, P19-P23)', () => {
  it('grants a capability through the validated RPC with the caller credentials', async () => {
    const calls = withUpstream(() => json({ id: GRANT, capability_code: 'unit.finance_read' }));
    const response = await request(`/people/${PERSON}/capabilities`, {
      method: 'POST',
      body: JSON.stringify({ capability: 'unit.finance_read', unitId: UNIT, note: 'Hogar' }),
    });
    expect(response.status).toBe(201);
    expect(calls[0]?.url).toBe('https://supabase.test/rest/v1/rpc/grant_person_capability');
    expect(calls[0]?.auth).toBe('Bearer token');
    expect(calls[0]?.body).toEqual({
      target: CONDOMINIUM,
      target_person: PERSON,
      capability: 'unit.finance_read',
      target_unit: UNIT,
      starts_on: null,
      ends_on: null,
      grant_note: 'Hogar',
    });
  });

  it('rejects capabilities outside the closed catalog before reaching the database', async () => {
    const calls = withUpstream(() => json({}));
    const response = await request(`/people/${PERSON}/capabilities`, {
      method: 'POST',
      body: JSON.stringify({ capability: 'payments.approve', unitId: UNIT }),
    });
    expect(response.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('turns a self-grant refusal into a 403 with a readable message', async () => {
    withUpstream(() => json({ code: '42501', message: 'capability_self_grant_forbidden' }, 403));
    const response = await request(`/people/${PERSON}/capabilities`, {
      method: 'POST',
      body: JSON.stringify({ capability: 'board.reports_read' }),
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: 'Nadie puede otorgarse capacidades a sí mismo.',
      code: 'capability_self_grant_forbidden',
    });
  });

  it('revokes a grant through its RPC', async () => {
    const calls = withUpstream(() => json({ id: GRANT, revoked_at: '2026-12-09T10:00:00Z' }));
    const response = await request(`/capability-grants/${GRANT}/revoke`, {
      method: 'POST',
      body: JSON.stringify({ reason: 'Fin' }),
    });
    expect(response.status).toBe(200);
    expect(calls[0]?.url).toBe('https://supabase.test/rest/v1/rpc/revoke_person_capability');
    expect(calls[0]?.body).toEqual({ target: CONDOMINIUM, target_grant: GRANT, reason: 'Fin' });
  });

  it('reads the board roster with people and buildings, scoped to the condominium', async () => {
    const calls = withUpstream(() => json([{ id: 'r1', relationship_type: 'board_member' }]));
    const response = await request('/board');
    expect(response.status).toBe(200);
    expect(calls[0]?.url).toContain(
      `condominium_person_relationships?condominium_id=eq.${CONDOMINIUM}`,
    );
    expect(calls[0]?.url).toContain(
      'relationship_type=in.(board_member,representative,household_responsible)',
    );
    expect(await response.json()).toEqual({
      members: [{ id: 'r1', relationship_type: 'board_member' }],
    });
  });

  it('designates the principal responsible through the audited RPC', async () => {
    const calls = withUpstream(() => json({ id: OWNERSHIP, is_primary_contact: true }));
    const response = await request(`/units/${UNIT}/primary-owner`, {
      method: 'POST',
      body: JSON.stringify({ ownershipId: OWNERSHIP }),
    });
    expect(response.status).toBe(200);
    expect(calls[0]?.body).toEqual({
      target: CONDOMINIUM,
      target_unit: UNIT,
      target_assignment: OWNERSHIP,
    });
  });

  it('provisions building billing accounts and refuses duplicate names locally', async () => {
    const calls = withUpstream(() => json({ created_accounts: 2 }));
    const ok = await request('/building-billing-accounts', {
      method: 'POST',
      body: JSON.stringify({ buildings: ['Edificio 1', 'Edificio 2'] }),
    });
    expect(ok.status).toBe(201);
    expect(calls[0]?.body).toEqual({
      target: CONDOMINIUM,
      building_names: ['Edificio 1', 'Edificio 2'],
    });
    const duplicate = await request('/building-billing-accounts', {
      method: 'POST',
      body: JSON.stringify({ buildings: ['Edificio 1', 'edificio 1'] }),
    });
    expect(duplicate.status).toBe(400);
    expect(calls).toHaveLength(1);
  });

  it('returns topology, charge scope and buildings as the screens need them', async () => {
    withUpstream((url) =>
      url.includes('/condominiums?')
        ? json([{ id: CONDOMINIUM, property_topology: 'single_home', charge_scope: 'unit' }])
        : json([{ id: BUILDING, name: 'Torre 1' }]),
    );
    const response = await request('/roles/context');
    expect(await response.json()).toEqual({
      propertyTopology: 'single_home',
      chargeScope: 'unit',
      buildings: [{ id: BUILDING, name: 'Torre 1' }],
    });
  });

  it('maps the board and household guards of the database', () => {
    expect(mapRoleError('board_appointment_requires_administrator')?.status).toBe(403);
    expect(mapRoleError('board_not_available_for_single_home')?.status).toBe(409);
    expect(mapRoleError('owner_occupant_requires_ownership')?.message).toContain(
      'propietaria vigente',
    );
    expect(mapRoleError('something else')).toBeNull();
  });
});

describe('community relationships (C3 additions)', () => {
  it('sends the building of a representative and maps a refused board appointment', async () => {
    const calls = withUpstream((url) =>
      url.includes('people?')
        ? json([{ id: PERSON }])
        : json({ code: '42501', message: 'board_appointment_requires_administrator' }, 403),
    );
    const response = await request(`/people/${PERSON}/condominium-relationships`, {
      method: 'POST',
      body: JSON.stringify({ relationshipType: 'board_member', title: 'Presidencia' }),
    });
    expect(response.status).toBe(403);
    expect(((await response.json()) as { code: string }).code).toBe(
      'board_appointment_requires_administrator',
    );

    const representative = await request(`/people/${PERSON}/condominium-relationships`, {
      method: 'POST',
      body: JSON.stringify({ relationshipType: 'representative', buildingId: BUILDING }),
    });
    expect(representative.status).toBe(403);
    const insert = calls.filter((call) => call.method === 'POST').at(-1);
    expect(insert?.body).toMatchObject({
      relationship_type: 'representative',
      building_id: BUILDING,
    });
  });

  it('refuses a building on anything other than a representative', async () => {
    const calls = withUpstream(() => json([{ id: PERSON }]));
    const response = await request(`/people/${PERSON}/condominium-relationships`, {
      method: 'POST',
      body: JSON.stringify({ relationshipType: 'board_member', buildingId: BUILDING }),
    });
    expect(response.status).toBe(400);
    expect(calls).toHaveLength(0);
  });
});
