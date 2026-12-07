// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReturnContextBar } from './components/ReturnContextBar';
import { PersonUnitRelationshipCard } from './features/people/PeopleWorkspaceComponents';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function mount() {
  const element = document.createElement('div');
  document.body.append(element);
  return { element, root: createRoot(element) };
}

function button(element: HTMLElement, label: string) {
  return [...element.querySelectorAll('button')].find((item) => item.textContent?.trim() === label);
}

afterEach(() => {
  document.body.innerHTML = '';
});

const relationship = {
  unitId: '33333333-3333-4333-8333-333333333331',
  unitLabel: 'Torre A · 101',
  active: true,
  activeSince: '2026-01-01T00:00:00Z',
  currentOwnership: null,
  currentOccupancy: null,
  currentCommunication: null,
  accessRoles: [],
  latestInvitationStatus: null,
} as never;

describe('Epic #515 cross-module navigation', () => {
  it('returns to the origin module from the return bar', () => {
    const onReturn = vi.fn();
    const { element, root } = mount();
    act(() => root.render(<ReturnContextBar label="Dashboard" onReturn={onReturn} />));
    const back = button(element, 'Volver a Dashboard');
    expect(back).toBeTruthy();
    expect(element.querySelector('nav')?.getAttribute('aria-label')).toBe(
      'Volver al contexto anterior',
    );
    act(() => back!.click());
    expect(onReturn).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
  });

  it("opens a person's unit receivables and payments from the relationship card", () => {
    const onViewReceivables = vi.fn();
    const onViewPayments = vi.fn();
    const { element, root } = mount();
    act(() =>
      root.render(
        <PersonUnitRelationshipCard
          onManage={() => undefined}
          onViewPayments={onViewPayments}
          onViewReceivables={onViewReceivables}
          relationship={relationship}
        />,
      ),
    );
    act(() => button(element, 'Cuentas por cobrar')!.click());
    act(() => button(element, 'Pagos')!.click());
    expect(onViewReceivables).toHaveBeenCalledTimes(1);
    expect(onViewPayments).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
  });

  it('hides the shortcuts when the role cannot open those modules', () => {
    const { element, root } = mount();
    act(() =>
      root.render(
        <PersonUnitRelationshipCard onManage={() => undefined} relationship={relationship} />,
      ),
    );
    expect(button(element, 'Cuentas por cobrar')).toBeUndefined();
    expect(button(element, 'Pagos')).toBeUndefined();
    act(() => root.unmount());
  });
});
