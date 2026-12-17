import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { AdminInvitationExperience } from './components/AdminInvitationExperience';
import { AdminOnboardingWizard } from './components/AdminOnboardingWizard';
import { AppShell, type Condominium, type Organization } from './components/AppShell';
import {
  OnboardingLoading,
  PlatformAccountHandoff,
  WorkspaceLoadError,
} from './components/AuthExperience';
import { PasswordRecoveryGate, SignInGate } from './components/PasswordAuthExperience';
import { ModuleLoading } from './components/ui';
import { ModuleRecoveryBoundary } from './components/ModuleRecoveryBoundary';
import { InactivitySessionGuard } from './features/session/InactivitySessionGuard';
import {
  INACTIVITY_SIGN_OUT_MESSAGE,
  useInactivitySignOutNotice,
} from './features/session/inactivity-notice';
import { apiRequest } from './lib/api';
import {
  directoryDetailHref,
  directoryRequestedCondominium,
  type DirectoryDestination,
} from './lib/directory-deep-links';
import { paymentsDeepLinkSearch, receivablesDeepLinkSearch } from './lib/dashboard-deep-links';
import {
  createReturnContext,
  currentEntryHref,
  ensureHistoryIndex,
  historyStateWithReturn,
  pushedEntryState,
  setHistoryRestore,
  returnContextFromState,
  stepsBackToOrigin,
  type ReturnContext,
} from './lib/return-context';
import { ReturnContextBar } from './components/ReturnContextBar';
import { platformAdminUrlForHost } from './lib/platform-handoff';
import {
  allowedRoutes,
  canAccessRoute,
  ownsCondominiumOrganization,
  RESIDENT_ROLES,
  rolesForCondominium,
  RolesProvider,
  type Membership,
  type MembershipResponse,
  type OrganizationMembership,
} from './lib/roles';
import { scopeWorkspaceToMemberships } from './lib/workspace-scope';
import { APP_ROUTES, DEFAULT_ROUTE, getRouteFromPath, type AppRoute } from './navigation';
import { supabase } from './supabase';

const AddCondominiumPage = lazy(() =>
  import('./pages/AddCondominiumPage').then((module) => ({ default: module.AddCondominiumPage })),
);
const AdministrativeDashboard = lazy(() =>
  import('./pages/AdministrativeDashboard').then((module) => ({
    default: module.AdministrativeDashboard,
  })),
);
const ResidentDashboard = lazy(() =>
  import('./pages/ResidentDashboard').then((module) => ({ default: module.ResidentDashboard })),
);
const AnnouncementsPage = lazy(() =>
  import('./pages/AnnouncementsPage').then((module) => ({ default: module.AnnouncementsPage })),
);
const AuditLogPage = lazy(() =>
  import('./pages/AuditLogPage').then((module) => ({ default: module.AuditLogPage })),
);
const BudgetsPage = lazy(() =>
  import('./pages/BudgetsPage').then((module) => ({ default: module.BudgetsPage })),
);
const CommunityDirectoryPage = lazy(() =>
  import('./pages/CommunityDirectoryPage').then((module) => ({
    default: module.CommunityDirectoryPage,
  })),
);
const CommunityPage = lazy(() =>
  import('./pages/CommunityPage').then((module) => ({ default: module.CommunityPage })),
);
const ResidentCommunityPage = lazy(() =>
  import('./pages/ResidentCommunityPage').then((module) => ({
    default: module.ResidentCommunityPage,
  })),
);
const DocumentsPage = lazy(() =>
  import('./pages/DocumentsPage').then((module) => ({ default: module.DocumentsPage })),
);
const ResidentDocumentsPage = lazy(() =>
  import('./pages/ResidentDocumentsPage').then((module) => ({
    default: module.ResidentDocumentsPage,
  })),
);
const ExpensesPage = lazy(() =>
  import('./pages/ExpensesPage').then((module) => ({ default: module.ExpensesPage })),
);
const GovernancePage = lazy(() =>
  import('./pages/GovernanceWorkspacePage').then((module) => ({
    default: module.GovernanceWorkspacePage,
  })),
);
const BoardGroupsPreviewPage = lazy(() =>
  import('./features/governance/BoardGroupsPreviewPage').then((module) => ({
    default: module.BoardGroupsPreviewPage,
  })),
);
const MaintenancePage = lazy(() =>
  import('./pages/MaintenancePage').then((module) => ({ default: module.MaintenancePage })),
);
const PaymentsPage = lazy(() =>
  import('./pages/PaymentsPage').then((module) => ({ default: module.PaymentsPage })),
);
const ReceivablesPage = lazy(() =>
  import('./pages/ReceivablesPage').then((module) => ({ default: module.ReceivablesPage })),
);
const ReceivablesPortfolioPage = lazy(() =>
  import('./pages/ReceivablesPortfolioPage').then((module) => ({
    default: module.ReceivablesPortfolioPage,
  })),
);
const ReportsPage = lazy(() =>
  import('./pages/ReportsPage').then((module) => ({ default: module.ReportsPage })),
);
const RequestsPage = lazy(() =>
  import('./pages/RequestsPage').then((module) => ({ default: module.RequestsPage })),
);
const ResidentRequestsPage = lazy(() =>
  import('./pages/ResidentRequestsPage').then((module) => ({
    default: module.ResidentRequestsPage,
  })),
);
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((module) => ({ default: module.SettingsPage })),
);
const StructureManagementPage = lazy(() =>
  import('./pages/StructureManagementPage').then((module) => ({
    default: module.StructureManagementPage,
  })),
);
const UnitsPage = lazy(() =>
  import('./pages/UnitsPage').then((module) => ({ default: module.UnitsPage })),
);
const TeamAccessPage = lazy(() =>
  import('./pages/TeamAccessPage').then((module) => ({ default: module.TeamAccessPage })),
);
const TreasuryPage = lazy(() =>
  import('./pages/TreasuryPage').then((module) => ({ default: module.TreasuryPage })),
);

type ContextMessage = { tone: 'error' | 'info'; text: string } | null;

function invitationTokenFromPath(pathname: string) {
  const prefix = '/admin-invite/';
  if (!pathname.startsWith(prefix)) return '';
  try {
    return decodeURIComponent(pathname.slice(prefix.length).split('/')[0] ?? '');
  } catch {
    return '';
  }
}

/**
 * The inactivity guard sits beside the workspace rather than inside it, so every signed-in screen
 * (onboarding, invitations, recovery, modules) shares one 10-minute idle policy.
 */
export default function App() {
  return (
    <>
      <HabittaApp />
      {supabase ? <InactivitySessionGuard auth={supabase.auth} /> : null}
    </>
  );
}

function HabittaApp() {
  const signedOutForInactivity = useInactivitySignOutNotice();
  const [session, setSession] = useState<Session | null>(null);
  const [authResolved, setAuthResolved] = useState(false);
  const [passwordRecoveryMode, setPasswordRecoveryMode] = useState(
    () => window.location.pathname === '/reset-password',
  );
  const [adminInvitationToken, setAdminInvitationToken] = useState(() =>
    invitationTokenFromPath(window.location.pathname),
  );
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [condominiums, setCondominiums] = useState<Condominium[]>([]);
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [organizationMemberships, setOrganizationMemberships] = useState<OrganizationMembership[]>(
    [],
  );
  const [platformOnly, setPlatformOnly] = useState(false);
  const [selectedCondominiumId, setSelectedCondominiumId] = useState('');
  const [addingCondominium, setAddingCondominium] = useState(false);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [contextMessage, setContextMessage] = useState<ContextMessage>(null);
  const [currentRoute, setCurrentRoute] = useState<AppRoute>(() =>
    getRouteFromPath(window.location.pathname),
  );
  const [notificationOpen, setNotificationOpen] = useState(false);
  const [returnContext, setReturnContext] = useState<ReturnContext | null>(() =>
    returnContextFromState(window.history.state),
  );
  const [unitStructureView, setUnitStructureView] = useState(
    () => window.location.pathname === '/app/units/structure',
  );

  useEffect(() => {
    if (!supabase) {
      setAuthResolved(true);
      return;
    }

    void supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setAuthResolved(true);
    });
    const { data } = supabase.auth.onAuthStateChange((event, nextSession) => {
      setSession(nextSession);
      setAuthResolved(true);
      if (event === 'PASSWORD_RECOVERY') setPasswordRecoveryMode(true);
      if (!nextSession) {
        setOrganizations([]);
        setCondominiums([]);
        setMemberships([]);
        setOrganizationMemberships([]);
        setPlatformOnly(false);
        setSelectedCondominiumId('');
        setAddingCondominium(false);
        setContextMessage(null);
        if (event === 'SIGNED_OUT') setPasswordRecoveryMode(false);
      }
    });
    return () => data.subscription.unsubscribe();
  }, []);

  const loadWorkspace = useCallback(async (activeSession: Session, preferredCondominiumId = '') => {
    setWorkspaceLoading(true);
    setContextMessage(null);
    try {
      const [organizationItems, condominiumItems, membershipResponse] = await Promise.all([
        apiRequest<Organization[]>('/v1/organizations', activeSession),
        apiRequest<Condominium[]>('/v1/condominiums', activeSession),
        apiRequest<MembershipResponse>('/v1/memberships', activeSession),
      ]);
      const scopedWorkspace = scopeWorkspaceToMemberships(
        organizationItems,
        condominiumItems,
        membershipResponse,
      );
      setOrganizations(scopedWorkspace.organizations);
      setCondominiums(scopedWorkspace.condominiums);
      setMemberships(membershipResponse.condominiums);
      setOrganizationMemberships(membershipResponse.organizations);
      setPlatformOnly(scopedWorkspace.platformOnly);
      setSelectedCondominiumId((current) => {
        if (
          preferredCondominiumId &&
          scopedWorkspace.condominiums.some((item) => item.id === preferredCondominiumId)
        ) {
          return preferredCondominiumId;
        }
        if (scopedWorkspace.condominiums.some((item) => item.id === current)) return current;
        return scopedWorkspace.condominiums[0]?.id ?? '';
      });
    } catch (error) {
      setContextMessage({
        tone: 'error',
        text: error instanceof Error ? error.message : 'No se pudo cargar tu espacio.',
      });
    } finally {
      setWorkspaceLoading(false);
    }
  }, []);

  // The workspace belongs to the signed-in person, not to a token. Supabase hands over a new
  // session object for the same person on USER_UPDATED (Mi cuenta saving name and language) and on
  // every TOKEN_REFRESHED; reloading then swapped the open page for the loading screen and lost what
  // it was showing, such as the "saved" confirmation. Reload only when the person changes.
  const sessionUserId = session?.user.id ?? null;
  const latestSession = useRef(session);
  latestSession.current = session;
  useEffect(() => {
    const activeSession = latestSession.current;
    if (sessionUserId && activeSession && !passwordRecoveryMode && !adminInvitationToken) {
      const route = getRouteFromPath(window.location.pathname);
      const requested =
        route.key === 'units' || route.key === 'people'
          ? directoryRequestedCondominium(window.location.search)
          : null;
      // The loader honors this hint only when the user belongs to that condo.
      void loadWorkspace(activeSession, requested ?? '');
    }
  }, [sessionUserId, passwordRecoveryMode, adminInvitationToken, loadWorkspace]);

  useEffect(() => {
    const onPopState = () => {
      // Back/forward re-enters an entry: its pages restore the filters and detail it kept.
      setHistoryRestore(true);
      setAdminInvitationToken(invitationTokenFromPath(window.location.pathname));
      setCurrentRoute(getRouteFromPath(window.location.pathname));
      setUnitStructureView(window.location.pathname === '/app/units/structure');
      setReturnContext(returnContextFromState(window.history.state));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (!session || passwordRecoveryMode || adminInvitationToken) return;
    const resolved = getRouteFromPath(window.location.pathname);
    const expectedPath =
      window.location.pathname === '/app/units/structure' ? '/app/units/structure' : resolved.path;
    if (window.location.pathname !== expectedPath) {
      window.history.replaceState({}, '', expectedPath);
      setCurrentRoute(resolved);
    }
  }, [session, passwordRecoveryMode, adminInvitationToken]);

  const navigate = (route: AppRoute) => {
    setAddingCondominium(false);
    setHistoryRestore(false);
    window.history.pushState(pushedEntryState({}), '', route.path);
    setCurrentRoute(route);
    setUnitStructureView(false);
    // Menu navigation starts a new context: there is nothing to return to.
    setReturnContext(null);
  };
  const signOut = () => void supabase?.auth.signOut();

  // A denied deep link must be denied in both places the user can observe it: rendered content and
  // the browser URL. Otherwise `/app/fees` can display Dashboard while the address bar still claims
  // the user is on a financial module, and refresh/back navigation re-enters the forbidden route.
  useEffect(() => {
    if (!session || workspaceLoading || !selectedCondominiumId) return;
    const activeRoles = rolesForCondominium(memberships, selectedCondominiumId);
    const activeOwner = ownsCondominiumOrganization(
      organizationMemberships,
      condominiums.find((item) => item.id === selectedCondominiumId)?.organization_id,
    );
    if (
      (!activeRoles.length && !activeOwner) ||
      canAccessRoute(currentRoute, activeRoles, activeOwner)
    )
      return;

    const fallback = allowedRoutes(APP_ROUTES, activeRoles, activeOwner)[0] ?? DEFAULT_ROUTE;
    if (window.location.pathname !== fallback.path) {
      window.history.replaceState({}, '', fallback.path);
    }
    setCurrentRoute((current) => (current.key === fallback.key ? current : fallback));
    setUnitStructureView(false);
  }, [
    condominiums,
    currentRoute,
    memberships,
    organizationMemberships,
    selectedCondominiumId,
    session,
    workspaceLoading,
  ]);

  // Release E: for the condominium's administration, Team lives in Configuración → Usuarios y
  // accesos. Old links keep working by landing there. The organization owner without a role in the
  // condominium (HAB-629) keeps /app/team, the only module its ownership opens.
  useEffect(() => {
    if (!session || workspaceLoading || !selectedCondominiumId || currentRoute.key !== 'team')
      return;
    const activeRoles = rolesForCondominium(memberships, selectedCondominiumId);
    if (!activeRoles.includes('condominium_admin')) return;
    const settingsRoute = APP_ROUTES.find((route) => route.key === 'settings');
    if (!settingsRoute) return;
    window.history.replaceState(window.history.state, '', `${settingsRoute.path}?tab=usuarios`);
    setCurrentRoute(settingsRoute);
  }, [currentRoute, memberships, selectedCondominiumId, session, workspaceLoading]);

  const completePasswordRecovery = () => {
    setPasswordRecoveryMode(false);
    window.history.replaceState({}, '', DEFAULT_ROUTE.path);
    setCurrentRoute(DEFAULT_ROUTE);
  };

  if (!authResolved) return <OnboardingLoading />;

  if (adminInvitationToken) {
    return (
      <AdminInvitationExperience
        onAccepted={async () => {
          if (session) await loadWorkspace(session);
          setAdminInvitationToken('');
          window.history.replaceState({}, '', DEFAULT_ROUTE.path);
          setCurrentRoute(DEFAULT_ROUTE);
        }}
        onSignOut={signOut}
        rawToken={adminInvitationToken}
        session={session}
      />
    );
  }

  if (passwordRecoveryMode && session) {
    return <PasswordRecoveryGate onComplete={completePasswordRecovery} />;
  }
  if (!session) {
    const expiredRecoveryLink = window.location.pathname === '/reset-password';
    return (
      <SignInGate
        initialMessage={
          expiredRecoveryLink
            ? {
                tone: 'error',
                text: 'El enlace de recuperación venció o ya fue utilizado. Solicita uno nuevo.',
              }
            : signedOutForInactivity
              ? { tone: 'info', text: INACTIVITY_SIGN_OUT_MESSAGE }
              : null
        }
        initialMode={expiredRecoveryLink ? 'forgot' : 'sign-in'}
      />
    );
  }
  if (workspaceLoading) return <OnboardingLoading />;

  if (platformOnly) {
    return (
      <PlatformAccountHandoff
        onSignOut={signOut}
        platformAdminUrl={platformAdminUrlForHost(window.location.hostname)}
      />
    );
  }

  if (contextMessage?.tone === 'error' && !organizations.length && !condominiums.length) {
    return (
      <WorkspaceLoadError
        message={contextMessage.text}
        onRetry={() => void loadWorkspace(session)}
        onSignOut={signOut}
      />
    );
  }

  if (!selectedCondominiumId) {
    return (
      <AdminOnboardingWizard
        onComplete={() => loadWorkspace(session)}
        onSignOut={signOut}
        organizations={organizations}
      />
    );
  }

  const selectedCondominium = condominiums.find((item) => item.id === selectedCondominiumId);
  const condominiumName = selectedCondominium?.name ?? 'Condominio';
  const roles = rolesForCondominium(memberships, selectedCondominiumId);
  // The organization owner reaches Team in its condominiums even without a role there (HAB-629).
  const organizationOwner = ownsCondominiumOrganization(
    organizationMemberships,
    selectedCondominium?.organization_id,
  );
  const residentOnly = roles.length > 0 && roles.every((role) => RESIDENT_ROLES.includes(role));
  const visibleRoutes = allowedRoutes(APP_ROUTES, roles, organizationOwner);
  // Release E: the administration reaches Team from Configuración, so the menu does not list it
  // twice. The route itself stays (it redirects there) for links written before.
  const shellRoutes = roles.includes('condominium_admin')
    ? visibleRoutes.filter((route) => route.key !== 'team')
    : visibleRoutes;
  // A deep link to a module this role cannot open lands on the first one it can, so the interface
  // never renders a module the API is going to refuse. The effect above also normalizes the URL.
  const safeFallback =
    visibleRoutes[0] ?? APP_ROUTES.find((route) => route.key === 'dashboard') ?? currentRoute;
  const activeRoute = canAccessRoute(currentRoute, roles, organizationOwner)
    ? currentRoute
    : safeFallback;
  // Epic #515 points 1 and 29: a jump between modules keeps the origin in the history entry so
  // the destination can offer "Volver a ..." and the browser back button restores the same place.
  const navigateFromCurrent = (route: AppRoute, href: string) => {
    // The origin includes what its URL already consumed (filters, open unit or person).
    const origin = createReturnContext(
      currentEntryHref(selectedCondominiumId),
      activeRoute.label,
      selectedCondominiumId,
      ensureHistoryIndex(),
    );
    setAddingCondominium(false);
    setHistoryRestore(false);
    window.history.pushState(pushedEntryState(historyStateWithReturn(origin)), '', href);
    setCurrentRoute(route);
    setUnitStructureView(false);
    setReturnContext(origin);
  };
  // A KPI deep link carries filter context (status, currency, unit) as a navigation hint;
  // the destination page re-applies it as a normal client-side filter, never a trust boundary.
  const navigateWithFilters = (route: AppRoute, search: string) => {
    navigateFromCurrent(route, search ? `${route.path}?${search}` : route.path);
  };
  const navigateDirectory = (destination: DirectoryDestination, id: string) => {
    // Only offer navigation to a module this condominium membership can open.
    const route = visibleRoutes.find((item) => item.key === destination);
    if (!route) return;
    navigateFromCurrent(route, directoryDetailHref(destination, id, selectedCondominiumId));
  };
  const navigateToReceivablesForUnit = (unitId: string) => {
    const route = visibleRoutes.find((item) => item.key === 'fees');
    if (!route) return;
    navigateWithFilters(route, receivablesDeepLinkSearch({ unitId }));
  };
  const navigateToPaymentsForUnit = (unitId: string) => {
    const route = visibleRoutes.find((item) => item.key === 'payments');
    if (!route) return;
    navigateWithFilters(route, paymentsDeepLinkSearch({ unitId }));
  };
  const canOpenReceivables = visibleRoutes.some((item) => item.key === 'fees');
  const canOpenPayments = visibleRoutes.some((item) => item.key === 'payments');
  const returnToOrigin = () => {
    if (!returnContext) return;
    // Go straight to the origin entry, past any entries the destination pushed itself (e.g. a
    // full-page editor), so its filters, tab and detail are restored exactly as with Back.
    const steps = stepsBackToOrigin(returnContextFromState(window.history.state));
    if (steps !== null) {
      window.history.go(-steps);
      return;
    }
    // Without a recorded position, the origin entry is the one right behind us when
    // history.state still carries it.
    if (returnContextFromState(window.history.state)) {
      window.history.back();
      return;
    }
    const origin = getRouteFromPath(returnContext.path.split('?')[0] ?? '');
    setHistoryRestore(false);
    window.history.pushState(pushedEntryState({}), '', returnContext.path);
    setCurrentRoute(origin);
    setUnitStructureView(false);
    setReturnContext(null);
  };
  let page;

  if (addingCondominium) {
    page = (
      <AddCondominiumPage
        onCancel={() => setAddingCondominium(false)}
        onCreated={async (condominiumId) => {
          await loadWorkspace(session, condominiumId);
          setAddingCondominium(false);
          window.history.replaceState({}, '', DEFAULT_ROUTE.path);
          setCurrentRoute(DEFAULT_ROUTE);
        }}
        ownedOrganizationIds={organizationMemberships
          .filter((membership) => membership.role === 'organization_owner')
          .map((membership) => membership.organization_id)}
        organizations={organizations}
      />
    );
  } else if (activeRoute.key === 'dashboard') {
    page = residentOnly ? (
      <ResidentDashboard
        condominiumId={selectedCondominiumId}
        condominiumName={condominiumName}
        onNavigate={navigate}
        session={session}
      />
    ) : (
      <AdministrativeDashboard
        condominiumId={selectedCondominiumId}
        condominiumName={condominiumName}
        onNavigate={navigate}
        onNavigateFiltered={navigateWithFilters}
        session={session}
      />
    );
  } else if (activeRoute.key === 'units') {
    page = unitStructureView ? (
      <StructureManagementPage
        condominiumId={selectedCondominiumId}
        condominiumName={condominiumName}
        session={session}
        showUnitManagement={false}
        onBackToUnits={() => {
          window.history.pushState(pushedEntryState({}), '', '/app/units');
          setUnitStructureView(false);
        }}
      />
    ) : (
      <UnitsPage
        condominiumId={selectedCondominiumId}
        condominiumName={condominiumName}
        session={session}
        onOpenPerson={(personId) => navigateDirectory('people', personId)}
        onOpenReceivables={navigateToReceivablesForUnit}
        onOpenPayments={canOpenPayments ? navigateToPaymentsForUnit : undefined}
        onConfigureStructure={() => {
          window.history.pushState(pushedEntryState({}), '', '/app/units/structure');
          setUnitStructureView(true);
        }}
      />
    );
  } else if (activeRoute.key === 'people') {
    page = (
      <CommunityDirectoryPage
        condominiumId={selectedCondominiumId}
        condominiumName={condominiumName}
        mode="people"
        onOpenPayments={canOpenPayments ? navigateToPaymentsForUnit : undefined}
        onOpenReceivables={canOpenReceivables ? navigateToReceivablesForUnit : undefined}
        onOpenUnit={(unitId) => navigateDirectory('units', unitId)}
        session={session}
      />
    );
  } else if (activeRoute.key === 'maintenance') {
    page = (
      <MaintenancePage
        condominiumId={selectedCondominiumId}
        condominiumName={condominiumName}
        session={session}
      />
    );
  } else if (activeRoute.key === 'fees') {
    page = (
      <ReceivablesPage
        condominiumId={selectedCondominiumId}
        condominiumName={condominiumName}
        onOpenUnit={(unitId) => navigateDirectory('units', unitId)}
        session={session}
      />
    );
  } else if (activeRoute.key === 'payments') {
    page = (
      <PaymentsPage
        condominiumId={selectedCondominiumId}
        condominiumName={condominiumName}
        onOpenPerson={(personId) => navigateDirectory('people', personId)}
        onOpenUnit={(unitId) => navigateDirectory('units', unitId)}
        session={session}
      />
    );
  } else if (activeRoute.key === 'receivables') {
    page = (
      <ReceivablesPortfolioPage
        condominiumId={selectedCondominiumId}
        condominiumName={condominiumName}
        onOpenPerson={(personId) => navigateDirectory('people', personId)}
        onOpenUnit={(unitId) => navigateDirectory('units', unitId)}
        onOpenUnitCharges={canOpenReceivables ? navigateToReceivablesForUnit : undefined}
        onOpenUnitPayments={canOpenPayments ? navigateToPaymentsForUnit : undefined}
        session={session}
      />
    );
  } else if (activeRoute.key === 'treasury') {
    page = (
      <TreasuryPage
        condominiumId={selectedCondominiumId}
        condominiumName={condominiumName}
        session={session}
      />
    );
  } else if (activeRoute.key === 'expenses') {
    page = (
      <ExpensesPage
        condominiumId={selectedCondominiumId}
        condominiumName={condominiumName}
        session={session}
      />
    );
  } else if (activeRoute.key === 'budgets') {
    page = (
      <BudgetsPage
        condominiumId={selectedCondominiumId}
        condominiumName={condominiumName}
        session={session}
      />
    );
  } else if (activeRoute.key === 'reports') {
    page = (
      <ReportsPage
        condominiumId={selectedCondominiumId}
        condominiumName={condominiumName}
        session={session}
      />
    );
  } else if (activeRoute.key === 'requests') {
    page = residentOnly ? (
      <ResidentRequestsPage
        condominiumId={selectedCondominiumId}
        condominiumName={condominiumName}
        session={session}
      />
    ) : (
      <RequestsPage
        condominiumId={selectedCondominiumId}
        condominiumName={condominiumName}
        session={session}
      />
    );
  } else if (activeRoute.key === 'announcements') {
    page = (
      <AnnouncementsPage
        condominiumId={selectedCondominiumId}
        condominiumName={condominiumName}
        session={session}
      />
    );
  } else if (activeRoute.key === 'community') {
    page = residentOnly ? (
      <ResidentCommunityPage
        condominiumId={selectedCondominiumId}
        condominiumName={condominiumName}
        onNavigate={navigate}
        session={session}
      />
    ) : (
      <CommunityPage
        condominiumId={selectedCondominiumId}
        condominiumName={condominiumName}
        onNavigate={navigate}
        session={session}
      />
    );
  } else if (activeRoute.key === 'documents') {
    page = residentOnly ? (
      <ResidentDocumentsPage
        condominiumId={selectedCondominiumId}
        condominiumName={condominiumName}
        session={session}
      />
    ) : (
      <DocumentsPage
        condominiumId={selectedCondominiumId}
        condominiumName={condominiumName}
        session={session}
      />
    );
  } else if (activeRoute.key === 'governance') {
    page = (
      <GovernancePage
        condominiumId={selectedCondominiumId}
        condominiumName={condominiumName}
        session={session}
      />
    );
  } else if (activeRoute.key === 'board-groups-preview') {
    page = <BoardGroupsPreviewPage condominiumId={selectedCondominiumId} session={session} />;
  } else if (activeRoute.key === 'team') {
    page = (
      <TeamAccessPage
        condominiumId={selectedCondominiumId}
        condominiumName={condominiumName}
        session={session}
      />
    );
  } else if (activeRoute.key === 'audit') {
    page = (
      <AuditLogPage
        condominiumId={selectedCondominiumId}
        condominiumName={condominiumName}
        session={session}
      />
    );
  } else if (activeRoute.key === 'settings') {
    page = (
      <SettingsPage
        condominiumId={selectedCondominiumId}
        condominiumName={condominiumName}
        onOpenModule={(module, search) => {
          const route = visibleRoutes.find((candidate) => candidate.key === module);
          if (route) navigateWithFilters(route, search ?? '');
        }}
        session={session}
      />
    );
  } else {
    const unreachable: never = activeRoute.key;
    throw new Error(`Ruta sin página asignada: ${String(unreachable)}`);
  }

  return (
    <RolesProvider value={roles}>
      <AppShell
        condominiums={condominiums}
        contextMessage={contextMessage}
        currentRoute={activeRoute}
        notificationOpen={notificationOpen}
        ownedOrganizationIds={organizationMemberships
          .filter((membership) => membership.role === 'organization_owner')
          .map((membership) => membership.organization_id)}
        onAddCondominium={() => setAddingCondominium(true)}
        onCloseNotifications={() => setNotificationOpen(false)}
        onCondominiumChange={(condominiumId) => {
          setAddingCondominium(false);
          // The origin belongs to the previous condominium's context.
          setReturnContext(null);
          setHistoryRestore(false);
          setSelectedCondominiumId(condominiumId);
        }}
        onNavigate={navigate}
        onOpenNotifications={() => setNotificationOpen(true)}
        onSignOut={signOut}
        organizations={organizations}
        selectedCondominiumId={selectedCondominiumId}
        session={session}
        visibleRoutes={shellRoutes}
      >
        {/* Each module is its own chunk, so the shell stays on screen while one arrives. A
            condominium switch must remount that module so local rows, drawers, filters and cursors
            from the previous tenant context cannot survive under the new shell context. */}
        <ModuleRecoveryBoundary
          key={selectedCondominiumId + ':' + activeRoute.key}
          onBack={() => {
            const fallbackRoute = visibleRoutes.find(
              (route) => route.key === (activeRoute.key === 'units' ? 'dashboard' : 'units'),
            );
            navigate(fallbackRoute ?? safeFallback);
          }}
        >
          {returnContext &&
          !addingCondominium &&
          returnContext.condominiumId === selectedCondominiumId ? (
            <ReturnContextBar label={returnContext.label} onReturn={returnToOrigin} />
          ) : null}
          <Suspense key={selectedCondominiumId} fallback={<ModuleLoading />}>
            {page}
          </Suspense>
        </ModuleRecoveryBoundary>
      </AppShell>
    </RolesProvider>
  );
}
