import { expect, test, type Page } from '@playwright/test';

// Epic #515 Release C2: the receivables workspace and the treasury auxiliary book render for the
// fixture administrator without horizontal overflow. Read-only: no financial write happens here.
const requiredEnvironment = ['E2E_SUPABASE_URL', 'E2E_SUPABASE_ANON_KEY', 'E2E_FIXTURE_PASSWORD'];
const missingEnvironment = requiredEnvironment.filter((name) => !process.env[name]);
const password = process.env.E2E_FIXTURE_PASSWORD ?? '';
const baseUrl = process.env.E2E_BASE_URL;

if (baseUrl && new URL(baseUrl).hostname === 'habitta-web-prod.pages.dev') {
  throw new Error('Release C2 E2E must not run against production.');
}

const administrator = 'habitta-e2e-admin@example.invalid';

const signInAsAdministrator = async (page: Page) => {
  await page.goto('/');
  await page.getByLabel('Correo electrónico').fill(administrator);
  await page.locator('input[type="password"][autocomplete="current-password"]').fill(password);
  await page.getByRole('button', { name: 'Iniciar sesión' }).click();
  await page.waitForURL(/\/app\/dashboard/);
};

const noHorizontalOverflow = (page: Page) =>
  page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
  );

test.describe('Release C2 financial workspaces', () => {
  test.skip(
    missingEnvironment.length > 0,
    `Supabase local y fixture financiero requeridos: ${missingEnvironment.join(', ')}`,
  );

  test('Cuentas por cobrar separates gross debt, applications, outstanding and credit', async ({
    page,
  }) => {
    await signInAsAdministrator(page);
    await page.goto('/app/receivables');
    await expect(page.getByRole('heading', { name: 'Cuentas por cobrar' })).toBeVisible();
    for (const tab of ['Resumen', 'Por unidad', 'Por persona', 'Saldos a favor']) {
      await expect(page.getByRole('tab', { name: new RegExp(`^${tab}`) })).toBeVisible();
    }
    await page.getByRole('tab', { name: /^Por unidad/ }).click();
    await expect(page).toHaveURL(/\/app\/receivables\?tab=unidades/);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await noHorizontalOverflow(page)).toBe(true);
  });

  test('Tesorería offers the auxiliary book and closed periods', async ({ page }) => {
    await signInAsAdministrator(page);
    await page.goto('/app/treasury?tab=libro');
    await expect(page.getByRole('tab', { name: 'Libro auxiliar y cierres' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.getByRole('tabpanel')).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await noHorizontalOverflow(page)).toBe(true);
  });
});
