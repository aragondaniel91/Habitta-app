// @vitest-environment jsdom

/*
 * Backup & recovery in Super Admin: the page runs as a classic script on the shared core. It must
 * show only recorded evidence (nothing recorded = not verifiable, never healthy), list customer
 * exports without any way to download them, and walk a recovery request through its steps without
 * ever pretending to restore anything itself.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const read = (name: string) =>
  readFileSync(resolve(process.cwd(), '../platform-admin', name), 'utf8');

const policy = {
  daily_retention_days: 30,
  monthly_retention_months: 12,
  export_link_days: 7,
  rpo_target_hours: 24,
  rto_target_hours: 4,
  drill_interval_days: 90,
};
const emptyOverview = {
  generated_at: '2026-12-13T08:00:00Z',
  policy,
  kinds: Object.fromEntries(
    ['database', 'objects', 'offsite_copy', 'restore_drill', 'retention_check'].map((kind) => [
      kind,
      { last_success: null, last_failure: null, last_status: null },
    ]),
  ),
  observed: {
    rpo_current_minutes: null,
    rpo_worst_30d_minutes: null,
    rto_last_drill_minutes: null,
  },
  alerts: [
    { code: 'database_backup_unverified', severity: 'critical' },
    { code: 'objects_backup_unverified', severity: 'critical' },
    { code: 'offsite_copy_unverified', severity: 'warning' },
    { code: 'restore_drill_missing', severity: 'warning' },
    { code: 'retention_unverified', severity: 'warning' },
  ],
  exports: { last_30_days: {}, active_schedules: 0 },
  recovery: { open: 0 },
};
const healthyDatabase = {
  last_success: {
    finished_at: '2026-12-13T07:30:00Z',
    started_at: '2026-12-13T07:20:00Z',
    run_reference: 'https://github.com/aragondaniel91/Habitta-app/actions/runs/42',
    object_key: 'daily/2026/12/13/x.tar.gz.enc',
    byte_size: 5_242_880,
    sha256: 'a'.repeat(64),
    details: { auth_users: 12 },
  },
  last_failure: null,
  last_status: 'succeeded',
};

let overview: Record<string, unknown>;
const responses: Record<string, unknown> = {};
const calls: Array<{ name: string; body: Record<string, unknown> }> = [];

const loadPage = async () => {
  document.body.innerHTML = '<div id="page-content"></div>';
  new Function(read('admin-core.js'))();
  new Function(read('backups.js'))();
  await settle();
};
const settle = () => new Promise((done) => setTimeout(done, 30));
const text = () => document.body.textContent ?? '';
const button = (label: string, root: ParentNode = document) =>
  [...root.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === label,
  ) as HTMLButtonElement;
const tab = (label: string) =>
  [...document.querySelectorAll('[role=tab]')].find((b) =>
    b.textContent?.startsWith(label),
  ) as HTMLButtonElement;

beforeEach(() => {
  window.history.replaceState({}, '', '/backups.html');
  calls.length = 0;
  overview = structuredClone(emptyOverview);
  Object.assign(responses, {
    platform_list_backup_runs_v1: [],
    platform_list_data_exports_v1: [],
    platform_list_recovery_requests_v1: [],
  });
  (window as unknown as { HABITTA_ADMIN_CONFIG: unknown }).HABITTA_ADMIN_CONFIG = {
    supabaseUrl: 'http://db.invalid',
    supabaseAnonKey: 'anon',
  };
  sessionStorage.setItem('habitta-admin-session', JSON.stringify({ access_token: 'admin-token' }));
  localStorage.setItem('habitta-admin-lang', 'es');
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const name = String(url).split('/rpc/')[1] ?? String(url).split('/rest/v1/')[1]!;
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      calls.push({ name, body });
      if (name === 'platform_get_backup_overview_v1') return new Response(JSON.stringify(overview));
      if (name.startsWith('condominiums'))
        return new Response(JSON.stringify([{ id: 'c1', name: 'Residencias Alfa' }]));
      if (name === 'platform_create_recovery_request_v1')
        return new Response(JSON.stringify({ id: 'r1', reference: 'REC-ABCD1234' }));
      return new Response(JSON.stringify(responses[name] ?? null));
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('Super Admin backup & recovery', () => {
  it('never shows a healthy state without recorded evidence', async () => {
    await loadPage();
    expect(text()).toContain('Respaldo y recuperación');
    expect(text()).toContain('Sin evidencia');
    expect(text()).toContain('No verificable');
    expect(text()).toContain('No hay ningún respaldo de base de datos registrado');
    expect(text()).toContain('Un restore de la base de datos no recupera los archivos');
    expect(text()).not.toContain('Sin alertas');
    expect(document.querySelector('.platform-nav a[href="/backups.html"]')).not.toBeNull();
  });

  it('shows the recorded backup, observed RPO/RTO and a link to the run', async () => {
    overview.kinds = { ...(overview.kinds as object), database: healthyDatabase };
    overview.observed = {
      rpo_current_minutes: 30,
      rpo_worst_30d_minutes: 1460,
      rto_last_drill_minutes: 18,
    };
    overview.alerts = [];
    await loadPage();
    expect(text()).toContain('30 min');
    expect(text()).toContain('18 min');
    expect(text()).toContain('24 h 20 min');
    expect(text()).toContain('daily/2026/12/13/x.tar.gz.enc');
    expect(text()).toContain('Sin alertas');
    const link = document.querySelector<HTMLAnchorElement>('a[href*="/actions/runs/42"]');
    expect(link?.rel).toBe('noopener noreferrer');
  });

  it('lists customer exports without any download control', async () => {
    responses.platform_list_data_exports_v1 = [
      {
        id: 'e1',
        condominium_name: 'Residencias Alfa',
        scope: 'full',
        modules: [],
        status: 'succeeded',
        byte_size: 2048,
        created_at: '2026-12-12T10:00:00Z',
        error_code: null,
      },
    ];
    await loadPage();
    tab('Exportaciones de clientes').click();
    await settle();
    expect(text()).toContain('Residencias Alfa');
    expect(text()).toContain('nunca su contenido');
    expect(button('Descargar')).toBeUndefined();
    expect(document.querySelector('a[href*="download"]')).toBeNull();
  });

  it('creates a recovery request and states that the console restores nothing', async () => {
    await loadPage();
    tab('Recuperación').click();
    await settle();
    expect(text()).toContain('Esta consola no restaura nada');
    button('Nueva solicitud').click();
    await settle();
    const dialog = document.querySelector('dialog')!;
    dialog.querySelector('textarea')!.value = 'Borrado accidental de documentos';
    button('Crear solicitud', dialog).click();
    await settle();
    const created = calls.find((call) => call.name === 'platform_create_recovery_request_v1');
    expect(created?.body).toMatchObject({
      p_scope: 'condominium',
      p_condominium: 'c1',
      p_reason: 'Borrado accidental de documentos',
    });
  });

  it('only offers the authorization once the evidence of every prior step exists', async () => {
    const request = {
      id: 'r1',
      reference: 'REC-1',
      scope: 'condominium',
      condominium_name: 'Residencias Alfa',
      reason: 'Borrado accidental',
      status: 'isolated_restore_verified',
      isolated_restore_run_id: 'd1',
      isolated_restore: { finished_at: '2026-12-13T07:00:00Z', run_reference: null },
      created_at: '2026-12-13T06:00:00Z',
    };
    responses.platform_list_recovery_requests_v1 = [request];
    await loadPage();
    tab('Recuperación').click();
    await settle();
    (document.querySelector('tr[data-selectable]') as HTMLElement).click();
    await settle();
    const dialog = document.querySelector('dialog')!;
    expect(button('Registrar autorización', dialog)).toBeUndefined();
    expect(dialog.textContent).toContain('No hay respaldos exitosos posteriores a la solicitud');
  });

  it('keeps the retention policy honest about what R2 actually enforces', async () => {
    await loadPage();
    tab('Política').click();
    await settle();
    expect(text()).toContain('Regla de ciclo de vida en R2 (configuración externa)');
    expect(text()).toContain('no garantías comerciales');
    expect(text()).toContain('no cambia la regla de R2');
  });

  it('is available in English', async () => {
    localStorage.setItem('habitta-admin-lang', 'en');
    await loadPage();
    expect(text()).toContain('Backup & recovery');
    expect(text()).toContain('No evidence');
  });
});
