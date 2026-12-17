import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

// Release E: the screen's copy lives in the Settings panels dictionary (ES/EN).
const source = async () =>
  (await readFile(new URL('./pages/TeamAccessPage.tsx', import.meta.url), 'utf8')) +
  (await readFile(new URL('./features/settings/panels-i18n.ts', import.meta.url), 'utf8'));

describe('administrator invitation email UX', () => {
  it('tells the administrator that production sends a real transactional email', async () => {
    const page = (await source()).replace(/\s+/g, ' ');

    expect(page).toContain('En producción, al enviar esta invitación');
    expect(page).toContain('correo transaccional real');
    expect(page).toContain('independiente de los correos automáticos');
    expect(page).toContain('Crear y enviar invitación');
  });
});
