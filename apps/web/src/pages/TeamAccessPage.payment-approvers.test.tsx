// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PaymentApprovalPolicy } from '../lib/teamAccess';

// HAB-629: the organization owner (principal administrator) authorizes condominium
// administrators to approve payments registered by other administrators, from the Team screen.

const { loadTeamAccess, setPaymentApprovalDesignation } = vi.hoisted(() => ({
  loadTeamAccess: vi.fn(),
  setPaymentApprovalDesignation: vi.fn(),
}));

vi.mock('../lib/teamAccess', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/teamAccess')>();
  return {
    ...actual,
    createAdminInvitation: vi.fn(),
    loadTeamAccess,
    manageTeamMember: vi.fn(),
    revokeAdminInvitation: vi.fn(),
    setPaymentApprovalDesignation,
  };
});

import { TeamAccessPage } from './TeamAccessPage';

const session = { user: { id: 'owner-id' } } as never;

const member = (
  id: string,
  role: 'condominium_admin' | 'accountant',
  designated = false,
  status: 'active' | 'suspended' = 'active',
) => ({
  user_id: id,
  email: `${id}@example.com`,
  full_name: `Persona ${id}`,
  role,
  status,
  joined_at: '2026-01-01T00:00:00Z',
  changed_at: '2026-01-01T00:00:00Z',
  payment_approval_designated: designated,
});

const policy = (overrides: Partial<PaymentApprovalPolicy> = {}): PaymentApprovalPolicy => ({
  mode: 'designated_administrators',
  administrator_count: 3,
  reviewer_count: 0,
  designated_count: 0,
  can_designate: true,
  ...overrides,
});

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

// Release F (#640): granting or withdrawing the authorization is confirmed in a dialog first.
const confirmDialog = async (label: string) => {
  const dialog = document.querySelector<HTMLElement>('[role="dialog"], [role="alertdialog"]');
  expect(dialog).not.toBeNull();
  const confirm = [...dialog!.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent?.trim() === label,
  );
  expect(confirm).toBeDefined();
  await act(async () => confirm!.click());
  await flush();
};

const buttons = (host: HTMLElement, label: string) =>
  [...host.querySelectorAll('button')].filter((button) => button.textContent?.trim() === label);

describe('TeamAccessPage payment approvers (HAB-629)', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (
      globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    vi.clearAllMocks();
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  const render = async () => {
    await act(async () => {
      root.render(
        createElement(TeamAccessPage, {
          condominiumId: 'c1',
          condominiumName: 'Condominio',
          session,
        }),
      );
    });
    await flush();
  };

  it('lets the principal authorize active administrators, itself included only explicitly', async () => {
    loadTeamAccess.mockResolvedValue({
      members: [
        member('owner-id', 'condominium_admin'),
        member('ana', 'condominium_admin'),
        member('beto', 'accountant'),
        member('carla', 'condominium_admin', false, 'suspended'),
      ],
      invitations: [],
      paymentApprovalPolicy: policy(),
    });
    setPaymentApprovalDesignation.mockResolvedValue({ changed: true });

    await render();

    expect(host.textContent).toContain('Aprobación por administradores autorizados');
    expect(host.textContent).toContain('Aún no hay administradores autorizados');
    // Active condominium administrators only: the principal itself (it gets no automatic approval
    // right, so it must authorize itself explicitly) and Ana; never an accountant or a suspended
    // administrator.
    const authorize = buttons(host, 'Autorizar aprobación de pagos');
    expect(authorize.map((button) => button.closest('article')?.textContent)).toEqual([
      expect.stringContaining('Persona owner-id'),
      expect.stringContaining('Persona ana'),
    ]);

    await act(async () => authorize[1]?.click());
    await flush();
    expect(setPaymentApprovalDesignation).not.toHaveBeenCalled();
    await confirmDialog('Autorizar');

    expect(setPaymentApprovalDesignation).toHaveBeenCalledWith({
      condominiumId: 'c1',
      userId: 'ana',
      designated: true,
    });
    expect(loadTeamAccess).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain(
      'Persona ana ahora puede aprobar pagos registrados por otros administradores.',
    );
  });

  it('shows a designated administrator and lets the principal revoke the authorization', async () => {
    loadTeamAccess.mockResolvedValue({
      members: [member('owner-id', 'condominium_admin'), member('ana', 'condominium_admin', true)],
      invitations: [],
      paymentApprovalPolicy: policy({ designated_count: 1 }),
    });
    setPaymentApprovalDesignation.mockResolvedValue({ changed: true });

    await render();

    expect(host.textContent).toContain('Aprueba pagos de administradores');
    expect(host.textContent).not.toContain('Aún no hay administradores autorizados');
    const revoke = buttons(host, 'Retirar autorización de pagos');
    expect(revoke).toHaveLength(1);

    await act(async () => revoke[0]?.click());
    await flush();
    expect(setPaymentApprovalDesignation).not.toHaveBeenCalled();
    await confirmDialog('Retirar autorización');

    expect(setPaymentApprovalDesignation).toHaveBeenCalledWith({
      condominiumId: 'c1',
      userId: 'ana',
      designated: false,
    });
  });

  it('never offers the authorization to an administrator who is not the principal', async () => {
    loadTeamAccess.mockResolvedValue({
      members: [member('owner-id', 'condominium_admin'), member('ana', 'condominium_admin', true)],
      invitations: [],
      paymentApprovalPolicy: policy({ can_designate: false, designated_count: 1 }),
    });

    await render();

    expect(host.textContent).toContain('Aprueba pagos de administradores');
    expect(buttons(host, 'Autorizar aprobación de pagos')).toHaveLength(0);
    expect(buttons(host, 'Retirar autorización de pagos')).toHaveLength(0);
  });

  it('surfaces a designation error instead of failing silently', async () => {
    loadTeamAccess.mockResolvedValue({
      members: [member('owner-id', 'condominium_admin'), member('ana', 'condominium_admin')],
      invitations: [],
      paymentApprovalPolicy: policy(),
    });
    setPaymentApprovalDesignation.mockRejectedValue(
      new Error(
        'Solo el propietario de la organización puede autorizar administradores para aprobar pagos.',
      ),
    );

    await render();
    await act(async () => buttons(host, 'Autorizar aprobación de pagos')[0]?.click());
    await flush();
    expect(setPaymentApprovalDesignation).not.toHaveBeenCalled();
    await confirmDialog('Autorizar');
    await flush();

    expect(host.textContent).toContain(
      'Solo el propietario de la organización puede autorizar administradores para aprobar pagos.',
    );
  });

  it('keeps the team screen usable when the policy could not be read', async () => {
    loadTeamAccess.mockResolvedValue({
      members: [member('owner-id', 'condominium_admin'), member('ana', 'condominium_admin')],
      invitations: [],
      paymentApprovalPolicy: null,
    });

    await render();

    expect(host.textContent).toContain('Persona ana');
    expect(host.textContent).not.toContain('Aprobación por');
    expect(buttons(host, 'Autorizar aprobación de pagos')).toHaveLength(0);
  });
});
