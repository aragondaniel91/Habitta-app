// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@supabase/supabase-js';
import { PersonCapabilitiesSection } from './PersonCapabilitiesSection';

const api = vi.hoisted(() => vi.fn());
vi.mock('./api', () => ({ peopleApi: api }));

const session = { access_token: 'token' } as Session;
const unit = {
  id: 'u1',
  code: 'T1-01',
  condominium_id: 'c1',
  buildings: { id: 'b1', name: 'Torre 1' },
};
const catalog = [
  {
    code: 'unit.finance_read',
    scope_kind: 'unit',
    label: 'Consultar la cuenta de la unidad',
    description: 'Ver estado de cuenta.',
  },
  {
    code: 'board.reports_read',
    scope_kind: 'condominium',
    label: 'Consultar reportes agregados',
    description: 'Totales.',
  },
];

describe('PersonCapabilitiesSection (Epic #515 C3, D4)', () => {
  let root: Root;
  let node: HTMLDivElement;
  let grants: unknown[];

  beforeEach(() => {
    (
      globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    grants = [
      {
        id: 'g1',
        capability_code: 'unit.finance_read',
        unit_id: 'u1',
        starts_at: '2026-12-01T10:00:00Z',
        ends_at: null,
        note: 'Hogar',
        created_at: '2026-12-01T10:00:00Z',
        revoked_at: null,
        revocation_reason: null,
        units: { id: 'u1', code: 'T1-01', buildings: { id: 'b1', name: 'Torre 1' } },
      },
    ];
    api.mockReset();
    api.mockImplementation(
      (path: string, _session: Session, init?: { method?: string; body?: string }) => {
        if (path.endsWith('/capabilities/catalog'))
          return Promise.resolve({ capabilities: catalog });
        if (path.endsWith('/capabilities') && init?.method === 'POST')
          return Promise.resolve({ id: 'g2' });
        if (path.endsWith('/capabilities')) return Promise.resolve({ grants });
        if (path.endsWith('/revoke')) {
          grants = [{ ...(grants[0] as object), revoked_at: '2026-12-09T10:00:00Z' }];
          return Promise.resolve({ id: 'g1' });
        }
        return Promise.reject(new Error(`unexpected ${path}`));
      },
    );
    node = document.createElement('div');
    document.body.append(node);
    root = createRoot(node);
  });

  afterEach(() => {
    act(() => root.unmount());
    node.remove();
  });

  const render = async (canManage: boolean, linkedUnits = [unit]) => {
    await act(async () => {
      root.render(
        createElement(PersonCapabilitiesSection, {
          canManage,
          condominiumId: 'c1',
          linkedUnits,
          personId: 'p1',
          personName: 'Fede Family',
          session,
        }),
      );
    });
  };

  it('lists grants with their scope and state, read-only for non-administrators', async () => {
    await render(false);
    expect(node.textContent).toContain('Consultar la cuenta de la unidad');
    expect(node.textContent).toContain('Torre 1 · T1-01');
    expect(node.textContent).toContain('Vigente');
    expect(node.querySelector('form')).toBeNull();
    expect([...node.querySelectorAll('button')].some((b) => b.textContent === 'Revocar')).toBe(
      false,
    );
  });

  it('grants a unit capability only for a unit the person is linked to', async () => {
    await render(true);
    const capability = node.querySelector('select[aria-label="Capacidad"]') as HTMLSelectElement;
    await act(async () => {
      capability.value = 'unit.finance_read';
      capability.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const unitSelect = node.querySelector('select[aria-label="Unidad"]') as HTMLSelectElement;
    expect([...unitSelect.options].map((option) => option.value)).toEqual(['', 'u1']);
    await act(async () => {
      unitSelect.value = 'u1';
      unitSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => {
      node
        .querySelector('form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    const post = api.mock.calls.find(
      ([, , init]) => init?.method === 'POST' && !String(init?.body).includes('{}'),
    );
    expect(post?.[0]).toBe('/v1/condominiums/c1/people/p1/capabilities');
    expect(JSON.parse(post?.[2]?.body)).toEqual({ capability: 'unit.finance_read', unitId: 'u1' });
  });

  it('revokes after confirmation and shows the grant as ended', async () => {
    await render(true);
    const revoke = [...node.querySelectorAll('button')].find((b) => b.textContent === 'Revocar')!;
    await act(async () => revoke.click());
    const confirm = [...document.querySelectorAll('button')].find(
      (b) => b.textContent === 'Revocar capacidad',
    )!;
    await act(async () => confirm.click());
    expect(
      api.mock.calls.some(([path]) => String(path).endsWith('/capability-grants/g1/revoke')),
    ).toBe(true);
    expect(node.textContent).toContain('Finalizada');
  });
});
