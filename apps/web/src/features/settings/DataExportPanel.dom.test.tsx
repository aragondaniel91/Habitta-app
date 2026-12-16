// @vitest-environment jsdom

/*
 * BDR: Configuración > Respaldo y exportación de datos. The panel asks the database for exports,
 * shows their state honestly and downloads through the private Worker route with the session.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Session } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const CONDO = '22222222-2222-4222-8222-222222222222';
const rpc = vi.fn();
vi.mock('../../supabase', () => ({ supabase: { rpc: (...args: unknown[]) => rpc(...args) } }));

const { DataExportPanel, describeJob, friendlyExportError } = await import('./DataExportPanel');

const job = (overrides: Record<string, unknown> = {}) => ({
  id: '55555555-5555-4555-8555-555555555555',
  origin: 'manual',
  scope: 'full',
  modules: ['estructura', 'pagos'],
  formats: ['xlsx', 'csv'],
  include_files: true,
  period_from: null,
  period_to: null,
  status: 'succeeded',
  attempts: 1,
  file_name: 'Alfa-datos-20261212.zip',
  byte_size: 2_500_000,
  sha256: 'a'.repeat(64),
  summary: { records: 120, files: { included: 8, missing: 1 } },
  error_code: null,
  created_at: '2026-12-12T10:00:00Z',
  finished_at: '2026-12-12T10:03:00Z',
  expires_at: '2026-12-19T10:03:00Z',
  requested_by_name: 'Ana Admin',
  downloadable: true,
  ...overrides,
});
const overview = (jobs: unknown[]) => ({
  modules: [
    {
      module: 'estructura',
      datasets: [
        {
          dataset: 'unidades',
          label: 'Unidades',
          description: '',
          has_files: false,
          period_filtered: false,
        },
      ],
    },
    {
      module: 'pagos',
      datasets: [
        {
          dataset: 'pagos',
          label: 'Pagos',
          description: '',
          has_files: false,
          period_filtered: true,
        },
      ],
    },
  ],
  link_days: 7,
  schedule: null,
  jobs,
});

let container: HTMLDivElement;
let root: Root;
const session = { access_token: 'user-token' } as Session;

async function render() {
  await act(async () => {
    root.render(<DataExportPanel condominiumId={CONDO} session={session} />);
  });
  await act(async () => {
    await Promise.resolve();
  });
}

const button = (label: string) =>
  [...container.querySelectorAll('button')].find((item) => item.textContent?.trim() === label);

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  rpc.mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('data export panel', () => {
  it('explains that the copy is not a technical backup and lists the history with real state', async () => {
    rpc.mockResolvedValue({
      data: overview([
        job(),
        job({ id: 'x', status: 'failed', downloadable: false, error_code: 'dataset_too_large' }),
      ]),
      error: null,
    });
    await render();
    const text = container.textContent ?? '';
    expect(text).toContain('Respaldo y exportación de datos');
    expect(text).toContain('No reemplaza los respaldos técnicos');
    expect(text).toContain('Lista');
    expect(text).toContain('120 registros');
    expect(text).toContain('1 archivos no disponibles');
    expect(text).toContain('No se pudo preparar');
    expect(text).toContain('Elige menos módulos');
    expect(rpc).toHaveBeenCalledWith('get_condominium_data_export_overview_v1', {
      p_condominium: CONDO,
    });
  });

  it('requests a complete export with the chosen formats', async () => {
    rpc.mockResolvedValue({ data: overview([]), error: null });
    await render();
    await act(async () => {
      container
        .querySelector('form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(rpc).toHaveBeenCalledWith('request_condominium_data_export_v1', {
      p_condominium: CONDO,
      p_scope: 'full',
      p_modules: null,
      p_formats: ['xlsx', 'csv'],
      p_include_files: true,
      p_period_from: null,
      p_period_to: null,
      p_language: 'es',
      p_csv_fallback: false,
    });
    expect(container.textContent).toContain('Exportación en cola');
  });

  it('asks before delivering CSV instead of an Excel that would not fit', async () => {
    rpc.mockResolvedValue({ data: overview([]), error: null });
    await render();
    const box = (text: string) =>
      [...container.querySelectorAll('label')]
        .find((label) => label.textContent?.includes(text))!
        .querySelector('input')!;
    // Excel only: the option appears, unchecked; accepting it is sent with the request.
    await act(async () => box('CSV (para llevar').click());
    expect(container.textContent).toContain('Si el Excel superara las 60.000 filas');
    expect(box('Si el Excel superara').checked).toBe(false);
    await act(async () => box('Si el Excel superara').click());
    await act(async () => {
      container
        .querySelector('form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(rpc).toHaveBeenCalledWith(
      'request_condominium_data_export_v1',
      expect.objectContaining({ p_formats: ['xlsx'], p_csv_fallback: true }),
    );
  });

  it('says in the history which format was delivered and why an export failed', async () => {
    rpc.mockResolvedValue({
      data: overview([
        job({ summary: { records: 60001, formats: ['csv'], csv_fallback: true } }),
        job({
          id: '66666666-6666-4666-8666-666666666666',
          status: 'failed',
          error_code: 'xlsx_too_large',
          downloadable: false,
        }),
      ]),
      error: null,
    });
    await render();
    expect(container.textContent).toContain('Entregada en CSV: el Excel superaba 60.000 filas');
    expect(container.textContent).toContain('El Excel superaría las 60.000 filas');
  });

  it('sends the workbook language chosen by the administrator', async () => {
    rpc.mockResolvedValue({ data: overview([]), error: null });
    await render();
    const english = container.querySelector<HTMLInputElement>(
      'input[name="data-export-language"]:not(:checked)',
    )!;
    await act(async () => english.click());
    await act(async () => {
      container
        .querySelector('form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(rpc).toHaveBeenCalledWith(
      'request_condominium_data_export_v1',
      expect.objectContaining({ p_language: 'en' }),
    );
  });

  it('asks for a module before sending a custom export', async () => {
    rpc.mockResolvedValue({ data: overview([]), error: null });
    await render();
    const custom = [...container.querySelectorAll<HTMLInputElement>('input[type=radio]')][1]!;
    await act(async () => custom.click());
    await act(async () => {
      container
        .querySelector('form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(container.textContent).toContain('Elige al menos un módulo.');
    expect(rpc).not.toHaveBeenCalledWith('request_condominium_data_export_v1', expect.anything());
  });

  it('shows the database refusal in plain words', async () => {
    rpc.mockImplementation(async (name: string) =>
      name === 'request_condominium_data_export_v1'
        ? { data: null, error: { code: '55P03', hint: 'export_in_progress', message: 'x' } }
        : { data: overview([]), error: null },
    );
    await render();
    await act(async () => {
      container
        .querySelector('form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(container.textContent).toContain('Ya hay una exportación en preparación');
  });

  it('does not offer a second export while one is being prepared', async () => {
    rpc.mockResolvedValue({ data: overview([job({ status: 'queued' })]), error: null });
    await render();
    const submit = container.querySelector<HTMLButtonElement>('form button[type=submit]')!;
    expect(submit.disabled).toBe(true);
    expect(container.textContent).toContain('Hay una exportación en preparación');
  });

  it('reloads the history after a refusal so the export in progress shows', async () => {
    rpc.mockImplementation(async (name: string) =>
      name === 'request_condominium_data_export_v1'
        ? { data: null, error: { code: '23505', message: 'duplicate key' } }
        : { data: overview([]), error: null },
    );
    await render();
    const loads = () =>
      rpc.mock.calls.filter(([name]) => name === 'get_condominium_data_export_overview_v1').length;
    const before = loads();
    await act(async () => {
      container
        .querySelector('form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(container.textContent).toContain('Ya hay una exportación en preparación');
    expect(loads()).toBe(before + 1);
  });

  it('downloads through the private route with the session and never a public link', async () => {
    rpc.mockResolvedValue({ data: overview([job()]), error: null });
    const fetchMock = vi.fn(async () => new Response(new Blob(['PK']), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    await render();
    expect(container.querySelector('a[href^="http"]')).toBeNull();
    await act(async () => button('Descargar')!.click());
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining(
        `/v1/condominiums/${CONDO}/data-exports/55555555-5555-4555-8555-555555555555/download`,
      ),
      { headers: { Authorization: 'Bearer user-token' } },
    );
  });

  it('tells the user when a download has expired', async () => {
    rpc.mockResolvedValue({ data: overview([job()]), error: null });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 410 })),
    );
    await render();
    await act(async () => button('Descargar')!.click());
    expect(container.textContent).toContain('Esta descarga venció');
  });

  it('shows nothing but the refusal to someone who may not export', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'x' } });
    await render();
    expect(container.textContent).toContain('Solo la administración del condominio');
    expect(container.querySelector('form')).toBeNull();
  });
});

describe('export wording', () => {
  it('describes scope, formats, files and period', () => {
    expect(
      describeJob(
        job({
          scope: 'custom',
          modules: ['pagos'],
          formats: ['csv'],
          include_files: false,
          period_from: '2026-01-01',
          period_to: '2026-06-30',
        }) as never,
      ),
    ).toBe('Pagos, recibos y comprobantes · CSV · del 2026-01-01 al 2026-06-30');
    expect(friendlyExportError({ hint: 'export_daily_limit' })).toContain('límite de 5');
  });
});
