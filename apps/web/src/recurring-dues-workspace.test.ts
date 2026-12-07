import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const pageSource = readFileSync(new URL('./pages/ReceivablesPage.tsx', import.meta.url), 'utf8');
const drawerSource = readFileSync(
  new URL('./pages/ReceivablesDrawersImpl.tsx', import.meta.url),
  'utf8',
);
const workspaceSource = readFileSync(
  new URL('./features/receivables/RecurringDuesWorkspace.tsx', import.meta.url),
  'utf8',
);
const recurringApiSource = readFileSync(
  new URL('../../api/src/recurring-dues-routes.ts', import.meta.url),
  'utf8',
);
const workspaceCss = readFileSync(new URL('./recurring-dues.css', import.meta.url), 'utf8');
const chooserSource = readFileSync(
  new URL('./features/receivables/ChargeCreationChooser.tsx', import.meta.url),
  'utf8',
);
const chargePlanSource = readFileSync(
  new URL('./features/receivables/ChargeInstallmentPlanDrawer.tsx', import.meta.url),
  'utf8',
);
const rollForwardSource = readFileSync(
  new URL(
    '../../../supabase/migrations/20260815213500_hab185_recurring_roll_forward.sql',
    import.meta.url,
  ),
  'utf8',
);

describe('HAB-185 recurring dues workspace contract', () => {
  it('keeps recurring dues inside the existing receivables module', () => {
    expect(pageSource).toContain(
      "import { RecurringDuesWorkspace } from '../features/receivables/RecurringDuesWorkspace'",
    );
    expect(pageSource).toContain('<RecurringDuesWorkspace');
    expect(pageSource).toContain('<ChargeCreationChooser');
  });

  it('routes Nueva cuota by operator intent instead of accounting primitives', () => {
    expect(pageSource).toContain('Nueva cuota');
    expect(chooserSource).toContain('Ordinaria recurrente');
    expect(chooserSource).toContain('Extraordinaria');
    expect(chooserSource).toContain('Cargo puntual');
    // One-off and extraordinary charges now share the recipient-and-payment-mode wizard.
    // Keeping the old direct drawers here would bypass recipient selection and could silently
    // post to every active unit.
    expect(pageSource).toContain('setChargePlanOpen(true)');
    expect(pageSource).toContain('<ChargeInstallmentPlanDrawer');
    expect(chargePlanSource).toContain('Pago único');
    expect(chargePlanSource).toContain('Proponer plan de cuotas');
    expect(chargePlanSource).toContain('Fechas personalizadas');
    expect(chargePlanSource).toContain('rows: selected.map((unitId) => ({ unitId }))');
    expect(chargePlanSource).toContain('charge-installment-plans/publish');
  });

  it('uses authenticated API routes rather than direct Supabase writes', () => {
    for (const route of [
      '/financial-scopes`',
      '/recurring-charge-plans`',
      '/recurring-charge-runs`',
      '/runs`',
      '/prepare`',
      '/post`',
      '/return-for-correction`',
      '/cancel`',
    ]) {
      expect(workspaceSource).toContain(route);
    }
    expect(workspaceSource).not.toContain('/rest/v1/');
    expect(workspaceSource).not.toContain('supabase.from(');
  });

  it('keeps review governance actions reasoned, confirmed, and recoverable in the workspace', () => {
    expect(workspaceSource).toContain('Devolver para corrección');
    expect(workspaceSource).toContain('Cancelar período');
    expect(workspaceSource).toContain('Motivo documentado');
    expect(workspaceSource).toContain('return-for-correction');
    expect(workspaceSource).toContain('recurring_charge_run_governance_events');
    expect(workspaceSource).toContain('podrás actualizar el plan y prepararlo nuevamente');
    expect(workspaceSource).toContain('No se creará deuda, cuentas por cobrar ni asientos');
    expect(workspaceCss).toContain('.recurring-dues-governance-event');
  });

  it('keeps the governance decision trail visible after the run leaves pending review', () => {
    // A returned run moves to "scheduled"; the reason that sent it back must stay visible so the
    // admin does not re-prepare blind, and a cancelled run must stay traceable even though it can
    // no longer be reopened.
    expect(workspaceSource).toContain('const latestGovernanceEvent = (run: RecurringRun)');
    expect(workspaceSource).toContain('Devuelta para corrección ·');
    // Epic #515 point 11: cancelled periods stay in the period table (filterable) with their reason.
    expect(workspaceSource).toContain("toggleRunFilter('cancelled')");
    expect(workspaceSource).toContain('Cancelada · {governanceEvent.reason}');
    expect(recurringApiSource).toContain(
      'recurring_charge_run_governance_events.order=created_at.desc',
    );
  });

  it('makes financial scope and distribution semantics explicit to operators', () => {
    expect(workspaceSource).toContain('Todo el condominio');
    expect(workspaceSource).toContain('Un edificio');
    expect(workspaceSource).toContain('Grupo personalizado de unidades');
    expect(workspaceSource).toContain('Por alícuota / participación');
    expect(workspaceSource).toContain('Monto fijo por unidad');
    expect(workspaceSource).toContain('Presupuesto total por período');
  });

  it('requires a visible review and in-app confirmation before ledger posting', () => {
    expect(workspaceSource).toContain('Preparar para revisión');
    expect(workspaceSource).toContain('Aprobar y publicar');
    expect(workspaceSource).toContain('onClick={() => setRunToPost(run)}');
    expect(workspaceSource).toContain('<ConfirmDialog');
    expect(workspaceSource).toContain(
      'Esto creará la deuda en cartera usando el reparto congelado',
    );
    expect(workspaceSource).toContain('el período quedará inmutable');
    expect(workspaceSource).toContain('onConfirm={() => void postRun(runToPost)}');
    expect(workspaceSource).toContain("run.status === 'pending_review'");
    expect(workspaceSource).toContain("run.status === 'posted'");
  });

  it('schedules the first and following periods server-side without posting money', () => {
    expect(rollForwardSource).toContain('recurring_plan_schedule_initial_run');
    expect(rollForwardSource).toContain('recurring_run_schedule_next_period');
    expect(rollForwardSource).toContain("new.status <> 'posted'");
    expect(rollForwardSource).toContain("'scheduled'");
    expect(rollForwardSource).not.toContain('post_charge_batch');
  });

  it('uses the shared premium form contract for scope and plan drawers', () => {
    expect(workspaceSource).toContain('className="recurring-dues-form ux-form"');
    expect(workspaceSource).toContain('<FormSection');
    expect(workspaceSource).toContain('title="Definición"');
    expect(workspaceSource).toContain('title="Reparto y monto"');
    expect(workspaceSource).toContain('title="Calendario"');
    expect(workspaceSource).toContain('<FormGrid>');
    expect(workspaceSource).toContain('<FormGrid columns={3}>');
    expect(workspaceSource).toContain('<FormActions sticky>');
    expect(workspaceCss).not.toContain('recurring-dues-form-grid');
    expect(workspaceCss).not.toContain('recurring-dues-drawer-footer');
  });

  it('keeps concept creation inside the recurring dues workflow', () => {
    expect(workspaceSource).toContain('onCreateConcept: () => void');
    expect(pageSource).toContain("onCreateConcept={() => openDrawer('concept')}");
    expect(workspaceSource).toContain('Crea un concepto de cuota regular.');
    expect(workspaceSource).toContain('Crear primer concepto');
    expect(workspaceSource).toContain('Nuevo concepto');
    expect(workspaceSource).toContain(
      'ordinaryConcepts.some((concept) => concept.id === current.conceptId)',
    );
    expect(workspaceSource).toContain("item.category === 'regular_dues'");
    expect(workspaceSource).toContain("'Crear y programar'");
  });

  it('preserves recurring plan financial payload fields', () => {
    expect(workspaceSource).toContain('conceptId: planForm.conceptId');
    expect(workspaceSource).toContain('financialScopeId: planForm.financialScopeId');
    expect(workspaceSource).toContain('distribution: planForm.distribution');
    expect(workspaceSource).toContain('amount: planForm.amount');
    expect(workspaceSource).toContain('currencyCode: planForm.currencyCode.toUpperCase()');
    expect(workspaceSource).toContain('startsOn: planForm.startsOn');
    expect(workspaceSource).toContain('endsOn: planForm.endsOn');
    expect(workspaceSource).toContain('issueDay: Number(planForm.issueDay)');
    expect(workspaceSource).toContain('dueDay: Number(planForm.dueDay)');
    expect(workspaceSource).toContain('Crear el plan no publica deuda');
  });

  it('keeps PostgREST numeric concept defaults compatible with the recurring API money boundary', () => {
    expect(workspaceSource).toContain("amount: String(concept?.default_amount ?? '')");
    expect(workspaceSource).toContain('amount: String(plan.amount)');
    expect(recurringApiSource).toContain('normalizeRecurringMoneyInput');
    expect(recurringApiSource).toContain('z.preprocess(\n  normalizeRecurringMoneyInput');
    expect(recurringApiSource).toContain('amount: moneySchema');
  });

  it('keeps a one-off charge bound to the selected unit UUID and existing payload', () => {
    expect(drawerSource).toContain('className="receivables-form ux-form"');
    expect(drawerSource).toContain("unitId: String(values.get('unitId') ?? '')");
    expect(drawerSource).toContain("description: String(values.get('description') ?? '')");
    expect(drawerSource).toContain("amount: String(values.get('amount') ?? '')");
    expect(drawerSource).toContain("currencyCode: String(values.get('currencyCode') ?? '')");
    expect(drawerSource).toContain("issueDate: String(values.get('issueDate') ?? '')");
    expect(drawerSource).toContain('`/v1/condominiums/${condominiumId}/receivables`');
    expect(drawerSource).toContain('<option key={unit.id} value={unit.id}>');
  });
});

describe('HAB-352 recurring plan edit UX', () => {
  it('keeps Edit visible on configured plans and reuses the plan drawer prefilled', () => {
    expect(workspaceSource).toContain("const [editingPlanId, setEditingPlanId] = useState('')");
    expect(workspaceSource).toContain('const planFormFromPlan = (plan: RecurringPlan): PlanForm');
    expect(workspaceSource).toContain('const openEditPlanDrawer = (plan: RecurringPlan)');
    expect(workspaceSource).toContain('setPlanForm(planFormFromPlan(plan))');
    expect(workspaceSource).toContain('onClick={() => openEditPlanDrawer(plan)}');
    expect(workspaceSource).toContain('Editar');
    expect(workspaceCss).toContain('.recurring-dues-plan-actions');
  });

  it('switches the same save flow between POST create and PATCH edit', () => {
    expect(workspaceSource).toContain("method: editingPlanId ? 'PATCH' : 'POST'");
    expect(workspaceSource).toContain(
      '`/v1/condominiums/${condominiumId}/recurring-charge-plans/${editingPlanId}`',
    );
    expect(workspaceSource).toContain(
      "title={editingPlanId ? 'Editar cuota ordinaria' : 'Nueva cuota recurrente'}",
    );
    expect(workspaceSource).toContain("? 'Guardar cambios'");
    expect(workspaceSource).toContain("setEditingPlanId('')");
  });

  it('communicates the immutable-history boundary and blocks ambiguous pending-review edits', () => {
    expect(workspaceSource).toContain(
      'Los cambios afectan períodos no publicados. Las cuotas ya publicadas conservan sus importes, fechas y cuentas por cobrar originales.',
    );
    expect(workspaceSource).toContain(
      'const hasPendingReview = pendingRuns.some((run) => run.plan_id === plan.id)',
    );
    // HAB-359 widened the guard to also cover stopped plans; a reviewed period must still block
    // the edit, so assert the condition rather than one exact spelling of it.
    expect(workspaceSource).toMatch(/disabled=\{hasPendingReview(\s*\|\|[^}]*)?\}/);
    expect(workspaceSource).toContain('Primero resuelve la cuota pendiente de revisión.');
  });
});
