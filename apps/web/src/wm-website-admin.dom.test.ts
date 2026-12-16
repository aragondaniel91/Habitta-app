// @vitest-environment jsdom

/*
 * Website & Marketing in Super Admin: the page runs as a classic script on the shared core. This
 * loads it into jsdom with a fake backend and walks the founder's flow: edit content in Spanish and
 * English, save the draft, preview, publish now or on a schedule, restore a version, manage
 * promotions and read the website prospects.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const read = (name: string) =>
  readFileSync(resolve(process.cwd(), '../platform-admin', name), 'utf8');

const catalog = {
  currency: 'USD',
  trial_days: 21,
  plans: [
    {
      code: 'esencial',
      name: 'Habitta Esencial',
      catalog_monthly_usd: 29,
      catalog_annual_usd: 290,
      default_unit_limit: 30,
      sort_order: 1,
      self_service: true,
      capabilities: [],
    },
    {
      code: 'comunidad',
      name: 'Habitta Comunidad',
      catalog_monthly_usd: 49,
      catalog_annual_usd: 490,
      default_unit_limit: 80,
      sort_order: 2,
      self_service: true,
      capabilities: [],
    },
  ],
  promotions: [],
};

const liveVersion = {
  id: 'v1',
  version_number: 1,
  status: 'live',
  note: 'Lanzamiento',
  published_at: '2026-12-01T10:00:00Z',
  published_by_email: 'founder@habitta.test',
  content: { schema: 1, locales: { es: { hero: { title: 'Publicado' } } } },
};

let overview: Record<string, unknown>;
const responses: Record<string, unknown> = {};
const calls: string[] = [];
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- RPC bodies are free-form JSON here
const bodies: Record<string, any> = {};

const loadPage = async () => {
  document.body.innerHTML = '<div id="page-content"></div>';
  new Function(read('admin-core.js'))();
  new Function(read('website.js'))();
  await new Promise((resolve) => setTimeout(resolve, 30));
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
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
  window.history.replaceState({}, '', '/website.html');
  calls.length = 0;
  for (const key of Object.keys(bodies)) delete bodies[key];
  overview = { live: liveVersion, draft: null, scheduled: [], history: [liveVersion] };
  Object.assign(responses, {
    get_public_commercial_catalog_v1: catalog,
    platform_list_plans: catalog.plans,
    platform_list_promotions_v1: [
      {
        id: 'p1',
        code: 'LANZAMIENTO',
        kind: 'percentage',
        percentage_off: 20,
        fixed_amount: null,
        currency: null,
        duration_months: 3,
        valid_from: '2026-12-01',
        valid_until: null,
        max_redemptions: null,
        redemption_count: 2,
        active: true,
        status: 'active',
        eligible_plan_codes: ['comunidad'],
        eligible_billing_periods: null,
        website_visible: true,
        website_label_es: '20% tres meses',
        website_label_en: null,
        note: null,
      },
    ],
    platform_list_website_prospects_v1: [
      {
        id: 'r1',
        reference: 'SR-1',
        status: 'open',
        contact_name: 'Ana',
        contact_email: 'ana@x.test',
        company_name: 'Torre A',
        unit_count_estimate: 40,
        campaign: 'lanzamiento-2027',
        created_at: '2026-12-10T10:00:00Z',
      },
    ],
    platform_save_website_draft_v1: {
      id: 'v2',
      version_number: 2,
      status: 'draft',
      updated_at: '2026-12-11T10:00:00Z',
    },
    platform_publish_website_draft_v1: {
      id: 'v2',
      version_number: 2,
      status: 'live',
      published_at: '2026-12-11T10:01:00Z',
    },
    platform_restore_website_version_v1: { id: 'v3', version_number: 3, status: 'draft' },
    platform_save_promotion_v1: { id: 'p2', code: 'VERANO' },
  });
  localStorage.clear();
  sessionStorage.setItem(
    'habitta-admin-session',
    JSON.stringify({ access_token: 'token', user: { id: 'me' } }),
  );
  (window as unknown as { HABITTA_ADMIN_CONFIG: unknown }).HABITTA_ADMIN_CONFIG = {
    supabaseUrl: 'https://db.test',
    supabaseAnonKey: 'anon',
    apiBaseUrl: 'https://api.test',
    siteUrl: 'https://site.test',
  };
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const name = String(url).split('/rpc/')[1] ?? '';
      calls.push(name || String(url));
      if (name && init?.body) bodies[name] = JSON.parse(String(init.body));
      if (name === 'platform_save_website_draft_v1')
        overview = {
          ...overview,
          draft: { ...(responses[name] as object), content: bodies[name].p_content },
        };
      if (name === 'platform_get_website_overview_v1')
        return new Response(JSON.stringify(overview));
      return new Response(JSON.stringify(responses[name] ?? []), { status: 200 });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('Website y marketing', () => {
  it('opens on the content editor, starting from the live version, with the catalogue summary', async () => {
    await loadPage();
    expect(document.querySelector('h1')?.textContent).toBe('Website y marketing');
    expect(text()).toContain('v1');
    expect(text()).toContain('21 días de prueba · se edita en Planes y precios');
    expect(text()).toContain('Editando a partir de la versión publicada');
    const heroTitle = [...document.querySelectorAll('.cms-section input')].find(
      (input) => (input as HTMLInputElement).value === 'Publicado',
    );
    expect(heroTitle).toBeTruthy();
    expect(calls).toEqual(
      expect.arrayContaining([
        'platform_get_website_overview_v1',
        'get_public_commercial_catalog_v1',
        'platform_list_promotions_v1',
        'platform_list_plans',
      ]),
    );
  });

  it('starts from the original site copy when nothing was published', async () => {
    overview = { live: null, draft: null, scheduled: [], history: [] };
    await loadPage();
    expect(text()).toContain('Editando a partir del contenido original del sitio');
    const values = [...document.querySelectorAll('.cms-section input, .cms-section textarea')].map(
      (input) => (input as HTMLInputElement).value,
    );
    expect(values).toContain('mejor administrada.');
    expect(values.some((value) => value.includes('{trial_days}'))).toBe(true);
  });

  it('edits, enables English and saves one draft with both languages', async () => {
    await loadPage();
    const input = [...document.querySelectorAll('.cms-section input')].find(
      (element) => (element as HTMLInputElement).value === 'Publicado',
    ) as HTMLInputElement;
    input.value = 'Nueva portada';
    input.dispatchEvent(new Event('input'));
    expect(text()).toContain('Cambios sin guardar');
    const english = [
      ...document.querySelectorAll('.cms-head input[type=checkbox]'),
    ][0] as HTMLInputElement;
    english.checked = true;
    english.dispatchEvent(new Event('change'));
    expect(tab('Inglés')).toBeTruthy();
    button('Guardar borrador').click();
    await settle();
    const saved = bodies.platform_save_website_draft_v1;
    expect(saved.p_content.schema).toBe(1);
    expect(saved.p_content.locales.es.hero.title).toBe('Nueva portada');
    expect(saved.p_content.locales.en.hero.title_emphasis).toBe('better managed.');
    expect(saved.p_expected_updated_at).toBeNull();
  });

  it('previews the unsaved draft inside the console, through the site origin only', async () => {
    await loadPage();
    button('Vista previa').click();
    const frame = document.querySelector('iframe.cms-preview-frame') as HTMLIFrameElement;
    expect(frame.getAttribute('src')).toBe('https://site.test/?preview=1');
    expect(frame.getAttribute('referrerpolicy')).toBe('origin');
    const posted: unknown[] = [];
    Object.defineProperty(frame, 'contentWindow', {
      value: { postMessage: (m: unknown, o: string) => posted.push([m, o]) },
    });
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: 'https://evil.test',
        data: { type: 'habitta:website-preview-ready' },
        source: frame.contentWindow as Window,
      }),
    );
    expect(posted).toHaveLength(0);
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: 'https://site.test',
        data: { type: 'habitta:website-preview-ready' },
        source: frame.contentWindow as Window,
      }),
    );
    expect(posted).toHaveLength(1);
    expect(posted[0]).toEqual([
      expect.objectContaining({ type: 'habitta:website-preview', lang: 'es' }),
      'https://site.test',
    ]);
  });

  it('publishes now after confirming the preview was reviewed', async () => {
    await loadPage();
    button('Publicar…').click();
    await settle();
    expect(calls).toContain('platform_save_website_draft_v1');
    const dialog = document.querySelector('dialog[open]') as HTMLDialogElement;
    expect(dialog.textContent).toContain('Publicar en mihabitta.com');
    (dialog.querySelector('input[name=confirm]') as HTMLInputElement).checked = true;
    (dialog.querySelector('form') as HTMLFormElement).dispatchEvent(
      new Event('submit', { cancelable: true }),
    );
    await settle();
    expect(bodies.platform_publish_website_draft_v1).toMatchObject({
      p_expected_updated_at: '2026-12-11T10:00:00Z',
      p_publish_at: null,
    });
    expect(text()).toContain('Versión v2 publicada.');
  });

  it('warns before publishing now that a pending schedule will replace it later', async () => {
    const scheduled = {
      ...liveVersion,
      id: 'v9',
      version_number: 9,
      status: 'scheduled',
      published_at: '2099-01-01T10:00:00Z',
    };
    overview = { ...overview, scheduled: [scheduled], history: [scheduled, liveVersion] };
    await loadPage();
    button('Publicar…').click();
    await settle();
    expect(document.querySelector('dialog[open]')?.textContent).toContain(
      'Hay publicaciones programadas (v9',
    );
  });

  it('schedules a publication for a future date', async () => {
    await loadPage();
    button('Publicar…').click();
    await settle();
    const dialog = document.querySelector('dialog[open]') as HTMLDialogElement;
    const later = dialog.querySelector('input[value=later]') as HTMLInputElement;
    later.checked = true;
    later.dispatchEvent(new Event('change'));
    const at = dialog.querySelector('input[name=at]') as HTMLInputElement;
    at.value = '2099-01-15T09:00';
    (dialog.querySelector('input[name=confirm]') as HTMLInputElement).checked = true;
    (dialog.querySelector('form') as HTMLFormElement).dispatchEvent(
      new Event('submit', { cancelable: true }),
    );
    await settle();
    expect(String(bodies.platform_publish_website_draft_v1.p_publish_at)).toMatch(/^2099-01-15T/);
  });

  it('lists history and restores a version as the draft', async () => {
    await loadPage();
    tab('Publicación').click();
    expect(text()).toContain('Historial de versiones');
    expect(text()).toContain('founder@habitta.test');
    const restore = button('Restaurar');
    restore.click();
    await settle();
    const confirm = [...document.querySelectorAll('dialog[open] button')].find(
      (b) => b.textContent === 'Restaurar',
    ) as HTMLButtonElement;
    confirm.click();
    await settle();
    expect(bodies.platform_restore_website_version_v1).toEqual({
      p_version_id: 'v1',
      p_expected_updated_at: null,
    });
  });

  it('manages promotions with eligibility and website display', async () => {
    await loadPage();
    tab('Promociones').click();
    expect(text()).toContain('LANZAMIENTO');
    expect(text()).toContain('Habitta Comunidad · mensual y anual');
    button('Nueva promoción').click();
    const dialog = document.querySelector('dialog[open]') as HTMLDialogElement;
    (dialog.querySelector('input[name=code]') as HTMLInputElement).value = 'verano';
    (dialog.querySelector('input[name=value]') as HTMLInputElement).value = '15';
    (dialog.querySelector('input[name=plan][value=esencial]') as HTMLInputElement).checked = true;
    (dialog.querySelector('input[name=period][value=annual]') as HTMLInputElement).checked = true;
    (dialog.querySelector('input[name=visible]') as HTMLInputElement).checked = true;
    (dialog.querySelector('input[name=label_es]') as HTMLInputElement).value = '15% anual';
    (dialog.querySelector('form') as HTMLFormElement).dispatchEvent(
      new Event('submit', { cancelable: true }),
    );
    await settle();
    expect(bodies.platform_save_promotion_v1.p_promotion).toMatchObject({
      id: null,
      code: 'VERANO',
      kind: 'percentage',
      value: 15,
      eligible_plan_codes: ['esencial'],
      eligible_billing_periods: ['annual'],
      website_visible: true,
      website_label_es: '15% anual',
    });
  });

  it('locks the economic terms of a redeemed promotion', async () => {
    await loadPage();
    tab('Promociones').click();
    button('Editar promoción').click();
    const dialog = document.querySelector('dialog[open]') as HTMLDialogElement;
    expect(dialog.textContent).toContain('Ya se canjeó');
    expect((dialog.querySelector('input[name=value]') as HTMLInputElement).disabled).toBe(true);
  });

  it('shows website prospects with their campaign and links to the support queue', async () => {
    await loadPage();
    tab('Prospectos').click();
    await settle();
    expect(text()).toContain('lanzamiento-2027');
    expect(document.querySelector('a[href="/support.html?view=demo"]')).toBeTruthy();
  });

  it('renders in English when the operator chose English', async () => {
    localStorage.setItem('habitta-admin-lang', 'en');
    await loadPage();
    expect(document.querySelector('h1')?.textContent).toBe('Website & marketing');
    expect(button('Save draft')).toBeTruthy();
  });
});
