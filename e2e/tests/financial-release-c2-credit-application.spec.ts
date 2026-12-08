import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext } from '@playwright/test';

/*
 * Epic #515 Release C2, point 13: authenticated write journey against the real local database and
 * Worker (Codex C2 finding 5). On a unit created for this run only: a payment leaves credit, the
 * administrator proposes applying it through the Worker, the administrator cannot approve it, the
 * payment reviewer does, and then reverses it. Every invariant is read back from PostgreSQL.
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
    throw new Error(`C2 credit E2E requires the local ${label}, received ${url.host}`);
  }
}

const condominium = '22222222-2222-4222-8222-222222222221';
const concept = '66666666-6666-4666-8666-666666666661';
const paymentMethod = '77777777-7777-4777-8777-777777777771';
const emails = {
  admin: 'habitta-e2e-admin@example.invalid',
  reviewer: 'habitta-e2e-reviewer@example.invalid',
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

const rpc = async <T>(request: APIRequestContext, session: Session, name: string, data: Row) => {
  const response = await request.post(`${supabaseUrl}/rest/v1/rpc/${name}`, {
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${session.access_token}`,
      'Content-Type': 'application/json',
    },
    data,
  });
  expect(response.ok(), `${name}: ${await response.text()}`).toBe(true);
  return (await response.json()) as T;
};

const rows = async (request: APIRequestContext, session: Session, path: string) => {
  const response = await request.get(`${supabaseUrl}/rest/v1/${path}`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${session.access_token}` },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()) as Row[];
};

const worker = (
  request: APIRequestContext,
  session: Session,
  method: 'GET' | 'POST',
  path: string,
  data?: Row,
) =>
  request.fetch(`${workerUrl}/v1/condominiums/${condominium}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${session.access_token}`,
      'Content-Type': 'application/json',
    },
    ...(data ? { data } : {}),
  });

const cents = (value: unknown) => Math.round(Number(value) * 100);

test.describe('Release C2 — aplicación de saldo a favor (escritura real)', () => {
  test.skip(
    missingEnvironment.length > 0,
    `Supabase local y fixture financiero requeridos: ${missingEnvironment.join(', ')}`,
  );

  test('propuesta, aprobación independiente y reverso sin ingresos ni movimientos bancarios', async ({
    request,
  }) => {
    const run = randomUUID().slice(0, 8);
    const admin = await authenticate(request, emails.admin);
    const reviewer = await authenticate(request, emails.reviewer);

    // An isolated unit for this run, created through the Worker like the Units screen does.
    const created = await worker(request, admin, 'POST', '/units', {
      code: `E2E-C2-${run}`,
      type: 'apartment',
    });
    expect(created.status(), await created.text()).toBeLessThan(300);
    const createdBody = (await created.json()) as Row | Row[];
    const unit = String((Array.isArray(createdBody) ? createdBody[0] : createdBody)?.id);
    expect(unit).toMatch(/^[0-9a-f-]{36}$/);

    // Two charges and a 50.00 payment approved without allocation: 50.00 of credit.
    await rpc(request, admin, 'create_receivable_item', {
      target: condominium,
      target_unit: unit,
      target_concept: concept,
      item_description: `E2E C2 vencida ${run}`,
      item_amount: 40,
      item_currency: 'USD',
      item_issue: new Date(Date.now() - 40 * 86_400_000).toISOString().slice(0, 10),
      item_due: new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10),
    });
    await rpc(request, admin, 'create_receivable_item', {
      target: condominium,
      target_unit: unit,
      target_concept: concept,
      item_description: `E2E C2 nueva ${run}`,
      item_amount: 25,
      item_currency: 'USD',
      item_issue: new Date().toISOString().slice(0, 10),
      item_due: new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10),
    });
    const draft = await rpc<Row>(request, admin, 'create_payment_draft', {
      target: condominium,
      target_unit: unit,
      target_method: paymentMethod,
      submitted_for: null,
      payment_on: new Date().toISOString().slice(0, 10),
      amount: 50,
      currency: 'USD',
      payer: 'E2E C2',
      reference_value: `E2E-C2-${run}`,
      notes_value: null,
      key: `e2e-c2-pay-${run}`,
    });
    const paymentId = String(draft.id);
    await rpc(request, admin, 'submit_payment', { target: condominium, target_payment: paymentId });
    // An administrator's payment is approved by the payment reviewer (HAB-629).
    await rpc(request, reviewer, 'approve_payment', {
      target: condominium,
      target_payment: paymentId,
      allocations: [],
    });

    const items = await rows(
      request,
      admin,
      `receivable_balances?unit_id=eq.${unit}&select=id,description,outstanding_amount&order=issue_date.asc`,
    );
    const [oldItem, newItem] = items;
    expect(items).toHaveLength(2);

    // Snapshot of the real state immediately before the credit is applied.
    const snapshot = async () => {
      const [movements, payments, receipts, credit, ledger, balances] = await Promise.all([
        rows(
          request,
          admin,
          `treasury_movements?condominium_id=eq.${condominium}&select=direction,amount`,
        ),
        rows(request, admin, `payments?condominium_id=eq.${condominium}&select=id`),
        rows(request, admin, `payment_receipts?condominium_id=eq.${condominium}&select=id`),
        rpc<Row[]>(request, admin, 'get_unit_credit_balances', { target: condominium }),
        rows(
          request,
          admin,
          `receivable_ledger_entries?unit_id=eq.${unit}&select=id,entry_type,direction,amount,receivable_item_id,reversal_of_entry_id,credit_application_id`,
        ),
        rows(request, admin, `receivable_balances?unit_id=eq.${unit}&select=id,outstanding_amount`),
      ]);
      return {
        bankCount: movements.length,
        bankBalance: movements.reduce(
          (sum, row) => sum + (row.direction === 'credit' ? 1 : -1) * cents(row.amount),
          0,
        ),
        payments: payments.length,
        receipts: receipts.length,
        credit: cents(
          credit.find((row) => row.unit_id === unit && row.currency_code === 'USD')
            ?.credit_balance ?? 0,
        ),
        ledger,
        owed: Object.fromEntries(
          balances.map((row) => [String(row.id), cents(row.outstanding_amount)]),
        ),
      };
    };
    const before = await snapshot();
    expect(before.credit).toBe(5000);

    // Suggestion: oldest debt first, capped by the credit.
    const suggestion = await worker(
      request,
      admin,
      'GET',
      `/receivables/units/${unit}/credit-suggestion?currency=USD`,
    );
    expect(suggestion.status()).toBe(200);
    const suggested = ((await suggestion.json()) as { items: Row[] }).items.map((row) => [
      row.receivable_item_id,
      row.suggested_amount,
    ]);
    expect(suggested).toEqual([
      [oldItem!.id, '40.00'],
      [newItem!.id, '10.00'],
    ]);

    const body = {
      unitId: unit,
      currencyCode: 'USD',
      idempotencyKey: `e2e-c2-credit-${run}`,
      allocations: [
        { receivableItemId: oldItem!.id, receivableAmount: '40.00' },
        { receivableItemId: newItem!.id, receivableAmount: '10.00' },
      ],
    };
    const proposed = await worker(request, admin, 'POST', '/receivables/credit-applications', body);
    expect(proposed.status(), await proposed.text()).toBe(201);
    const proposalId = String(((await proposed.json()) as Row).proposal_id);
    // The same request under the same key returns the same proposal; a different one is refused.
    const repeated = await worker(request, admin, 'POST', '/receivables/credit-applications', body);
    expect(((await repeated.json()) as Row).proposal_id).toBe(proposalId);
    const reused = await worker(request, admin, 'POST', '/receivables/credit-applications', {
      ...body,
      allocations: [{ receivableItemId: oldItem!.id, receivableAmount: '39.00' }],
    });
    expect(reused.status()).toBe(409);

    // Independent approval: the proposer cannot approve; the payment reviewer does.
    const selfApproval = await worker(
      request,
      admin,
      'POST',
      `/receivables/credit-applications/${proposalId}/approve`,
    );
    expect(selfApproval.status()).toBe(403);
    const approved = await worker(
      request,
      reviewer,
      'POST',
      `/receivables/credit-applications/${proposalId}/approve`,
    );
    expect(approved.status(), await approved.text()).toBe(200);

    const afterApply = await snapshot();
    expect(afterApply.bankCount).toBe(before.bankCount);
    expect(afterApply.bankBalance).toBe(before.bankBalance);
    expect(afterApply.payments).toBe(before.payments);
    expect(afterApply.receipts).toBe(before.receipts);
    expect(afterApply.credit).toBe(0);
    expect(afterApply.owed[String(oldItem!.id)]).toBe(0);
    expect(afterApply.owed[String(newItem!.id)]).toBe(1500);
    const legs = afterApply.ledger.filter((row) => row.entry_type === 'credit_application');
    expect(legs).toHaveLength(4);
    expect(
      legs
        .filter((row) => row.receivable_item_id === null)
        .reduce((sum, row) => sum + cents(row.amount), 0),
    ).toBe(5000);

    // Compensating reversal by the reviewer.
    const reversed = await worker(
      request,
      reviewer,
      'POST',
      `/receivables/credit-applications/${proposalId}/reverse`,
      {
        reason: 'E2E: reverso compensatorio',
      },
    );
    expect(reversed.status(), await reversed.text()).toBe(200);
    const afterReverse = await snapshot();
    expect(afterReverse.bankCount).toBe(before.bankCount);
    expect(afterReverse.bankBalance).toBe(before.bankBalance);
    expect(afterReverse.payments).toBe(before.payments);
    expect(afterReverse.receipts).toBe(before.receipts);
    expect(afterReverse.credit).toBe(before.credit);
    expect(afterReverse.owed).toEqual(before.owed);
    const reversals = afterReverse.ledger.filter(
      (row) => row.entry_type === 'reversal' && row.credit_application_id,
    );
    expect(reversals).toHaveLength(4);
    for (const reversal of reversals) {
      const original = legs.find((row) => row.id === reversal.reversal_of_entry_id);
      expect(original).toBeTruthy();
      expect(cents(reversal.amount)).toBe(cents(original!.amount));
      expect(reversal.direction).not.toBe(original!.direction);
    }
  });
});
