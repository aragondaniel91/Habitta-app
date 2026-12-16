import { useCallback, useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { ConfirmDialog } from '../components/Dialog';
import { PageHeader } from '../components/PageHeader';
import { languageFromMetadata, type SettingsLanguage } from '../lib/account';
import { useCondominiumRoles } from '../lib/roles';
import {
  DEFAULT_SETTINGS_SECTION,
  SETTINGS_SECTIONS,
  legacySettingsSection,
  settingsAccess,
  type SettingsSection,
} from '../lib/settings-access';
import { useUrlTab, writeViewParam } from '../lib/url-view-state';
import { CondominiumBillingPanel } from '../features/settings/CondominiumBillingPanel';
import { CondominiumDangerZone } from '../features/settings/CondominiumDangerZone';
import { CondominiumIdentityPanel } from '../features/settings/CondominiumIdentityPanel';
import { DataExportPanel } from '../features/settings/DataExportPanel';
import { HelpSupportSection } from '../features/settings/HelpSupportSection';
import { MyAccountSection } from '../features/settings/MyAccountSection';
import { NotificationsSection } from '../features/settings/NotificationsSection';
import { PaymentCollectionSection } from '../features/settings/PaymentCollectionSection';
import { SecuritySection } from '../features/settings/SecuritySection';
import { SettingsNav } from '../features/settings/SettingsNav';
import { SettingsLanguageContext, translate } from '../features/settings/i18n';
import { TeamAccessPage } from './TeamAccessPage';
import '../features/settings/settings-section-nav.css';
import '../features/settings/settings-reorganization.css';
import '../settings.css';

type Props = {
  condominiumId: string;
  condominiumName: string;
  session: Session;
  /** Opens another module of the app (Payments, Treasury) inside the shell. */
  onOpenModule?: ((module: 'payments' | 'treasury', search?: string) => void) | undefined;
};

/** Sections whose inner panels are not translated yet; English readers are told so. */
const SPANISH_ONLY_SECTIONS: readonly SettingsSection[] = [
  'condominio',
  'usuarios',
  'respaldo',
  'plan',
];

/**
 * Release E — Configuración, reorganised in three groups: the person's own account, the
 * administration of the condominium and the services contracted with Habitta. Each section is its
 * own component; this page only decides which ones the role can open, keeps the selection in the
 * URL (old links included) and guards against leaving a section with unsaved edits.
 */
export function SettingsPage({ condominiumId, condominiumName, session, onOpenModule }: Props) {
  const roles = useCondominiumRoles();
  const access = settingsAccess(roles);

  // Links written before Release E (?tab=facturacion, ?tab=condominio#soporte) are rewritten to
  // their new section before the URL-backed tab reads them.
  useState(() => {
    if (typeof window === 'undefined') return null;
    const legacy = legacySettingsSection(window.location.search);
    if (legacy) {
      writeViewParam('tab', legacy === DEFAULT_SETTINGS_SECTION ? null : legacy);
      if (window.location.hash === '#soporte') {
        window.history.replaceState(
          window.history.state,
          '',
          `${window.location.pathname}${window.location.search}`,
        );
      }
    }
    return null;
  });
  const [requested, selectSection] = useUrlTab<SettingsSection>(
    'tab',
    SETTINGS_SECTIONS,
    DEFAULT_SETTINGS_SECTION,
  );
  const active: SettingsSection = access.sections.includes(requested)
    ? requested
    : DEFAULT_SETTINGS_SECTION;

  const [language, setLanguage] = useState<SettingsLanguage>(() =>
    languageFromMetadata(session.user.user_metadata),
  );
  useEffect(() => {
    setLanguage(languageFromMetadata(session.user.user_metadata));
  }, [session.user.id, session.user.user_metadata]);
  const t = useCallback(
    (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(language, key, values),
    [language],
  );

  // Unsaved edits in the open section: switching away asks first instead of silently dropping them.
  const [dirty, setDirty] = useState(false);
  const [pendingSection, setPendingSection] = useState<SettingsSection | null>(null);
  const onDirtyChange = useCallback((value: boolean) => setDirty(value), []);
  const contentRef = useRef<HTMLDivElement>(null);

  const goTo = (section: SettingsSection) => {
    if (section === active) return;
    if (dirty) {
      setPendingSection(section);
      return;
    }
    selectSection(section);
    setDirty(false);
    contentRef.current?.focus();
  };

  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  return (
    <SettingsLanguageContext.Provider value={language}>
      <div className="settings-page" lang={language}>
        <PageHeader
          description={t(access.isStaff ? 'page.description.staff' : 'page.description.resident', {
            condominium: condominiumName,
          })}
          eyebrow={t('page.eyebrow')}
          title={t('page.title')}
        />

        <div className="settings-shell">
          <SettingsNav active={active} onSelect={goTo} sections={access.sections} />

          {/* Each section brings its own visible heading; the region is named after the section. */}
          <section
            aria-label={t(`section.${active}`)}
            className="settings-content"
            data-section={active}
            ref={contentRef}
            tabIndex={-1}
          >
            {language === 'en' && SPANISH_ONLY_SECTIONS.includes(active) ? (
              <p className="settings-language-note" role="note">
                {t('common.spanishOnly')}
              </p>
            ) : null}

            {active === 'cuenta' ? (
              <MyAccountSection
                condominiumName={condominiumName}
                onDirtyChange={onDirtyChange}
                onLanguageSaved={setLanguage}
                roles={roles}
                session={session}
              />
            ) : null}

            {active === 'seguridad' ? <SecuritySection session={session} /> : null}

            {active === 'notificaciones' ? (
              <NotificationsSection
                condominiumId={condominiumId}
                onDirtyChange={onDirtyChange}
                roles={roles}
                session={session}
              />
            ) : null}

            {active === 'condominio' ? (
              <div className="settings-section-stack">
                <CondominiumIdentityPanel condominiumId={condominiumId} session={session} />
                <div className="settings-danger-section">
                  <CondominiumDangerZone
                    condominiumId={condominiumId}
                    condominiumName={condominiumName}
                    session={session}
                  />
                </div>
              </div>
            ) : null}

            {active === 'usuarios' ? (
              <TeamAccessPage
                condominiumId={condominiumId}
                condominiumName={condominiumName}
                embedded
                session={session}
              />
            ) : null}

            {active === 'cobros' ? (
              <PaymentCollectionSection
                canOpenTreasury={access.canManageRules}
                condominiumId={condominiumId}
                onOpenModule={onOpenModule}
                session={session}
              />
            ) : null}

            {active === 'respaldo' ? (
              <DataExportPanel condominiumId={condominiumId} session={session} />
            ) : null}

            {active === 'plan' ? (
              <CondominiumBillingPanel
                condominiumId={condominiumId}
                condominiumName={condominiumName}
                session={session}
              />
            ) : null}

            {active === 'soporte' ? (
              <HelpSupportSection condominiumId={condominiumId} roles={roles} />
            ) : null}
          </section>
        </div>

        {pendingSection ? (
          <ConfirmDialog
            cancelLabel={t('common.cancel')}
            confirmLabel={t('common.leaveWithoutSaving')}
            description={t('common.leaveQuestion')}
            onCancel={() => setPendingSection(null)}
            onConfirm={() => {
              const next = pendingSection;
              setPendingSection(null);
              setDirty(false);
              selectSection(next);
            }}
            title={t('common.unsaved')}
          />
        ) : null}
      </div>
    </SettingsLanguageContext.Provider>
  );
}
