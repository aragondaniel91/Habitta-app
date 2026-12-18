// @vitest-environment jsdom

/*
 * Release F (#640): Equipo y accesos. Authorized payment approvers stand out, and every sensitive
 * change (role, payment approval, suspension, removal, invitation revocation) states its effect
 * and waits for confirmation. The same server functions still decide (HAB-629 included).
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  loadTeamAccess: vi.fn(),
  manageTeamMember: vi.fn(),
  setPaymentApprovalDesignation: vi.fn(),
  revokeAdminInvitation: vi.fn(),
  createAdminInvitation: vi.fn(),
}));

vi.mock('./supabase', () => ({ supabase: null }));
vi.mock('./lib/teamAccess', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/teamAccess')>()),
  ...api,
}));

import { TeamAccessPage } from './pages/TeamAccessPage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const member = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  user_id: id,
  email: `${id}@condominio.test`,
  full_name: name,
  role: 'condominium_admin',
  status: 'active',
  joined_at: '2026-11-01T00:00:00Z',
  changed_at: '2026-11-01T00:00:00Z',
  payment_approval_designated: false,
  ...extra,
});

const data = () => ({
  members: [
    member('me', 'Daniela Dueña'),
    member('ana', 'Ana Administradora', { payment_approval_designated: true }),
    member('beto', 'Beto Administrador'),
  ],
  invitations: [
    {
      id: 'inv-1',
      condominium_id: 'c-1',
      email: 'asistente@condominio.test',
      intended_role: 'assistant',
      status: 'pending',
      expires_at: '2026-12-30T00:00:00Z',
      accepted_at: null,
      revoked_at: null,
      created_at: '2026-12-16T00:00:00Z',
    },
  ],
  paymentApprovalPolicy: {
    mode: 'designated_administrators',
    administrator_count: 3,
    reviewer_count: 0,
    designated_count: 1,
    can_designate: true,
  },
});

let root: Root;
let host: HTMLDivElement;

const flush = async () => {
  await act(async () => {
    await new Promise((done) => setTimeout(done, 0));
  });
};

const renderPage = async () => {
  await act(async () => {
    root.render(
      <TeamAccessPage
        condominiumId="c-1"
        condominiumName="Residencias El Ávila"
        embedded
        session={{ user: { id: 'me' } } as never}
      />,
    );
  });
  await flush();
};

const row = (name: string) =>
  [...host.querySelectorAll('.team-member-list article')].find((item) =>
    item.textContent?.includes(name),
  ) as HTMLElement;
const button = (scope: ParentNode, label: string) =>
  [...scope.querySelectorAll('button')].find((item) => item.textContent?.trim() === label) as
    HTMLButtonElement | undefined;
const dialog = () => document.querySelector('[role="dialog"], [role="alertdialog"]') as HTMLElement;
const click = async (element: HTMLElement | undefined) => {
  expect(element).toBeTruthy();
  await act(async () => element!.click());
  await flush();
};

beforeEach(() => {
  Object.values(api).forEach((fn) => fn.mockReset());
  api.loadTeamAccess.mockImplementation(async () => data());
  api.manageTeamMember.mockResolvedValue(undefined);
  api.setPaymentApprovalDesignation.mockResolvedValue(undefined);
  api.revokeAdminInvitation.mockResolvedValue(undefined);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.innerHTML = '';
});

describe('Release F: Equipo y accesos', () => {
  it('marks authorized approvers and counts them', async () => {
    await renderPage();
    expect(row('Ana Administradora').hasAttribute('data-approver')).toBe(true);
    expect(row('Ana Administradora').textContent).toContain('Aprueba pagos de administradores');
    expect(row('Beto Administrador').hasAttribute('data-approver')).toBe(false);
    expect(row('Beto Administrador').textContent).toContain(
      'No aprueba pagos de otros administradores.',
    );
    expect(host.querySelector('[data-approvers]')?.textContent).toContain(
      '1 aprobadores autorizados',
    );
    // The policy keeps its title in view and folds the long explanation.
    expect(host.querySelector('.team-payment-approval-policy details summary')?.textContent).toBe(
      'Cómo funciona',
    );
  });

  it('authorizes payment approval only after a confirmation that states the effect', async () => {
    await renderPage();
    await click(button(row('Beto Administrador'), 'Autorizar aprobación de pagos'));
    expect(api.setPaymentApprovalDesignation).not.toHaveBeenCalled();
    expect(dialog().textContent).toContain(
      'Beto Administrador podrá aprobar los pagos que registren otros administradores de Residencias El Ávila',
    );
    await click(button(dialog(), 'Autorizar'));
    expect(api.setPaymentApprovalDesignation).toHaveBeenCalledWith({
      condominiumId: 'c-1',
      userId: 'beto',
      designated: true,
    });
  });

  it('withdraws an approval only after confirmation, and cancelling changes nothing', async () => {
    await renderPage();
    await click(button(row('Ana Administradora'), 'Retirar autorización de pagos'));
    expect(dialog().textContent).toContain('Los pagos ya aprobados no cambian.');
    await click(button(dialog(), 'Cancelar'));
    expect(api.setPaymentApprovalDesignation).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
  });

  it('confirms a role change naming the old and new role', async () => {
    await renderPage();
    const select = row('Beto Administrador').querySelector('select') as HTMLSelectElement;
    await act(async () => {
      select.value = 'accountant';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await click(button(row('Beto Administrador'), 'Guardar rol'));
    expect(api.manageTeamMember).not.toHaveBeenCalled();
    expect(dialog().textContent).toMatch(
      /Beto Administrador pasará de .+ a .+ en Residencias El Ávila/,
    );
    await click(button(dialog(), 'Cambiar rol'));
    expect(api.manageTeamMember).toHaveBeenCalledWith({
      condominiumId: 'c-1',
      userId: 'beto',
      action: 'change_role',
      role: 'accountant',
    });
  });

  it('revokes a pending invitation only after confirmation', async () => {
    await renderPage();
    const invitation = host.querySelector('.team-invitation-list article') as HTMLElement;
    await click(button(invitation, 'Revocar'));
    expect(api.revokeAdminInvitation).not.toHaveBeenCalled();
    expect(dialog().textContent).toContain('asistente@condominio.test');
    await click(button(dialog(), 'Revocar invitación'));
    expect(api.revokeAdminInvitation).toHaveBeenCalledWith('inv-1');
  });
});
