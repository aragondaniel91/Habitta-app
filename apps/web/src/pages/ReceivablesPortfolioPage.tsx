import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { ConfirmDialog, Dialog, DialogBody, DialogFooter } from '../components/Dialog';
import { CheckCircleIcon, FeesIcon, PaymentsIcon, ReportsIcon } from '../components/icons';
import { PageHeader } from '../components/PageHeader';
import {
  Badge,
  Button,
  EmptyState,
  Field,
  InfoHint,
  Select,
  Skeleton,
  Surface,
} from '../components/ui';
import {
  DataTable,
  DataToolbar,
  DataWorkspace,
  InlineNotice,
  KpiCard,
  KpiGrid,
  ModuleTabPanel,
  ModuleTabs,
  type ModuleTabItem,
} from '../components/WorkspaceUi';
import { CreditApplicationDialog } from '../features/receivables/CreditApplicationDialog';
import { apiRequest } from '../lib/api';
import { formatDashboardAmount, formatDashboardDate } from '../lib/dashboard';
import {
  AGING_BUCKETS,
  filterPortfolio,
  fromCents,
  groupProposals,
  toCents,
  type CreditApplicationRow,
  type CreditProposal,
  type CreditRequestRow,
  type PortfolioFilter,
  type PortfolioOverviewRow,
  type PortfolioPersonRow,
  type PortfolioRow,
} from '../lib/receivables-portfolio';
import { canManage, useCondominiumRoles } from '../lib/roles';
import { useUrlTab } from '../lib/url-view-state';
import '../receivables-portfolio.css';

/*
 * Epic #515 point 30: a receivables workspace of its own, separate from the chronological account
 * statement (Cuotas) and the exportable report (Reportes). It shows, per currency and never mixed:
 * gross debt, what was applied, what is still owed, how old it is, and the credit each unit holds,
 * with drill-down and collection actions. Point 13's governed credit application lives here.
 */
type Props = {
  condominiumId: string;
  condominiumName: string;
  session: Session;
  onOpenUnit?: ((unitId: string) => void) | undefined;
  onOpenPerson?: ((personId: string) => void) | undefined;
  onOpenUnitCharges?: ((unitId: string) => void) | undefined;
  onOpenUnitPayments?: ((unitId: string) => void) | undefined;
};

const TABS = ['resumen', 'unidades', 'personas', 'saldos'] as const;
type Tab = (typeof TABS)[number];

const proposalStatusLabel: Record<CreditProposal['status'], string> = {
  pending_approval: 'Pendiente de aprobación',
  applied: 'Aplicada',
  rejected: 'Rechazada',
  cancelled: 'Cancelada',
  reversed: 'Reversada',
};

const money = (value: string | number, currency: string) =>
  formatDashboardAmount(String(value), currency || 'USD');

function PortfolioLoading() {
  return (
    <div
      aria-busy="true"
      className="receivables-portfolio"
      aria-label="Cargando cuentas por cobrar"
    >
      <PageHeader eyebrow="Control financiero" title="Cuentas por cobrar" />
      <div className="ux-kpi-grid">
        {Array.from({ length: 5 }, (_, index) => (
          <Skeleton className="skeleton--card" key={index} />
        ))}
      </div>
      <Skeleton className="receivables-panel-skeleton" />
    </div>
  );
}

export function ReceivablesPortfolioPage({
  condominiumId,
  condominiumName,
  session,
  onOpenUnit,
  onOpenPerson,
  onOpenUnitCharges,
  onOpenUnitPayments,
}: Props) {
  const roles = useCondominiumRoles();
  const manage = canManage(roles);
  const review = manage || roles.includes('payment_reviewer');
  // X1: the board reads aggregates only.
  const detail = review;
  const [tab, selectTab] = useUrlTab<Tab>('tab', TABS, 'resumen');
  const activeTab: Tab = detail ? tab : 'resumen';

  const [overview, setOverview] = useState<PortfolioOverviewRow[] | null>(null);
  const [portfolio, setPortfolio] = useState<PortfolioRow[] | null>(null);
  const [people, setPeople] = useState<PortfolioPersonRow[] | null>(null);
  const [applications, setApplications] = useState<CreditApplicationRow[] | null>(null);
  const [requests, setRequests] = useState<CreditRequestRow[] | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [currency, setCurrency] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<PortfolioFilter>('');
  const [selectedUnit, setSelectedUnit] = useState<PortfolioRow | null>(null);
  const [applying, setApplying] = useState<{ unitId: string; requestId?: string } | null>(null);
  const [decision, setDecision] = useState<{
    proposal: CreditProposal;
    action: 'approve' | 'decline' | 'reverse';
  } | null>(null);
  const [dismissing, setDismissing] = useState<CreditRequestRow | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState('');

  const base = `/v1/condominiums/${condominiumId}/receivables`;

  const loadOverview = useCallback(async () => {
    try {
      setOverview(await apiRequest<PortfolioOverviewRow[]>(`${base}/overview`, session));
    } catch (requestError) {
      setError(
        requestError instanceof Error ? requestError.message : 'No se pudo cargar la cartera.',
      );
      setOverview([]);
    }
  }, [base, session]);

  const loadDetail = useCallback(async () => {
    if (!detail) return;
    try {
      const [rows, credits, openRequests] = await Promise.all([
        apiRequest<PortfolioRow[]>(`${base}/portfolio`, session),
        apiRequest<CreditApplicationRow[]>(`${base}/credit-applications`, session),
        apiRequest<CreditRequestRow[]>(`${base}/credit-requests?status=open`, session),
      ]);
      setPortfolio(rows);
      setApplications(credits);
      setRequests(openRequests);
    } catch (requestError) {
      setError(
        requestError instanceof Error ? requestError.message : 'No se pudo cargar la cartera.',
      );
      setPortfolio([]);
      setApplications([]);
      setRequests([]);
    }
  }, [base, detail, session]);

  const refresh = useCallback(async () => {
    await Promise.all([loadOverview(), loadDetail()]);
    setPeople(null);
  }, [loadDetail, loadOverview]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  // Per-unit data only when a section needs it (and never for the board).
  useEffect(() => {
    if (detail && activeTab !== 'resumen' && portfolio === null) void loadDetail();
  }, [activeTab, detail, loadDetail, portfolio]);

  useEffect(() => {
    if (activeTab !== 'personas' || people !== null || !detail) return;
    void apiRequest<PortfolioPersonRow[]>(`${base}/portfolio/people`, session)
      .then(setPeople)
      .catch(() => setPeople([]));
  }, [activeTab, base, detail, people, session]);

  const currencies = useMemo(
    () => [...new Set((overview ?? []).map((row) => row.currency_code))].sort(),
    [overview],
  );
  useEffect(() => {
    if (currencies.length && !currencies.includes(currency)) setCurrency(currencies[0] ?? '');
  }, [currencies, currency]);

  const totals = overview?.find((row) => row.currency_code === currency);
  const unitRows = useMemo(
    () => filterPortfolio(portfolio ?? [], currency, query, filter),
    [currency, filter, portfolio, query],
  );
  const unitLabel = useCallback(
    (unitId: string) => {
      const row = portfolio?.find((item) => item.unit_id === unitId);
      return row
        ? `${row.unit_code}${row.building_name ? ` · ${row.building_name}` : ''}`
        : 'Unidad';
    },
    [portfolio],
  );
  const proposals = useMemo(() => groupProposals(applications ?? []), [applications]);
  const pending = proposals.filter((proposal) => proposal.status === 'pending_approval');
  const recent = proposals.filter((proposal) => proposal.status === 'applied').slice(0, 20);
  const creditUnits = (portfolio ?? []).filter(
    (row) => row.currency_code === currency && toCents(row.available_credit) > 0,
  );

  const goToUnits = (next: PortfolioFilter) => {
    setFilter(next);
    selectTab('unidades');
  };

  const sendReminders = async (row: PortfolioRow) => {
    setBusy(`reminder:${row.unit_id}`);
    setError('');
    setMessage('');
    try {
      const result = await apiRequest<{ reminders: number }>(
        `${base}/units/${row.unit_id}/reminders`,
        session,
        { method: 'POST' },
      );
      setMessage(
        result.reminders
          ? `Se enviaron ${result.reminders} recordatorio(s) a los responsables de ${row.unit_code}.`
          : `Hoy ya se había enviado el recordatorio de ${row.unit_code}.`,
      );
    } catch (requestError) {
      setError(
        requestError instanceof Error ? requestError.message : 'No se pudo enviar el recordatorio.',
      );
    } finally {
      setBusy('');
    }
  };

  const decide = async () => {
    if (!decision) return;
    const { proposal, action } = decision;
    if (action !== 'approve' && reason.trim().length < 3) {
      setError('Documenta el motivo.');
      return;
    }
    setBusy(`${action}:${proposal.proposalId}`);
    setError('');
    try {
      await apiRequest(`${base}/credit-applications/${proposal.proposalId}/${action}`, session, {
        method: 'POST',
        ...(action === 'approve' ? {} : { body: JSON.stringify({ reason: reason.trim() }) }),
      });
      setMessage(
        action === 'approve'
          ? 'Saldo a favor aplicado. No se generó un nuevo ingreso ni un movimiento bancario.'
          : action === 'reverse'
            ? 'Aplicación reversada: el saldo volvió a estar disponible.'
            : 'Propuesta descartada.',
      );
      setDecision(null);
      setReason('');
      await refresh();
    } catch (requestError) {
      setError(
        requestError instanceof Error ? requestError.message : 'No se pudo registrar la decisión.',
      );
    } finally {
      setBusy('');
    }
  };

  const dismiss = async () => {
    if (!dismissing || reason.trim().length < 3) {
      setError('Documenta el motivo.');
      return;
    }
    setBusy(`dismiss:${dismissing.id}`);
    try {
      await apiRequest(`${base}/credit-requests/${dismissing.id}/dismiss`, session, {
        method: 'POST',
        body: JSON.stringify({ reason: reason.trim() }),
      });
      setDismissing(null);
      setReason('');
      await refresh();
    } catch (requestError) {
      setError(
        requestError instanceof Error ? requestError.message : 'No se pudo descartar la solicitud.',
      );
    } finally {
      setBusy('');
    }
  };

  if (overview === null) return <PortfolioLoading />;

  const tabs: ModuleTabItem<Tab>[] = detail
    ? [
        { id: 'resumen', label: 'Resumen' },
        { id: 'unidades', label: 'Por unidad' },
        { id: 'personas', label: 'Por persona' },
        {
          id: 'saldos',
          label: 'Saldos a favor',
          badge:
            (totals?.pending_credit_proposals ?? 0) + (totals?.open_credit_requests ?? 0) ||
            undefined,
        },
      ]
    : [{ id: 'resumen', label: 'Resumen' }];

  return (
    <div className="receivables-portfolio">
      <PageHeader
        description={`${condominiumName} · deuda bruta, aplicaciones, saldos a favor y antigüedad, sin mezclar monedas.`}
        eyebrow="Control financiero"
        title="Cuentas por cobrar"
      />

      {error ? (
        <InlineNotice tone="error" title="No se pudo completar la acción">
          {error}
        </InlineNotice>
      ) : null}
      {message ? (
        <InlineNotice announce tone="success">
          {message}
        </InlineNotice>
      ) : null}

      <div className="receivables-portfolio__toolbar">
        {currencies.length ? (
          <div className="receivables-currency-tabs" aria-label="Moneda">
            {currencies.map((code) => (
              <button
                aria-pressed={code === currency}
                data-active={code === currency || undefined}
                key={code}
                onClick={() => setCurrency(code)}
                type="button"
              >
                {code}
              </button>
            ))}
          </div>
        ) : null}
        {!detail ? <Badge tone="info">Vista agregada para la junta</Badge> : null}
      </div>

      <ModuleTabs
        active={activeTab}
        idPrefix="cxc"
        label="Secciones de cuentas por cobrar"
        onChange={selectTab}
        tabs={tabs}
      />

      {activeTab === 'resumen' ? (
        <ModuleTabPanel id="resumen" idPrefix="cxc">
          {totals ? (
            <>
              <KpiGrid aria-label="Indicadores de cuentas por cobrar">
                <KpiCard
                  detail="Todo lo cargado y no reversado."
                  icon={<ReportsIcon size={20} />}
                  label="Deuda bruta"
                  tone="navy"
                  value={money(totals.gross_debt, currency)}
                />
                <KpiCard
                  detail="Pagos, saldos y ajustes ya aplicados."
                  icon={<CheckCircleIcon size={20} />}
                  label="Aplicaciones"
                  tone="green"
                  value={money(totals.applied, currency)}
                />
                <KpiCard
                  detail={`${totals.units_with_debt} unidad(es) con deuda.`}
                  icon={<FeesIcon size={20} />}
                  label="Deuda pendiente"
                  onClick={detail ? () => goToUnits('debt') : undefined}
                  tone="blue"
                  value={money(totals.outstanding, currency)}
                />
                <KpiCard
                  detail={`${totals.units_overdue} unidad(es) con mora.`}
                  icon={<FeesIcon size={20} />}
                  label="Deuda vencida"
                  onClick={detail ? () => goToUnits('overdue') : undefined}
                  tone="red"
                  value={money(totals.overdue, currency)}
                />
                <KpiCard
                  detail={`${totals.units_with_credit} unidad(es) con saldo a favor.`}
                  icon={<PaymentsIcon size={20} />}
                  label="Créditos disponibles"
                  onClick={detail ? () => selectTab('saldos') : undefined}
                  tone="amber"
                  value={money(totals.available_credit, currency)}
                />
              </KpiGrid>
              <Surface className="receivables-portfolio__aging">
                <h2>
                  Antigüedad de la deuda pendiente
                  <InfoHint label="Cómo se calcula la antigüedad">
                    Desde el vencimiento de cada cargo; los saldos iniciales y recargos desde su
                    emisión.
                  </InfoHint>
                </h2>
                <dl>
                  {AGING_BUCKETS.map((bucket) => (
                    <div data-bucket={bucket.key} key={bucket.key}>
                      <dt>{bucket.label}</dt>
                      <dd>{money(totals[bucket.key], currency)}</dd>
                    </div>
                  ))}
                </dl>
                <p className="receivables-portfolio__note">
                  Deuda pendiente = deuda bruta − aplicaciones. Los créditos disponibles todavía no
                  se aplicaron a ningún cargo; la posición neta de cada unidad los descuenta.
                </p>
              </Surface>
            </>
          ) : (
            <EmptyState
              description="Todavía no hay cargos ni saldos a favor en este condominio."
              icon={<FeesIcon size={27} />}
              title="Sin cartera"
            />
          )}
        </ModuleTabPanel>
      ) : null}

      {activeTab === 'unidades' ? (
        <ModuleTabPanel id="unidades" idPrefix="cxc">
          <DataWorkspace aria-label="Cartera por unidad">
            <DataToolbar>
              <input
                aria-label="Buscar unidad"
                className="input ux-data-search"
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Buscar por unidad o edificio"
                type="search"
                value={query}
              />
              <Select
                aria-label="Situación"
                onChange={(event) => setFilter(event.target.value as PortfolioFilter)}
                value={filter}
              >
                <option value="">Todas las unidades</option>
                <option value="overdue">Con deuda vencida</option>
                <option value="debt">Con deuda pendiente</option>
                <option value="credit">Con saldo a favor</option>
              </Select>
            </DataToolbar>
            {portfolio === null ? (
              <Skeleton className="receivables-panel-skeleton" />
            ) : unitRows.length ? (
              <DataTable caption="Cartera por unidad">
                <thead>
                  <tr>
                    <th>Unidad</th>
                    <th>Deuda bruta</th>
                    <th>Aplicado</th>
                    <th>Pendiente</th>
                    <th>Vencido</th>
                    <th>Saldo a favor</th>
                    <th>Mora</th>
                    <th>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {unitRows.map((row) => (
                    <tr key={`${row.unit_id}-${row.currency_code}`}>
                      <td>
                        <strong>{row.unit_code}</strong>
                        <span>
                          {row.building_name ?? 'Sin edificio'}
                          {row.active_agreements ? ' · con acuerdo de pago' : ''}
                        </span>
                      </td>
                      <td className="ux-data-table__amount">{money(row.gross_debt, currency)}</td>
                      <td className="ux-data-table__amount">{money(row.applied, currency)}</td>
                      <td className="ux-data-table__amount">{money(row.outstanding, currency)}</td>
                      <td className="ux-data-table__amount">{money(row.overdue, currency)}</td>
                      <td className="ux-data-table__amount">
                        {money(row.available_credit, currency)}
                      </td>
                      <td>{row.max_days_overdue ? `${row.max_days_overdue} días` : 'Al día'}</td>
                      <td>
                        <Button onClick={() => setSelectedUnit(row)} size="sm" variant="ghost">
                          Ver detalle
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            ) : (
              <p className="ux-data-empty">
                Ninguna unidad coincide con los filtros en {currency}.
              </p>
            )}
          </DataWorkspace>
        </ModuleTabPanel>
      ) : null}

      {activeTab === 'personas' ? (
        <ModuleTabPanel id="personas" idPrefix="cxc">
          <InlineNotice title="Titulares de cada unidad">
            Cada propietario activo aparece con el saldo completo de sus unidades; una unidad con
            varios propietarios figura bajo cada uno.
          </InlineNotice>
          <DataWorkspace aria-label="Cartera por persona">
            {people === null ? (
              <Skeleton className="receivables-panel-skeleton" />
            ) : people.filter((row) => row.currency_code === currency).length ? (
              <DataTable caption="Cartera por persona">
                <thead>
                  <tr>
                    <th>Persona</th>
                    <th>Unidades</th>
                    <th>Pendiente</th>
                    <th>Vencido</th>
                    <th>Saldo a favor</th>
                    <th>Posición neta</th>
                    <th>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {people
                    .filter((row) => row.currency_code === currency)
                    .map((row) => (
                      <tr key={`${row.person_id}-${row.currency_code}`}>
                        <td>
                          <strong>{row.full_name}</strong>
                        </td>
                        <td>{row.units}</td>
                        <td className="ux-data-table__amount">
                          {money(row.outstanding, currency)}
                        </td>
                        <td className="ux-data-table__amount">{money(row.overdue, currency)}</td>
                        <td className="ux-data-table__amount">
                          {money(row.available_credit, currency)}
                        </td>
                        <td className="ux-data-table__amount">
                          {money(row.net_position, currency)}
                        </td>
                        <td>
                          {onOpenPerson ? (
                            <Button
                              onClick={() => onOpenPerson(row.person_id)}
                              size="sm"
                              variant="ghost"
                            >
                              Ver persona
                            </Button>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </DataTable>
            ) : (
              <p className="ux-data-empty">No hay titulares con saldo en {currency}.</p>
            )}
          </DataWorkspace>
        </ModuleTabPanel>
      ) : null}

      {activeTab === 'saldos' ? (
        <ModuleTabPanel id="saldos" idPrefix="cxc">
          <InlineNotice title="Cómo se aplica un saldo a favor">
            Aplicar un saldo no es un ingreso nuevo: reclasifica dinero ya recibido hacia un cargo.
            Lo propone administración o contabilidad y lo aprueba otra persona autorizada; nadie
            aprueba una aplicación sobre una unidad de la que es propietario u ocupante.
          </InlineNotice>

          <DataWorkspace aria-label="Solicitudes de residentes">
            <div className="receivables-portfolio__section-title">
              <h3>Solicitudes de residentes</h3>
            </div>
            {(requests ?? []).filter((row) => row.currency_code === currency).length ? (
              <DataTable caption="Solicitudes de aplicación de saldo">
                <thead>
                  <tr>
                    <th>Unidad</th>
                    <th>Fecha</th>
                    <th>Nota</th>
                    <th>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {(requests ?? [])
                    .filter((row) => row.currency_code === currency)
                    .map((row) => (
                      <tr key={row.id}>
                        <td>
                          <strong>{unitLabel(row.unit_id)}</strong>
                        </td>
                        <td>{formatDashboardDate(row.requested_at.slice(0, 10))}</td>
                        <td>{row.note ?? '—'}</td>
                        <td>
                          <span className="ux-data-table__actions">
                            {manage ? (
                              <Button
                                onClick={() =>
                                  setApplying({ unitId: row.unit_id, requestId: row.id })
                                }
                                size="sm"
                              >
                                Preparar aplicación
                              </Button>
                            ) : null}
                            {manage ? (
                              <Button onClick={() => setDismissing(row)} size="sm" variant="ghost">
                                Descartar
                              </Button>
                            ) : null}
                          </span>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </DataTable>
            ) : (
              <p className="ux-data-empty">No hay solicitudes abiertas en {currency}.</p>
            )}
          </DataWorkspace>

          <DataWorkspace aria-label="Propuestas pendientes de aprobación">
            <div className="receivables-portfolio__section-title">
              <h3>Pendientes de aprobación</h3>
            </div>
            {pending.filter((proposal) => proposal.currencyCode === currency).length ? (
              <DataTable caption="Propuestas de aplicación pendientes">
                <thead>
                  <tr>
                    <th>Unidad</th>
                    <th>Propuesta</th>
                    <th>Cargos</th>
                    <th>Importe</th>
                    <th>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {pending
                    .filter((proposal) => proposal.currencyCode === currency)
                    .map((proposal) => (
                      <tr key={proposal.proposalId}>
                        <td>
                          <strong>{unitLabel(proposal.unitId)}</strong>
                          {proposal.requestId ? <span>Solicitada por el residente</span> : null}
                        </td>
                        <td>{formatDashboardDate(proposal.proposedAt.slice(0, 10))}</td>
                        <td>{proposal.items}</td>
                        <td className="ux-data-table__amount">
                          {money(fromCents(proposal.totalCents), proposal.currencyCode)}
                        </td>
                        <td>
                          <span className="ux-data-table__actions">
                            {review && proposal.proposedBy !== session.user.id ? (
                              <Button
                                onClick={() => setDecision({ proposal, action: 'approve' })}
                                size="sm"
                              >
                                Aprobar
                              </Button>
                            ) : null}
                            {review ? (
                              <Button
                                onClick={() => setDecision({ proposal, action: 'decline' })}
                                size="sm"
                                variant="ghost"
                              >
                                {proposal.proposedBy === session.user.id ? 'Cancelar' : 'Rechazar'}
                              </Button>
                            ) : null}
                          </span>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </DataTable>
            ) : (
              <p className="ux-data-empty">No hay propuestas pendientes en {currency}.</p>
            )}
          </DataWorkspace>

          <DataWorkspace aria-label="Unidades con saldo a favor">
            <div className="receivables-portfolio__section-title">
              <h3>Unidades con saldo a favor</h3>
            </div>
            {creditUnits.length ? (
              <DataTable caption="Unidades con saldo a favor">
                <thead>
                  <tr>
                    <th>Unidad</th>
                    <th>Saldo a favor</th>
                    <th>Pendiente</th>
                    <th>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {creditUnits.map((row) => (
                    <tr key={row.unit_id}>
                      <td>
                        <strong>{row.unit_code}</strong>
                        {row.pending_credit_proposals ? <span>Con propuesta pendiente</span> : null}
                      </td>
                      <td className="ux-data-table__amount">
                        {money(row.available_credit, currency)}
                      </td>
                      <td className="ux-data-table__amount">{money(row.outstanding, currency)}</td>
                      <td>
                        {manage && toCents(row.outstanding) > 0 ? (
                          <Button onClick={() => setApplying({ unitId: row.unit_id })} size="sm">
                            Aplicar saldo
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            ) : (
              <p className="ux-data-empty">Ninguna unidad tiene saldo a favor en {currency}.</p>
            )}
          </DataWorkspace>

          <DataWorkspace aria-label="Aplicaciones recientes">
            <div className="receivables-portfolio__section-title">
              <h3>Aplicaciones recientes</h3>
            </div>
            {recent.filter((proposal) => proposal.currencyCode === currency).length ? (
              <DataTable caption="Aplicaciones de saldo recientes">
                <thead>
                  <tr>
                    <th>Unidad</th>
                    <th>Fecha</th>
                    <th>Importe</th>
                    <th>Estado</th>
                    <th>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {recent
                    .filter((proposal) => proposal.currencyCode === currency)
                    .map((proposal) => (
                      <tr key={proposal.proposalId}>
                        <td>
                          <strong>{unitLabel(proposal.unitId)}</strong>
                        </td>
                        <td>{formatDashboardDate(proposal.proposedAt.slice(0, 10))}</td>
                        <td className="ux-data-table__amount">
                          {money(fromCents(proposal.totalCents), proposal.currencyCode)}
                        </td>
                        <td>
                          <Badge tone="success">{proposalStatusLabel[proposal.status]}</Badge>
                        </td>
                        <td>
                          {review ? (
                            <Button
                              onClick={() => setDecision({ proposal, action: 'reverse' })}
                              size="sm"
                              variant="ghost"
                            >
                              Reversar
                            </Button>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </DataTable>
            ) : (
              <p className="ux-data-empty">Todavía no hay aplicaciones en {currency}.</p>
            )}
          </DataWorkspace>
        </ModuleTabPanel>
      ) : null}

      {selectedUnit ? (
        <Dialog
          description={`${selectedUnit.currency_code} · ${selectedUnit.open_items} cargo(s) abiertos`}
          eyebrow="Cuenta por cobrar de la unidad"
          onClose={() => setSelectedUnit(null)}
          size="lg"
          title={selectedUnit.unit_code}
        >
          <DialogBody>
            <dl className="receivables-portfolio__detail">
              {(
                [
                  ['Deuda bruta', selectedUnit.gross_debt],
                  ['Aplicado', selectedUnit.applied],
                  ['Pendiente', selectedUnit.outstanding],
                  ['Vencido', selectedUnit.overdue],
                  ['Saldo a favor', selectedUnit.available_credit],
                  ['Posición neta', selectedUnit.net_position],
                ] as const
              ).map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{money(value, selectedUnit.currency_code)}</dd>
                </div>
              ))}
              <div>
                <dt>Mora máxima</dt>
                <dd>
                  {selectedUnit.max_days_overdue
                    ? `${selectedUnit.max_days_overdue} días`
                    : 'Al día'}
                </dd>
              </div>
              <div>
                <dt>Último pago aprobado</dt>
                <dd>
                  {selectedUnit.last_payment_date
                    ? formatDashboardDate(selectedUnit.last_payment_date)
                    : 'Sin pagos'}
                </dd>
              </div>
            </dl>
          </DialogBody>
          <DialogFooter>
            {onOpenUnit ? (
              <Button onClick={() => onOpenUnit(selectedUnit.unit_id)} variant="ghost">
                Ver unidad
              </Button>
            ) : null}
            {onOpenUnitCharges ? (
              <Button onClick={() => onOpenUnitCharges(selectedUnit.unit_id)} variant="ghost">
                Ver cargos
              </Button>
            ) : null}
            {onOpenUnitPayments ? (
              <Button onClick={() => onOpenUnitPayments(selectedUnit.unit_id)} variant="ghost">
                Ver pagos
              </Button>
            ) : null}
            {manage && toCents(selectedUnit.outstanding) > 0 ? (
              <Button
                disabled={busy === `reminder:${selectedUnit.unit_id}`}
                onClick={() => void sendReminders(selectedUnit)}
                variant="secondary"
              >
                Enviar recordatorio
              </Button>
            ) : null}
            {manage &&
            toCents(selectedUnit.available_credit) > 0 &&
            toCents(selectedUnit.outstanding) > 0 ? (
              <Button
                onClick={() => {
                  setApplying({ unitId: selectedUnit.unit_id });
                  setSelectedUnit(null);
                }}
              >
                Aplicar saldo a favor
              </Button>
            ) : null}
          </DialogFooter>
        </Dialog>
      ) : null}

      {applying ? (
        <CreditApplicationDialog
          condominiumId={condominiumId}
          currencyCode={currency}
          onClose={() => setApplying(null)}
          onProposed={async () => {
            setApplying(null);
            setMessage('Propuesta registrada. Otra persona autorizada debe aprobarla.');
            await refresh();
          }}
          requestId={applying.requestId}
          session={session}
          unitId={applying.unitId}
          unitLabel={unitLabel(applying.unitId)}
        />
      ) : null}

      {decision ? (
        <ConfirmDialog
          busy={busy === `${decision.action}:${decision.proposal.proposalId}`}
          confirmLabel={
            decision.action === 'approve'
              ? 'Aprobar y aplicar'
              : decision.action === 'reverse'
                ? 'Reversar aplicación'
                : decision.proposal.proposedBy === session.user.id
                  ? 'Cancelar propuesta'
                  : 'Rechazar propuesta'
          }
          description={
            decision.action === 'approve'
              ? `Se aplicarán ${money(fromCents(decision.proposal.totalCents), decision.proposal.currencyCode)} del saldo a favor de ${unitLabel(decision.proposal.unitId)}. No se registra un ingreso ni un movimiento bancario.`
              : decision.action === 'reverse'
                ? 'Se registrará un reverso compensatorio: el saldo vuelve a estar disponible y los cargos vuelven a quedar pendientes.'
                : 'La propuesta se descarta sin mover dinero.'
          }
          destructive={decision.action === 'reverse'}
          onCancel={() => {
            setDecision(null);
            setReason('');
          }}
          onConfirm={() => void decide()}
          title={
            decision.action === 'approve'
              ? 'Aprobar aplicación de saldo'
              : decision.action === 'reverse'
                ? 'Reversar aplicación de saldo'
                : 'Descartar propuesta'
          }
        >
          {decision.action !== 'approve' ? (
            <Field label="Motivo documentado" required>
              <textarea
                className="input"
                maxLength={1000}
                onChange={(event) => setReason(event.target.value)}
                rows={3}
                value={reason}
              />
            </Field>
          ) : null}
        </ConfirmDialog>
      ) : null}

      {dismissing ? (
        <ConfirmDialog
          busy={busy === `dismiss:${dismissing.id}`}
          confirmLabel="Descartar solicitud"
          description="El residente verá que su solicitud fue atendida sin aplicación."
          onCancel={() => {
            setDismissing(null);
            setReason('');
          }}
          onConfirm={() => void dismiss()}
          title="Descartar solicitud"
        >
          <Field label="Motivo documentado" required>
            <textarea
              className="input"
              maxLength={500}
              onChange={(event) => setReason(event.target.value)}
              rows={3}
              value={reason}
            />
          </Field>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
