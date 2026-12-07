import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { Session } from '@supabase/supabase-js';
import { ConfirmDialog, Dialog, DialogBody, DialogFooter } from '../../components/Dialog';
import { Drawer } from '../../components/Drawer';
import { FormActions, FormGrid, FormSection } from '../../components/FormLayout';
import {
  Badge,
  Button,
  EmptyState,
  Field,
  InfoHint,
  Select,
  Skeleton,
  Surface,
} from '../../components/ui';
import { CheckCircleIcon, FeesIcon, ReportsIcon } from '../../components/icons';
import {
  DataTable,
  DataToolbar,
  DataWorkspace,
  KpiCard,
  KpiGrid,
} from '../../components/WorkspaceUi';
import { apiCachedRequest, apiRequest } from '../../lib/api';
import { useUrlViewToken } from '../../lib/url-view-state';
import type { ChargeConcept } from '../../lib/receivables';
import { unitReferenceLabel } from '../../lib/unit-domain';
import { validateRecurringPlanDraft } from './recurring-plan-validation';
import { previewAllocation, upcomingPeriods } from './recurring-plan-preview';

type Props = {
  condominiumId: string;
  session: Session;
  concepts: ChargeConcept[];
  canManage: boolean;
  onLedgerChanged: () => void;
  onCreateConcept: () => void;
};

type FinancialScopeKind = 'condominium' | 'building' | 'custom';
type Distribution = 'fixed_per_unit' | 'participation_percentage';
type RunStatus = 'scheduled' | 'pending_review' | 'posted' | 'cancelled';

type FinancialScope = {
  id: string;
  kind: FinancialScopeKind;
  building_id: string | null;
  code: string;
  name: string;
  is_active: boolean;
  financial_scope_units?: { unit_id: string }[];
};

type RecurringPlan = {
  id: string;
  concept_id: string;
  financial_scope_id: string;
  name: string;
  distribution: Distribution;
  amount: string | number;
  currency_code: string;
  issue_day: number;
  due_day: number;
  starts_on: string;
  ends_on: string | null;
  status: 'active' | 'inactive';
};

type Allocation = {
  unit_id: string;
  unit_code: string;
  amount: string | number;
  participation_percentage?: string;
};

type RecurringRun = {
  id: string;
  plan_id: string;
  period: string;
  issue_date: string;
  due_date: string;
  currency_code: string;
  status: RunStatus;
  distribution_snapshot: Allocation[] | null;
  total_amount: string | number | null;
  charge_batch_id: string | null;
  recurring_charge_run_governance_events?: RunGovernanceEvent[];
};

type RunGovernanceEvent = {
  id: string;
  action: 'returned_for_correction' | 'cancelled';
  reason: string;
  actor_id: string;
  created_at: string;
};

type Building = { id: string; name: string };
type Unit = {
  id: string;
  code: string;
  building_id: string | null;
  ownership_percentage: string | number | null;
  status: string;
};

type ScopeForm = {
  kind: FinancialScopeKind;
  code: string;
  name: string;
  buildingId: string;
  unitIds: string[];
  isActive: boolean;
};

type PlanForm = {
  conceptId: string;
  financialScopeId: string;
  name: string;
  distribution: Distribution;
  amount: string;
  currencyCode: string;
  startsOn: string;
  endsOn: string;
  issueDay: string;
  dueDay: string;
};

const currentMonthStart = () => {
  const today = new Date();
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-01`;
};

const initialScopeForm: ScopeForm = {
  kind: 'condominium',
  code: 'general',
  name: 'Condominio general',
  buildingId: '',
  unitIds: [],
  isActive: true,
};

// Editing reuses the create form, so an existing scope has to be projected back onto the same
// shape the drawer already knows how to render.
const scopeFormFromScope = (scope: FinancialScope): ScopeForm => ({
  kind: scope.kind,
  code: scope.code,
  name: scope.name,
  buildingId: scope.building_id ?? '',
  unitIds: (scope.financial_scope_units ?? []).map((membership) => membership.unit_id),
  isActive: scope.is_active,
});

const scopeKindLabels: Record<FinancialScopeKind, string> = {
  condominium: 'Todo el condominio',
  building: 'Un edificio',
  custom: 'Grupo personalizado de unidades',
};

const initialPlanForm = (concepts: ChargeConcept[], scopes: FinancialScope[]): PlanForm => {
  const concept = concepts.find(
    (item) => item.is_active !== false && item.category === 'regular_dues',
  );
  const scope =
    scopes.find((item) => item.is_active && item.kind === 'condominium') ??
    scopes.find((item) => item.is_active);
  return {
    conceptId: concept?.id ?? '',
    financialScopeId: scope?.id ?? '',
    name: concept?.name ? `${concept.name} mensual` : 'Cuota ordinaria mensual',
    distribution: 'participation_percentage',
    amount: String(concept?.default_amount ?? ''),
    currencyCode: concept?.default_currency_code ?? 'USD',
    startsOn: currentMonthStart(),
    endsOn: '',
    issueDay: '1',
    dueDay: '10',
  };
};

const planFormFromPlan = (plan: RecurringPlan): PlanForm => ({
  conceptId: plan.concept_id,
  financialScopeId: plan.financial_scope_id,
  name: plan.name,
  distribution: plan.distribution,
  amount: String(plan.amount),
  currencyCode: plan.currency_code,
  startsOn: plan.starts_on,
  endsOn: plan.ends_on ?? '',
  issueDay: String(plan.issue_day),
  dueDay: String(plan.due_day),
});

const addMonth = (period: string) => {
  const [year, month] = period.split('-').map(Number);
  const next = new Date(Date.UTC(year ?? 0, month ?? 0, 1));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}`;
};

const startPeriod = (startsOn: string) => startsOn.slice(0, 7);

const money = (amount: string | number | null, currency: string) => {
  if (amount === null || amount === '') return `— ${currency}`;
  const value = Number(amount);
  return Number.isFinite(value)
    ? new Intl.NumberFormat('es-VE', {
        style: 'currency',
        currency,
        minimumFractionDigits: 2,
      }).format(value)
    : `${amount} ${currency}`;
};

const statusLabel: Record<RunStatus, string> = {
  scheduled: 'Programada',
  pending_review: 'Por aprobar',
  posted: 'Publicada',
  cancelled: 'Cancelada',
};

const runStatusOrder: Record<RunStatus, number> = {
  pending_review: 0,
  scheduled: 1,
  posted: 2,
  cancelled: 3,
};

const statusTone = (status: RunStatus) => {
  if (status === 'posted') return 'success' as const;
  if (status === 'pending_review') return 'warning' as const;
  if (status === 'scheduled') return 'info' as const;
  return 'neutral' as const;
};

export function RecurringDuesWorkspace({
  condominiumId,
  session,
  concepts,
  canManage,
  onLedgerChanged,
  onCreateConcept,
}: Props) {
  const [scopes, setScopes] = useState<FinancialScope[]>([]);
  const [plans, setPlans] = useState<RecurringPlan[]>([]);
  const [runs, setRuns] = useState<RecurringRun[]>([]);
  const [buildings, setBuildings] = useState<Building[]>([]);
  const [units, setUnits] = useState<Unit[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');
  // Epic #515 points 11/27: the plan editor is a full page inside the module, kept in the URL
  // (`?plan=new` or `?plan=<id>`) so reload and back/forward behave like any other page.
  const [planEditor, openPlanEditor, closePlanEditor] = useUrlViewToken('plan');
  const planDrawerOpen = Boolean(planEditor);
  const planEditorInitializedFor = useRef('');
  const [editingPlanId, setEditingPlanId] = useState('');
  const [runFilter, setRunFilter] = useState<RunStatus | ''>('');
  const [planFilter, setPlanFilter] = useState('');
  const [runQuery, setRunQuery] = useState('');
  const [detailRunId, setDetailRunId] = useState('');
  const [scopeDrawerOpen, setScopeDrawerOpen] = useState(false);
  const [scopeView, setScopeView] = useState<'catalog' | 'form'>('catalog');
  const [editingScopeId, setEditingScopeId] = useState('');
  const [runToPost, setRunToPost] = useState<RecurringRun | null>(null);
  const [runToGovern, setRunToGovern] = useState<{
    run: RecurringRun;
    action: 'return-for-correction' | 'cancel';
  } | null>(null);
  const [governanceReason, setGovernanceReason] = useState('');
  const [planToStop, setPlanToStop] = useState<RecurringPlan | null>(null);
  const [scopeForm, setScopeForm] = useState<ScopeForm>(initialScopeForm);
  const [planForm, setPlanForm] = useState<PlanForm>(() => initialPlanForm(concepts, []));

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [nextScopes, nextPlans, nextRuns, nextBuildings, nextUnits] = await Promise.all([
        apiRequest<FinancialScope[]>(`/v1/condominiums/${condominiumId}/financial-scopes`, session),
        apiRequest<RecurringPlan[]>(
          `/v1/condominiums/${condominiumId}/recurring-charge-plans`,
          session,
        ),
        apiRequest<RecurringRun[]>(
          `/v1/condominiums/${condominiumId}/recurring-charge-runs`,
          session,
        ),
        apiCachedRequest<Building[]>(`/v1/condominiums/${condominiumId}/buildings`, session),
        apiCachedRequest<Unit[]>(`/v1/condominiums/${condominiumId}/units`, session),
      ]);
      setScopes(nextScopes);
      setPlans(nextPlans);
      setRuns(nextRuns);
      setBuildings(nextBuildings);
      setUnits(nextUnits);
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : 'No se pudieron cargar las cuotas recurrentes.',
      );
    } finally {
      setLoading(false);
    }
  }, [condominiumId, session]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setEditingPlanId('');
    setScopeDrawerOpen(false);
    setRunToPost(null);
    setRunToGovern(null);
    setGovernanceReason('');
    setDetailRunId('');
  }, [condominiumId]);

  const activeScopes = useMemo(() => scopes.filter((scope) => scope.is_active), [scopes]);
  const activeConcepts = useMemo(
    () => concepts.filter((concept) => concept.is_active !== false),
    [concepts],
  );
  const ordinaryConcepts = useMemo(
    () => activeConcepts.filter((concept) => concept.category === 'regular_dues'),
    [activeConcepts],
  );
  const selectedPlanConcept = useMemo(
    () => concepts.find((concept) => concept.id === planForm.conceptId),
    [concepts, planForm.conceptId],
  );
  const planValidation = useMemo(
    () => validateRecurringPlanDraft(planForm, selectedPlanConcept?.category),
    [planForm, selectedPlanConcept?.category],
  );
  const activePlans = plans.filter((plan) => plan.status === 'active');
  // A stopped plan still owns published history, so it stays listed instead of vanishing.
  const visiblePlans = [...plans].sort((left, right) =>
    left.status === right.status
      ? left.name.localeCompare(right.name)
      : left.status === 'active'
        ? -1
        : 1,
  );
  const pendingRuns = runs.filter((run) => run.status === 'pending_review');
  const scheduledRuns = runs.filter((run) => run.status === 'scheduled');
  const postedRuns = runs.filter((run) => run.status === 'posted');
  const latestGovernanceEvent = (run: RecurringRun) =>
    (run.recurring_charge_run_governance_events ?? [])[0];

  const planById = useMemo(() => new Map(plans.map((plan) => [plan.id, plan])), [plans]);
  const conceptById = useMemo(
    () => new Map(concepts.map((concept) => [concept.id, concept])),
    [concepts],
  );
  const scopeById = useMemo(() => new Map(scopes.map((scope) => [scope.id, scope])), [scopes]);
  const buildingNameById = useMemo(
    () => Object.fromEntries(buildings.map((building) => [building.id, building.name])),
    [buildings],
  );
  const unitById = useMemo(() => new Map(units.map((unit) => [unit.id, unit])), [units]);
  // A reviewed allocation is frozen, so the backend refuses scope edits while one is open. Surface
  // that up front instead of letting the administrator discover it after filling the form.
  const scopesWithPendingReview = useMemo(() => {
    const blocked = new Set<string>();
    runs
      .filter((run) => run.status === 'pending_review')
      .forEach((run) => {
        const plan = plans.find((item) => item.id === run.plan_id);
        if (plan) blocked.add(plan.financial_scope_id);
      });
    return blocked;
  }, [plans, runs]);
  const unitLabel = useCallback(
    (unitId: string) => {
      const unit = unitById.get(unitId);
      if (!unit) return 'Unidad no disponible';
      return unitReferenceLabel({
        code: unit.code,
        buildingName: unit.building_id ? (buildingNameById[unit.building_id] ?? null) : null,
      });
    },
    [buildingNameById, unitById],
  );
  const describeScope = useCallback(
    (scope: FinancialScope) => {
      if (scope.kind === 'building')
        return scope.building_id
          ? `Edificio · ${buildingNameById[scope.building_id] ?? 'Edificio no disponible'}`
          : 'Edificio · sin asignar';
      if (scope.kind === 'custom') {
        const members = scope.financial_scope_units ?? [];
        if (!members.length) return 'Grupo personalizado · sin unidades';
        const names = members.slice(0, 3).map((member) => unitLabel(member.unit_id));
        const rest = members.length - names.length;
        return `${members.length} unidad(es) · ${names.join(', ')}${rest > 0 ? ` y ${rest} más` : ''}`;
      }
      return 'Todo el condominio';
    },
    [buildingNameById, unitLabel],
  );

  const closePlanDrawer = () => {
    closePlanEditor();
    setEditingPlanId('');
  };

  const openPlanDrawer = () => {
    setEditingPlanId('');
    openPlanEditor('new');
  };

  const openEditPlanDrawer = (plan: RecurringPlan) => openPlanEditor(plan.id);

  // Prefill the editor for whatever the URL asks for, once the plans are known. A plan that can
  // no longer be edited (stopped, or with a period under review) closes the editor and says why.
  useEffect(() => {
    if (!planEditor) {
      planEditorInitializedFor.current = '';
      return;
    }
    if (loading || planEditorInitializedFor.current === planEditor) return;
    planEditorInitializedFor.current = planEditor;
    if (planEditor === 'new') {
      setEditingPlanId('');
      setPlanForm(initialPlanForm(concepts, activeScopes));
      return;
    }
    const plan = plans.find((item) => item.id === planEditor);
    const underReview = runs.some(
      (run) => run.plan_id === planEditor && run.status === 'pending_review',
    );
    if (!plan || plan.status !== 'active' || underReview) {
      closePlanEditor();
      setEditingPlanId('');
      setError(
        !plan
          ? 'La cuota solicitada no está disponible en este condominio.'
          : underReview
            ? 'Primero resuelve la cuota pendiente de revisión.'
            : 'Reactiva la cuota para poder editar su configuración.',
      );
      return;
    }
    setEditingPlanId(plan.id);
    setPlanForm(planFormFromPlan(plan));
  }, [activeScopes, closePlanEditor, concepts, loading, planEditor, plans, runs]);

  useEffect(() => {
    if (!planDrawerOpen || editingPlanId || !ordinaryConcepts.length) return;
    setPlanForm((current) => {
      if (ordinaryConcepts.some((concept) => concept.id === current.conceptId)) return current;
      const concept = ordinaryConcepts[0];
      if (!concept) return current;
      return {
        ...current,
        conceptId: concept.id,
        name: current.name === 'Cuota ordinaria mensual' ? `${concept.name} mensual` : current.name,
        amount: String(concept.default_amount ?? current.amount),
        currencyCode: concept.default_currency_code ?? current.currencyCode,
      };
    });
  }, [editingPlanId, ordinaryConcepts, planDrawerOpen]);

  const openCreateScopeDrawer = () => {
    setEditingScopeId('');
    setScopeForm(initialScopeForm);
    setScopeView('form');
    setScopeDrawerOpen(true);
  };

  const openEditScopeDrawer = (scope: FinancialScope) => {
    setEditingScopeId(scope.id);
    setScopeForm(scopeFormFromScope(scope));
    setScopeView('form');
    setScopeDrawerOpen(true);
  };

  const openScopeCatalog = () => {
    setEditingScopeId('');
    setScopeView('catalog');
    setScopeDrawerOpen(true);
  };

  const closeScopeDrawer = () => {
    setScopeDrawerOpen(false);
    setScopeView('catalog');
    setEditingScopeId('');
    setScopeForm(initialScopeForm);
  };

  const saveScope = async (event: FormEvent) => {
    event.preventDefault();
    setBusyId('scope');
    setError('');
    const editing = Boolean(editingScopeId);
    try {
      await apiRequest(
        editing
          ? `/v1/condominiums/${condominiumId}/financial-scopes/${editingScopeId}`
          : `/v1/condominiums/${condominiumId}/financial-scopes`,
        session,
        {
          method: editing ? 'PATCH' : 'POST',
          body: JSON.stringify({
            code: scopeForm.code,
            name: scopeForm.name,
            kind: scopeForm.kind,
            ...(scopeForm.kind === 'building' ? { buildingId: scopeForm.buildingId } : {}),
            ...(scopeForm.kind === 'custom' ? { unitIds: scopeForm.unitIds } : {}),
            // Creation is always born active; the flag only becomes an operator decision on edit.
            ...(editing ? { isActive: scopeForm.isActive } : {}),
          }),
        },
      );
      setEditingScopeId('');
      setScopeForm(initialScopeForm);
      setScopeView('catalog');
      await load();
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : editing
            ? 'No se pudo actualizar el ámbito.'
            : 'No se pudo crear el ámbito.',
      );
    } finally {
      setBusyId('');
    }
  };

  const savePlan = async (event: FormEvent) => {
    event.preventDefault();
    const validation = validateRecurringPlanDraft(planForm, selectedPlanConcept?.category);
    if (!validation.valid) {
      setError('Revisa los campos marcados antes de guardar el plan.');
      return;
    }
    setBusyId('plan');
    setError('');
    const path = editingPlanId
      ? `/v1/condominiums/${condominiumId}/recurring-charge-plans/${editingPlanId}`
      : `/v1/condominiums/${condominiumId}/recurring-charge-plans`;
    try {
      await apiRequest(path, session, {
        method: editingPlanId ? 'PATCH' : 'POST',
        body: JSON.stringify({
          conceptId: planForm.conceptId,
          financialScopeId: planForm.financialScopeId,
          name: planForm.name,
          distribution: planForm.distribution,
          amount: planForm.amount,
          currencyCode: planForm.currencyCode.toUpperCase(),
          startsOn: planForm.startsOn,
          ...(planForm.endsOn ? { endsOn: planForm.endsOn } : {}),
          issueDay: Number(planForm.issueDay),
          dueDay: Number(planForm.dueDay),
        }),
      });
      closePlanDrawer();
      await load();
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : editingPlanId
            ? 'No se pudieron guardar los cambios de la cuota recurrente.'
            : 'No se pudo crear la cuota recurrente.',
      );
    } finally {
      setBusyId('');
    }
  };

  const scheduleNext = async (plan: RecurringPlan) => {
    const periods = runs
      .filter((run) => run.plan_id === plan.id)
      .map((run) => run.period)
      .sort();
    const nextPeriod = periods.length
      ? addMonth(periods[periods.length - 1]!)
      : startPeriod(plan.starts_on);
    setBusyId(`schedule:${plan.id}`);
    setError('');
    try {
      await apiRequest(
        `/v1/condominiums/${condominiumId}/recurring-charge-plans/${plan.id}/runs`,
        session,
        { method: 'POST', body: JSON.stringify({ period: nextPeriod }) },
      );
      await load();
    } catch (requestError) {
      setError(
        requestError instanceof Error ? requestError.message : 'No se pudo programar el período.',
      );
    } finally {
      setBusyId('');
    }
  };

  const setPlanStatus = async (plan: RecurringPlan, isActive: boolean) => {
    setBusyId(`status:${plan.id}`);
    setError('');
    try {
      await apiRequest(
        `/v1/condominiums/${condominiumId}/recurring-charge-plans/${plan.id}/status`,
        session,
        { method: 'PATCH', body: JSON.stringify({ isActive }) },
      );
      setPlanToStop(null);
      await load();
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : isActive
            ? 'No se pudo reactivar la cuota.'
            : 'No se pudo detener la cuota.',
      );
    } finally {
      setBusyId('');
    }
  };

  const prepareRun = async (run: RecurringRun) => {
    setBusyId(`prepare:${run.id}`);
    setError('');
    try {
      await apiRequest(
        `/v1/condominiums/${condominiumId}/recurring-charge-runs/${run.id}/prepare`,
        session,
        { method: 'POST' },
      );
      setDetailRunId(run.id);
      await load();
    } catch (requestError) {
      setError(
        requestError instanceof Error ? requestError.message : 'No se pudo preparar la cuota.',
      );
    } finally {
      setBusyId('');
    }
  };

  const postRun = async (run: RecurringRun) => {
    setBusyId(`post:${run.id}`);
    setError('');
    try {
      await apiRequest(
        `/v1/condominiums/${condominiumId}/recurring-charge-runs/${run.id}/post`,
        session,
        { method: 'POST' },
      );
      setRunToPost(null);
      setDetailRunId('');
      onLedgerChanged();
      await load();
    } catch (requestError) {
      setError(
        requestError instanceof Error ? requestError.message : 'No se pudo publicar la cuota.',
      );
    } finally {
      setBusyId('');
    }
  };

  const openGovernanceDialog = (run: RecurringRun, action: 'return-for-correction' | 'cancel') => {
    setGovernanceReason('');
    setRunToGovern({ run, action });
  };

  const governRun = async () => {
    if (!runToGovern || !governanceReason.trim()) {
      setError('Documenta el motivo antes de continuar.');
      return;
    }
    const { run, action } = runToGovern;
    setBusyId(`${action}:${run.id}`);
    setError('');
    const path =
      action === 'cancel'
        ? `/v1/condominiums/${condominiumId}/recurring-charge-runs/${run.id}/cancel`
        : `/v1/condominiums/${condominiumId}/recurring-charge-runs/${run.id}/return-for-correction`;
    try {
      await apiRequest(path, session, {
        method: 'POST',
        body: JSON.stringify({ reason: governanceReason.trim() }),
      });
      setRunToGovern(null);
      setGovernanceReason('');
      setDetailRunId(action === 'return-for-correction' ? run.id : '');
      await load();
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : 'No se pudo registrar la decisión del período.',
      );
    } finally {
      setBusyId('');
    }
  };

  const normalizedRunQuery = runQuery.trim().toLowerCase();
  // One list for every period, most urgent first: what needs review, what is coming, history.
  const visibleRuns = runs
    .filter((run) => !runFilter || run.status === runFilter)
    .filter((run) => !planFilter || run.plan_id === planFilter)
    .filter(
      (run) =>
        !normalizedRunQuery ||
        `${planById.get(run.plan_id)?.name ?? ''} ${run.period}`
          .toLowerCase()
          .includes(normalizedRunQuery),
    )
    .sort(
      (left, right) =>
        runStatusOrder[left.status] - runStatusOrder[right.status] ||
        (left.status === 'scheduled'
          ? left.period.localeCompare(right.period)
          : right.period.localeCompare(left.period)),
    );
  const detailRun = runs.find((run) => run.id === detailRunId);
  const toggleRunFilter = (status: RunStatus) =>
    setRunFilter((current) => (current === status ? '' : status));
  const selectedScope = scopeById.get(planForm.financialScopeId);
  const allocationPreview = previewAllocation(
    planForm.distribution,
    planForm.amount,
    selectedScope,
    units,
  );
  const calendarPreview = upcomingPeriods(
    planForm.startsOn,
    planForm.endsOn,
    Number(planForm.issueDay),
    Number(planForm.dueDay),
  );
  const previewCurrency = /^[A-Z]{3}$/.test(planForm.currencyCode) ? planForm.currencyCode : 'USD';

  if (!canManage) return null;

  if (planDrawerOpen) {
    return (
      <section
        aria-labelledby="recurring-plan-title"
        className="ux-task-page recurring-dues-plan-page"
      >
        <TaskPageHeading
          intro={
            editingPlanId
              ? 'Actualiza la configuración para períodos no publicados. La historia financiera ya publicada no se reescribe.'
              : 'Habitta crea el primer período como programado. Nada se carga a las unidades hasta que revises el reparto y publiques la ocurrencia.'
          }
          onBack={closePlanDrawer}
          title={editingPlanId ? 'Editar cuota ordinaria' : 'Nueva cuota recurrente'}
        />
        {error ? (
          <div className="recurring-dues-alert" role="alert">
            {error}
          </div>
        ) : null}
        <form className="recurring-dues-form ux-form" onSubmit={(event) => void savePlan(event)}>
          <div className="ux-task-page__layout">
            <div className="recurring-dues-plan-page__main">
              <FormSection
                actions={
                  ordinaryConcepts.length ? (
                    <Button onClick={onCreateConcept} size="sm" type="button" variant="secondary">
                      Nuevo concepto
                    </Button>
                  ) : undefined
                }
                description="Define qué se cobra y a qué ámbito financiero se aplicará."
                title="Definición"
                variant="card"
              >
                <FormGrid>
                  {ordinaryConcepts.length ? (
                    <Field error={planValidation.errors.conceptId} label="Concepto" required>
                      <Select
                        required
                        value={planForm.conceptId}
                        onChange={(event) =>
                          setPlanForm((current) => ({ ...current, conceptId: event.target.value }))
                        }
                      >
                        <option value="">Selecciona un concepto</option>
                        {selectedPlanConcept && selectedPlanConcept.category !== 'regular_dues' ? (
                          <option disabled value={selectedPlanConcept.id}>
                            {selectedPlanConcept.name} (concepto histórico no apto para cuota
                            ordinaria)
                          </option>
                        ) : null}
                        {ordinaryConcepts.map((concept) => (
                          <option key={concept.id} value={concept.id}>
                            {concept.name}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  ) : (
                    <div className="recurring-dues-concept-empty" role="status">
                      <div>
                        <strong>Concepto</strong>
                        <span>
                          Crea un concepto de cuota regular. Los conceptos extraordinarios y
                          puntuales se registran desde sus propios flujos.
                        </span>
                      </div>
                      <Button onClick={onCreateConcept} size="sm" type="button" variant="secondary">
                        Crear primer concepto
                      </Button>
                    </div>
                  )}
                  <Field
                    error={planValidation.errors.financialScopeId}
                    label="Ámbito financiero"
                    required
                  >
                    <Select
                      required
                      value={planForm.financialScopeId}
                      onChange={(event) =>
                        setPlanForm((current) => ({
                          ...current,
                          financialScopeId: event.target.value,
                        }))
                      }
                    >
                      <option value="">Selecciona un ámbito</option>
                      {activeScopes.map((scope) => (
                        <option key={scope.id} value={scope.id}>
                          {scope.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </FormGrid>
                <Field error={planValidation.errors.name} label="Nombre del plan" required>
                  <input
                    className="input"
                    maxLength={160}
                    onChange={(event) =>
                      setPlanForm((current) => ({ ...current, name: event.target.value }))
                    }
                    required
                    value={planForm.name}
                  />
                </Field>
              </FormSection>

              <FormSection
                description={
                  planForm.distribution === 'participation_percentage'
                    ? 'El presupuesto total del período se reparte proporcionalmente según la alícuota de cada unidad.'
                    : 'Cada unidad del ámbito recibe exactamente el mismo monto.'
                }
                title="Reparto y monto"
                variant="card"
              >
                <FormGrid columns={3}>
                  <Field label="Distribución" required>
                    <Select
                      value={planForm.distribution}
                      onChange={(event) =>
                        setPlanForm((current) => ({
                          ...current,
                          distribution: event.target.value as Distribution,
                        }))
                      }
                    >
                      <option value="participation_percentage">Por alícuota / participación</option>
                      <option value="fixed_per_unit">Monto fijo por unidad</option>
                    </Select>
                  </Field>
                  <Field
                    error={planValidation.errors.amount}
                    label={
                      planForm.distribution === 'participation_percentage'
                        ? 'Presupuesto total por período'
                        : 'Monto por unidad'
                    }
                    required
                  >
                    <input
                      className="input"
                      inputMode="decimal"
                      onChange={(event) =>
                        setPlanForm((current) => ({ ...current, amount: event.target.value }))
                      }
                      pattern="^(0|[1-9][0-9]*)(\.[0-9]{1,2})?$"
                      placeholder="0.00"
                      required
                      value={planForm.amount}
                    />
                  </Field>
                  <Field error={planValidation.errors.currencyCode} label="Moneda" required>
                    <input
                      className="input"
                      maxLength={3}
                      minLength={3}
                      onChange={(event) =>
                        setPlanForm((current) => ({
                          ...current,
                          currencyCode: event.target.value.toUpperCase(),
                        }))
                      }
                      pattern="[A-Z]{3}"
                      required
                      value={planForm.currencyCode}
                    />
                  </Field>
                </FormGrid>
              </FormSection>

              <FormSection
                description="Configura el ciclo mensual y por cuánto tiempo estará vigente el plan."
                title="Calendario"
                variant="card"
              >
                <FormGrid>
                  <Field error={planValidation.errors.issueDay} label="Día de emisión" required>
                    <input
                      className="input"
                      max="28"
                      min="1"
                      onChange={(event) =>
                        setPlanForm((current) => ({ ...current, issueDay: event.target.value }))
                      }
                      required
                      type="number"
                      value={planForm.issueDay}
                    />
                  </Field>
                  <Field error={planValidation.errors.dueDay} label="Día de vencimiento" required>
                    <input
                      className="input"
                      max="28"
                      min={Number(planForm.issueDay) || 1}
                      onChange={(event) =>
                        setPlanForm((current) => ({ ...current, dueDay: event.target.value }))
                      }
                      required
                      type="number"
                      value={planForm.dueDay}
                    />
                  </Field>
                </FormGrid>
                <FormGrid>
                  <Field error={planValidation.errors.startsOn} label="Comienza" required>
                    <input
                      className="input"
                      onChange={(event) =>
                        setPlanForm((current) => ({ ...current, startsOn: event.target.value }))
                      }
                      required
                      type="date"
                      value={planForm.startsOn}
                    />
                  </Field>
                  <Field
                    error={planValidation.errors.endsOn}
                    hint="Opcional. Déjalo vacío para una cuota recurrente indefinida."
                    label="Finaliza"
                  >
                    <input
                      className="input"
                      min={planForm.startsOn}
                      onChange={(event) =>
                        setPlanForm((current) => ({ ...current, endsOn: event.target.value }))
                      }
                      type="date"
                      value={planForm.endsOn}
                    />
                  </Field>
                </FormGrid>
              </FormSection>
            </div>
            <aside aria-label="Previsualización" className="ux-task-page__aside">
              <Surface className="recurring-dues-preview">
                <h3>Calendario de los próximos períodos</h3>
                {calendarPreview.length ? (
                  <ol className="recurring-dues-preview__calendar">
                    {calendarPreview.map((item) => (
                      <li key={item.period}>
                        <strong>{item.period}</strong>
                        <span>
                          Emisión {item.issueDate} · vence {item.dueDate}
                        </span>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="recurring-dues-muted">
                    Completa la fecha de inicio y los días de emisión y vencimiento.
                  </p>
                )}
              </Surface>
              <Surface className="recurring-dues-preview">
                <h3>
                  Reparto estimado por período
                  <InfoHint label="Cómo se calcula el reparto estimado">
                    Usa las unidades activas del ámbito y sus alícuotas actuales. El reparto
                    definitivo se congela al preparar cada período y puedes revisarlo antes de
                    publicarlo.
                  </InfoHint>
                </h3>
                {allocationPreview.ok ? (
                  <>
                    <p className="recurring-dues-preview__total">
                      {allocationPreview.rows.length} unidad(es) ·{' '}
                      <strong>{money(allocationPreview.totalCents / 100, previewCurrency)}</strong>{' '}
                      por período
                    </p>
                    <div className="recurring-dues-preview__rows">
                      {allocationPreview.rows.slice(0, 12).map((row) => (
                        <div key={row.unitId}>
                          <span>{unitLabel(row.unitId)}</span>
                          <small>
                            {row.percentage === null ? 'Monto fijo' : `Alícuota ${row.percentage}%`}
                          </small>
                          <b>{money(row.cents / 100, previewCurrency)}</b>
                        </div>
                      ))}
                      {allocationPreview.rows.length > 12 ? (
                        <p className="recurring-dues-muted">
                          y {allocationPreview.rows.length - 12} unidad(es) más.
                        </p>
                      ) : null}
                    </div>
                  </>
                ) : (
                  <p className="recurring-dues-plan-warning" role="note">
                    {allocationPreview.reason === 'no_units'
                      ? 'El ámbito elegido no tiene unidades activas.'
                      : allocationPreview.reason === 'missing_percentage'
                        ? 'Hay unidades del ámbito sin alícuota configurada; el reparto por alícuota no podrá prepararse.'
                        : 'Indica un monto válido para ver el reparto.'}
                  </p>
                )}
              </Surface>
              <div className="recurring-dues-safety-note">
                <strong>Control financiero</strong>
                <span>
                  {editingPlanId
                    ? 'Los cambios afectan períodos no publicados. Las cuotas ya publicadas conservan sus importes, fechas y cuentas por cobrar originales.'
                    : 'Crear el plan no publica deuda. La distribución del período se congela en “Por aprobar” y después exige una acción separada para entrar al libro.'}
                </span>
              </div>
            </aside>
          </div>
          <FormActions sticky>
            <Button onClick={closePlanDrawer} type="button" variant="secondary">
              Cancelar
            </Button>
            <Button disabled={busyId === 'plan' || !planValidation.valid} type="submit">
              {busyId === 'plan'
                ? editingPlanId
                  ? 'Guardando…'
                  : 'Creando…'
                : editingPlanId
                  ? 'Guardar cambios'
                  : 'Crear y programar'}
            </Button>
          </FormActions>
        </form>
      </section>
    );
  }

  return (
    <div className="recurring-dues-workspace">
      <div className="recurring-dues-heading">
        <div>
          <span className="receivables-kicker">Operación mensual</span>
          <h2>
            Cuotas ordinarias recurrentes
            <InfoHint label="Cómo funcionan las cuotas ordinarias recurrentes">
              Configura la cuota una vez. Cada período se programa, se congela para revisión y solo
              entra en cartera después de una aprobación explícita.
            </InfoHint>
          </h2>
        </div>
        <div className="recurring-dues-actions">
          <Button onClick={openScopeCatalog} size="sm" variant="secondary">
            Ámbitos financieros
          </Button>
          <Button disabled={!activeScopes.length} onClick={openPlanDrawer} size="sm">
            Nueva cuota ordinaria
          </Button>
        </div>
      </div>

      {error ? (
        <div className="recurring-dues-alert" role="status">
          {error}
        </div>
      ) : null}

      {loading ? (
        <div aria-busy="true" className="recurring-dues-loading">
          <KpiGrid aria-label="Cargando cuotas mensuales">
            {Array.from({ length: 4 }, (_, index) => (
              <Skeleton className="skeleton--card" key={index} />
            ))}
          </KpiGrid>
          <Skeleton className="receivables-panel-skeleton" />
        </div>
      ) : !scopes.length ? (
        <EmptyState
          actionLabel="Crear ámbito general"
          description="Primero define dónde se distribuye la cuota: todo el condominio, un edificio o un grupo de unidades."
          icon={<FeesIcon size={26} />}
          onAction={openCreateScopeDrawer}
          title="Define el primer ámbito financiero"
        />
      ) : (
        <>
          <KpiGrid aria-label="Estado de las cuotas mensuales">
            <KpiCard
              detail="Planes que generan períodos."
              icon={<FeesIcon size={20} />}
              label="Planes activos"
              tone="blue"
              value={String(activePlans.length)}
            />
            <KpiCard
              detail="Reparto congelado, todavía sin deuda."
              icon={<ReportsIcon size={20} />}
              label="Por aprobar"
              onClick={() => toggleRunFilter('pending_review')}
              selected={runFilter === 'pending_review'}
              tone="amber"
              value={String(pendingRuns.length)}
            />
            <KpiCard
              detail="Próximos períodos sin preparar."
              icon={<FeesIcon size={20} />}
              label="Programadas"
              onClick={() => toggleRunFilter('scheduled')}
              selected={runFilter === 'scheduled'}
              tone="navy"
              value={String(scheduledRuns.length)}
            />
            <KpiCard
              detail="Ya en cartera; inmutables."
              icon={<CheckCircleIcon size={20} />}
              label="Publicadas"
              onClick={() => toggleRunFilter('posted')}
              selected={runFilter === 'posted'}
              tone="green"
              value={String(postedRuns.length)}
            />
            <KpiCard
              detail="Sin deuda; decisión trazable."
              icon={<FeesIcon size={20} />}
              label="Canceladas"
              onClick={() => toggleRunFilter('cancelled')}
              selected={runFilter === 'cancelled'}
              tone="red"
              value={String(runs.filter((run) => run.status === 'cancelled').length)}
            />
          </KpiGrid>

          <DataWorkspace aria-label="Períodos de cuotas mensuales">
            <div className="recurring-dues-section__title">
              <div>
                <h3>
                  Períodos
                  <InfoHint label="Qué hace preparar un período">
                    Preparar congela las unidades y alícuotas del período para que puedan revisarse.
                    Publicar crea la deuda en cartera.
                  </InfoHint>
                </h3>
              </div>
              {pendingRuns.length ? (
                <Badge tone="warning">
                  {pendingRuns.length} pendiente{pendingRuns.length === 1 ? '' : 's'} de aprobación
                </Badge>
              ) : null}
            </div>
            <DataToolbar>
              <input
                aria-label="Buscar período o cuota"
                className="input ux-data-search"
                onChange={(event) => setRunQuery(event.target.value)}
                placeholder="Buscar por cuota o período (AAAA-MM)"
                type="search"
                value={runQuery}
              />
              <Select
                aria-label="Estado del período"
                onChange={(event) => setRunFilter(event.target.value as RunStatus | '')}
                value={runFilter}
              >
                <option value="">Todos los estados</option>
                {(Object.keys(statusLabel) as RunStatus[]).map((status) => (
                  <option key={status} value={status}>
                    {statusLabel[status]}
                  </option>
                ))}
              </Select>
              <Select
                aria-label="Cuota"
                onChange={(event) => setPlanFilter(event.target.value)}
                value={planFilter}
              >
                <option value="">Todas las cuotas</option>
                {visiblePlans.map((plan) => (
                  <option key={plan.id} value={plan.id}>
                    {plan.name}
                  </option>
                ))}
              </Select>
              <Button
                disabled={!runFilter && !planFilter && !runQuery}
                onClick={() => {
                  setRunFilter('');
                  setPlanFilter('');
                  setRunQuery('');
                }}
                size="sm"
                variant="secondary"
              >
                Limpiar
              </Button>
            </DataToolbar>
            {visibleRuns.length ? (
              <DataTable caption="Períodos de cuotas mensuales">
                <thead>
                  <tr>
                    <th>Período</th>
                    <th>Emisión</th>
                    <th>Vence</th>
                    <th>Total</th>
                    <th>Estado</th>
                    <th>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleRuns.map((run) => {
                    const plan = planById.get(run.plan_id);
                    const governanceEvent = latestGovernanceEvent(run);
                    return (
                      <tr key={run.id}>
                        <td>
                          <strong>
                            {plan?.name ?? 'Cuota ordinaria'} · {run.period}
                          </strong>
                          {run.status === 'scheduled' && governanceEvent ? (
                            <span className="recurring-dues-governance-event" role="note">
                              Devuelta para corrección · {governanceEvent.reason} ·{' '}
                              {new Date(governanceEvent.created_at).toLocaleString('es-VE')}
                            </span>
                          ) : null}
                          {run.status === 'cancelled' && governanceEvent ? (
                            <span className="recurring-dues-governance-event" role="note">
                              Cancelada · {governanceEvent.reason}
                            </span>
                          ) : null}
                        </td>
                        <td>{run.issue_date}</td>
                        <td>{run.due_date}</td>
                        <td className="ux-data-table__amount">
                          {run.total_amount === null
                            ? '—'
                            : money(run.total_amount, run.currency_code)}
                        </td>
                        <td>
                          <Badge tone={statusTone(run.status)}>{statusLabel[run.status]}</Badge>
                        </td>
                        <td>
                          <span className="ux-data-table__actions">
                            <Button
                              aria-label={`Ver detalle de ${plan?.name ?? 'la cuota'} ${run.period}`}
                              onClick={() => setDetailRunId(run.id)}
                              size="sm"
                              variant="ghost"
                            >
                              Ver detalle
                            </Button>
                            {run.status === 'scheduled' ? (
                              <Button
                                disabled={busyId === `prepare:${run.id}`}
                                onClick={() => void prepareRun(run)}
                                size="sm"
                                variant="secondary"
                              >
                                {busyId === `prepare:${run.id}`
                                  ? 'Preparando…'
                                  : 'Preparar para revisión'}
                              </Button>
                            ) : null}
                            {run.status === 'pending_review' ? (
                              <Button
                                disabled={busyId === `post:${run.id}`}
                                onClick={() => setRunToPost(run)}
                                size="sm"
                              >
                                {busyId === `post:${run.id}` ? 'Publicando…' : 'Aprobar y publicar'}
                              </Button>
                            ) : null}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </DataTable>
            ) : (
              <p className="ux-data-empty">
                {runs.length
                  ? 'Ningún período coincide con los filtros.'
                  : 'Todavía no hay períodos. Crea una cuota ordinaria para programar el primero.'}
              </p>
            )}
          </DataWorkspace>

          <DataWorkspace aria-label="Planes recurrentes">
            <div className="recurring-dues-section__title">
              <div>
                <h3>
                  Planes configurados
                  <InfoHint label="Qué significa el monto de un plan">
                    El monto significa presupuesto total cuando se distribuye por alícuota y monto
                    por unidad cuando es fijo.
                  </InfoHint>
                </h3>
              </div>
            </div>
            {visiblePlans.length ? (
              <DataTable caption="Planes de cuotas ordinarias">
                <thead>
                  <tr>
                    <th>Plan</th>
                    <th>Ámbito y reparto</th>
                    <th>Calendario</th>
                    <th>Monto</th>
                    <th>Estado</th>
                    <th>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {visiblePlans.map((plan) => {
                    const scope = scopeById.get(plan.financial_scope_id);
                    const concept = conceptById.get(plan.concept_id);
                    const hasIncompatibleConcept = concept?.category !== 'regular_dues';
                    const hasPendingReview = pendingRuns.some((run) => run.plan_id === plan.id);
                    const stopped = plan.status !== 'active';
                    return (
                      <tr data-stopped={stopped || undefined} key={plan.id}>
                        <td>
                          <strong>{plan.name}</strong>
                          {hasIncompatibleConcept ? (
                            <span className="recurring-dues-plan-warning" role="note">
                              Concepto histórico no ordinario
                              {concept?.name ? `: ${concept.name}` : ''}. No se crearán períodos
                              nuevos hasta elegir un concepto de cuota regular.
                            </span>
                          ) : (
                            <span>{concept?.name ?? 'Concepto no disponible'}</span>
                          )}
                        </td>
                        <td>
                          {scope?.name ?? 'Ámbito no disponible'}
                          <br />
                          <small>
                            {plan.distribution === 'participation_percentage'
                              ? 'Por alícuota'
                              : 'Monto fijo por unidad'}
                          </small>
                        </td>
                        <td>
                          Emisión día {plan.issue_day} · vence día {plan.due_day}
                          <br />
                          <small>
                            Desde {plan.starts_on}
                            {plan.ends_on ? ` hasta ${plan.ends_on}` : ''}
                          </small>
                        </td>
                        <td className="ux-data-table__amount">
                          {money(plan.amount, plan.currency_code)}
                        </td>
                        <td>
                          <Badge tone={stopped ? 'neutral' : 'success'}>
                            {stopped ? 'Detenida' : 'Activo'}
                          </Badge>
                        </td>
                        <td>
                          <span className="ux-data-table__actions recurring-dues-plan-actions">
                            <Button
                              disabled={hasPendingReview || stopped}
                              onClick={() => openEditPlanDrawer(plan)}
                              size="sm"
                              title={
                                stopped
                                  ? 'Reactiva la cuota para poder editar su configuración.'
                                  : hasPendingReview
                                    ? 'Primero resuelve la cuota pendiente de revisión.'
                                    : hasIncompatibleConcept
                                      ? 'Elige explícitamente un concepto de cuota regular antes de crear otro período.'
                                      : 'Editar configuración de la cuota'
                              }
                              variant="secondary"
                            >
                              Editar
                            </Button>
                            {stopped ? null : (
                              <Button
                                disabled={
                                  hasIncompatibleConcept || busyId === `schedule:${plan.id}`
                                }
                                onClick={() => void scheduleNext(plan)}
                                size="sm"
                                title={
                                  hasIncompatibleConcept
                                    ? 'Este plan conserva un concepto histórico no ordinario. Selecciona una cuota regular antes de programar otro período.'
                                    : 'Programar el siguiente período sin crear deuda todavía'
                                }
                                variant="ghost"
                              >
                                {busyId === `schedule:${plan.id}`
                                  ? 'Programando…'
                                  : 'Programar siguiente período'}
                              </Button>
                            )}
                            {stopped ? (
                              <Button
                                disabled={hasIncompatibleConcept || busyId === `status:${plan.id}`}
                                onClick={() => void setPlanStatus(plan, true)}
                                size="sm"
                                title={
                                  hasIncompatibleConcept
                                    ? 'Este plan no puede reactivarse con un concepto no ordinario.'
                                    : 'Reactivar la cuota recurrente'
                                }
                                variant="ghost"
                              >
                                {busyId === `status:${plan.id}` ? 'Reactivando…' : 'Reactivar'}
                              </Button>
                            ) : (
                              <Button
                                disabled={hasPendingReview || busyId === `status:${plan.id}`}
                                onClick={() => setPlanToStop(plan)}
                                size="sm"
                                title={
                                  hasPendingReview
                                    ? 'Primero resuelve la cuota pendiente de revisión.'
                                    : 'Detener la cuota sin borrar lo ya publicado'
                                }
                                variant="ghost"
                              >
                                Detener
                              </Button>
                            )}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </DataTable>
            ) : (
              <p className="ux-data-empty">Aún no hay planes ordinarios recurrentes.</p>
            )}
          </DataWorkspace>
        </>
      )}

      {detailRun ? (
        <Dialog
          description={`${statusLabel[detailRun.status]} · ${
            scopeById.get(planById.get(detailRun.plan_id)?.financial_scope_id ?? '')?.name ??
            'Ámbito no disponible'
          }`}
          eyebrow="Período de cuota ordinaria"
          onClose={() => setDetailRunId('')}
          size="lg"
          title={`${planById.get(detailRun.plan_id)?.name ?? 'Cuota ordinaria'} · ${detailRun.period}`}
        >
          <DialogBody>
            <dl className="recurring-dues-detail-list">
              <div>
                <dt>Estado</dt>
                <dd>
                  <Badge tone={statusTone(detailRun.status)}>{statusLabel[detailRun.status]}</Badge>
                </dd>
              </div>
              <div>
                <dt>Emisión</dt>
                <dd>{detailRun.issue_date}</dd>
              </div>
              <div>
                <dt>Vencimiento</dt>
                <dd>{detailRun.due_date}</dd>
              </div>
              <div>
                <dt>Total</dt>
                <dd>
                  {detailRun.total_amount === null
                    ? 'Se calcula al preparar'
                    : money(detailRun.total_amount, detailRun.currency_code)}
                </dd>
              </div>
            </dl>
            {detailRun.distribution_snapshot?.length ? (
              <DataTable caption="Reparto congelado del período">
                <thead>
                  <tr>
                    <th>Unidad</th>
                    <th>Base</th>
                    <th>Monto</th>
                  </tr>
                </thead>
                <tbody>
                  {detailRun.distribution_snapshot.map((row) => (
                    <tr key={row.unit_id}>
                      <td>
                        {unitById.has(row.unit_id)
                          ? unitLabel(row.unit_id)
                          : row.unit_code || row.unit_id}
                      </td>
                      <td>
                        {row.participation_percentage
                          ? `Alícuota ${row.participation_percentage}%`
                          : 'Monto fijo'}
                      </td>
                      <td>{money(row.amount, detailRun.currency_code)}</td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            ) : (
              <p className="recurring-dues-muted">
                {detailRun.status === 'scheduled'
                  ? 'El reparto se congela al preparar el período para revisión.'
                  : 'Este período no conserva un reparto.'}
              </p>
            )}
            {(detailRun.recurring_charge_run_governance_events ?? []).map((event) => (
              <p className="recurring-dues-governance-event" key={event.id} role="note">
                {event.action === 'returned_for_correction'
                  ? 'Devuelto para corrección'
                  : 'Cancelado'}{' '}
                · {event.reason} · {new Date(event.created_at).toLocaleString('es-VE')}
              </p>
            ))}
          </DialogBody>
          {detailRun.status === 'scheduled' || detailRun.status === 'pending_review' ? (
            <DialogFooter>
              {detailRun.status === 'pending_review' ? (
                <Button
                  disabled={busyId === `return-for-correction:${detailRun.id}`}
                  onClick={() => openGovernanceDialog(detailRun, 'return-for-correction')}
                  variant="secondary"
                >
                  Devolver para corrección
                </Button>
              ) : null}
              <Button
                disabled={busyId === `cancel:${detailRun.id}`}
                onClick={() => openGovernanceDialog(detailRun, 'cancel')}
                variant="ghost"
              >
                Cancelar período
              </Button>
              {detailRun.status === 'scheduled' ? (
                <Button
                  disabled={busyId === `prepare:${detailRun.id}`}
                  onClick={() => void prepareRun(detailRun)}
                >
                  {busyId === `prepare:${detailRun.id}` ? 'Preparando…' : 'Preparar para revisión'}
                </Button>
              ) : (
                <Button
                  disabled={busyId === `post:${detailRun.id}`}
                  onClick={() => setRunToPost(detailRun)}
                >
                  Aprobar y publicar
                </Button>
              )}
            </DialogFooter>
          ) : null}
        </Dialog>
      ) : null}

      {runToPost ? (
        <ConfirmDialog
          busy={busyId === `post:${runToPost.id}`}
          busyLabel="Publicando cuota…"
          confirmLabel="Publicar cuota"
          description={`Vas a publicar el período ${runToPost.period} por ${money(runToPost.total_amount, runToPost.currency_code)}. Esto creará la deuda en cartera usando el reparto congelado y el período quedará inmutable.`}
          destructive
          onCancel={() => !busyId && setRunToPost(null)}
          onConfirm={() => void postRun(runToPost)}
          title="Aprobar y publicar cuota"
        />
      ) : null}

      {runToGovern ? (
        <ConfirmDialog
          busy={busyId === `${runToGovern.action}:${runToGovern.run.id}`}
          busyLabel={
            runToGovern.action === 'cancel' ? 'Cancelando período…' : 'Devolviendo período…'
          }
          confirmLabel={
            runToGovern.action === 'cancel' ? 'Cancelar período' : 'Devolver para corrección'
          }
          description={
            runToGovern.action === 'cancel'
              ? `Cancelarás el período ${runToGovern.run.period}. No se creará deuda, cuentas por cobrar ni asientos; esta decisión queda trazable y no se puede revertir.`
              : `Devolverás el período ${runToGovern.run.period} a edición. Se borrará el reparto congelado y podrás actualizar el plan y prepararlo nuevamente; todavía no existe deuda.`
          }
          destructive={runToGovern.action === 'cancel'}
          onCancel={() => {
            if (!busyId) {
              setRunToGovern(null);
              setGovernanceReason('');
            }
          }}
          onConfirm={() => void governRun()}
          title={
            runToGovern.action === 'cancel'
              ? 'Cancelar período recurrente'
              : 'Devolver para corrección'
          }
        >
          <Field label="Motivo documentado" required>
            <textarea
              className="input"
              maxLength={1000}
              onChange={(event) => setGovernanceReason(event.target.value)}
              required
              rows={4}
              value={governanceReason}
            />
          </Field>
        </ConfirmDialog>
      ) : null}

      {planToStop ? (
        <ConfirmDialog
          busy={busyId === `status:${planToStop.id}`}
          busyLabel="Deteniendo…"
          confirmLabel="Detener cuota"
          description={`"${planToStop.name}" dejará de ofrecer nuevos períodos. Los períodos ya publicados conservan sus cargos, recibos y asientos.`}
          onCancel={() => setPlanToStop(null)}
          onConfirm={() => void setPlanStatus(planToStop, false)}
          title="Detener cuota ordinaria"
        >
          <p role="note">
            Los períodos programados que todavía no se han preparado se cancelan junto con la cuota.
            Puedes reactivarla más adelante.
          </p>
        </ConfirmDialog>
      ) : null}

      {scopeDrawerOpen && scopeView === 'catalog' ? (
        <Drawer
          eyebrow="Catálogo financiero"
          onClose={closeScopeDrawer}
          prefix="recurring-dues"
          title="Ámbitos financieros"
        >
          <p className="recurring-dues-form__intro">
            Un ámbito define qué unidades participan en una cuota sin confundir la estructura física
            con la contabilidad. Los cambios afectan períodos que todavía no han sido preparados;
            los repartos ya revisados o publicados conservan su snapshot original.
          </p>
          <FormActions align="start">
            <Button onClick={openCreateScopeDrawer}>Nuevo ámbito</Button>
          </FormActions>
          {scopes.length ? (
            <div className="recurring-dues-scope-list" aria-label="Ámbitos financieros">
              {scopes.map((scope) => {
                const blocked = scopesWithPendingReview.has(scope.id);
                return (
                  <article key={scope.id}>
                    <div>
                      <strong>{scope.name}</strong>
                      <span>{describeScope(scope)}</span>
                      <small>{scopeKindLabels[scope.kind]}</small>
                      {blocked ? (
                        <small data-tone="warning">
                          Hay una cuota de este ámbito pendiente de revisión. Publícala o resuélvela
                          antes de editarlo.
                        </small>
                      ) : null}
                    </div>
                    <div>
                      <Badge tone={scope.is_active ? 'success' : 'neutral'}>
                        {scope.is_active ? 'Activo' : 'Archivado'}
                      </Badge>
                      <Button
                        disabled={blocked}
                        onClick={() => openEditScopeDrawer(scope)}
                        size="sm"
                        variant="secondary"
                      >
                        Editar
                      </Button>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <EmptyState
              actionLabel="Nuevo ámbito"
              description="Define dónde se distribuye la cuota: todo el condominio, un edificio o un grupo de unidades."
              icon={<FeesIcon size={26} />}
              onAction={openCreateScopeDrawer}
              title="Todavía no hay ámbitos financieros"
            />
          )}
        </Drawer>
      ) : null}

      {scopeDrawerOpen && scopeView === 'form' ? (
        <Drawer
          eyebrow="Configuración financiera"
          onClose={closeScopeDrawer}
          prefix="recurring-dues"
          title={editingScopeId ? 'Editar ámbito financiero' : 'Nuevo ámbito financiero'}
        >
          <form className="recurring-dues-form ux-form" onSubmit={(event) => void saveScope(event)}>
            <p className="recurring-dues-form__intro">
              {editingScopeId
                ? 'Los cambios afectan períodos que todavía no han sido preparados. Los repartos ya revisados o publicados conservan su snapshot original.'
                : 'Un ámbito define qué unidades participan en un gasto o cuota sin confundir la estructura física con la contabilidad.'}
            </p>
            <Field label="Tipo de ámbito" required>
              <Select
                value={scopeForm.kind}
                onChange={(event) =>
                  setScopeForm((current) => ({
                    ...current,
                    kind: event.target.value as FinancialScopeKind,
                    buildingId: '',
                    unitIds: [],
                  }))
                }
              >
                <option value="condominium">Todo el condominio</option>
                <option value="building">Un edificio</option>
                <option value="custom">Grupo personalizado de unidades</option>
              </Select>
            </Field>
            <FormGrid>
              <Field label="Código" required>
                <input
                  className="input"
                  maxLength={48}
                  onChange={(event) =>
                    setScopeForm((current) => ({ ...current, code: event.target.value }))
                  }
                  required
                  value={scopeForm.code}
                />
              </Field>
              <Field label="Nombre" required>
                <input
                  className="input"
                  maxLength={120}
                  onChange={(event) =>
                    setScopeForm((current) => ({ ...current, name: event.target.value }))
                  }
                  required
                  value={scopeForm.name}
                />
              </Field>
            </FormGrid>
            {scopeForm.kind === 'building' ? (
              <Field label="Edificio" required>
                <Select
                  required
                  value={scopeForm.buildingId}
                  onChange={(event) =>
                    setScopeForm((current) => ({ ...current, buildingId: event.target.value }))
                  }
                >
                  <option value="">Selecciona un edificio</option>
                  {buildings.map((building) => (
                    <option key={building.id} value={building.id}>
                      {building.name}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : null}
            {scopeForm.kind === 'custom' ? (
              <fieldset className="recurring-dues-unit-picker">
                <legend>Unidades incluidas</legend>
                {units
                  .filter((unit) => unit.status === 'active')
                  .map((unit) => (
                    <label key={unit.id}>
                      <input
                        checked={scopeForm.unitIds.includes(unit.id)}
                        onChange={(event) =>
                          setScopeForm((current) => ({
                            ...current,
                            unitIds: event.target.checked
                              ? [...current.unitIds, unit.id]
                              : current.unitIds.filter((id) => id !== unit.id),
                          }))
                        }
                        type="checkbox"
                      />
                      <span>
                        {unitReferenceLabel({
                          code: unit.code,
                          buildingName: unit.building_id
                            ? (buildingNameById[unit.building_id] ?? null)
                            : null,
                        })}
                      </span>
                      <small>
                        {unit.ownership_percentage
                          ? `Alícuota ${unit.ownership_percentage}%`
                          : 'Sin alícuota configurada'}
                      </small>
                    </label>
                  ))}
              </fieldset>
            ) : null}
            {editingScopeId ? (
              <Field
                hint="Un ámbito archivado deja de ofrecerse para nuevas cuotas y conserva todo su historial."
                label="Estado"
              >
                <Select
                  value={scopeForm.isActive ? 'active' : 'archived'}
                  onChange={(event) =>
                    setScopeForm((current) => ({
                      ...current,
                      isActive: event.target.value === 'active',
                    }))
                  }
                >
                  <option value="active">Activo</option>
                  <option value="archived">Archivado</option>
                </Select>
              </Field>
            ) : null}
            <FormActions sticky>
              <Button
                onClick={() => (editingScopeId ? setScopeView('catalog') : closeScopeDrawer())}
                type="button"
                variant="secondary"
              >
                {editingScopeId ? 'Volver' : 'Cancelar'}
              </Button>
              <Button
                disabled={
                  busyId === 'scope' ||
                  (scopeForm.kind === 'custom' && scopeForm.unitIds.length === 0) ||
                  (scopeForm.kind === 'building' && !scopeForm.buildingId)
                }
                type="submit"
              >
                {busyId === 'scope'
                  ? 'Guardando…'
                  : editingScopeId
                    ? 'Guardar cambios'
                    : 'Crear ámbito'}
              </Button>
            </FormActions>
          </form>
        </Drawer>
      ) : null}
    </div>
  );
}

function TaskPageHeading({
  title,
  intro,
  onBack,
}: {
  title: string;
  intro: string;
  onBack: () => void;
}) {
  return (
    <header className="ux-task-page__header">
      <div>
        <span className="ux-task-page__kicker">Cuotas mensuales</span>
        <h2 id="recurring-plan-title">{title}</h2>
        <p>{intro}</p>
      </div>
      <Button onClick={onBack} size="sm" type="button" variant="secondary">
        Volver a cuotas mensuales
      </Button>
    </header>
  );
}
