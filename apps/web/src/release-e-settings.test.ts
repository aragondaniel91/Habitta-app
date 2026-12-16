/*
 * Release E — Configuración: unit coverage for the pure rules behind the reorganised sections
 * (personal account, security, subscription versus collection methods, support) and the bilingual
 * dictionary. DOM journeys live in release-e-settings.dom.test.tsx.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  isValidEmail,
  languageFromMetadata,
  normalizeName,
  profileDraftChanged,
  validateProfileDraft,
} from './lib/account';
import {
  commercialBenefitLabel,
  commercialDateRow,
  commercialPriceRows,
  commercialStatusNote,
  trialHasEnded,
  type CommercialSummary,
} from './lib/commercial';
import { SETTINGS_MESSAGES, hasMessage, translate } from './features/settings/i18n';
import {
  collectionFamily,
  groupPaymentMethods,
} from './features/settings/PaymentCollectionSection';
import { SUPPORT_CATEGORIES, supportDraftErrors } from './features/settings/HelpSupportSection';
import { passwordFormErrors } from './features/settings/SecuritySection';
import { SETTINGS_SECTIONS, SETTINGS_GROUPS } from './lib/settings-access';
import type { PaymentMethod } from './features/payments/types';

const draft = (overrides: Partial<{ fullName: string; phone: string; language: 'es' | 'en' }>) => ({
  fullName: 'Ana Pérez',
  phone: '',
  language: 'es' as const,
  ...overrides,
});

describe('Mi cuenta — profile validation', () => {
  it('collapses whitespace in names and requires 2–120 characters', () => {
    expect(normalizeName('  Ana   María  Pérez ')).toBe('Ana María Pérez');
    expect(validateProfileDraft(draft({}))).toEqual({});
    expect(validateProfileDraft(draft({ fullName: '   ' })).fullName).toBe('required');
    expect(validateProfileDraft(draft({ fullName: 'A' })).fullName).toBe('invalid');
    expect(validateProfileDraft(draft({ fullName: 'x'.repeat(121) })).fullName).toBe('invalid');
  });

  it('accepts an empty phone or a plausible one, and rejects letters or fragments', () => {
    expect(validateProfileDraft(draft({ phone: '+58 (212) 555-0100' })).phone).toBeUndefined();
    expect(validateProfileDraft(draft({ phone: '' })).phone).toBeUndefined();
    expect(validateProfileDraft(draft({ phone: 'llámame' })).phone).toBe('invalid');
    expect(validateProfileDraft(draft({ phone: '12' })).phone).toBe('invalid');
    expect(validateProfileDraft(draft({ phone: '+58 212-' })).phone).toBe('invalid');
  });

  it('treats only real edits as pending changes', () => {
    const saved = draft({ phone: '+58 212 5550100' });
    expect(profileDraftChanged(saved, { ...saved, fullName: ' Ana  Pérez ' })).toBe(false);
    expect(profileDraftChanged(saved, { ...saved, phone: '+58 212 5550101' })).toBe(true);
    expect(profileDraftChanged(saved, { ...saved, language: 'en' })).toBe(true);
  });

  it('reads the language only from the person’s own metadata and defaults to Spanish', () => {
    expect(languageFromMetadata({ preferred_language: 'en' })).toBe('en');
    expect(languageFromMetadata({ preferred_language: 'fr' })).toBe('es');
    expect(languageFromMetadata(null)).toBe('es');
    expect(languageFromMetadata(undefined)).toBe('es');
  });

  it('validates the new email address before asking for a change', () => {
    expect(isValidEmail('ana@example.test')).toBe(true);
    expect(isValidEmail('ana@')).toBe(false);
    expect(isValidEmail('ana example.test')).toBe(false);
  });
});

describe('Seguridad — password change form', () => {
  it('requires the current password, the policy, a different password and a matching confirmation', () => {
    expect(passwordFormErrors('', 'Nueva-Clave-2026', 'Nueva-Clave-2026').current).toBe(
      'security.error.current',
    );
    expect(passwordFormErrors('Vieja-Clave-2025', 'corta', 'corta').next).toBe(
      'security.error.requirements',
    );
    expect(
      passwordFormErrors('Nueva-Clave-2026', 'Nueva-Clave-2026', 'Nueva-Clave-2026').next,
    ).toBe('security.error.same');
    expect(
      passwordFormErrors('Vieja-Clave-2025', 'Nueva-Clave-2026', 'Nueva-Clave-2027').confirm,
    ).toBe('security.error.mismatch');
    expect(passwordFormErrors('Vieja-Clave-2025', 'Nueva-Clave-2026', 'Nueva-Clave-2026')).toEqual(
      {},
    );
  });

  it('does not offer a multi-factor control that the server would not enforce', () => {
    const security = readFileSync('src/features/settings/SecuritySection.tsx', 'utf8');
    expect(security).not.toContain('mfa.enroll');
    expect(security).not.toContain('mfa.challenge');
    const copy = JSON.stringify(SETTINGS_MESSAGES);
    expect(copy).not.toMatch(/Activar (MFA|doble factor|verificación en dos pasos)/i);
  });
});

const summary = (overrides: Partial<CommercialSummary>): CommercialSummary => ({
  found: true,
  condominium_id: 'c1',
  status: 'active',
  billing_period: 'monthly',
  currency: 'USD',
  contracted_period_amount: 49,
  current_effective_period_amount: 49,
  next_period_amount: 49,
  next_billing_date: '2027-01-15',
  ...overrides,
});

describe('Plan y facturación — one price, coherent messages', () => {
  it('shows a single price when current, next and contracted are the same amount', () => {
    expect(commercialPriceRows(summary({}))).toEqual([{ key: 'current', amount: 49 }]);
  });

  it('during a trial shows the trial price and the price after it, once each', () => {
    const rows = commercialPriceRows(
      summary({
        status: 'trialing',
        current_effective_period_amount: 0,
        next_period_amount: 49,
        contracted_period_amount: 49,
      }),
    );
    expect(rows).toEqual([
      { key: 'current', amount: 0 },
      { key: 'next', amount: 49 },
    ]);
  });

  it('keeps the contracted price visible when a promotion makes every amount differ', () => {
    const rows = commercialPriceRows(
      summary({
        current_effective_period_amount: 0,
        next_period_amount: 39,
        contracted_period_amount: 49,
      }),
    );
    expect(rows.map((row) => row.key)).toEqual(['current', 'next', 'contracted']);
  });

  it('does not repeat the price or the status in the plan subtitle', () => {
    expect(commercialBenefitLabel(summary({}))).toBe('Facturación mensual');
    expect(commercialBenefitLabel(summary({ billing_period: 'annual' }))).toBe('Facturación anual');
  });

  it('never shows trial wording on an active subscription', () => {
    const note = commercialStatusNote(summary({ status: 'active' }));
    expect(note).toContain('activa');
    expect(note).not.toMatch(/prueba/i);
    expect(commercialDateRow(summary({ status: 'active' })).label).toBe('Próxima renovación');
  });

  it('uses the granted trial length and stops promising "today" once the trial ended', () => {
    const now = new Date('2026-12-16T12:00:00Z');
    const running = summary({
      status: 'trialing',
      trial_starts_at: '2026-12-01',
      trial_ends_at: '2026-12-15',
    });
    expect(trialHasEnded(running, now)).toBe(true);
    expect(commercialDateRow(running, now).label).toBe('La prueba terminó');
    expect(commercialStatusNote(running, now)).toContain('terminó');
    expect(commercialStatusNote(running, now)).not.toContain('No se cobra hoy');

    const fresh = { ...running, trial_ends_at: '2026-12-31' };
    expect(trialHasEnded(fresh, now)).toBe(false);
    expect(commercialDateRow(fresh, now).label).toBe('Fin de la prueba');
    expect(commercialStatusNote(fresh, now)).toContain('30 días');
  });

  it('points past-due, suspended and cancelled subscriptions to Habitta support', () => {
    for (const status of ['past_due', 'suspended', 'cancelled'] as const) {
      expect(commercialStatusNote(summary({ status })), status).toContain('Ayuda y soporte');
    }
  });
});

const method = (overrides: Partial<PaymentMethod>) =>
  ({
    id: overrides.id ?? overrides.display_name ?? 'm',
    method_type: 'bank_transfer',
    display_name: 'Cuenta',
    is_active: true,
    ...overrides,
  }) as PaymentMethod;

describe('Métodos de cobro — real methods grouped, separate from the subscription', () => {
  it('classifies transfers, manual methods and electronic processors', () => {
    for (const type of ['bank_transfer', 'pago_movil', 'zelle', 'international_transfer']) {
      expect(collectionFamily(type), type).toBe('transfer');
    }
    for (const type of ['cash', 'paypal_manual', 'other']) {
      expect(collectionFamily(type), type).toBe('manual');
    }
    expect(collectionFamily('card_processor')).toBe('electronic');
    // An unknown type is never presented as an electronic provider.
    expect(collectionFamily('something_new')).toBe('manual');
  });

  it('lists active methods first, then by name, inside each family', () => {
    const groups = groupPaymentMethods([
      method({ display_name: 'Zeta', method_type: 'zelle' }),
      method({ display_name: 'Banco inactivo', is_active: false }),
      method({ display_name: 'Banco', method_type: 'bank_transfer' }),
      method({ display_name: 'Efectivo', method_type: 'cash' }),
    ]);
    expect(groups.transfer.map((item) => item.display_name)).toEqual([
      'Banco',
      'Zeta',
      'Banco inactivo',
    ]);
    expect(groups.manual.map((item) => item.display_name)).toEqual(['Efectivo']);
    expect(groups.electronic).toEqual([]);
  });

  it('does not ask for provider credentials nor offer to activate a provider', () => {
    const source = readFileSync('src/features/settings/PaymentCollectionSection.tsx', 'utf8');
    expect(source).not.toMatch(/type="password"/);
    expect(source).not.toMatch(/secret|api[_ ]?key|access[_ ]?token/i);
    expect(source).not.toContain("method: 'PUT'");
    // Only the existing disable action of a registered preparation is offered.
    expect(source.match(/method: 'POST'/g)?.length ?? 0).toBeLessThanOrEqual(1);
  });

  it('keeps Plan y facturación free of residents’ payment methods', () => {
    const billing = readFileSync('src/features/settings/CondominiumBillingPanel.tsx', 'utf8');
    expect(billing).not.toContain('/payment-methods');
    expect(billing).not.toContain('PaymentProvidersPanel');
  });
});

describe('Ayuda y soporte — new request validation', () => {
  it('offers only the categories the support RPC accepts', () => {
    expect([...SUPPORT_CATEGORIES].sort()).toEqual(
      ['account', 'billing', 'feature_request', 'onboarding', 'other', 'technical'].sort(),
    );
  });

  it('requires a subject of 3–160 and a description of 3–5000 characters', () => {
    expect(supportDraftErrors('Hola', 'Necesito ayuda con la exportación')).toEqual({});
    expect(supportDraftErrors('  ', 'Detalle').subject).toBe('support.error.subject');
    expect(supportDraftErrors('x'.repeat(161), 'Detalle').subject).toBe('support.error.subject');
    expect(supportDraftErrors('Asunto', 'no').description).toBe('support.error.body');
    expect(supportDraftErrors('Asunto', 'x'.repeat(5001)).description).toBe('support.error.body');
  });
});

describe('Bilingual dictionary', () => {
  it('has the same keys in Spanish and English, none of them empty', () => {
    const es = Object.keys(SETTINGS_MESSAGES.es).sort();
    const en = Object.keys(SETTINGS_MESSAGES.en).sort();
    expect(en).toEqual(es);
    for (const language of ['es', 'en'] as const) {
      for (const [key, value] of Object.entries(SETTINGS_MESSAGES[language])) {
        expect(value.trim(), `${language}:${key}`).not.toBe('');
      }
    }
  });

  it('keeps the same placeholders in both languages', () => {
    const placeholders = (value: string) =>
      [...value.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const key of Object.keys(SETTINGS_MESSAGES.es) as (keyof typeof SETTINGS_MESSAGES.es)[]) {
      expect(placeholders(SETTINGS_MESSAGES.en[key]), key).toEqual(
        placeholders(SETTINGS_MESSAGES.es[key]),
      );
    }
  });

  it('names every section and group in both languages', () => {
    for (const section of SETTINGS_SECTIONS) {
      expect(hasMessage(`section.${section}`), section).toBe(true);
      expect(translate('en', `section.${section}`)).not.toBe(translate('es', `section.${section}`));
    }
    for (const group of SETTINGS_GROUPS) {
      expect(hasMessage(`group.${group.id}`), group.id).toBe(true);
    }
  });

  it('interpolates values and falls back to the key instead of failing', () => {
    expect(translate('es', 'page.description.staff', { condominium: 'Demo' })).toContain('Demo');
    expect(translate('en', 'missing.key' as never)).toBe('missing.key');
  });
});
