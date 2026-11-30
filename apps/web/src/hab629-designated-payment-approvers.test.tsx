import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { paymentFailureMessages } from './features/payments/api';
import { allowedRoutes, canAccessRoute, ownsCondominiumOrganization } from './lib/roles';
import { APP_ROUTES } from './navigation';
import { approvalBlockCopy, type Payment } from './features/payments/types';
import { paymentApprovalPolicyCopy } from './lib/teamAccess';
import { ReviewPayment } from './pages/PaymentsDrawersCore';

// HAB-629 founder decision: with several administrators and no payment reviewer, a payment that
// an administrator registered must be approved by another administrator authorized by the
// organization owner. The review screen must say so instead of pointing to a "reviewer".

const payment: Payment = {
  id: 'payment-1',
  status: 'under_review',
  original_amount: '25.00',
  original_currency_code: 'USD',
  payment_date: '2026-11-30',
  payer_name: 'Pago de prueba',
  unit_id: 'unit-1',
  payment_method_id: 'method-1',
  submitted_by_user_id: 'admin-1',
};

const renderReview = (overrides: Partial<Payment>) =>
  renderToStaticMarkup(
    <ReviewPayment
      condominiumId="condominium-1"
      onChanged={async () => undefined}
      payment={{ ...payment, ...overrides }}
      receivables={[]}
      session={{ access_token: 'token', user: { id: 'admin-1' } } as never}
    />,
  );

describe('HAB-629 designated payment approvers', () => {
  it('explains that an authorized administrator must approve, without approval controls', () => {
    const html = renderReview({
      can_approve: false,
      approval_requirement: 'designated payment approver required',
    });

    expect(html).toContain('Requiere aprobación de un administrador autorizado');
    expect(html).toContain(
      'Este pago debe aprobarlo otro administrador autorizado por el propietario de la organización.',
    );
    expect(html).toContain(
      'Próximo paso: otro administrador autorizado por el propietario de la organización',
    );
    expect(html).not.toContain('Requiere aprobación de otro revisor');
    expect(html).not.toContain('payments-review__allocation');
  });

  it('keeps the independent-reviewer copy for the HAB-455 rule and for an unknown reason', () => {
    for (const requirement of ['independent payment approval required', undefined]) {
      const html = renderReview(
        requirement
          ? { can_approve: false, approval_requirement: requirement }
          : { can_approve: false },
      );
      expect(html).toContain('Requiere aprobación de otro revisor');
      expect(html).toContain('Este pago debe aprobarlo otro revisor.');
      expect(html).not.toContain('administrador autorizado');
    }
  });

  it('shows approval controls whenever the API says the viewer may approve', () => {
    const html = renderReview({ can_approve: true });
    expect(html).toContain('payments-review__allocation');
    expect(html).not.toContain('Requiere aprobación');
  });

  it('maps each requirement to its own capture-drawer next step', () => {
    expect(approvalBlockCopy('designated payment approver required').captureNextStep).toBe(
      'Próximo paso: otro administrador autorizado debe validar y aprobar el pago.',
    );
    expect(approvalBlockCopy('independent payment approval required').captureNextStep).toBe(
      'Próximo paso: otro revisor debe validar y aprobar el pago.',
    );
  });

  it('translates the forwarded approval failure', () => {
    expect(paymentFailureMessages['designated payment approver required']).toBe(
      'Requiere aprobación de otro administrador autorizado por el propietario de la organización.',
    );
  });

  it('describes each payment-approval rule on the Team screen', () => {
    const base = {
      administrator_count: 1,
      reviewer_count: 0,
      designated_count: 0,
      can_designate: true,
    };
    expect(paymentApprovalPolicyCopy({ ...base, mode: 'sole_administrator' }).title).toBe(
      'Aprobación por administrador único',
    );
    expect(
      paymentApprovalPolicyCopy({ ...base, mode: 'independent_reviewer', reviewer_count: 1 }).title,
    ).toBe('Aprobación por revisor de pagos');

    const designated = paymentApprovalPolicyCopy({
      ...base,
      mode: 'designated_administrators',
      administrator_count: 3,
    });
    expect(designated.title).toBe('Aprobación por administradores autorizados');
    expect(designated.warning).toContain(
      'nadie puede aprobar los pagos que registren los administradores',
    );
    expect(designated.description).toContain('Ser propietario no da permiso de aprobación');
    expect(designated.description).not.toContain('o el propio propietario');
    expect(
      paymentApprovalPolicyCopy({
        ...base,
        mode: 'designated_administrators',
        administrator_count: 3,
        designated_count: 1,
      }).warning,
    ).toBe('');
  });

  it('opens only Team to the organization owner of a condominium where it holds no role', () => {
    const team = APP_ROUTES.find((route) => route.key === 'team')!;
    const payments = APP_ROUTES.find((route) => route.key === 'payments')!;
    expect(allowedRoutes(APP_ROUTES, [], true).map((route) => route.key)).toEqual(['team']);
    expect(canAccessRoute(payments, [], true)).toBe(false);
    expect(canAccessRoute(team, [], false)).toBe(false);
    expect(canAccessRoute(team, ['accountant'], false)).toBe(false);
    expect(canAccessRoute(team, ['accountant'], true)).toBe(true);
  });

  it('recognizes the owner only for condominiums of its own organization', () => {
    const memberships = [
      { organization_id: 'org-1', role: 'organization_owner' },
      { organization_id: 'org-2', role: 'organization_member' },
    ];
    expect(ownsCondominiumOrganization(memberships, 'org-1')).toBe(true);
    expect(ownsCondominiumOrganization(memberships, 'org-2')).toBe(false);
    expect(ownsCondominiumOrganization(memberships, 'org-3')).toBe(false);
    expect(ownsCondominiumOrganization(memberships, undefined)).toBe(false);
  });
});
