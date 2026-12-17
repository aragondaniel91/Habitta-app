// @vitest-environment jsdom

/*
 * Release E — Configuración journeys through the real page with the backend stubbed: editing the
 * person's own account, the language switch, the password change, the unsaved-changes guard and
 * Help & Support scoped to the open condominium. All data is synthetic.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RolesProvider, type CondominiumRole } from './lib/roles';
import { SettingsPage } from './pages/SettingsPage';

const client = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  auth: {
    updateUser: vi.fn(),
    signInWithPassword: vi.fn(),
    signOut: vi.fn(),
    refreshSession: vi.fn(),
    resetPasswordForEmail: vi.fn(),
    admin: { signOut: vi.fn() },
  },
}));
// Account writes act with the session that opened Settings: a throw-away client re-checks the
// password and a session-bound client reaches the database (see lib/account.ts).
const verifier = vi.hoisted(() => ({
  auth: {
    signInWithPassword: vi.fn(),
    updateUser: vi.fn(),
    signOut: vi.fn(),
    admin: { signOut: vi.fn() },
  },
}));
const updateAuthMetadataAs = vi.hoisted(() => vi.fn());
const updateAuthUserAs = vi.hoisted(() => vi.fn());
vi.mock('./supabase', () => ({
  supabase: client,
  createSessionBoundClient: () => client,
  createReauthClient: () => verifier,
  updateAuthMetadataAs,
  updateAuthUserAs,
  forgetStoredSessionOf: vi.fn(),
}));

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const CONDO = '22222222-2222-4222-8222-222222222222';
const OTHER_CONDO = '99999999-9999-4999-8999-999999999999';
const USER = '11111111-1111-4111-8111-111111111111';
const session = {
  access_token: 'token',
  user: {
    id: USER,
    email: 'ana@example.test',
    app_metadata: { provider: 'email' },
    user_metadata: { full_name: 'Ana Admin' },
    email_confirmed_at: '2026-01-01T00:00:00Z',
    last_sign_in_at: '2026-12-16T10:00:00Z',
  },
} as never;

const profile = (overrides: Record<string, unknown> = {}) => ({
  user_id: USER,
  email: 'ana@example.test',
  full_name: 'Ana Admin',
  phone: null,
  preferred_language: 'es',
  updated_at: '2026-12-01T00:00:00Z',
  ...overrides,
});

let root: Root | null = null;

async function settle(rounds = 8) {
  for (let index = 0; index < rounds; index += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function render(roles: CondominiumRole[], path = '/app/settings') {
  window.history.replaceState({}, '', path);
  const element = document.createElement('div');
  document.body.append(element);
  root = createRoot(element);
  await act(async () =>
    root!.render(
      <RolesProvider value={roles}>
        <SettingsPage condominiumId={CONDO} condominiumName="Residencias Demo" session={session} />
      </RolesProvider>,
    ),
  );
  await settle();
  return element;
}

function type(element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  const prototype =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : element instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(element, value);
  element.dispatchEvent(
    new Event(element instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }),
  );
}

const button = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (item) => item.textContent?.replace(/\s+/g, ' ').trim() === label,
  );
const navItem = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('[data-settings-section]')].find(
    (item) => item.querySelector('strong')?.textContent === label,
  );

async function click(element: HTMLElement | undefined) {
  expect(element).toBeTruthy();
  await act(async () => element!.click());
  await settle();
}

async function submit(form: HTMLFormElement | null | undefined) {
  expect(form).toBeTruthy();
  await act(async () => {
    form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await settle();
}

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve(
        new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } }),
      ),
    ),
  );
  client.rpc.mockImplementation((name: string, args?: Record<string, unknown>) => {
    if (name === 'get_my_profile_v1') return Promise.resolve({ data: profile(), error: null });
    if (name === 'update_my_profile_v1')
      return Promise.resolve({
        data: profile({
          full_name: args?.p_full_name,
          phone: args?.p_phone,
          preferred_language: args?.p_preferred_language,
        }),
        error: null,
      });
    return Promise.resolve({ data: [], error: null });
  });
  client.auth.updateUser.mockResolvedValue({ data: { user: {} }, error: null });
  client.auth.signOut.mockResolvedValue({ error: null });
  client.auth.refreshSession.mockResolvedValue({ data: {}, error: null });
  client.auth.admin.signOut.mockResolvedValue({ data: null, error: null });
  updateAuthMetadataAs.mockResolvedValue({ id: USER });
  updateAuthUserAs.mockResolvedValue({ ok: true, status: 200, userId: USER, error: null });
  verifier.auth.updateUser.mockResolvedValue({ data: { user: { id: USER } }, error: null });
  verifier.auth.signOut.mockResolvedValue({ error: null });
  verifier.auth.admin.signOut.mockResolvedValue({ data: null, error: null });
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('Release E — Mi cuenta', () => {
  it('saves only the person’s own profile, then confirms and hides the save bar', async () => {
    const host = await render(['condominium_admin']);
    expect(navItem('Mi cuenta')?.getAttribute('aria-current')).toBe('page');
    // No save bar until something changes.
    expect(button('Guardar cambios')).toBeUndefined();

    const name = host.querySelector<HTMLInputElement>('input[autocomplete="name"]')!;
    const phone = host.querySelector<HTMLInputElement>('input[autocomplete="tel"]')!;
    await act(async () => type(name, '  Ana   María Admin '));
    await act(async () => type(phone, '+58 212 555 0100'));
    expect(host.textContent).toContain('Tienes cambios sin guardar');

    await submit(name.form);
    expect(client.rpc).toHaveBeenCalledWith('update_my_profile_v1', {
      p_full_name: 'Ana María Admin',
      p_phone: '+58 212 555 0100',
      p_preferred_language: 'es',
    });
    // Only the caller's own Auth metadata is mirrored, with the same session: name and language,
    // nothing about roles.
    expect(updateAuthMetadataAs).toHaveBeenCalledWith(session, {
      full_name: 'Ana María Admin',
      preferred_language: 'es',
    });
    expect(client.auth.updateUser).not.toHaveBeenCalled();
    expect(host.textContent).toContain('Tus datos se guardaron correctamente.');
    expect(button('Guardar cambios')).toBeUndefined();
    // Institutional data is not part of the personal form.
    expect(host.textContent).not.toContain('Perfil institucional');
  });

  it('shows field errors on submit and never calls the server with invalid data', async () => {
    const host = await render(['owner']);
    const phone = host.querySelector<HTMLInputElement>('input[autocomplete="tel"]')!;
    await act(async () => type(phone, 'llámame'));
    await submit(phone.form);
    expect(host.textContent).toContain('Usa solo números, espacios, guiones o paréntesis');
    expect(client.rpc).not.toHaveBeenCalledWith('update_my_profile_v1', expect.anything());
  });

  it('switches the whole Settings module to English after saving the language', async () => {
    const host = await render(['condominium_admin']);
    const language = host.querySelector<HTMLSelectElement>('select')!;
    await act(async () => type(language, 'en'));
    await submit(language.form);
    expect(navItem('My Account')?.getAttribute('aria-current')).toBe('page');
    expect(navItem('Security')).toBeTruthy();
    expect(host.textContent).toContain('Your details were saved.');
    expect(host.querySelector('.settings-page')?.getAttribute('lang')).toBe('en');
  });

  it('asks before leaving a section with unsaved edits', async () => {
    const host = await render(['owner']);
    const name = host.querySelector<HTMLInputElement>('input[autocomplete="name"]')!;
    await act(async () => type(name, 'Ana Cambiada'));
    await click(navItem('Seguridad'));
    expect(document.querySelector('[role="dialog"], [role="alertdialog"]')).toBeTruthy();
    expect(window.location.search).toBe('');

    await click(button('Cancelar'));
    expect(navItem('Mi cuenta')?.getAttribute('aria-current')).toBe('page');
    expect(host.querySelector<HTMLInputElement>('input[autocomplete="name"]')?.value).toBe(
      'Ana Cambiada',
    );

    await click(navItem('Seguridad'));
    await click(button('Salir sin guardar'));
    expect(window.location.search).toBe('?tab=seguridad');
    expect(navItem('Seguridad')?.getAttribute('aria-current')).toBe('page');
  });
});

describe('Release E — Seguridad', () => {
  const fill = async (host: HTMLElement, current: string, next: string, confirm = next) => {
    const [currentInput, nextInput, confirmInput] = [
      ...host.querySelectorAll<HTMLInputElement>('input[type="password"]'),
    ];
    await act(async () => type(currentInput!, current));
    await act(async () => type(nextInput!, next));
    await act(async () => type(confirmInput!, confirm));
    return currentInput!.form;
  };

  const verified = {
    data: { user: { id: USER }, session: { access_token: 'verified' } },
    error: null,
  };

  it('verifies the current password, changes it and closes the other sessions', async () => {
    verifier.auth.signInWithPassword.mockResolvedValue(verified);
    const host = await render(['owner'], '/app/settings?tab=seguridad');
    await submit(await fill(host, 'Clave-Actual-2025', 'Clave-Nueva-2026'));
    expect(verifier.auth.signInWithPassword).toHaveBeenCalledWith({
      email: 'ana@example.test',
      password: 'Clave-Actual-2025',
    });
    // Changed and revoked with the session that opened Settings; this device stays signed in.
    expect(updateAuthUserAs).toHaveBeenCalledWith(session, {
      password: 'Clave-Nueva-2026',
      current_password: 'Clave-Actual-2025',
    });
    expect(verifier.auth.updateUser).not.toHaveBeenCalled();
    expect(client.auth.admin.signOut).toHaveBeenCalledWith('token', 'others');
    // The app's own session is never re-authenticated, changed or signed out.
    expect(client.auth.signInWithPassword).not.toHaveBeenCalled();
    expect(client.auth.updateUser).not.toHaveBeenCalled();
    expect(client.auth.signOut).not.toHaveBeenCalled();
    expect(host.querySelector('[role="status"]')?.textContent).toContain(
      'Tu contraseña se actualizó y cerramos tus sesiones en otros dispositivos.',
    );
  });

  it('says so when the password changed but the other sessions could not be closed', async () => {
    verifier.auth.signInWithPassword.mockResolvedValue(verified);
    client.auth.admin.signOut.mockResolvedValue({ data: null, error: { status: 401 } });
    const host = await render(['owner'], '/app/settings?tab=seguridad');
    await submit(await fill(host, 'Clave-Actual-2025', 'Clave-Nueva-2026'));
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      'no pudimos cerrar tus otras sesiones',
    );
    expect(host.querySelector('[role="status"]')).toBeNull();
  });

  it('stops without signing anyone out when the password opens another identity', async () => {
    verifier.auth.signInWithPassword.mockResolvedValue({
      data: { user: { id: '33333333-3333-4333-8333-333333333333' }, session: {} },
      error: null,
    });
    const host = await render(['owner'], '/app/settings?tab=seguridad');
    await submit(await fill(host, 'Clave-Actual-2025', 'Clave-Nueva-2026'));
    expect(host.textContent).toContain('No pudimos confirmar que la contraseña sea de esta misma');
    expect(updateAuthUserAs).not.toHaveBeenCalled();
    expect(client.auth.admin.signOut).not.toHaveBeenCalled();
    expect(client.auth.signOut).not.toHaveBeenCalled();
  });

  it('does not change anything when the current password is wrong', async () => {
    verifier.auth.signInWithPassword.mockResolvedValue({
      data: { user: null, session: null },
      error: { message: 'Invalid login credentials' },
    });
    const host = await render(['owner'], '/app/settings?tab=seguridad');
    await submit(await fill(host, 'Clave-Errada-2025', 'Clave-Nueva-2026'));
    expect(host.textContent).toContain('La contraseña actual no es correcta.');
    expect(updateAuthUserAs).not.toHaveBeenCalled();
  });

  it('respects Auth’s reauthentication requirement and says what to do', async () => {
    verifier.auth.signInWithPassword.mockResolvedValue(verified);
    updateAuthUserAs.mockResolvedValue({
      ok: false,
      status: 400,
      userId: null,
      error: 'reauthentication_needed Password update requires reauthentication',
    });
    const host = await render(['owner'], '/app/settings?tab=seguridad');
    await submit(await fill(host, 'Clave-Actual-2025', 'Clave-Nueva-2026'));
    expect(host.textContent).toContain('vuelve a entrar antes de cambiar la contraseña');
    expect(client.auth.admin.signOut).not.toHaveBeenCalled();
  });

  it('refuses a mismatched confirmation before contacting the server', async () => {
    const host = await render(['owner'], '/app/settings?tab=seguridad');
    await submit(await fill(host, 'Clave-Actual-2025', 'Clave-Nueva-2026', 'Clave-Nueva-2027'));
    expect(verifier.auth.signInWithPassword).not.toHaveBeenCalled();
  });

  it('closes the other sessions with the opening session and reports a failure', async () => {
    const host = await render(['owner'], '/app/settings?tab=seguridad');
    await click(button('Cerrar las demás sesiones'));
    const confirm = [
      ...document.querySelectorAll<HTMLButtonElement>(
        '[role="dialog"] button, [role="alertdialog"] button',
      ),
    ].find((item) => item.textContent?.trim() === 'Cerrar las demás sesiones');
    await click(confirm);
    expect(client.auth.admin.signOut).toHaveBeenCalledWith('token', 'others');
    expect(client.auth.signOut).not.toHaveBeenCalled();
    expect(host.textContent).toContain('Cerramos tus sesiones en otros dispositivos.');

    client.auth.admin.signOut.mockResolvedValue({ data: null, error: new Error('offline') });
    await click(button('Cerrar las demás sesiones'));
    const again = [
      ...document.querySelectorAll<HTMLButtonElement>(
        '[role="dialog"] button, [role="alertdialog"] button',
      ),
    ].find((item) => item.textContent?.trim() === 'Cerrar las demás sesiones');
    await click(again);
    expect(document.body.textContent).toContain('No pudimos cerrar las sesiones.');
  });

  it('offers recovery by email and never a multi-factor switch', async () => {
    const host = await render(['owner'], '/app/settings?tab=seguridad');
    expect(host.textContent).toContain('ana@example.test');
    expect(host.textContent).not.toMatch(/doble factor|autenticación en dos pasos/i);
  });
});

describe('Release E — Ayuda y soporte', () => {
  it('lists only this condominium’s requests and creates one for it', async () => {
    client.rpc.mockImplementation((name: string) => {
      if (name === 'get_my_profile_v1') return Promise.resolve({ data: profile(), error: null });
      if (name === 'list_my_support_requests')
        return Promise.resolve({
          data: [
            {
              id: 'r1',
              reference: 'SUP-0001',
              condominium_id: CONDO,
              category: 'technical',
              subject: 'No carga el reporte',
              status: 'open',
              created_at: '2026-12-10T10:00:00Z',
              updated_at: '2026-12-10T10:00:00Z',
            },
            {
              id: 'r2',
              reference: 'SUP-0002',
              condominium_id: OTHER_CONDO,
              category: 'billing',
              subject: 'Asunto de otro condominio',
              status: 'open',
              created_at: '2026-12-11T10:00:00Z',
              updated_at: '2026-12-11T10:00:00Z',
            },
          ],
          error: null,
        });
      if (name === 'create_support_request')
        return Promise.resolve({ data: { reference: 'SUP-0003' }, error: null });
      return Promise.resolve({ data: [], error: null });
    });
    const host = await render(['condominium_admin'], '/app/settings?tab=soporte');
    expect(host.textContent).toContain('No carga el reporte');
    expect(host.textContent).not.toContain('Asunto de otro condominio');

    const subject = host.querySelector<HTMLInputElement>('input[maxlength="160"]')!;
    const body = host.querySelector<HTMLTextAreaElement>('textarea')!;
    await act(async () => type(subject, 'Exportación'));
    await act(async () => type(body, 'El respaldo no termina de generarse.'));
    await submit(subject.form);
    expect(client.rpc).toHaveBeenCalledWith('create_support_request', {
      p_condominium: CONDO,
      p_category: 'technical',
      p_subject: 'Exportación',
      p_description: 'El respaldo no termina de generarse.',
    });
    expect(host.textContent).toContain('SUP-0003');
  });

  it('is not offered to residents, who use the condominium’s own requests', async () => {
    await render(['owner'], '/app/settings?tab=soporte');
    expect(navItem('Ayuda y soporte')).toBeUndefined();
    expect(client.rpc).not.toHaveBeenCalledWith('list_my_support_requests');
  });
});
