import { describe, expect, it } from 'vitest';
import { stripeOnboardingSettingsPath } from './payment-provider-routes';

/*
 * Release E — Stripe sends the administrator back to a URL fixed when the link was created. It
 * must open the card provider panel in the Web App before Release E (`tab=facturacion`) and in
 * Release E (where `facturacion` + `providerReturn`/`providerRefresh` routes to Métodos de cobro),
 * so a Web App rolled back on its own keeps working. Synthetic ids only.
 */
const CONDO = '22222222-2222-4222-8222-222222222222';

describe('Stripe onboarding return URL', () => {
  it.each([
    ['return', 'providerReturn'],
    ['refresh', 'providerRefresh'],
  ] as const)('%s stays on the tab every Web App version understands', (kind, flag) => {
    const url = new URL(stripeOnboardingSettingsPath(kind, CONDO), 'https://app.example.test');
    expect(url.pathname).toBe('/app/settings');
    expect(url.searchParams.get('tab')).toBe('facturacion');
    expect(url.searchParams.get(flag)).toBe('1');
    expect(url.searchParams.get('condominium')).toBe(CONDO);
    expect(url.searchParams.get('tab')).not.toBe('cobros');
  });
});
