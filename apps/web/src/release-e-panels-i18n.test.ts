import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { uiChrome } from './components/ui-language';
import { ApiRequestError } from './lib/api';
import {
  commercialBenefitLabel,
  commercialDateRow,
  commercialStatusLabel,
  commercialStatusNote,
  type CommercialSummary,
} from './lib/commercial';
import { promotionErrorMessage } from './lib/promotionIntent';
import {
  TeamAccessError,
  administrativeRoleLabel,
  paymentApprovalPolicyCopy,
  teamErrorCode,
  teamErrorMessage,
} from './lib/teamAccess';
import { describeJob, friendlyExportError, jobProgress } from './features/settings/DataExportPanel';
import { DATASET_LABELS_EN } from './features/settings/export-dataset-labels';
import { GUIDES_EN } from './features/settings/guides-en';
import { MODULE_HELP } from './features/help/module-help';
import { APP_ROUTES } from './navigation';
import { PANEL_MESSAGES, panelRequestError } from './features/settings/panels-i18n';
import { SETTINGS_MESSAGES } from './features/settings/i18n';
import { invitationDeliveryFailureMessage } from './pages/TeamAccessPage';

const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), 'utf8');

/** Characters that only Spanish copy would bring into an English string. */
const SPANISH_MARKS = /[áéíóúñÁÉÍÓÚÑ¿¡]/;
/** English strings that legitimately carry a Spanish word (a file name or a sample code). */
const SPANISH_ALLOWED = new Set(['export.zipNote', 'billing.promo.placeholder']);

describe('Release E — panel dictionaries', () => {
  it('has a non-empty English text for every Spanish key, with the same placeholders', () => {
    const es = PANEL_MESSAGES.es;
    const en = PANEL_MESSAGES.en;
    expect(Object.keys(en).sort()).toEqual(Object.keys(es).sort());
    for (const [key, spanish] of Object.entries(es)) {
      const english = en[key as keyof typeof en];
      if (spanish !== '') expect(english.trim(), key).not.toBe('');
      const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
      expect(placeholders(english), key).toEqual(placeholders(spanish));
    }
  });

  it('carries no Spanish text in the English dictionaries', () => {
    const leaks = [
      ...Object.entries(PANEL_MESSAGES.en).filter(
        ([key, text]) => !SPANISH_ALLOWED.has(key) && SPANISH_MARKS.test(text),
      ),
      ...Object.entries(SETTINGS_MESSAGES.en).filter(
        // "Español" names the language itself; "Pago Móvil" is the Venezuelan method's own name.
        ([key, text]) =>
          !['language.es', 'collection.type.pago_movil'].includes(key) && SPANISH_MARKS.test(text),
      ),
    ];
    expect(leaks).toEqual([]);
  });

  it('has removed the “still in Spanish” notice from the module', () => {
    expect(Object.keys(SETTINGS_MESSAGES.es)).not.toContain('common.spanishOnly');
    expect(read('./pages/SettingsPage.tsx')).not.toMatch(/spanishOnly|SPANISH_ONLY/);
    expect(read('./pages/SettingsPage.tsx')).toContain('<UiLanguageContext.Provider');
  });

  it('names every export dataset of the catalog in English', () => {
    const migration = read(
      '../../../supabase/migrations/20261213120000_bdr_data_export_backup_recovery.sql',
    );
    const catalog = [
      ...migration.matchAll(
        /\(\s*'([a-z_]+)',\s*'[a-z_]+',\s*\d+,[\s\S]*?'((?:[^']|'')+)',\s*'((?:[^']|'')+)',\s*'(?:[^']|'')+'\)/g,
      ),
    ].map((match) => [match[1], match[3]]);
    expect(catalog.length).toBeGreaterThan(50);
    expect(Object.entries(DATASET_LABELS_EN).sort()).toEqual(catalog.sort());
  });
});

describe('Release E — shared dialogs and drawers', () => {
  it('keep their Spanish wording by default and offer English', () => {
    expect(uiChrome('es', 'close')).toBe('Cerrar');
    expect(uiChrome('es', 'confirmationRequired')).toBe('Confirmación requerida');
    expect(uiChrome('en', 'close')).toBe('Close');
    expect(uiChrome('en', 'irreversible')).toBe('This action cannot be undone.');
    expect(read('./components/Dialog.tsx')).not.toMatch(/'Cancelar'|"Cerrar"|'Procesando…'/);
    expect(read('./components/Drawer.tsx')).not.toMatch(/"Cerrar panel"|"Cerrar"/);
  });
});

describe('Release E — team copy in both languages', () => {
  it('words the payment-approval policy and roles in English without changing the rule', () => {
    const policy = {
      mode: 'designated_administrators' as const,
      administrator_count: 2,
      reviewer_count: 0,
      designated_count: 0,
      can_designate: true,
    };
    expect(paymentApprovalPolicyCopy(policy).title).toBe(
      'Aprobación por administradores autorizados',
    );
    const english = paymentApprovalPolicyCopy(policy, 'en');
    expect(english.title).toBe('Approval by authorized administrators');
    expect(english.warning).toContain('No administrator is authorized yet');
    expect(paymentApprovalPolicyCopy({ ...policy, designated_count: 1 }, 'en').warning).toBe('');
    expect(administrativeRoleLabel('payment_reviewer')).toBe('Revisor de pagos');
    expect(administrativeRoleLabel('payment_reviewer', 'en')).toBe('Payment reviewer');
  });

  it('keeps refusal codes so a screen can explain them in either language', () => {
    expect(teamErrorCode({ message: 'last condominium administrator required' })).toBe(
      'last_administrator',
    );
    expect(teamErrorCode({ message: 'condominium administrator required' })).toBe(
      'not_administrator',
    );
    const error = new TeamAccessError('last_administrator');
    expect(error.message).toBe(teamErrorMessage('last_administrator', 'es'));
    expect(panelRequestError('en', error, 'fallback')).toContain(
      'must keep at least one active administrator',
    );
    expect(panelRequestError('es', error, 'fallback')).toContain('Debe permanecer');
  });

  it('explains a failed invitation email in English and keeps the Spanish text unchanged', () => {
    const delivery = {
      status: 'failed' as const,
      recipient: null,
      provider: 'zeptomail',
      mode: 'live',
      errorCode: 'zeptomail_401_invalid',
      providerId: 'req-1',
    };
    expect(invitationDeliveryFailureMessage(delivery)).toBe(
      'ZeptoMail rechazó la autenticación. El token puede ser inválido, estar vencido o pertenecer a otro Agent. Código técnico: zeptomail_401_invalid. Referencia del proveedor: req-1.',
    );
    expect(invitationDeliveryFailureMessage(delivery, 'en')).toBe(
      'ZeptoMail rejected the authentication. The token may be invalid, expired or belong to another Agent. Technical code: zeptomail_401_invalid. Provider reference: req-1.',
    );
  });
});

describe('Release E — request errors in English', () => {
  it('words failures from their status instead of showing the server’s Spanish message', () => {
    const failure = (status: number) => new ApiRequestError(status, 'Mensaje del servidor', '/v1');
    expect(panelRequestError('es', failure(409), 'fallback')).toBe('Mensaje del servidor');
    expect(panelRequestError('en', failure(401), 'fallback')).toContain('session expired');
    expect(panelRequestError('en', failure(403), 'fallback')).toContain('permission');
    expect(panelRequestError('en', failure(503), 'fallback')).toContain('could not complete');
    expect(panelRequestError('en', failure(409), 'Custom fallback')).toBe('Custom fallback');
    expect(panelRequestError('en', new Error('Algo falló'), 'Custom fallback')).toBe(
      'Custom fallback',
    );
  });
});

describe('Release E — subscription copy in both languages', () => {
  const summary = (overrides: Partial<CommercialSummary>): CommercialSummary => ({
    found: true,
    has_term: true,
    condominium_id: 'condo',
    status: 'active',
    billing_period: 'monthly',
    ...overrides,
  });

  it('labels the status, benefit, date and closing note in English', () => {
    expect(commercialStatusLabel('past_due', 'en')).toBe('Payment overdue');
    expect(commercialStatusLabel(undefined, 'en')).toBe('No subscription');
    expect(commercialBenefitLabel(summary({ billing_period: 'annual' }), 'en')).toBe(
      'Annual billing',
    );
    const row = commercialDateRow(summary({ next_billing_date: '2027-01-01' }), new Date(), 'en');
    expect(row).toEqual({ key: 'renewal', label: 'Next renewal', value: '2027-01-01' });
    expect(commercialStatusNote(summary({}), new Date(), 'en')).toContain(
      'Your subscription is active.',
    );
    expect(commercialStatusNote(summary({ status: 'suspended' }), new Date(), 'en')).toContain(
      'Help and support',
    );
  });

  it('keeps the trial note true to the granted trial in English', () => {
    const now = new Date('2026-12-10T12:00:00Z');
    const fresh = summary({
      status: 'trialing',
      trial_starts_at: '2026-12-01',
      trial_ends_at: '2026-12-31',
    });
    expect(commercialStatusNote(fresh, now, 'en')).toContain('30-day trial');
    const ended = { ...fresh, trial_ends_at: '2026-12-05' };
    expect(commercialDateRow(ended, now, 'en').label).toBe('Trial ended');
    expect(commercialStatusNote(ended, now, 'en')).not.toContain('Nothing is charged today');
  });

  it('explains promotion refusals in English and leaves other messages untouched', () => {
    expect(promotionErrorMessage('promotion code is not active', 'en')).toBe(
      'The promotional code is not currently valid.',
    );
    expect(promotionErrorMessage('promotion code is not active')).toBe(
      'El código promocional no está vigente.',
    );
    expect(promotionErrorMessage('something else', 'en')).toBe('something else');
  });
});

describe('Release E — export copy in both languages', () => {
  const job = {
    id: 'job',
    origin: 'manual' as const,
    scope: 'custom' as const,
    modules: ['pagos', 'tesoreria'],
    formats: ['xlsx', 'csv'],
    include_files: true,
    language: 'es' as const,
    period_from: '2026-01-01',
    period_to: '2026-06-30',
    status: 'succeeded' as const,
    attempts: 1,
    file_name: null,
    byte_size: null,
    sha256: null,
    summary: {},
    error_code: null,
    created_at: '2026-12-12T10:00:00Z',
    finished_at: null,
    expires_at: null,
    requested_by_name: null,
    downloadable: false,
  };

  it('describes an export, its progress and its refusals in English', () => {
    expect(describeJob(job)).toBe(
      'Pagos, recibos y comprobantes, Tesorería y conciliaciones · Excel + CSV + archivos · del 2026-01-01 al 2026-06-30',
    );
    expect(describeJob(job, 'en')).toBe(
      'Payments, receipts and proofs, Treasury and reconciliations · Excel + CSV + files · from 2026-01-01 to 2026-06-30 · in Spanish',
    );
    const created = '2026-12-12T10:00:00Z';
    const at = (minutes: number) => new Date(created).getTime() + minutes * 60_000;
    expect(jobProgress({ status: 'running', attempts: 2, created_at: created }, at(1), 'en')).toBe(
      'Preparing the file · attempt 2 of 3. This page updates by itself.',
    );
    expect(
      jobProgress({ status: 'queued', attempts: 0, created_at: created }, at(12), 'en'),
    ).toContain('queued for 12 minutes');
    expect(friendlyExportError({ hint: 'export_daily_limit' }, 'en')).toContain(
      'limit of 5 exports',
    );
    expect(friendlyExportError({ code: '42501' }, 'en')).toBe(
      'Only the condominium’s administration can export its data.',
    );
  });
});

describe('Release E — module guides in English', () => {
  it('covers every module guide with the same steps and troubleshooting as the Spanish help', () => {
    const keys = APP_ROUTES.map((route) => route.key).filter(
      (key) => key !== 'board-groups-preview',
    );
    expect(Object.keys(GUIDES_EN).sort()).toEqual([...keys].sort());
    for (const [key, guide] of Object.entries(GUIDES_EN)) {
      const help = MODULE_HELP[key as keyof typeof MODULE_HELP];
      expect(guide.steps.length, key).toBe(help.steps.length);
      expect(guide.troubleshooting.length, key).toBe(help.troubleshooting?.length ?? 0);
      // Outside the on-screen names quoted “like this”, the guide is written in English.
      const prose = [guide.label, guide.purpose, ...guide.steps, ...guide.troubleshooting]
        .join(' ')
        .replace(/“[^”]*”/g, '');
      expect(prose, key).not.toMatch(SPANISH_MARKS);
    }
  });

  it('no longer tells English readers that the guides are in Spanish', () => {
    expect(Object.keys(SETTINGS_MESSAGES.en)).not.toContain('support.guides.spanish');
  });
});
