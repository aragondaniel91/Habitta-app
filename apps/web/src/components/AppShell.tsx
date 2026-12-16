import { LegalAcceptanceGate } from './LegalAcceptanceGate';
import { PlatformAnnouncements } from './PlatformAnnouncements';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { ModuleHelpDrawer } from '../features/help/ModuleHelpDrawer';
import { MODULE_HELP } from '../features/help/module-help';
import { NotificationBell } from '../features/notifications/NotificationBell';
import { NotificationCenter } from '../features/notifications/NotificationCenter';
import { canManage, useCondominiumRoles, usesResidentDashboard } from '../lib/roles';
import { ROUTE_SECTION_LABELS, type AppRoute, type RouteSection } from '../navigation';
import { ChevronDownIcon, ChevronLeftIcon, HomeIcon, LogOutIcon, MenuIcon } from './icons';
import { PageChromeProvider, type PageChrome } from './PageHeader';
import { Button, Select } from './ui';

export type Organization = { id: string; name: string };
export type Condominium = { id: string; name: string; organization_id: string };

type ContextMessage = { tone: 'error' | 'info'; text: string } | null;
type HelpState = { open: boolean; initialView: 'guide' | 'import' };

type Props = {
  session: Session;
  organizations: Organization[];
  ownedOrganizationIds: string[];
  condominiums: Condominium[];
  selectedCondominiumId: string;
  currentRoute: AppRoute;
  /** Only the modules the active role may open; the sidebar never offers anything else. */
  visibleRoutes: readonly AppRoute[];
  contextMessage: ContextMessage;
  notificationOpen: boolean;
  children: ReactNode;
  onAddCondominium: () => void;
  onCondominiumChange: (condominiumId: string) => void;
  onNavigate: (route: AppRoute) => void;
  onOpenNotifications: () => void;
  onCloseNotifications: () => void;
  onSignOut: () => void;
};

const sections: RouteSection[] = ['principal', 'finanzas', 'comunidad', 'sistema'];

const RESIDENT_SECTION_LABELS: Record<RouteSection, string> = {
  principal: 'Mi hogar',
  finanzas: 'Mi cuenta',
  comunidad: 'Comunidad',
  sistema: 'Cuenta',
};

const initialsFor = (value: string) => {
  const parts = value
    .split(/[\s@._-]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  return parts
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
};

export function AppShell({
  session,
  organizations,
  ownedOrganizationIds,
  condominiums,
  selectedCondominiumId,
  currentRoute,
  visibleRoutes,
  contextMessage,
  notificationOpen,
  children,
  onAddCondominium,
  onCondominiumChange,
  onNavigate,
  onOpenNotifications,
  onCloseNotifications,
  onSignOut,
}: Props) {
  const roles = useCondominiumRoles();
  const residentOnly = usesResidentDashboard(roles);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return window.localStorage.getItem('habitta:sidebar-collapsed') === 'true';
    } catch {
      return false;
    }
  });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [helpState, setHelpState] = useState<HelpState>({
    open: false,
    initialView: 'guide',
  });
  const profileMenuRef = useRef<HTMLDivElement>(null);
  const profilePopoverId = useId();

  const selectedCondominium = condominiums.find((item) => item.id === selectedCondominiumId);
  const selectedOrganization = organizations.find(
    (item) => item.id === selectedCondominium?.organization_id,
  );
  const moduleHelp = MODULE_HELP[currentRoute.key];
  // Bulk import writes on behalf of the whole condominium, so it follows the same boundary as the
  // rest of the administrative actions rather than just the module's help metadata.
  const canImport = Boolean(moduleHelp.importKinds?.length) && canManage(roles);
  const userLabel =
    typeof session.user.user_metadata.full_name === 'string'
      ? session.user.user_metadata.full_name
      : (session.user.email ?? 'Usuario Habitta');
  const initials = initialsFor(userLabel) || 'HA';

  const optionsByOrganization = useMemo(
    () =>
      organizations
        .map((organization) => ({
          organization,
          condominiums: condominiums.filter(
            (condominium) => condominium.organization_id === organization.id,
          ),
        }))
        .filter((group) => group.condominiums.length > 0),
    [organizations, condominiums],
  );
  const mayAddCondominium = !residentOnly && ownedOrganizationIds.length > 0;

  useEffect(() => {
    try {
      window.localStorage.setItem('habitta:sidebar-collapsed', String(sidebarCollapsed));
    } catch {
      // Storage is unavailable (e.g. private browsing); the preference just won't persist.
    }
  }, [sidebarCollapsed]);

  useEffect(() => {
    setMobileOpen(false);
    setProfileOpen(false);
    setHelpState({ open: false, initialView: 'guide' });
  }, [currentRoute.key]);

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileOpen(false);
        setProfileOpen(false);
        setHelpState((current) => ({ ...current, open: false }));
        onCloseNotifications();
      }
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [onCloseNotifications]);

  useEffect(() => {
    if (!profileOpen) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      if (!profileMenuRef.current?.contains(event.target as Node)) {
        setProfileOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [profileOpen]);

  const openHelp = (initialView: HelpState['initialView']) => {
    setHelpState({ open: true, initialView });
    setProfileOpen(false);
    onCloseNotifications();
  };

  // Contributed to whichever PageHeader the active module renders, so help and import stay in the
  // same row as the module's own actions instead of needing a second header.
  const pageChrome: PageChrome = {
    breadcrumb: residentOnly ? currentRoute.shortLabel : currentRoute.label,
    actions: (
      <>
        {canImport ? (
          <Button
            className="page-import-button"
            onClick={() => openHelp('import')}
            size="sm"
            type="button"
            variant="secondary"
          >
            Importar datos
          </Button>
        ) : null}
        <Button
          className="page-help-button"
          onClick={() => openHelp('guide')}
          size="sm"
          type="button"
          variant="secondary"
        >
          Ayuda
        </Button>
      </>
    ),
  };

  const navContent = (mobile = false) => (
    <nav className="sidebar-nav" aria-label={mobile ? 'Navegación móvil' : 'Navegación principal'}>
      {sections.map((section) => {
        const routes = visibleRoutes.filter((route) => route.section === section);
        if (!routes.length) return null;
        const sectionLabel = residentOnly
          ? RESIDENT_SECTION_LABELS[section]
          : ROUTE_SECTION_LABELS[section];
        return (
          <div className="nav-section" key={section}>
            <span className="nav-section__label">{sectionLabel}</span>
            {routes.map((route) => {
              const Icon = route.icon;
              const routeLabel = residentOnly ? route.shortLabel : route.label;
              return (
                <button
                  aria-current={currentRoute.key === route.key ? 'page' : undefined}
                  className="nav-item"
                  key={route.key}
                  onClick={() => onNavigate(route)}
                  title={sidebarCollapsed && !mobile ? routeLabel : undefined}
                  type="button"
                >
                  <Icon size={20} />
                  <span>{routeLabel}</span>
                </button>
              );
            })}
          </div>
        );
      })}
    </nav>
  );

  const shellClassName = [
    'app-shell',
    sidebarCollapsed ? 'app-shell--collapsed' : '',
    residentOnly ? 'app-shell--resident' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={shellClassName}>
      <aside className="sidebar">
        <div className="sidebar__brand">
          <span className="brand-mark">
            <HomeIcon size={20} />
          </span>
          <span className="brand-copy">
            <strong>Habitta</strong>
            <small>{residentOnly ? 'Tu comunidad' : 'Gestión de condominios'}</small>
          </span>
        </div>
        {navContent()}
        <button
          aria-label={sidebarCollapsed ? 'Expandir menú lateral' : 'Contraer menú lateral'}
          className="sidebar-collapse"
          onClick={() => setSidebarCollapsed((value) => !value)}
          type="button"
        >
          <ChevronLeftIcon size={18} />
          <span>Contraer menú</span>
        </button>
      </aside>

      <div className="shell-body">
        <header className="topbar">
          <div className="topbar__start">
            <button
              aria-label="Abrir navegación"
              className="icon-button mobile-menu-button"
              onClick={() => setMobileOpen(true)}
              type="button"
            >
              <MenuIcon size={21} />
            </button>
            <div className="condo-switcher">
              <div>
                <span>{residentOnly ? 'Mi comunidad' : 'Condominio'}</span>
                <Select
                  aria-label="Seleccionar condominio"
                  disabled={!condominiums.length}
                  onChange={(event) => onCondominiumChange(event.target.value)}
                  value={selectedCondominiumId}
                >
                  {!condominiums.length ? <option value="">Sin condominios</option> : null}
                  {optionsByOrganization.map(({ organization, condominiums: items }) => (
                    <optgroup key={organization.id} label={organization.name}>
                      {items.map((condominium) => (
                        <option key={condominium.id} value={condominium.id}>
                          {condominium.name}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </Select>
              </div>
              {mayAddCondominium ? (
                <Button
                  className="condo-switcher__add"
                  onClick={onAddCondominium}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  + Agregar condominio
                </Button>
              ) : null}
            </div>
          </div>

          <div className="topbar__actions">
            {canManage(roles) ? (
              <a
                className="button topbar-support-link"
                data-size="sm"
                data-variant="secondary"
                href="/app/settings?tab=condominio#soporte"
                title="Soporte de Habitta: crea una solicitud o revisa tus tickets"
              >
                Soporte
              </a>
            ) : null}
            <NotificationBell session={session} onOpen={onOpenNotifications} />
            <div className="profile-menu" ref={profileMenuRef}>
              <button
                aria-controls={profilePopoverId}
                aria-expanded={profileOpen}
                aria-haspopup="true"
                className="profile-trigger"
                onClick={() => setProfileOpen((value) => !value)}
                type="button"
              >
                <span className="avatar">{initials}</span>
                <span className="profile-trigger__copy">
                  <strong>{userLabel}</strong>
                  <small>{selectedOrganization?.name ?? 'Habitta'}</small>
                </span>
                <ChevronDownIcon size={16} />
              </button>
              {profileOpen ? (
                <div className="profile-popover" id={profilePopoverId}>
                  <div>
                    <strong>{userLabel}</strong>
                    <span>{session.user.email}</span>
                  </div>
                  <Button onClick={onSignOut} variant="ghost">
                    <LogOutIcon size={17} />
                    Cerrar sesión
                  </Button>
                </div>
              ) : null}
            </div>
          </div>
        </header>

        <NotificationCenter
          condominiumId={selectedCondominiumId}
          onClose={onCloseNotifications}
          open={notificationOpen}
          session={session}
        />

        <main className="main-content">
          <LegalAcceptanceGate onSignOut={onSignOut} session={session} />
          <PlatformAnnouncements />
          {contextMessage ? (
            <div className="alert" data-tone={contextMessage.tone} role="status">
              {contextMessage.text}
            </div>
          ) : null}

          <PageChromeProvider value={pageChrome}>{children}</PageChromeProvider>
        </main>
      </div>

      <ModuleHelpDrawer
        condominiumId={selectedCondominiumId}
        initialView={helpState.initialView}
        onClose={() => setHelpState((current) => ({ ...current, open: false }))}
        open={helpState.open}
        route={currentRoute}
        session={session}
      />

      <button
        aria-label="Cerrar navegación"
        className={mobileOpen ? 'mobile-backdrop is-open' : 'mobile-backdrop'}
        onClick={() => setMobileOpen(false)}
        type="button"
      />
      <aside className={mobileOpen ? 'mobile-drawer is-open' : 'mobile-drawer'}>
        <div className="sidebar__brand">
          <span className="brand-mark">
            <HomeIcon size={20} />
          </span>
          <span className="brand-copy">
            <strong>Habitta</strong>
            <small>{residentOnly ? 'Tu comunidad' : 'Gestión de condominios'}</small>
          </span>
        </div>
        {navContent(true)}
      </aside>
    </div>
  );
}
