import { readFileSync } from 'node:fs';
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';

// #631 / HAB-629: a condominium with a SOLE condominium_admin and no payment_reviewer. The
// administrator registers and submits a payment in the portal, sees the approval action enabled
// and approves it; the receipt, the ledger and the payment record all name that administrator.
//
// Complements financial-dashboard-independent-review.spec.ts (#625), which covers the opposite
// case (a distinct payment_reviewer exists, so the author cannot self-approve). It uses the
// fixture's "isolation" condominium, whose only member is its condominium_admin.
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
  condominium: '22222222-2222-4222-8222-222222222222',
  unit: '33333333-3333-4333-8333-333333333333',
};
const soleAdmin = {
  email: 'habitta-e2e-isolation@example.invalid',
  // provision-financial-fixture.mjs names every fixture user `Habitta E2E <key>`.
  name: 'Habitta E2E isolationUser',
};

const assertLocalUrl = (value: string, expectedPort: string, label: string) => {
  const url = new URL(value);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || url.port !== expectedPort) {
    throw new Error(`${label} must target local infrastructure, received ${url.host}`);
  }
};

if (supabaseUrl) assertLocalUrl(supabaseUrl, '54321', 'Financial E2E Supabase');
assertLocalUrl(workerUrl, '8787', 'Financial E2E Worker');

type Session = { access_token: string; user: { id: string } };
type FixtureUser = { key: string; role: string; condominium: string };

// The fixture is the source of truth for who belongs to the isolation condominium. RLS lets a
// condominium_admin read only their own membership, so a database query from this user could not
// prove the absence of a payment_reviewer.
const fixtureUsers = (
  JSON.parse(
    readFileSync(new URL('../fixtures/financial.fixture.json', import.meta.url), 'utf8'),
  ) as { users: FixtureUser[] }
).users;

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

async function login(page: Page, email: string) {
  await page.goto('/');
  await page.getByLabel('Correo electrónico').fill(email);
  await page
    .locator('input[type="password"][autocomplete="current-password"]')
    .fill(fixturePassword);
  await page.getByRole('button', { name: 'Iniciar sesión' }).click();
  await page.waitForURL(/\/app\/dashboard/);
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

const paperMediaBox = { letter: [612, 792], a4: [594.96, 841.92] } as const;

/**
 * Presses the receipt's own print button and renders, with Chromium, the PDF its print dialog
 * would save. The native dialog keeps the page in print mode until it closes; the stub stands in
 * for it, holding that state until `afterprint`, which the test then fires like the browser does.
 */
async function printReceiptToPdf(page: Page, receipt: Locator, paper: 'letter' | 'a4') {
  await receipt.getByLabel('Papel').selectOption(paper);
  await page.evaluate(() => {
    const state = window as unknown as {
      receiptPrints?: number;
      setTimer?: typeof window.setTimeout;
    };
    state.receiptPrints = 0;
    window.print = () => {
      state.receiptPrints = (state.receiptPrints ?? 0) + 1;
    };
    const setTimer = window.setTimeout;
    state.setTimer = setTimer;
    window.setTimeout = ((handler: TimerHandler, delay?: number, ...rest: unknown[]) =>
      delay === 1000 ? 0 : setTimer(handler, delay, ...rest)) as typeof window.setTimeout;
  });
  await receipt.getByRole('button', { name: 'Imprimir o guardar PDF' }).click();
  await page.evaluate(() => {
    const state = window as unknown as { setTimer?: typeof window.setTimeout };
    if (state.setTimer) window.setTimeout = state.setTimer;
  });
  expect(await page.evaluate(() => (window as { receiptPrints?: number }).receiptPrints)).toBe(1);
  await expect(page.locator('body')).toHaveClass(/habitta-printing-receipt/);

  // On paper: every field and the payment's application are laid out, nothing of the app is.
  await page.emulateMedia({ media: 'print' });
  const printed = page.locator('.receipt-document');
  for (const label of [
    'Unidad',
    'Pagador',
    'Fecha del pago',
    'Método',
    'Emitido',
    'Registrado por',
    'Aprobado por',
    'Aplicado a cuotas',
  ]) {
    await expect(
      printed.locator(`xpath=.//span[normalize-space()="${label}"]/following-sibling::strong`),
    ).toBeVisible();
  }
  await expect(printed.locator('.receipt-document__amount strong')).toBeVisible();
  await expect(printed.locator('.receipt-document__footer p')).toBeVisible();
  await expect(receipt.getByRole('button', { name: 'Imprimir o guardar PDF' })).toBeHidden();
  await expect(receipt.getByLabel('Papel')).toBeHidden();
  // No container of the receipt clips it, scrolls it or repeats it on every sheet.
  expect(
    await printed.evaluate((element) => {
      const clipping: string[] = [];
      for (let node = element.parentElement; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (
          style.overflow !== 'visible' ||
          style.position !== 'static' ||
          style.maxHeight !== 'none'
        )
          clipping.push(`${node.tagName}.${node.className}`);
      }
      return clipping;
    }),
  ).toEqual([]);

  const pdf = (await page.pdf({ preferCSSPageSize: true, printBackground: true })).toString(
    'latin1',
  );
  expect(pdf.match(/\/Type\s*\/Page(?!s)/g) ?? []).toHaveLength(1);
  const mediaBox = /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(pdf);
  expect(Number(mediaBox?.[1])).toBeCloseTo(paperMediaBox[paper][0], 0);
  expect(Number(mediaBox?.[2])).toBeCloseTo(paperMediaBox[paper][1], 0);

  // Closing the print dialog returns the application exactly as it was.
  await page.emulateMedia({ media: null });
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await expect(page.locator('body')).not.toHaveClass(/habitta-printing-receipt/);
  await expect(page.locator('style[data-receipt-page]')).toHaveCount(0);
  await expect(receipt.getByRole('button', { name: 'Imprimir o guardar PDF' })).toBeVisible();
}

test.describe('Pagos — administrador único sin revisor de pagos', () => {
  test.skip(
    missingEnvironment.length > 0,
    `Supabase local y fixture financiero requeridos: ${missingEnvironment.join(', ')}`,
  );

  test('registra, envía y aprueba su propio pago; recibo, ledger y actor lo reflejan', async ({
    page,
    request,
  }) => {
    const session = await authenticate(request, soleAdmin.email);
    const token = session.access_token;
    const workerHeaders = { Authorization: `Bearer ${token}` };

    // Precondition: the fixture declares a single member for this condominium, its administrator.
    expect(
      fixtureUsers
        .filter((user) => user.condominium === 'isolation')
        .map(({ key, role }) => `${key}:${role}`),
    ).toEqual(['isolationUser:administrator']);

    const run = Date.now();
    const chargeName = `E2E admin único ${run}`;
    const bankReference = `E2E-SOLE-ADMIN-${run}`;

    // Synthetic setup through the Worker as the administrator: the isolation condominium has no
    // financial seed, so the test creates its own payment method and charge.
    const method = await request.post(
      `${workerUrl}/v1/condominiums/${ids.condominium}/payment-methods`,
      {
        headers: workerHeaders,
        data: {
          methodType: 'bank_transfer',
          displayName: `Transferencia admin único ${run}`,
          currencyCode: 'USD',
          accountHolder: 'Habitta E2E',
          bankName: 'Banco E2E',
          accountIdentifierMasked: '****6310',
          requiresReference: true,
          requiresProof: false,
        },
      },
    );
    expect(method.status(), await method.text()).toBe(201);
    const [createdMethod] = (await method.json()) as Array<{ id: string }>;
    expect(createdMethod?.id).toBeTruthy();

    const receivable = await request.post(
      `${workerUrl}/v1/condominiums/${ids.condominium}/receivables`,
      {
        headers: workerHeaders,
        data: {
          unitId: ids.unit,
          description: chargeName,
          amount: '15.25',
          currencyCode: 'USD',
          issueDate: '2026-10-19',
        },
      },
    );
    expect(receivable.status(), await receivable.text()).toBe(201);

    // The administrator registers and submits the payment in the portal.
    await login(page, soleAdmin.email);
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
    await capture.getByLabel('Nombre del pagador').fill('Administrador único E2E');
    await capture.getByLabel(/Referencia/).fill(bankReference);
    await capture.getByLabel('Seleccionar comprobante').setInputFiles({
      name: 'comprobante-admin-unico.png',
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
    await expect(page.getByText('Pago enviado a revisión.').first()).toBeVisible();

    // The Worker reports the approval capability for the author of the submitted payment.
    const [submitted] = await readRows<{ id: string }>(
      request,
      token,
      `payments?condominium_id=eq.${ids.condominium}&reference=eq.${bankReference}&select=id`,
    );
    expect(submitted?.id).toBeTruthy();
    const capability = await request.get(
      `${workerUrl}/v1/condominiums/${ids.condominium}/payments/${submitted!.id}`,
      { headers: workerHeaders },
    );
    expect(capability.status(), await capability.text()).toBe(200);
    expect(((await capability.json()) as { can_approve?: boolean }).can_approve).toBe(true);

    // With no distinct reviewer, the author sees the approval action enabled.
    const submittedRow = await openMovements(page, bankReference);
    await submittedRow.getByRole('button', { name: 'Revisar' }).click();
    const review = page.getByRole('dialog', { name: 'Revisar pago' });
    await expect(review.getByRole('button', { name: 'Aprobar pago' })).toBeVisible();
    await expect(review.getByText('Requiere aprobación de otro revisor')).toHaveCount(0);
    await expect(review.getByText('Este pago debe aprobarlo otro revisor.')).toHaveCount(0);
    await review.getByRole('button', { name: 'Aprobar pago' }).click();
    const confirmation = page.getByRole('dialog', { name: 'Confirmar aprobación del pago' });
    await confirmation.getByRole('button', { name: 'Confirmar aprobación' }).click();
    await expect(
      page.getByText('Pago aprobado, aplicado y registrado en tesorería.'),
    ).toBeVisible();

    // The receipt names the sole administrator as both registrar and approver.
    const approvedRow = await openMovements(page, bankReference);
    await expect(approvedRow).toContainText('Aprobado');
    await approvedRow.getByRole('button', { name: 'Recibo' }).click();
    const receipt = page.getByRole('dialog', { name: 'Recibo de pago' });
    // Each receipt field is `<div><span>label</span><strong>value</strong></div>`; target the
    // value next to the exact label so ancestor containers are never matched.
    const receiptField = (label: string) =>
      receipt.locator(`xpath=.//span[normalize-space()="${label}"]/following-sibling::strong`);
    await expect(receiptField('Registrado por')).toHaveText(soleAdmin.name);
    await expect(receiptField('Aprobado por')).toHaveText(soleAdmin.name);

    // Direct printing (Release F, #639): Chromium's own PDF of "Imprimir o guardar PDF" is the
    // whole receipt on one sheet of the chosen paper, on a desktop and on a phone viewport.
    const desktopViewport = page.viewportSize();
    await printReceiptToPdf(page, receipt, 'letter');
    await page.setViewportSize({ width: 390, height: 844 });
    await printReceiptToPdf(page, receipt, 'a4');
    if (desktopViewport) await page.setViewportSize(desktopViewport);

    // Persisted facts: the same user registered and approved, with one ledger credit and receipt.
    const [payment] = await readRows<{
      id: string;
      status: string;
      submitted_by_user_id: string;
      approved_by: string | null;
    }>(
      request,
      token,
      `payments?condominium_id=eq.${ids.condominium}&reference=eq.${bankReference}&select=id,status,submitted_by_user_id,approved_by`,
    );
    expect(payment?.status).toBe('approved');
    expect(payment?.submitted_by_user_id).toBe(session.user.id);
    expect(payment?.approved_by).toBe(session.user.id);

    const ledgerPath = `receivable_ledger_entries?payment_id=eq.${payment!.id}&select=direction,entry_type,amount`;
    const ledger = await readRows<{ direction: string; entry_type: string; amount: string }>(
      request,
      token,
      ledgerPath,
    );
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({ direction: 'credit', entry_type: 'payment_credit' });
    expect(Number(ledger[0]!.amount)).toBe(15.25);

    // A retried approval through the Worker API is idempotent and posts nothing new.
    const retry = await request.post(
      `${workerUrl}/v1/condominiums/${ids.condominium}/payments/${payment!.id}/approve`,
      { headers: workerHeaders, data: { allocations: [] } },
    );
    expect(retry.status(), await retry.text()).toBe(200);
    expect(((await retry.json()) as { idempotent?: boolean }).idempotent).toBe(true);
    expect(await readRows(request, token, ledgerPath)).toHaveLength(1);
    expect(
      await readRows(request, token, `payment_receipts?payment_id=eq.${payment!.id}&select=id`),
    ).toHaveLength(1);
  });
});
