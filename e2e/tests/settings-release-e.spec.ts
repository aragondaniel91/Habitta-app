import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

/*
 * Release E — Configuración. Runs against the isolated local stack of the Financial E2E workflow
 * (project release-e-settings), signed in as its synthetic administrator. It changes nothing but
 * the administrator's own phone and preferred language, and puts both back.
 */

const evidence = async (page: Page, name: string) => {
  const dir = process.env.E2E_VISUAL_EVIDENCE_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `settings-${name}.png`), fullPage: true });
};

const signIn = async (page: Page) => {
  await page.goto('/');
  await page.getByLabel('Correo electrónico').fill(process.env.E2E_ADMIN_EMAIL!);
  await page
    .locator('input[type="password"][autocomplete="current-password"]')
    .fill(process.env.E2E_ADMIN_PASSWORD!);
  await page.getByRole('button', { name: 'Iniciar sesión' }).click();
  await page.waitForURL(/\/app\/dashboard/);
};

const noHorizontalOverflow = async (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

test.describe('Configuración reorganizada (Release E)', () => {
  test.skip(
    !process.env.E2E_ADMIN_EMAIL || !process.env.E2E_ADMIN_PASSWORD,
    'Solo laboratorio aislado',
  );

  test('escritorio: navegación agrupada, secciones y enlaces anteriores', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await signIn(page);
    await page.goto('/app/settings');
    const nav = page.getByRole('navigation', { name: 'Secciones de configuración' });
    for (const group of [
      'Cuenta personal',
      'Administración del condominio',
      'Servicios de Habitta',
    ]) {
      await expect(nav.getByRole('heading', { name: group })).toBeVisible();
    }
    await expect(nav.getByRole('button', { name: /Mi cuenta/ })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(await noHorizontalOverflow(page)).toBe(true);
    await evidence(page, 'account-desktop');

    // Plan y facturación: one price per distinct amount, no residents' payment methods.
    await nav.getByRole('button', { name: /Plan y facturación/ }).click();
    await expect(page).toHaveURL(/tab=plan/);
    await expect(page.getByText('Suscripción de Habitta')).toBeVisible();
    await expect(page.getByText('Transferencias y depósitos')).toHaveCount(0);
    await evidence(page, 'plan-desktop');

    // Métodos de cobro: real methods, providers not presented as operational.
    await nav.getByRole('button', { name: /Métodos de cobro/ }).click();
    await expect(page).toHaveURL(/tab=cobros/);
    await expect(page.getByRole('heading', { name: 'Proveedores electrónicos' })).toBeVisible();
    await expect(page.locator('input[type="password"]')).toHaveCount(0);
    await evidence(page, 'collection-desktop');

    // Usuarios y accesos inside Settings; the old Team route lands here for the administrator.
    await page.goto('/app/team');
    await expect(page).toHaveURL(/\/app\/settings\?tab=usuarios/);
    await expect(page.getByRole('heading', { name: 'Usuarios y accesos' })).toBeVisible();

    // Links written before Release E.
    await page.goto('/app/settings?tab=facturacion');
    await expect(page).toHaveURL(/tab=plan/);
    await page.goto('/app/settings?tab=condominio#soporte');
    await expect(page).toHaveURL(/tab=soporte/);
    await expect(page.getByText('Nueva solicitud')).toBeVisible();
    await evidence(page, 'support-desktop');
  });

  test('móvil: menú de secciones plegable y sin desplazamiento horizontal', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page);
    await page.goto('/app/settings');
    const toggle = page.getByRole('button', { name: /Cambiar de sección/ });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await page.getByRole('button', { name: /Seguridad/ }).click();
    await expect(page).toHaveURL(/tab=seguridad/);
    await expect(page.getByRole('heading', { name: 'Cambiar contraseña' })).toBeVisible();
    expect(await noHorizontalOverflow(page)).toBe(true);
    await evidence(page, 'security-mobile');
  });

  test('Mi cuenta: guarda solo los datos propios y confirma', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await signIn(page);
    await page.goto('/app/settings?tab=cuenta');
    const phone = page.locator('input[autocomplete="tel"]');
    await expect(phone).toBeVisible();
    const original = await phone.inputValue();
    await expect(page.getByRole('button', { name: 'Guardar cambios' })).toHaveCount(0);

    await phone.fill('+58 212 555 0199');
    await page.getByRole('button', { name: 'Guardar cambios' }).click();
    await expect(page.getByText('Tus datos se guardaron correctamente.')).toBeVisible();
    await page.reload();
    await expect(phone).toHaveValue('+58 212 555 0199');

    await phone.fill(original);
    await page.getByRole('button', { name: 'Guardar cambios' }).click();
    await expect(page.getByText('Tus datos se guardaron correctamente.')).toBeVisible();
  });

  test('inglés: las secciones de administración se muestran completas en inglés', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await signIn(page);
    const setLanguage = async (value: 'es' | 'en', save: string, saved: string) => {
      await page.goto('/app/settings?tab=cuenta');
      // The only selector of Mi cuenta that offers both languages.
      await page
        .locator('.settings-content select')
        .filter({ has: page.locator('option[value="en"]') })
        .selectOption(value);
      await page.getByRole('button', { name: save }).click();
      await expect(page.getByText(saved)).toBeVisible();
    };

    await setLanguage('en', 'Guardar cambios', 'Your details were saved.');
    try {
      const nav = page.getByRole('navigation', { name: 'Settings sections' });
      const sections: Array<[string, RegExp, string[]]> = [
        ['condominio', /Condominium Profile/, ['Condominium details', 'Edit condominium details']],
        ['usuarios', /Users & Access/, ['Invite an administrator', 'Team members']],
        ['respaldo', /Backup & Data Export/, ['Full export', 'Prepare export', 'Scheduled export']],
        ['plan', /Plan & Billing/, ['Habitta subscription', 'Habitta billing']],
        ['soporte', /Help & Support/, ['Payments']],
      ];
      for (const [tab, navName, texts] of sections) {
        await nav.getByRole('button', { name: navName }).click();
        await expect(page).toHaveURL(new RegExp(`tab=${tab}`));
        for (const text of texts) await expect(page.getByText(text).first()).toBeVisible();
        const content = page.locator('.settings-content');
        await expect(content).not.toContainText('todavía se muestra en español');
        await expect(content).not.toContainText(/available in Spanish|still shown in Spanish/);
        expect(await noHorizontalOverflow(page)).toBe(true);
        await evidence(page, `${tab}-english`);
      }

      // The shared confirmation dialog follows the language too.
      await nav.getByRole('button', { name: /Users & Access/ }).click();
      const remove = page.getByRole('button', { name: 'Remove access' }).first();
      if (await remove.isEnabled()) {
        await remove.click();
        const dialog = page.getByRole('dialog');
        await expect(dialog.getByRole('button', { name: 'Keep access' })).toBeVisible();
        await evidence(page, 'usuarios-dialog-english');
        await dialog.getByRole('button', { name: 'Keep access' }).click();
      }
    } finally {
      await setLanguage('es', 'Save changes', 'Tus datos se guardaron correctamente.');
    }
  });
});
