import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext } from '@playwright/test';

/*
 * Epic #515 Release C3 — roles, permissions and delegations, against the real local database and
 * Worker. On a unit created for this run only, with the fixture's unrelated resident account:
 *   D4  an administrator grants a capability from the closed catalog; it is honoured, refused to a
 *       non-administrator and to a duplicate, and ends at once when revoked;
 *   D1  closing the link the capability rests on ends access at once, with the instant recorded;
 *   D5  a board seat gives board reports immediately and closing it removes them immediately;
 *   D6  a single home is created with its house and refuses a board, then is deleted again.
 * Every effect is read back from PostgreSQL through the caller's own permissions.
 */
const requiredEnvironment = ['E2E_SUPABASE_URL', 'E2E_SUPABASE_ANON_KEY', 'E2E_FIXTURE_PASSWORD'];
const missingEnvironment = requiredEnvironment.filter((name) => !process.env[name]);
const supabaseUrl = process.env.E2E_SUPABASE_URL ?? '';
const anonKey = process.env.E2E_SUPABASE_ANON_KEY ?? '';
const password = process.env.E2E_FIXTURE_PASSWORD ?? '';
const workerUrl = process.env.E2E_API_BASE_URL ?? 'http://127.0.0.1:8787';

for (const [label, value, port] of [
  ['Supabase', supabaseUrl, '54321'],
  ['Worker', workerUrl, '8787'],
] as const) {
  if (!value) continue;
  const url = new URL(value);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || url.port !== port) {
    throw new Error(`C3 roles E2E requires the local ${label}, received ${url.host}`);
  }
}

const condominium = '22222222-2222-4222-8222-222222222221';
const emails = {
  admin: 'habitta-e2e-admin@example.invalid',
  reviewer: 'habitta-e2e-reviewer@example.invalid',
  resident: 'habitta-e2e-unrelated@example.invalid',
  // Organization owner of the multi-admin organization: the one who may create and delete a home.
  owner: 'habitta-e2e-multi-owner@example.invalid',
};

type Session = { access_token: string; user: { id: string } };
type Row = Record<string, unknown>;

const authenticate = async (request: APIRequestContext, email: string) => {
  const response = await request.post(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
    headers: { apikey: anonKey, 'Content-Type': 'application/json' },
    data: { email, password },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()) as Session;
};

const rest = (request: APIRequestContext, session: Session, path: string, data?: Row) =>
  request.fetch(`${supabaseUrl}/rest/v1/${path}`, {
    method: data ? 'POST' : 'GET',
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${session.access_token}`,
      'Content-Type': 'application/json',
    },
    ...(data ? { data } : {}),
  });

const rows = async (request: APIRequestContext, session: Session, path: string) => {
  const response = await rest(request, session, path);
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()) as Row[];
};

const worker = (
  request: APIRequestContext,
  session: Session,
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  data?: Row,
) =>
  request.fetch(`${workerUrl}/v1/condominiums${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${session.access_token}`,
      'Content-Type': 'application/json',
    },
    ...(data ? { data } : {}),
  });

const today = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

test.describe('Release C3 — roles, permisos y delegaciones (escritura real)', () => {
  test.skip(
    missingEnvironment.length > 0,
    `Supabase local y fixture financiero requeridos: ${missingEnvironment.join(', ')}`,
  );

  test('capacidades, revocación inmediata y Junta sobre una unidad aislada', async ({
    request,
  }) => {
    const run = randomUUID().slice(0, 8);
    const admin = await authenticate(request, emails.admin);
    const reviewer = await authenticate(request, emails.reviewer);
    const resident = await authenticate(request, emails.resident);

    const [person] = await rows(
      request,
      admin,
      `people?condominium_id=eq.${condominium}&email=eq.${encodeURIComponent(emails.resident)}&select=id`,
    );
    const personId = String(person!.id);

    const created = await worker(request, admin, 'POST', `/${condominium}/units`, {
      code: `E2E-C3-${run}`,
      type: 'apartment',
    });
    expect(created.status(), await created.text()).toBeLessThan(300);
    const createdBody = (await created.json()) as Row | Row[];
    const unit = String((Array.isArray(createdBody) ? createdBody[0] : createdBody)?.id);

    const residentUnits = async () =>
      (
        (await (
          await rest(request, resident, 'rpc/get_resident_financial_units', { target: condominium })
        ).json()) as Row[]
      ).map((row) => row.unit_id);

    // An authorized occupant has no unit finances by default.
    const occupancy = await worker(
      request,
      admin,
      'POST',
      `/${condominium}/people/${personId}/occupancies`,
      {
        unitId: unit,
        occupancyType: 'authorized_occupant',
      },
    );
    expect(occupancy.status(), await occupancy.text()).toBe(201);
    const occupancyBody = (await occupancy.json()) as Row | Row[];
    const occupancyId = String(
      (Array.isArray(occupancyBody) ? occupancyBody[0] : occupancyBody)?.id,
    );
    expect(await residentUnits()).not.toContain(unit);

    // D4: only administrators grant; the closed catalog is enforced before the database.
    const byReviewer = await worker(
      request,
      reviewer,
      'POST',
      `/${condominium}/people/${personId}/capabilities`,
      {
        capability: 'unit.finance_read',
        unitId: unit,
      },
    );
    expect(byReviewer.status()).toBe(403);
    const outsideCatalog = await worker(
      request,
      admin,
      'POST',
      `/${condominium}/people/${personId}/capabilities`,
      {
        capability: 'payments.approve',
        unitId: unit,
      },
    );
    expect(outsideCatalog.status()).toBe(400);

    const granted = await worker(
      request,
      admin,
      'POST',
      `/${condominium}/people/${personId}/capabilities`,
      {
        capability: 'unit.finance_read',
        unitId: unit,
        note: `E2E C3 ${run}`,
      },
    );
    expect(granted.status(), await granted.text()).toBe(201);
    const grantId = String(((await granted.json()) as Row).id);
    expect(await residentUnits()).toContain(unit);
    const duplicate = await worker(
      request,
      admin,
      'POST',
      `/${condominium}/people/${personId}/capabilities`,
      {
        capability: 'unit.finance_read',
        unitId: unit,
      },
    );
    expect(duplicate.status()).toBe(409);

    // D4/D1: revoking ends the capability at once.
    const revoked = await worker(
      request,
      admin,
      'POST',
      `/${condominium}/capability-grants/${grantId}/revoke`,
      {
        reason: 'E2E',
      },
    );
    expect(revoked.status(), await revoked.text()).toBe(200);
    expect(((await revoked.json()) as Row).revoked_at).toBeTruthy();
    expect(await residentUnits()).not.toContain(unit);

    // D1: closing the link the capability rests on ends access at once, without touching the grant.
    const regranted = await worker(
      request,
      admin,
      'POST',
      `/${condominium}/people/${personId}/capabilities`,
      {
        capability: 'unit.finance_read',
        unitId: unit,
      },
    );
    expect(regranted.status(), await regranted.text()).toBe(201);
    expect(await residentUnits()).toContain(unit);
    const closed = await worker(
      request,
      admin,
      'PATCH',
      `/${condominium}/unit-occupancies/${occupancyId}`,
      {
        endsAt: today(),
      },
    );
    expect(closed.status(), await closed.text()).toBe(200);
    expect(await residentUnits()).not.toContain(unit);
    const [closedRow] = await rows(
      request,
      admin,
      `unit_occupancies?id=eq.${occupancyId}&select=ends_at,revoked_at,revoked_by`,
    );
    expect(closedRow!.revoked_at).toBeTruthy();
    expect(closedRow!.revoked_by).toBe(admin.user.id);

    // D5: a board seat gives board reports at once; closing it removes them at once.
    const overview = () => worker(request, resident, 'GET', `/${condominium}/receivables/overview`);
    expect((await overview()).ok()).toBe(false);
    const seat = await worker(
      request,
      admin,
      'POST',
      `/${condominium}/people/${personId}/condominium-relationships`,
      {
        relationshipType: 'board_member',
        title: `Vocal E2E ${run}`,
        termEndsOn: '2099-12-31',
      },
    );
    expect(seat.status(), await seat.text()).toBe(201);
    const seatBody = (await seat.json()) as Row | Row[];
    const seatId = String((Array.isArray(seatBody) ? seatBody[0] : seatBody)?.id);
    expect((await overview()).status()).toBe(200);
    const board = (await (await worker(request, admin, 'GET', `/${condominium}/board`)).json()) as {
      members: Row[];
    };
    expect(board.members.some((member) => member.id === seatId && !member.ends_at)).toBe(true);
    const closeSeat = await worker(
      request,
      admin,
      'PATCH',
      `/${condominium}/people/${personId}/condominium-relationships/${seatId}`,
      { endsAt: today() },
    );
    expect(closeSeat.status(), await closeSeat.text()).toBe(200);
    expect((await overview()).ok()).toBe(false);
  });

  test('una casa individual nace con su casa y no admite Junta', async ({ request }) => {
    const run = randomUUID().slice(0, 8);
    const admin = await authenticate(request, emails.owner);
    const [organization] = await rows(
      request,
      admin,
      `organization_memberships?user_id=eq.${admin.user.id}&role=eq.organization_owner&select=organization_id`,
    );
    const name = `Casa E2E C3 ${run}`;
    const createdResponse = await rest(request, admin, 'rpc/create_condominium_with_profile_v2', {
      target_organization_id: organization!.organization_id,
      condominium_name: name,
      country_code: 'VE',
      address_line1: 'Calle E2E',
      city: 'Caracas',
      timezone: 'America/Caracas',
      primary_currency_code: 'USD',
      property_topology: 'single_home',
    });
    expect(createdResponse.ok(), await createdResponse.text()).toBe(true);
    const home = String(((await createdResponse.json()) as { condominium: Row }).condominium.id);
    try {
      const units = await rows(
        request,
        admin,
        `units?condominium_id=eq.${home}&select=code,type,building_id`,
      );
      expect(units).toEqual([{ code: 'CASA', type: 'house', building_id: null }]);
      const context = (await (
        await worker(request, admin, 'GET', `/${home}/roles/context`)
      ).json()) as Row;
      expect(context.propertyTopology).toBe('single_home');

      const personResponse = await rest(request, admin, 'people', {
        condominium_id: home,
        first_name: 'Rosa',
        last_name: `E2E ${run}`,
        created_by: admin.user.id,
      });
      expect(personResponse.ok(), await personResponse.text()).toBe(true);
      const [homePerson] = await rows(request, admin, `people?condominium_id=eq.${home}&select=id`);
      const refusedBoard = await worker(
        request,
        admin,
        'POST',
        `/${home}/people/${homePerson!.id}/condominium-relationships`,
        { relationshipType: 'board_member' },
      );
      expect(refusedBoard.status()).toBe(409);
      expect(((await refusedBoard.json()) as Row).code).toBe('board_not_available_for_single_home');
      const responsible = await worker(
        request,
        admin,
        'POST',
        `/${home}/people/${homePerson!.id}/condominium-relationships`,
        { relationshipType: 'household_responsible' },
      );
      expect(responsible.status(), await responsible.text()).toBe(201);
    } finally {
      const removed = await rest(request, admin, 'rpc/request_condominium_deletion', {
        target_condominium_id: home,
        confirmation_value: `ELIMINAR ${name}`,
      });
      expect(removed.ok(), await removed.text()).toBe(true);
    }
  });
});
