import { useEffect, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { Badge, Button, Field, Surface } from '../../components/ui';
import { FeesIcon } from '../../components/icons';
import {
  commercialBenefitLabel,
  commercialDateRow,
  commercialPriceRows,
  commercialStatusLabel,
  commercialStatusNote,
  loadCommercialCheckoutPreview,
  recordCommercialConsent,
} from '../../lib/commercial';
import { grantedTrialDays } from '../../lib/trialLength';
import type { CommercialCheckoutPreview, CommercialSummary } from '../../lib/commercial';
import {
  browserPromotionStorage,
  clearPromotionIntent,
  isPromotionError,
  promotionErrorMessage,
  readPromotionIntent,
} from '../../lib/promotionIntent';
import type { SettingsLanguage } from '../../lib/account';
import { panelTranslate, usePanelI18n } from './panels-i18n';
import './commercial-checkout.css';

function formatMoney(value: number | undefined, currency = 'USD', locale = 'es-VE') {
  if (value === undefined) return '—';
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
  }).format(value);
}

function formatDate(value: string | null | undefined, locale = 'es-VE') {
  if (!value) return '—';
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00` : value;
  return new Date(normalized).toLocaleDateString(locale, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  });
}

function statusTone(status: CommercialSummary['status']) {
  if (status === 'active') return 'success' as const;
  if (status === 'trialing') return 'info' as const;
  if (status === 'past_due' || status === 'suspended') return 'warning' as const;
  return 'neutral' as const;
}

const rawMessage = (error: unknown) => (error instanceof Error ? error.message : '');

/**
 * What to tell the customer about a refused checkout step. Promotion refusals and changed terms
 * are worded in the screen's language; in Spanish any other message is shown as it arrives, as
 * before, and in English the screen's own fallback replaces it.
 */
function errorMessage(error: unknown, language: SettingsLanguage) {
  const raw = rawMessage(error);
  if (isPromotionError(raw)) return promotionErrorMessage(raw, language);
  if (raw.includes('commercial terms changed')) {
    return panelTranslate(language, 'billing.checkout.termsChanged');
  }
  if (language === 'es' && raw) return raw;
  return panelTranslate(language, 'billing.checkout.error');
}

export function CommercialSummaryCard({
  condominiumId,
  summary,
  setSummary,
}: {
  condominiumId: string;
  // Fetched once by the shared parent (CondominiumBillingPanel) and passed down here, so this card
  // and BillingMethodSetupCard read the same data instead of each firing their own request for
  // it -- see the parent for why, and for the role check that skips the request entirely for
  // roles that could never pass it.
  summary: CommercialSummary | null;
  setSummary: Dispatch<SetStateAction<CommercialSummary | null>>;
}) {
  const [checkout, setCheckout] = useState<CommercialCheckoutPreview | null>(null);
  const [offerCode, setOfferCode] = useState('');
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [consentLoading, setConsentLoading] = useState(false);
  const [consentAccepted, setConsentAccepted] = useState(false);
  const [ownerCheckoutRequired, setOwnerCheckoutRequired] = useState(false);
  const [consentRecordedNow, setConsentRecordedNow] = useState(false);
  const { t, language, locale } = usePanelI18n();
  const money = (value: number | undefined, currency?: string) =>
    formatMoney(value, currency, locale);
  const date = (value: string | null | undefined) => formatDate(value, locale);

  // The parent owns the summary fetch and already resets it on a condominium switch; this local
  // "just confirmed" flag is UI-only and needs the same reset so it can't leak across condos.
  useEffect(() => {
    setConsentRecordedNow(false);
  }, [condominiumId]);

  useEffect(() => {
    if (
      summary?.status !== 'trialing' ||
      summary.commercial_status === 'confirmed' ||
      summary.billing_consent_recorded
    ) {
      setCheckout(null);
      setOwnerCheckoutRequired(false);
      return;
    }

    let cancelled = false;
    setPreviewLoading(true);
    setCheckoutError(null);
    void loadCommercialCheckoutPreview(condominiumId)
      .then((value) => {
        if (cancelled) return;
        setCheckout(value);
        // A code brought from the website is offered pre-filled; the customer still applies it.
        setOfferCode(value.promotion?.code ?? readPromotionIntent(browserPromotionStorage()) ?? '');
        setOwnerCheckoutRequired(false);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        if (rawMessage(error).includes('organization owner scope')) {
          setOwnerCheckoutRequired(true);
          setCheckoutError(null);
        } else {
          setCheckoutError(errorMessage(error, language));
        }
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    condominiumId,
    language,
    summary?.billing_consent_recorded,
    summary?.commercial_status,
    summary?.status,
  ]);

  if (!summary?.found || !summary.has_term) return null;

  const currency = summary.currency ?? 'USD';
  const period = t(
    summary.billing_period === 'annual' ? 'billing.period.year' : 'billing.period.month',
  );
  const trial = summary.status === 'trialing';
  // Release E: each amount is shown once; contracted and next prices appear only when they differ.
  const priceRows = commercialPriceRows(summary);
  const priceLabels = {
    current: t(trial ? 'billing.price.currentTrial' : 'billing.price.current'),
    contracted: t('billing.price.contracted'),
    next: t(trial ? 'billing.price.nextTrial' : 'billing.price.next'),
  } as const;
  const dateRow = commercialDateRow(summary, new Date(), language);
  const trialDays = grantedTrialDays(
    summary.trial_starts_at,
    checkout?.trial_ends_at ?? summary.trial_ends_at,
  );
  const checkoutPeriod = t(
    checkout?.billing_period === 'annual' ? 'billing.period.year' : 'billing.period.month',
  );
  const normalizedInputCode = offerCode.trim().toUpperCase();
  const appliedOfferCode = checkout?.promotion?.code ?? '';
  const previewMatchesInput = normalizedInputCode === appliedOfferCode;

  const refreshCheckout = async (nextOfferCode: string | null) => {
    setPreviewLoading(true);
    setCheckoutError(null);
    setConsentAccepted(false);
    try {
      const value = await loadCommercialCheckoutPreview(condominiumId, nextOfferCode);
      setCheckout(value);
      setOfferCode(value.promotion?.code ?? '');
      setOwnerCheckoutRequired(false);
    } catch (error: unknown) {
      setCheckoutError(errorMessage(error, language));
    } finally {
      setPreviewLoading(false);
    }
  };

  const confirmConsent = async () => {
    if (!checkout || !consentAccepted || !previewMatchesInput) return;
    setConsentLoading(true);
    setCheckoutError(null);
    try {
      const result = await recordCommercialConsent(
        condominiumId,
        checkout.promotion?.code ?? null,
        checkout.terms_fingerprint,
      );
      setCheckout(result);
      setConsentAccepted(false);
      setConsentRecordedNow(true);
      clearPromotionIntent(browserPromotionStorage());
      setSummary((current) =>
        current
          ? {
              ...current,
              commercial_status: 'confirmed',
              billing_consent_recorded: true,
              auto_bill_enabled: false,
            }
          : current,
      );
    } catch (error: unknown) {
      setCheckoutError(errorMessage(error, language));
      if (rawMessage(error).includes('commercial terms changed')) {
        try {
          const refreshed = await loadCommercialCheckoutPreview(
            condominiumId,
            checkout.promotion?.code ?? null,
          );
          setCheckout(refreshed);
          setOfferCode(refreshed.promotion?.code ?? '');
          setConsentAccepted(false);
        } catch {
          // Keep the authoritative consent error visible. The user can retry preview manually.
        }
      }
    } finally {
      setConsentLoading(false);
    }
  };

  return (
    <Surface className="settings-panel settings-commercial-card">
      <div className="settings-section-heading">
        <div>
          <span className="settings-kicker">{t('billing.plan.kicker')}</span>
          <h2>{t('billing.plan.title')}</h2>
        </div>
        <Badge tone={statusTone(summary.status)}>
          {commercialStatusLabel(summary.status, language)}
        </Badge>
      </div>

      <div className="settings-account-profile">
        <span>
          <FeesIcon size={20} />
        </span>
        <div>
          <strong>{summary.plan_name ?? t('billing.plan.defaultName')}</strong>
          <small>{commercialBenefitLabel(summary, language)}</small>
        </div>
      </div>

      <dl className="settings-account-details">
        {priceRows.map((row) => (
          <div key={row.key}>
            <dt>{priceLabels[row.key]}</dt>
            <dd>
              {money(row.amount, currency)}/{period}
            </dd>
          </div>
        ))}
        <div>
          <dt>{dateRow.label}</dt>
          <dd>{date(dateRow.value)}</dd>
        </div>
        {summary.adjustment_ends_at ? (
          <div>
            <dt>{t('billing.benefitUntil')}</dt>
            <dd>{date(summary.adjustment_ends_at)}</dd>
          </div>
        ) : null}
        <div>
          <dt>{t('billing.autoBill')}</dt>
          <dd>{summary.auto_bill_enabled ? t('billing.enabled') : t('billing.disabled')}</dd>
        </div>
      </dl>

      {consentRecordedNow ? (
        <div className="settings-success-alert settings-commercial-success" role="status">
          {t('billing.consentRecorded')}
        </div>
      ) : null}

      {trial && !summary.billing_consent_recorded && summary.commercial_status !== 'confirmed' ? (
        <section className="settings-commercial-checkout" aria-label={t('billing.review.label')}>
          <div className="settings-commercial-checkout__heading">
            <div>
              <span className="settings-kicker">{t('billing.review.kicker')}</span>
              <h3>{t('billing.review.title')}</h3>
              <p>{t('billing.review.intro')}</p>
            </div>
          </div>

          {ownerCheckoutRequired ? (
            <div className="settings-inline-alert">{t('billing.review.ownerRequired')}</div>
          ) : null}

          {!ownerCheckoutRequired ? (
            <>
              <div className="settings-commercial-promo">
                <Field label={t('billing.promo.label')} hint={t('billing.promo.hint')}>
                  <input
                    autoComplete="off"
                    className="input"
                    disabled={previewLoading || consentLoading}
                    maxLength={32}
                    onChange={(event) => {
                      setOfferCode(event.target.value.toUpperCase());
                      setConsentAccepted(false);
                      setCheckoutError(null);
                    }}
                    placeholder={t('billing.promo.placeholder')}
                    value={offerCode}
                  />
                </Field>
                <div className="settings-commercial-promo__actions">
                  <Button
                    disabled={previewLoading || consentLoading || !offerCode.trim()}
                    onClick={() => void refreshCheckout(offerCode)}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    {previewLoading && offerCode.trim()
                      ? t('billing.promo.validating')
                      : t('billing.promo.apply')}
                  </Button>
                  {checkout?.promotion ? (
                    <Button
                      disabled={previewLoading || consentLoading}
                      onClick={() => {
                        setOfferCode('');
                        void refreshCheckout(null);
                      }}
                      size="sm"
                      type="button"
                      variant="ghost"
                    >
                      {t('billing.promo.remove')}
                    </Button>
                  ) : null}
                </div>
              </div>

              {checkoutError ? (
                <div className="settings-inline-alert" role="alert">
                  {checkoutError}
                </div>
              ) : null}

              {previewLoading && !checkout ? (
                <p className="settings-commercial-loading" role="status">
                  {t('billing.checkout.loading')}
                </p>
              ) : null}

              {checkout ? (
                <>
                  <div className="settings-commercial-pricing-grid">
                    <article>
                      <span>{t('billing.checkout.list')}</span>
                      <strong>
                        {money(checkout.catalog_period_amount, checkout.currency)}/{checkoutPeriod}
                      </strong>
                      <small>{t('billing.checkout.list.hint')}</small>
                    </article>
                    <article>
                      <span>{t('billing.checkout.contracted')}</span>
                      <strong>
                        {money(checkout.contracted_period_amount, checkout.currency)}/
                        {checkoutPeriod}
                      </strong>
                      <small>{t('billing.checkout.contracted.hint')}</small>
                    </article>
                    <article data-emphasis="success">
                      <span>{t('billing.checkout.dueToday')}</span>
                      <strong>{money(checkout.amount_due_today, checkout.currency)}</strong>
                      <small>{t('billing.checkout.dueToday.hint')}</small>
                    </article>
                  </div>

                  <div className="settings-commercial-timeline">
                    <article>
                      <span className="settings-commercial-timeline__step">1</span>
                      <div>
                        <small>
                          {t('billing.timeline.until', { date: date(checkout.trial_ends_at) })}
                        </small>
                        <strong>{t('billing.timeline.trial')}</strong>
                        <p>
                          {trialDays
                            ? t('billing.timeline.trialDays', { days: trialDays })
                            : t('billing.timeline.trialNoDays')}
                        </p>
                      </div>
                    </article>
                    <article>
                      <span className="settings-commercial-timeline__step">2</span>
                      <div>
                        <small>
                          {t('billing.timeline.firstCharge', {
                            date: date(checkout.first_billing_date),
                          })}
                        </small>
                        <strong>
                          {money(checkout.first_period_amount, checkout.currency)}/{checkoutPeriod}
                        </strong>
                        <p>
                          {checkout.promotion
                            ? t('billing.timeline.promotion', {
                                code: checkout.promotion.code,
                                months: checkout.promotion.duration_months,
                                unit: t(
                                  checkout.promotion.duration_months === 1
                                    ? 'billing.timeline.month'
                                    : 'billing.timeline.months',
                                ),
                                date: date(checkout.promotion.ends_on),
                              })
                            : t('billing.timeline.noPromotion')}
                        </p>
                      </div>
                    </article>
                    {checkout.promotion ? (
                      <article>
                        <span className="settings-commercial-timeline__step">3</span>
                        <div>
                          <small>{t('billing.timeline.afterPromotion')}</small>
                          <strong>
                            {money(checkout.post_promotion_period_amount, checkout.currency)}/
                            {checkoutPeriod}
                          </strong>
                          <p>{t('billing.timeline.backToBase')}</p>
                        </div>
                      </article>
                    ) : null}
                  </div>

                  {!previewMatchesInput ? (
                    <div className="settings-inline-alert">{t('billing.promo.mismatch')}</div>
                  ) : null}

                  <label className="settings-commercial-consent">
                    <input
                      checked={consentAccepted}
                      disabled={consentLoading || previewLoading || !previewMatchesInput}
                      onChange={(event) => setConsentAccepted(event.target.checked)}
                      type="checkbox"
                    />
                    <span>{t('billing.consent.text')}</span>
                  </label>

                  <div className="settings-commercial-checkout__actions">
                    <Button
                      disabled={
                        consentLoading || previewLoading || !consentAccepted || !previewMatchesInput
                      }
                      onClick={() => void confirmConsent()}
                      type="button"
                    >
                      {consentLoading
                        ? t('billing.consent.recording')
                        : t('billing.consent.accept')}
                    </Button>
                    <small>{t('billing.consent.note')}</small>
                  </div>
                </>
              ) : null}
            </>
          ) : null}
        </section>
      ) : null}

      <p className="settings-delivery-note">
        {commercialStatusNote(summary, new Date(), language)}
      </p>
    </Surface>
  );
}
