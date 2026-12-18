import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

// HAB-629 founder decision, rule 3: a condominium with several administrators and no
// payment_reviewer. A payment registered by an administrator must be approved by another
// administrator authorized by the principal (organization owner).
//
// Functional journey on the fixture's "multiAdmin" condominium (its own organization; three
// condominium_admins; no payment_reviewer; the organization owner holds no role there):
//   1. the owner, without a local role, reaches Team and authorizes the delegate;
//   2. the author registers and submits a payment and cannot approve it;
//   3. neither a non-designated administrator nor the owner can approve it (API): being the owner
//      grants no approval right;
//   4. the designated delegate approves it from the portal; receipt and ledger reflect it.
//
// Local infrastructure only; authenticated traces, screenshots and videos are never recorded.
test.use({ trace: 'off', screenshot: 'off', video: 'off' });

const requiredEnvironment = ['E2E_SUPABASE_URL', 'E2E_SUPABASE_ANON_KEY', 'E2E_FIXTURE_PASSWORD'];
const missingEnvironment = requiredEnvironment.filter((name) => !process.env[name]);
const supabaseUrl = process.env.E2E_SUPABASE_URL ?? '';
const anonKey = process.env.E2E_SUPABASE_ANON_KEY ?? '';
const workerUrl = process.env.E2E_API_BASE_URL ?? 'http://127.0.0.1:8787';
const fixturePassword = process.env.E2E_FIXTURE_PASSWORD ?? '';

const ids = {
  condominium: '22222222-2222-4222-8222-222222222224',
  unit: '33333333-3333-4333-8333-333333333335',
};
// provision-financial-fixture.mjs names every fixture user `Habitta E2E <key>`.
const users = {
  owner: { email: 'habitta-e2e-multi-owner@example.invalid', name: 'Habitta E2E multiAdminOwner' },
  author: {
    email: 'habitta-e2e-multi-author@example.invalid',
    name: 'Habitta E2E multiAdminAuthor',
  },
  delegate: {
    email: 'habitta-e2e-multi-delegate@example.invalid',
    name: 'Habitta E2E multiAdminDelegate',
  },
  other: { email: 'habitta-e2e-multi-other@example.invalid', name: 'Habitta E2E multiAdminOther' },
};
const designatedReason = 'designated payment approver required';

const assertLocalUrl = (value: string, expectedPort: string, label: string) => {
  const url = new URL(value);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || url.port !== expectedPort) {
    throw new Error(`${label} must target local infrastructure, received ${url.host}`);
  }
};

if (supabaseUrl) assertLocalUrl(supabaseUrl, '54321', 'Financial E2E Supabase');
assertLocalUrl(workerUrl, '8787', 'Financial E2E Worker');

type Session = { access_token: string; user: { id: string } };

async function authenticate(request: APIRequestContext, email: string): Promise<Session> {
  const response = await request.post(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
    headers: { apikey: anonKey, 'Content-Type': 'application/json' },
    data: { email, password: fixturePassword },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()) as Session;
}

async function readRows<T>(request: APIRequestContext, token: string, path: string) {
  const response = await request.get(`${supabaseUrl}/rest/v1/${path}`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${token}` },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()) as T[];
}

async function login(page: Page, email: string, landing = /\/app\/dashboard/) {
  await page.goto('/');
  await page.getByLabel('Correo electrónico').fill(email);
  await page
    .locator('input[type="password"][autocomplete="current-password"]')
    .fill(fixturePassword);
  await page.getByRole('button', { name: 'Iniciar sesión' }).click();
  await page.waitForURL(landing);
}

async function openMovements(page: Page, reference: string) {
  await page.getByRole('tab', { name: 'Movimientos' }).click();
  await expect(page.getByRole('tab', { name: 'Movimientos' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.getByPlaceholder('Pagador o referencia').fill(reference);
  const row = page.locator('.payments-table tbody tr').filter({ hasText: reference });
  await expect(row).toHaveCount(1);
  return row;
}

test.describe('Pagos — varios administradores sin revisor (HAB-629, regla 3)', () => {
  test.skip(
    missingEnvironment.length > 0,
    `Supabase local y fixture financiero requeridos: ${missingEnvironment.join(', ')}`,
  );

  test('el propietario autoriza a un administrador y solo ese administrador aprueba el pago de otro', async ({
    browser,
    request,
  }) => {
    const author = await authenticate(request, users.author.email);
    const other = await authenticate(request, users.other.email);
    const delegate = await authenticate(request, users.delegate.email);
    const owner = await authenticate(request, users.owner.email);
    const run = Date.now();
    const chargeName = `E2E multi admin ${run}`;
    const bankReference = `E2E-MULTI-ADMIN-${run}`;

    // 1. The owner (principal), without a role in the condominium, authorizes the delegate from
    //    the Team screen, the only module its organization ownership opens there.
    const ownerContext = await browser.newContext();
    try {
      const ownerPage = await ownerContext.newPage();
      await login(ownerPage, users.owner.email, /\/app\/(dashboard|team)/);
      await ownerPage.goto('/app/team');
      await expect(ownerPage).toHaveURL(/\/app\/team/);
      await expect(ownerPage.getByText('Aprobación por administradores autorizados')).toBeVisible();
      // The owner is not one of the condominium's members.
      await expect(
        ownerPage.locator('.team-member-list article').filter({ hasText: users.owner.name }),
      ).toHaveCount(0);
      const delegateRow = ownerPage
        .locator('.team-member-list article')
        .filter({ hasText: users.delegate.name });
      await expect(delegateRow).toHaveCount(1);
      // A retried run may find the delegate already authorized; the designation is idempotent.
      const authorize = delegateRow.getByRole('button', { name: 'Autorizar aprobación de pagos' });
      if (await authorize.count()) {
        await authorize.click();
        // Release F (#640): the designation is confirmed with its effect before it runs.
        const confirm = ownerPage.getByRole('dialog', { name: 'Autorizar aprobación de pagos' });
        await expect(confirm).toContainText('Nunca podrá aprobar los que registre');
        await confirm.getByRole('button', { name: 'Autorizar', exact: true }).click();
      }
      await expect(delegateRow.getByText('Aprueba pagos de administradores')).toBeVisible();
      await expect(
        delegateRow.getByRole('button', { name: 'Retirar autorización de pagos' }),
      ).toBeVisible();
      // Nobody else was authorized by that action.
      await expect(
        ownerPage
          .locator('.team-member-list article')
          .filter({ hasText: users.other.name })
          .getByText('Aprueba pagos de administradores'),
      ).toHaveCount(0);
    } finally {
      await ownerContext.close();
    }

    // 2. The author registers and submits a payment, and cannot approve it.
    const authorHeaders = { Authorization: `Bearer ${author.access_token}` };
    const method = await request.post(
      `${workerUrl}/v1/condominiums/${ids.condominium}/payment-methods`,
      {
        headers: authorHeaders,
        data: {
          methodType: 'bank_transfer',
          displayName: `Transferencia multi admin ${run}`,
          currencyCode: 'USD',
          accountHolder: 'Habitta E2E',
          bankName: 'Banco E2E',
          accountIdentifierMasked: '****6290',
          requiresReference: true,
          requiresProof: false,
        },
      },
    );
    expect(method.status(), await method.text()).toBe(201);
    const [createdMethod] = (await method.json()) as Array<{ id: string }>;
    const receivable = await request.post(
      `${workerUrl}/v1/condominiums/${ids.condominium}/receivables`,
      {
        headers: authorHeaders,
        data: {
          unitId: ids.unit,
          description: chargeName,
          amount: '18.40',
          currencyCode: 'USD',
          issueDate: '2026-11-30',
        },
      },
    );
    expect(receivable.status(), await receivable.text()).toBe(201);

    const authorContext = await browser.newContext();
    try {
      const page = await authorContext.newPage();
      await login(page, users.author.email);
      await page.goto('/app/payments');
      await page.getByRole('button', { name: 'Registrar pago' }).click();
      const capture = page.getByRole('dialog', { name: 'Registrar un pago' });
      await capture.getByRole('combobox').first().selectOption(ids.unit);
      await capture.getByRole('combobox').nth(1).selectOption('USD');
      await capture.getByLabel('Buscar cuota').fill(chargeName);
      await expect(
        capture.locator('.resident-payment-wizard__charges input[type="checkbox"]'),
      ).toHaveCount(1);
      await capture.getByText(chargeName, { exact: true }).click();
      await capture.getByRole('button', { name: 'Continuar' }).click();
      await capture.getByRole('button', { name: 'Continuar' }).click();
      await capture.getByRole('combobox').selectOption(createdMethod!.id);
      await capture.getByLabel('Nombre del pagador').fill('Administrador autor E2E');
      await capture.getByLabel(/Referencia/).fill(bankReference);
      await capture.getByLabel('Seleccionar comprobante').setInputFiles({
        name: 'comprobante-multi-admin.png',
        mimeType: 'image/png',
        buffer: Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL3iwAAAABJRU5ErkJggg==',
          'base64',
        ),
      });
      await capture.getByRole('button', { name: 'Continuar' }).click();
      await expect(capture.getByText('Confirma tu propuesta')).toBeVisible();
      await capture.getByRole('button', { name: 'Enviar a revisión' }).click();
      await expect(capture).toHaveCount(0);

      const row = await openMovements(page, bankReference);
      await row.getByRole('button', { name: 'Revisar' }).click();
      const review = page.getByRole('dialog', { name: 'Revisar pago' });
      await expect(
        review.getByText('Requiere aprobación de un administrador autorizado'),
      ).toBeVisible();
      await expect(review.getByRole('button', { name: 'Aprobar pago' })).toHaveCount(0);
    } finally {
      await authorContext.close();
    }

    const [payment] = await readRows<{ id: string }>(
      request,
      author.access_token,
      `payments?condominium_id=eq.${ids.condominium}&reference=eq.${bankReference}&select=id`,
    );
    expect(payment?.id).toBeTruthy();
    const paymentPath = `${workerUrl}/v1/condominiums/${ids.condominium}/payments/${payment!.id}`;

    const authorView = await request.get(paymentPath, { headers: authorHeaders });
    expect(await authorView.json()).toMatchObject({
      can_approve: false,
      approval_requirement: designatedReason,
    });

    // 3. A non-designated administrator cannot approve it either; nothing is posted.
    const otherHeaders = { Authorization: `Bearer ${other.access_token}` };
    const otherView = await request.get(paymentPath, { headers: otherHeaders });
    expect(await otherView.json()).toMatchObject({
      can_approve: false,
      approval_requirement: designatedReason,
    });
    const otherApproval = await request.post(`${paymentPath}/approve`, {
      headers: otherHeaders,
      data: { allocations: [] },
    });
    expect(otherApproval.status(), await otherApproval.text()).toBe(403);
    expect(await otherApproval.json()).toEqual({ error: 'Forbidden', reason: designatedReason });
    // The owner has no automatic approval right either.
    const ownerHeaders = { Authorization: `Bearer ${owner.access_token}` };
    const ownerApproval = await request.post(`${paymentPath}/approve`, {
      headers: ownerHeaders,
      data: { allocations: [] },
    });
    expect(ownerApproval.status(), await ownerApproval.text()).toBe(403);
    expect(await ownerApproval.json()).toEqual({ error: 'Forbidden', reason: designatedReason });
    const ledgerPath = `receivable_ledger_entries?payment_id=eq.${payment!.id}&select=direction,entry_type,amount`;
    expect(await readRows(request, author.access_token, ledgerPath)).toHaveLength(0);

    // 4. The designated delegate approves it from the portal.
    const delegateView = await request.get(paymentPath, {
      headers: { Authorization: `Bearer ${delegate.access_token}` },
    });
    expect(((await delegateView.json()) as { can_approve?: boolean }).can_approve).toBe(true);

    const delegateContext = await browser.newContext();
    try {
      const page = await delegateContext.newPage();
      await login(page, users.delegate.email);
      await page.goto('/app/payments');
      await page.getByRole('tab', { name: 'Revisión' }).click();
      const queue = page.locator('#bandeja-revision');
      await queue.getByLabel('Buscar pago pendiente').fill(bankReference);
      const pending = queue
        .locator('.payments-review-table tbody tr')
        .filter({ hasText: bankReference });
      await expect(pending).toHaveCount(1);
      await pending.getByRole('button', { name: 'Revisar' }).click();
      const review = page.getByRole('dialog', { name: 'Revisar pago' });
      await review.getByRole('button', { name: 'Aprobar pago' }).click();
      const confirmation = page.getByRole('dialog', { name: 'Confirmar aprobación del pago' });
      await confirmation.getByRole('button', { name: 'Confirmar aprobación' }).click();
      await expect(
        page.getByText('Pago aprobado, aplicado y registrado en tesorería.'),
      ).toBeVisible();

      const approved = await openMovements(page, bankReference);
      await expect(approved).toContainText('Aprobado');
      await approved.getByRole('button', { name: 'Recibo' }).click();
      const receipt = page.getByRole('dialog', { name: 'Recibo de pago' });
      const receiptField = (label: string) =>
        receipt.locator(`xpath=.//span[normalize-space()="${label}"]/following-sibling::strong`);
      await expect(receiptField('Registrado por')).toHaveText(users.author.name);
      await expect(receiptField('Aprobado por')).toHaveText(users.delegate.name);
    } finally {
      await delegateContext.close();
    }

    const [approvedPayment] = await readRows<{
      status: string;
      submitted_by_user_id: string;
      approved_by: string;
    }>(
      request,
      author.access_token,
      `payments?id=eq.${payment!.id}&select=status,submitted_by_user_id,approved_by`,
    );
    expect(approvedPayment).toEqual({
      status: 'approved',
      submitted_by_user_id: author.user.id,
      approved_by: delegate.user.id,
    });
    const ledger = await readRows<{ direction: string; entry_type: string; amount: string }>(
      request,
      author.access_token,
      ledgerPath,
    );
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({ direction: 'credit', entry_type: 'payment_credit' });
    expect(Number(ledger[0]!.amount)).toBe(18.4);
  });
});
