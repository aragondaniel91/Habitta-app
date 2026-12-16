// @vitest-environment jsdom

/*
 * The shared export control: one button per format, the document always comes from the API with
 * the session, the server's file name is kept, and a failure explains itself and can be retried.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Session } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fileNameFromDisposition } from '../lib/document-download';

vi.mock('../supabase', () => ({ supabase: null }));
const { DocumentExport } = await import('./DocumentExport');
const { jobProgress } = await import('../features/settings/DataExportPanel');

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const session = { access_token: 'token-1' } as Session;
let container: HTMLDivElement;
let root: Root;
const saved: Array<{ name: string; size: number }> = [];

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  saved.length = 0;
  vi.stubGlobal('URL', {
    ...URL,
    createObjectURL: () => 'blob:x',
    revokeObjectURL: () => undefined,
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    saved.push({ name: this.download, size: 0 });
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const render = () =>
  act(() =>
    root.render(
      <DocumentExport
        fallbackName="estado"
        formats={['pdf', 'xlsx', 'csv']}
        label="Descargar estado de cuenta"
        path={(format) => `/v1/x/export?format=${format}`}
        session={session}
      />,
    ),
  );

const click = async (name: string) => {
  const button = [...container.querySelectorAll('button')].find(
    (item) => item.textContent === name,
  )!;
  await act(async () => {
    button.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

describe('DocumentExport', () => {
  it('downloads the format chosen, with the session and the server file name', async () => {
    const fetch = vi.fn(
      async () =>
        new Response('%PDF-1.4', {
          headers: {
            'Content-Type': 'application/pdf',
            'Content-Disposition': `attachment; filename="estado-a.pdf"; filename*=UTF-8''estado-%C3%A1.pdf`,
          },
        }),
    );
    vi.stubGlobal('fetch', fetch);
    render();
    expect([...container.querySelectorAll('button')].map((b) => b.textContent)).toEqual([
      'PDF',
      'Excel',
      'CSV',
    ]);
    await click('PDF');
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('/v1/x/export?format=pdf'),
      expect.objectContaining({ headers: { Authorization: 'Bearer token-1' } }),
    );
    expect(saved.map((item) => item.name)).toEqual(['estado-á.pdf']);
    expect(container.textContent).toContain('Descargado: estado-á.pdf');
  });

  it('explains a PDF that is too large and retries on request', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ error: 'pdf_too_large' }, { status: 413 }))
      .mockResolvedValueOnce(
        new Response('ok', { headers: { 'Content-Type': 'application/pdf' } }),
      );
    vi.stubGlobal('fetch', fetch);
    render();
    await click('PDF');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'Hay demasiadas filas para un PDF. Descárgalo en Excel o CSV',
    );
    await click('Reintentar');
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(saved.map((item) => item.name)).toEqual(['estado.pdf']);
  });
});

describe('export helpers', () => {
  it('reads RFC 6266 file names and describes pending exports', () => {
    expect(fileNameFromDisposition(`attachment; filename="a.pdf"`, 'x.pdf')).toBe('a.pdf');
    expect(fileNameFromDisposition(null, 'x.pdf')).toBe('x.pdf');
    const created = '2026-12-15T10:00:00Z';
    const at = (minutes: number) => new Date(created).getTime() + minutes * 60_000;
    expect(jobProgress({ status: 'queued', attempts: 0, created_at: created }, at(2))).toContain(
      'En cola',
    );
    expect(jobProgress({ status: 'queued', attempts: 0, created_at: created }, at(12))).toContain(
      'Lleva 12 minutos en cola',
    );
    expect(jobProgress({ status: 'running', attempts: 2, created_at: created }, at(3))).toContain(
      'intento 2 de 3',
    );
  });
});
