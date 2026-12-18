// HAB-484/HAB-486 pilot customer provisioning and authoritative operating queue.
// Browser authority is limited to the Platform Admin's own JWT. Invitation tokens and email-provider
// credentials remain inside the Worker/Postgres boundary and are never returned here.
const config = window.HABITTA_ADMIN_CONFIG;
const SESSION_KEY = 'habitta-admin-session';

const logoutButton = document.querySelector('#onboarding-logout');
const globalSearch = document.querySelector('#onboarding-global-search');
const searchInput = document.querySelector('#onboarding-search');
const statusFilter = document.querySelector('#onboarding-status-filter');
const deliveryFilter = document.querySelector('#onboarding-delivery-filter');
const body = document.querySelector('#onboarding-body');
const status = document.querySelector('#onboarding-status');
const newButton = document.querySelector('#new-customer-button');
const dialog = document.querySelector('#new-customer-dialog');
const form = document.querySelector('#new-customer-form');
const closeButton = document.querySelector('#new-customer-close');
const cancelButton = document.querySelector('#new-customer-cancel');
const submitButton = document.querySelector('#new-customer-submit');
const emailInput = document.querySelector('#new-customer-email');
const planSelect = document.querySelector('#new-customer-plan');
const conditionSelect = document.querySelector('#new-customer-condition');
const pilotField = document.querySelector('#new-customer-pilot-field');
const pilotMonthsSelect = document.querySelector('#new-customer-pilot-months');
const pilotDialog = document.querySelector('#pilot-dialog');
const pilotForm = document.querySelector('#pilot-form');
const pilotEffects = document.querySelector('#pilot-effects');
const pilotNote = document.querySelector('#pilot-note');
const pilotStatus = document.querySelector('#pilot-status');
const pilotCancel = document.querySelector('#pilot-cancel');
const pilotSubmit = document.querySelector('#pilot-submit');
const periodSelect = document.querySelector('#new-customer-period');
const expirySelect = document.querySelector('#new-customer-expiry');
const referenceInput = document.querySelector('#new-customer-reference');
const notesInput = document.querySelector('#new-customer-notes');
const planSummary = document.querySelector('#new-customer-plan-summary');
const formStatus = document.querySelector('#new-customer-status');
const revokeDialog = document.querySelector('#revoke-dialog');
const revokeForm = document.querySelector('#revoke-form');
const revokeReason = document.querySelector('#revoke-reason');
const revokeStatus = document.querySelector('#revoke-status');
const revokeCancel = document.querySelector('#revoke-cancel');
const revokeSubmit = document.querySelector('#revoke-submit');

const metricPending = document.querySelector('#onboarding-metric-pending');
const metricAccepted = document.querySelector('#onboarding-metric-accepted');
const metricCompleted = document.querySelector('#onboarding-metric-completed');
const metricEmail = document.querySelector('#onboarding-metric-email');

let invitations = [];
let plans = [];
let revokeTarget = null;
let pilotTarget = null;
let decisionTarget = null;
let decisionMode = null;
const decisionDialog = document.querySelector('#pilot-decision-dialog');
const decisionForm = document.querySelector('#pilot-decision-form');
const decisionTitle = document.querySelector('#pilot-decision-title');
const decisionEffects = document.querySelector('#pilot-decision-effects');
const decisionNote = document.querySelector('#pilot-decision-note');
const decisionNoteLabel = document.querySelector('#pilot-decision-note-label');
const decisionStatus = document.querySelector('#pilot-decision-status');
const decisionCancel = document.querySelector('#pilot-decision-cancel');
const decisionSubmit = document.querySelector('#pilot-decision-submit');
const extendMonths = document.querySelector('#pilot-extend-months');
const convertEffective = document.querySelector('#pilot-convert-effective');
const convertAcceptedAt = document.querySelector('#pilot-convert-accepted-at');
const convertReference = document.querySelector('#pilot-convert-reference');
const closeOn = document.querySelector('#pilot-close-on');

// Release F: a free pilot is monthly, 1-12 months, onboarded on the guided path and activated by
// platform_start_free_pilot, which never bills. The database enforces every one of these rules.
function isPilot(invitation) {
  return invitation?.commercial_condition === 'free_pilot';
}

function monthsLabel(months) {
  const value = Number(months);
  return `${value} ${value === 1 ? 'mes' : 'meses'}`;
}

function getSession() {
  try {
    return JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? 'null');
  } catch {
    return null;
  }
}

function clearSession() {
  sessionStorage.removeItem(SESSION_KEY);
}

function sessionOrRedirect() {
  const session = getSession();
  if (!session?.access_token) {
    window.location.replace('/');
    return null;
  }
  return session;
}

function apiBaseUrl() {
  if (config?.apiBaseUrl) return String(config.apiBaseUrl).replace(/\/$/, '');
  if (window.location.hostname === 'admin.mihabitta.com') {
    return 'https://habitta-api-prod.aragondaniel91.workers.dev';
  }
  if (window.location.hostname === 'admin-preview.mihabitta.com') {
    return 'https://habitta-api-dev.aragondaniel91.workers.dev';
  }
  return 'http://localhost:8787';
}

async function supabaseRequest(path, accessToken, options = {}) {
  const response = await fetch(`${config.supabaseUrl}${path}`, {
    ...options,
    headers: {
      apikey: config.supabaseAnonKey,
      Authorization: `Bearer ${accessToken}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers ?? {}),
    },
  });
  if (response.status === 401) throw new Error('unauthorized');
  if (!response.ok) throw new Error('No se pudo consultar Platform Admin.');
  return response.json();
}

async function workerRequest(path, accessToken, options = {}) {
  const response = await fetch(`${apiBaseUrl()}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers ?? {}),
    },
  });
  if (response.status === 401) throw new Error('unauthorized');
  if (!response.ok) {
    let message = 'No se pudo completar la operación.';
    try {
      const data = await response.json();
      message = data.publicMessage ?? data.error ?? message;
    } catch {
      // Keep the safe generic message.
    }
    throw new Error(message);
  }
  return response.json();
}

async function ensurePlatformAdmin(accessToken) {
  const rows = await supabaseRequest('/rest/v1/platform_admins?select=user_id', accessToken);
  if (!rows.length) throw new Error('forbidden');
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('es-VE', { year: 'numeric', month: 'short', day: '2-digit' });
}

function formatMoney(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '—';
  return new Intl.NumberFormat('es-VE', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 2,
  }).format(number);
}

function planLabel(code) {
  return plans.find((plan) => plan.code === code)?.name ?? code ?? '—';
}

function periodLabel(value) {
  return value === 'annual' ? 'Anual' : 'Mensual';
}

function effectiveState(invitation) {
  if (invitation.operational_state) return invitation.operational_state;
  if (invitation.onboarding_completed_at) return 'completed';
  if (
    invitation.status === 'pending' &&
    invitation.expires_at &&
    new Date(invitation.expires_at).getTime() <= Date.now()
  ) {
    return 'expired';
  }
  return invitation.status;
}

function stateLabel(value) {
  return (
    {
      pending: 'Invitada',
      accepted: 'Aceptada',
      completed: 'Completada',
      revoked: 'Revocada',
      expired: 'Vencida',
    }[value] ?? value
  );
}

function stateTone(value) {
  if (value === 'completed') return 'success';
  if (value === 'accepted') return 'info';
  if (value === 'pending') return 'warning';
  if (value === 'revoked' || value === 'expired') return 'danger';
  return 'neutral';
}

function deliveryLabel(value) {
  return { sent: 'Enviado', failed: 'Falló', pending: 'Pendiente' }[value] ?? value ?? 'Pendiente';
}

function deliveryTone(value) {
  if (value === 'sent') return 'success';
  if (value === 'failed') return 'danger';
  return 'neutral';
}

function badge(text, tone = 'neutral') {
  const span = document.createElement('span');
  span.className = `status-badge status-badge--${tone}`;
  span.textContent = text;
  return span;
}

function button(text, variant, action) {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = variant === 'danger' ? 'danger-button' : 'secondary-button';
  element.textContent = text;
  element.addEventListener('click', action);
  return element;
}

function blockerCode(invitation) {
  // Fase 11 audit (HAB-486 pilot readiness): no inference from client-derived state. If Postgres
  // doesn't send an authoritative blocker_code, say so explicitly instead of guessing a
  // plausible-looking value the operator would otherwise trust as real.
  return invitation.blocker_code || 'not_verified';
}

function blockerLabel(value) {
  return (
    {
      email_delivery_failed: 'Email falló',
      awaiting_customer_acceptance: 'Esperando cliente',
      awaiting_workspace_completion: 'Workspace pendiente',
      pending_platform_activation: 'Activación pendiente',
      pilot_decision_pending: 'Decisión comercial pendiente',
      invitation_expired: 'Invitación vencida',
      invitation_revoked: 'Invitación revocada',
      not_verified: 'Estado no verificado',
      none: 'Sin bloqueo',
    }[value] ?? 'Revisar estado'
  );
}

function blockerTone(value) {
  if (value === 'none') return 'success';
  if (value === 'awaiting_workspace_completion') return 'info';
  if (
    value === 'awaiting_customer_acceptance' ||
    value === 'pending_platform_activation' ||
    value === 'pilot_decision_pending' ||
    value === 'not_verified'
  ) {
    return 'warning';
  }
  if (
    value === 'email_delivery_failed' ||
    value === 'invitation_expired' ||
    value === 'invitation_revoked'
  ) {
    return 'danger';
  }
  return 'neutral';
}

function nextStep(invitation) {
  const coded = {
    resend_invitation: 'Reenviar invitación',
    wait_customer_acceptance: 'Esperar aceptación del cliente',
    customer_complete_workspace: 'Cliente debe completar su condominio',
    complete_commercial_activation: 'Completar activación comercial',
    start_free_pilot: 'Iniciar piloto gratuito',
    decide_free_pilot: 'Extender, convertir o cerrar el piloto',
    open_customer_360: 'Abrir Customer 360',
    issue_new_invitation: 'Emitir una invitación nueva',
    none: 'Sin acción pendiente',
  }[invitation.next_action_code];
  // Fase 11 audit (HAB-486 pilot readiness): no inference from client-derived state. If Postgres
  // doesn't send an authoritative next_action_code, say so explicitly instead of guessing a
  // plausible-looking action the operator would otherwise trust as real.
  return coded ?? 'Estado no verificado';
}

function searchable(invitation) {
  return [
    invitation.email,
    invitation.plan_code,
    planLabel(invitation.plan_code),
    invitation.reference,
    invitation.notes,
    blockerLabel(blockerCode(invitation)),
    nextStep(invitation),
  ]
    .filter(Boolean)
    .join(' ')
    .toLocaleLowerCase('es');
}

function filteredInvitations() {
  const query = (searchInput.value || globalSearch.value || '').trim().toLocaleLowerCase('es');
  return invitations.filter((invitation) => {
    const state = effectiveState(invitation);
    return (
      (!query || searchable(invitation).includes(query)) &&
      (!statusFilter.value || state === statusFilter.value) &&
      (!deliveryFilter.value || invitation.delivery_status === deliveryFilter.value)
    );
  });
}

function updateMetrics() {
  metricPending.textContent = String(
    invitations.filter((item) => effectiveState(item) === 'pending').length,
  );
  metricAccepted.textContent = String(
    invitations.filter((item) => effectiveState(item) === 'accepted').length,
  );
  metricCompleted.textContent = String(
    invitations.filter((item) => effectiveState(item) === 'completed').length,
  );
  metricEmail.textContent = String(
    invitations.filter((item) => item.delivery_status === 'failed').length,
  );
}

function render() {
  body.replaceChildren();
  const rows = filteredInvitations();
  updateMetrics();

  if (!rows.length) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = 9;
    cell.className = 'onboarding-empty';
    cell.textContent = invitations.length
      ? 'No hay invitaciones que coincidan con los filtros.'
      : 'Aún no hay clientes en onboarding. Usa “Nuevo cliente” para iniciar el piloto.';
    row.append(cell);
    body.append(row);
    status.textContent = invitations.length ? 'Sin coincidencias.' : 'Sin invitaciones todavía.';
    return;
  }

  for (const invitation of rows) {
    const row = document.createElement('tr');
    const state = effectiveState(invitation);

    const customerCell = document.createElement('td');
    const email = document.createElement('span');
    email.className = 'onboarding-client-email';
    email.textContent = invitation.email;
    customerCell.append(email);
    if (invitation.notes) {
      const notes = document.createElement('span');
      notes.className = 'onboarding-email-detail';
      notes.textContent = invitation.notes;
      customerCell.append(notes);
    }

    const planCell = document.createElement('td');
    const plan = document.createElement('strong');
    plan.textContent = planLabel(invitation.plan_code);
    const period = document.createElement('span');
    period.className = 'onboarding-email-detail';
    period.textContent = periodLabel(invitation.billing_period);
    planCell.append(plan, period);
    if (isPilot(invitation)) {
      planCell.append(badge(`Piloto gratuito · ${monthsLabel(invitation.pilot_months)}`, 'info'));
      const pilotState = pilotStateLabel(invitation);
      if (pilotState) planCell.append(badge(pilotState.text, pilotState.tone));
    }

    const stateCell = document.createElement('td');
    stateCell.append(badge(stateLabel(state), stateTone(state)));

    const deliveryCell = document.createElement('td');
    deliveryCell.append(
      badge(deliveryLabel(invitation.delivery_status), deliveryTone(invitation.delivery_status)),
    );
    if (invitation.delivery_status === 'failed' && invitation.delivery_error_code) {
      const detail = document.createElement('span');
      detail.className = 'onboarding-email-detail';
      detail.textContent = 'Requiere reenvío';
      deliveryCell.append(detail);
      const errorCode = document.createElement('code');
      errorCode.className = 'onboarding-error-code';
      errorCode.textContent = invitation.delivery_error_code;
      errorCode.title = `Código del proveedor de email: ${invitation.delivery_error_code}`;
      deliveryCell.append(errorCode);
    }

    const createdCell = document.createElement('td');
    createdCell.textContent = formatDate(invitation.created_at);
    const expiresCell = document.createElement('td');
    expiresCell.textContent = formatDate(invitation.expires_at);
    const referenceCell = document.createElement('td');
    referenceCell.className = 'onboarding-reference';
    referenceCell.textContent = invitation.reference || '—';
    const nextCell = document.createElement('td');
    nextCell.className = 'onboarding-next';
    const blocker = blockerCode(invitation);
    nextCell.append(badge(blockerLabel(blocker), blockerTone(blocker)));
    const nextDetail = document.createElement('span');
    nextDetail.className = 'onboarding-email-detail';
    nextDetail.textContent = `Siguiente: ${nextStep(invitation)}`;
    nextCell.append(nextDetail);

    const actionsCell = document.createElement('td');
    const actions = document.createElement('div');
    actions.className = 'onboarding-actions';
    if (
      invitation.next_action_code === 'complete_commercial_activation' &&
      invitation.onboarding_organization_id
    ) {
      const params = new URLSearchParams({ organization: invitation.onboarding_organization_id });
      if (invitation.onboarding_condominium_id) {
        params.set('condominium', invitation.onboarding_condominium_id);
      }
      const link = document.createElement('a');
      link.className = 'secondary-button';
      link.href = `/commercial.html?${params.toString()}`;
      link.textContent = 'Activar';
      actions.append(link);
    }
    if (
      invitation.next_action_code === 'start_free_pilot' &&
      invitation.onboarding_condominium_id
    ) {
      const start = button('Iniciar piloto', 'secondary', () => openPilot(invitation));
      start.className = 'primary-button';
      actions.append(start);
    }
    if (pilotIsOpen(invitation) && invitation.onboarding_condominium_id) {
      for (const [mode, label] of [
        ['extend', 'Extender'],
        ['convert', 'Convertir'],
        ['close', 'Cerrar piloto'],
      ]) {
        const action = button(label, 'secondary', () => openDecision(invitation, mode));
        action.dataset.pilotDecision = mode;
        actions.append(action);
      }
    }
    if (state === 'completed' && invitation.onboarding_organization_id) {
      const link = document.createElement('a');
      link.className = 'secondary-button';
      link.href = `/customers.html?organization=${encodeURIComponent(invitation.onboarding_organization_id)}`;
      link.textContent = 'Ver cliente';
      actions.append(link);
    }
    if (state === 'pending') {
      actions.append(
        button('Reenviar', 'secondary', () => void resendInvitation(invitation)),
        button('Revocar', 'danger', () => openRevoke(invitation)),
      );
    }
    if (state === 'expired' || state === 'revoked') {
      actions.append(button('Nueva invitación', 'secondary', () => openNewCustomer(invitation)));
    }
    actionsCell.append(actions);

    row.append(
      customerCell,
      planCell,
      stateCell,
      deliveryCell,
      createdCell,
      expiresCell,
      referenceCell,
      nextCell,
      actionsCell,
    );
    body.append(row);
  }

  status.textContent = `${rows.length} de ${invitations.length} invitaciones visibles.`;
}

function populatePlans() {
  planSelect.replaceChildren();
  for (const plan of plans) {
    const option = document.createElement('option');
    option.value = plan.code;
    option.textContent = plan.name;
    planSelect.append(option);
  }
  updatePlanSummary();
}

function updatePlanSummary() {
  const plan = plans.find((item) => item.code === planSelect.value);
  if (!plan) {
    planSummary.replaceChildren();
    return;
  }
  const pilot = conditionSelect.value === 'free_pilot';
  const annual = !pilot && periodSelect.value === 'annual';
  const amount = annual ? plan.catalog_annual_usd : plan.catalog_monthly_usd;
  const title = document.createElement('strong');
  title.textContent = pilot
    ? `${plan.name} · piloto gratuito de ${monthsLabel(pilotMonthsSelect.value)}`
    : `${plan.name} · ${formatMoney(amount)} ${annual ? 'al año' : 'al mes'}`;
  const detail = document.createElement('span');
  if (pilot) {
    detail.textContent = `Sin prueba ni cobro automático. Cuando el cliente cree su condominio, «Iniciar piloto» activa la suscripción con ${monthsLabel(pilotMonthsSelect.value)} gratis. Al terminar, el plan es de ${formatMoney(plan.catalog_monthly_usd)} al mes y solo se emiten documentos de cobro manual.`;
  } else {
    detail.textContent =
      plan.code === 'esencial' || plan.code === 'comunidad'
        ? 'Al completar el primer condominio se activa automáticamente una prueba real de 30 días. No se cobra hoy.'
        : 'Este es un onboarding guiado. El workspace se crea primero y la activación comercial se completa explícitamente en Platform Admin.';
  }
  planSummary.replaceChildren(title, detail);
}

function syncCondition() {
  const pilot = conditionSelect.value === 'free_pilot';
  pilotField.hidden = !pilot;
  if (pilot) periodSelect.value = 'monthly';
  periodSelect.disabled = pilot;
  updatePlanSummary();
}

function resetForm() {
  form.reset();
  conditionSelect.value = 'standard';
  pilotMonthsSelect.value = '6';
  pilotField.hidden = true;
  periodSelect.disabled = false;
  periodSelect.value = 'monthly';
  expirySelect.value = '14';
  if (plans[0]) planSelect.value = plans[0].code;
  formStatus.textContent = '';
  formStatus.removeAttribute('data-tone');
  updatePlanSummary();
}

function openNewCustomer(source = null) {
  resetForm();
  if (source) {
    emailInput.value = source.email ?? '';
    planSelect.value = source.plan_code ?? plans[0]?.code ?? '';
    periodSelect.value = source.billing_period ?? 'monthly';
    referenceInput.value = source.reference ?? '';
    notesInput.value = source.notes ?? '';
    conditionSelect.value = isPilot(source) ? 'free_pilot' : 'standard';
    if (isPilot(source)) pilotMonthsSelect.value = String(source.pilot_months ?? 6);
    syncCondition();
  }
  dialog.showModal();
  window.setTimeout(() => emailInput.focus(), 0);
}

async function issueInvitation(payload) {
  const session = sessionOrRedirect();
  if (!session) return null;
  return workerRequest('/v1/platform/customer-invitations', session.access_token, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

const INVITATION_LINK_VALIDITY_DAYS = [7, 14, 30];
const DEFAULT_INVITATION_LINK_VALIDITY_DAYS = 14;

function invitationValidityDays(invitation) {
  const createdAt = invitation.created_at ? new Date(invitation.created_at).getTime() : NaN;
  const expiresAt = invitation.expires_at ? new Date(invitation.expires_at).getTime() : NaN;
  if (!Number.isFinite(createdAt) || !Number.isFinite(expiresAt) || expiresAt <= createdAt) {
    return DEFAULT_INVITATION_LINK_VALIDITY_DAYS;
  }
  const days = Math.round((expiresAt - createdAt) / (24 * 60 * 60 * 1000));
  return INVITATION_LINK_VALIDITY_DAYS.includes(days)
    ? days
    : DEFAULT_INVITATION_LINK_VALIDITY_DAYS;
}

async function resendInvitation(invitation) {
  status.textContent = `Reenviando invitación a ${invitation.email}…`;
  try {
    // Fase 11 audit (HAB-486 pilot readiness): keep the link's originally selected validity window
    // (7/14/30 days) instead of silently resetting every resend to 14 days.
    const validityDays = invitationValidityDays(invitation);
    const result = await issueInvitation({
      email: invitation.email,
      planCode: invitation.plan_code,
      billingPeriod: invitation.billing_period,
      ...(invitation.reference ? { reference: invitation.reference } : {}),
      ...(invitation.notes ? { notes: invitation.notes } : {}),
      ...(isPilot(invitation)
        ? { commercialCondition: 'free_pilot', pilotMonths: Number(invitation.pilot_months) }
        : {}),
      expiresAt: new Date(Date.now() + validityDays * 24 * 60 * 60 * 1000).toISOString(),
    });
    if (!result) return;
    status.textContent = result.delivered
      ? 'Invitación reenviada correctamente.'
      : 'La invitación se renovó, pero el correo no pudo entregarse. Revisa el estado de Email.';
    await load();
  } catch (error) {
    status.textContent =
      error instanceof Error ? error.message : 'No se pudo reenviar la invitación.';
  }
}

function openRevoke(invitation) {
  revokeTarget = invitation;
  revokeReason.value = 'Invitación reemplazada por el operador.';
  revokeStatus.textContent = '';
  revokeDialog.showModal();
}

function pilotEndDate(months) {
  const end = new Date();
  end.setMonth(end.getMonth() + Number(months));
  return formatDate(end.toISOString());
}

function openPilot(invitation) {
  pilotTarget = invitation;
  const plan = plans.find((item) => item.code === invitation.plan_code);
  const effects = [
    `Suscripción activa y confirmada del plan ${planLabel(invitation.plan_code)}, sin cobro automático ni consentimiento de cobro.`,
    `${monthsLabel(invitation.pilot_months)} gratis desde hoy hasta el ${pilotEndDate(invitation.pilot_months)}: no se emiten documentos de cobro en ese período.`,
    `Al terminar, el plan es de ${formatMoney(plan?.catalog_monthly_usd)} al mes y solo se emiten documentos de cobro manual desde Facturación.`,
    'Queda registrado en el historial de Super Admin. No crea pagos, deudas ni movimientos del condominio.',
  ];
  pilotEffects.replaceChildren(
    ...effects.map((text) => {
      const item = document.createElement('li');
      item.textContent = text;
      return item;
    }),
  );
  pilotStatus.textContent = '';
  pilotStatus.removeAttribute('data-tone');
  pilotDialog.showModal();
}

// Release F: the pilot is a persistent condition. It never ends by itself: once its free months are
// over Super Admin sees «Decisión comercial pendiente» and extends, converts or closes it. Each
// decision is checked again by PostgreSQL, which also refuses a decision built on a stale view.
function pilotIsOpen(invitation) {
  return invitation.pilot_status === 'active' || invitation.pilot_status === 'decision_pending';
}

function pilotStateLabel(invitation) {
  if (invitation.pilot_status === 'active') {
    return { text: `Gratis hasta el ${formatDate(invitation.pilot_ends_on)}`, tone: 'success' };
  }
  if (invitation.pilot_status === 'decision_pending') {
    return { text: 'Decisión comercial pendiente', tone: 'warning' };
  }
  if (invitation.pilot_status === 'converted') {
    return {
      text: `Cliente de pago desde el ${formatDate(invitation.pilot_billable_from)}`,
      tone: 'info',
    };
  }
  if (invitation.pilot_status === 'closed') return { text: 'Piloto cerrado', tone: 'neutral' };
  return null;
}

function isoDate(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function localDateTime(date) {
  return `${isoDate(date)}T${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function laterDate(a, b) {
  return a > b ? a : b;
}

const DECISIONS = {
  extend: {
    title: 'Extender el piloto',
    submit: 'Extender',
    note: 'Motivo de la extensión',
    effects: (invitation) => [
      `Los meses adicionales se suman desde el ${formatDate(laterDate(invitation.pilot_ends_on, isoDate(new Date())))}; ninguno se factura.`,
      'Sigue sin cobro automático ni documentos de cobro.',
      'Queda registrado en el historial de Super Admin.',
    ],
  },
  convert: {
    title: 'Convertir en cliente de pago',
    submit: 'Convertir',
    note: 'Decisión (quién decidió y por qué)',
    effects: () => [
      'Solo se facturan los períodos que empiezan en la fecha efectiva o después. Los meses gratuitos nunca se facturan.',
      'La fecha efectiva no puede ser anterior a hoy ni caer dentro de los meses gratuitos.',
      'El cobro automático sigue apagado: se emiten documentos de cobro manual desde Facturación.',
      'Se registran la aceptación comercial del cliente, su referencia y la decisión.',
    ],
  },
  close: {
    title: 'Cerrar el piloto',
    submit: 'Cerrar piloto',
    note: 'Motivo del cierre',
    effects: () => [
      'Nunca se factura nada por este piloto.',
      'La suscripción termina en la fecha de cierre, por el proceso habitual de cancelación. Hasta entonces el acceso se mantiene.',
      'No se elimina ningún dato del condominio.',
    ],
  },
};

function openDecision(invitation, mode) {
  decisionTarget = invitation;
  decisionMode = mode;
  const decision = DECISIONS[mode];
  decisionTitle.textContent = decision.title;
  decisionSubmit.textContent = decision.submit;
  decisionNoteLabel.textContent = decision.note;
  decisionNote.value = '';
  decisionEffects.replaceChildren(
    ...decision.effects(invitation).map((text) => {
      const item = document.createElement('li');
      item.textContent = text;
      return item;
    }),
  );
  for (const section of decisionForm.querySelectorAll('[data-mode]')) {
    section.hidden = section.dataset.mode !== mode;
  }
  const today = isoDate(new Date());
  const firstBillable = laterDate(invitation.pilot_ends_on ?? today, today);
  convertEffective.min = firstBillable;
  convertEffective.value = firstBillable;
  convertAcceptedAt.max = localDateTime(new Date());
  convertAcceptedAt.value = '';
  convertReference.value = '';
  closeOn.min = today;
  closeOn.value = today;
  extendMonths.value = '3';
  decisionStatus.textContent = '';
  decisionStatus.removeAttribute('data-tone');
  decisionDialog.showModal();
}

const DECISION_ERRORS = [
  ['platform administrator required', 'Solo el equipo de Habitta puede decidir sobre un piloto.'],
  [
    'changed since it was read',
    'El piloto cambió mientras lo revisabas. Recarga la lista y decide de nuevo.',
  ],
  ['already converted or closed', 'Este piloto ya fue convertido o cerrado.'],
  [
    'inside the free pilot months',
    'La fecha efectiva no puede caer dentro de los meses gratuitos.',
  ],
  ['cannot be in the past', 'La fecha no puede ser anterior a hoy.'],
  [
    'commercial acceptance',
    'Indica cuándo aceptó el cliente las condiciones; no puede ser una fecha futura.',
  ],
  ['acceptance reference', 'Indica la referencia de la aceptación (3 a 300 caracteres).'],
  ['decision note', 'Escribe la decisión (3 a 500 caracteres).'],
  ['a reason of', 'Escribe el motivo (3 a 500 caracteres).'],
  ['conflicting key value', 'Ya hay un regalo o una oferta vigente en esas fechas.'],
  ['cancelled subscription', 'La suscripción está cancelada.'],
];

async function pilotRpc(name, body, fallback, errors) {
  const session = sessionOrRedirect();
  if (!session) return null;
  const response = await fetch(`${config.supabaseUrl}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: {
      apikey: config.supabaseAnonKey,
      Authorization: `Bearer ${session.access_token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  if (response.status === 401) throw new Error('unauthorized');
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const raw = String(data?.message ?? '').toLowerCase();
    const known = errors.find(([needle]) => raw.includes(needle));
    throw new Error(known ? known[1] : fallback);
  }
  return data;
}

function decisionRequest(invitation, mode) {
  const base = {
    p_condominium_id: invitation.onboarding_condominium_id,
    p_expected_ends_on: invitation.pilot_ends_on,
  };
  const note = decisionNote.value.trim();
  if (mode === 'extend') {
    return [
      'platform_extend_free_pilot',
      { ...base, p_months: Number(extendMonths.value), p_note: note },
    ];
  }
  if (mode === 'convert') {
    const acceptedAt = convertAcceptedAt.value ? new Date(convertAcceptedAt.value) : null;
    return [
      'platform_convert_free_pilot',
      {
        ...base,
        p_effective_on: convertEffective.value || null,
        p_commercial_acceptance_at:
          acceptedAt && !Number.isNaN(acceptedAt.getTime()) ? acceptedAt.toISOString() : null,
        p_acceptance_reference: convertReference.value.trim(),
        p_decision_note: note,
      },
    ];
  }
  return [
    'platform_close_free_pilot',
    { ...base, p_closes_on: closeOn.value || null, p_reason: note },
  ];
}

function decisionResultMessage(mode, result) {
  if (mode === 'extend') return `Piloto extendido hasta el ${formatDate(result.pilot_ends_on)}.`;
  if (mode === 'convert') {
    return `Piloto convertido: se factura desde el ${formatDate(result.billable_from)}, sin cobro automático.`;
  }
  return `Piloto cerrado: la suscripción termina el ${formatDate(result.closes_on)}, sin cobros.`;
}

const PILOT_ERRORS = [
  ['platform administrator required', 'Solo el equipo de Habitta puede iniciar un piloto.'],
  ['overlapping', 'Esta suscripción ya tiene un regalo o una oferta vigente en esas fechas.'],
  [
    'conflicting key value',
    'Esta suscripción ya tiene un regalo o una oferta vigente en esas fechas.',
  ],
  ['does not match customer invitation', 'El plan no coincide con el de la invitación.'],
  ['plan does not match the invitation', 'El plan no coincide con el de la invitación.'],
  ['pilot months do not match', 'La duración no coincide con la autorizada en la invitación.'],
  [
    'did not authorize a free pilot',
    'La invitación de este cliente no autoriza un piloto gratuito.',
  ],
  ['already started', 'Este condominio ya tiene un piloto iniciado.'],
  ['monthly commercial term', 'El piloto requiere un plan con facturación mensual.'],
  ['cancelled subscription', 'La suscripción está cancelada.'],
  ['only for customer accounts', 'El piloto solo aplica a cuentas de cliente.'],
];

async function startPilot(invitation, note) {
  return pilotRpc(
    'platform_start_free_pilot',
    {
      p_condominium_id: invitation.onboarding_condominium_id,
      p_months: Number(invitation.pilot_months),
      p_note: note || null,
    },
    'No se pudo iniciar el piloto.',
    PILOT_ERRORS,
  );
}

async function load() {
  const session = sessionOrRedirect();
  if (!session) return;
  status.textContent = 'Cargando onboarding…';
  try {
    await ensurePlatformAdmin(session.access_token);
    const [planRows, queue] = await Promise.all([
      supabaseRequest(
        '/rest/v1/plans?select=code,name,catalog_monthly_usd,catalog_annual_usd&is_public=eq.true&order=sort_order',
        session.access_token,
      ),
      workerRequest('/v1/platform/customer-invitations', session.access_token),
    ]);
    plans = planRows;
    invitations = Array.isArray(queue.invitations) ? queue.invitations : [];
    populatePlans();
    render();
    if (new URLSearchParams(window.location.search).get('new') === '1') openNewCustomer();
  } catch (error) {
    if (error instanceof Error && error.message === 'unauthorized') {
      clearSession();
      window.location.replace('/');
      return;
    }
    if (error instanceof Error && error.message === 'forbidden') {
      document.body.textContent = 'Acceso denegado: esta cuenta no es Platform Admin.';
      return;
    }
    status.textContent = error instanceof Error ? error.message : 'No se pudo cargar onboarding.';
  }
}

newButton.addEventListener('click', () => openNewCustomer());
closeButton.addEventListener('click', () => dialog.close());
cancelButton.addEventListener('click', () => dialog.close());
planSelect.addEventListener('change', updatePlanSummary);
conditionSelect.addEventListener('change', syncCondition);
pilotMonthsSelect.addEventListener('change', updatePlanSummary);
pilotCancel.addEventListener('click', () => pilotDialog.close());
pilotForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!pilotTarget) return;
  pilotSubmit.disabled = true;
  pilotStatus.dataset.tone = 'neutral';
  pilotStatus.textContent = 'Iniciando piloto…';
  try {
    const result = await startPilot(pilotTarget, pilotNote.value.trim());
    if (!result) return;
    pilotDialog.close();
    pilotTarget = null;
    status.textContent = `Piloto iniciado hasta el ${formatDate(result.pilot_ends_on)}, sin cobro automático.`;
    await load();
  } catch (error) {
    if (error instanceof Error && error.message === 'unauthorized') {
      clearSession();
      window.location.replace('/');
      return;
    }
    pilotStatus.dataset.tone = 'error';
    pilotStatus.textContent =
      error instanceof Error ? error.message : 'No se pudo iniciar el piloto.';
  } finally {
    pilotSubmit.disabled = false;
  }
});
periodSelect.addEventListener('change', updatePlanSummary);

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  submitButton.disabled = true;
  formStatus.textContent = 'Creando invitación y enviando correo…';
  formStatus.dataset.tone = 'neutral';
  try {
    const days = Number(expirySelect.value) || 14;
    const result = await issueInvitation({
      email: emailInput.value.trim(),
      planCode: planSelect.value,
      billingPeriod: conditionSelect.value === 'free_pilot' ? 'monthly' : periodSelect.value,
      ...(referenceInput.value.trim() ? { reference: referenceInput.value.trim() } : {}),
      ...(notesInput.value.trim() ? { notes: notesInput.value.trim() } : {}),
      ...(conditionSelect.value === 'free_pilot'
        ? { commercialCondition: 'free_pilot', pilotMonths: Number(pilotMonthsSelect.value) }
        : {}),
      expiresAt: new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString(),
    });
    if (!result) return;
    formStatus.dataset.tone = result.delivered ? 'success' : 'error';
    formStatus.textContent = result.delivered
      ? 'Invitación enviada. El cliente ya puede comenzar.'
      : 'La invitación fue creada, pero el proveedor de correo reportó un fallo. Puedes reenviarla desde la cola.';
    await load();
    if (result.delivered) window.setTimeout(() => dialog.close(), 700);
  } catch (error) {
    formStatus.dataset.tone = 'error';
    formStatus.textContent =
      error instanceof Error ? error.message : 'No se pudo crear la invitación.';
  } finally {
    submitButton.disabled = false;
  }
});

revokeCancel.addEventListener('click', () => revokeDialog.close());
revokeForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!revokeTarget) return;
  const session = sessionOrRedirect();
  if (!session) return;
  revokeSubmit.disabled = true;
  revokeStatus.textContent = 'Revocando…';
  try {
    await workerRequest(
      `/v1/platform/customer-invitations/${encodeURIComponent(revokeTarget.id)}/revoke`,
      session.access_token,
      {
        method: 'POST',
        body: JSON.stringify({ reason: revokeReason.value.trim() || undefined }),
      },
    );
    revokeDialog.close();
    revokeTarget = null;
    await load();
  } catch (error) {
    revokeStatus.dataset.tone = 'error';
    revokeStatus.textContent = error instanceof Error ? error.message : 'No se pudo revocar.';
  } finally {
    revokeSubmit.disabled = false;
  }
});

for (const input of [globalSearch, searchInput]) input.addEventListener('input', render);
statusFilter.addEventListener('change', render);
deliveryFilter.addEventListener('change', render);
logoutButton.addEventListener('click', () => {
  clearSession();
  window.location.replace('/');
});

void load();

decisionCancel.addEventListener('click', () => decisionDialog.close());
decisionForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!decisionTarget || !decisionMode) return;
  const [name, body] = decisionRequest(decisionTarget, decisionMode);
  decisionSubmit.disabled = true;
  decisionStatus.dataset.tone = 'neutral';
  decisionStatus.textContent = 'Guardando la decisión…';
  try {
    const result = await pilotRpc(name, body, 'No se pudo guardar la decisión.', DECISION_ERRORS);
    if (!result) return;
    decisionDialog.close();
    status.textContent = decisionResultMessage(decisionMode, result);
    decisionTarget = null;
    decisionMode = null;
    await load();
  } catch (error) {
    if (error instanceof Error && error.message === 'unauthorized') {
      clearSession();
      window.location.replace('/');
      return;
    }
    decisionStatus.dataset.tone = 'error';
    decisionStatus.textContent =
      error instanceof Error ? error.message : 'No se pudo guardar la decisión.';
  } finally {
    decisionSubmit.disabled = false;
  }
});
