// Respaldo y recuperación (Super Admin). Shows only what the backup, object-archive and
// restore-drill workflows have recorded as evidence. Anything never recorded is "not verifiable",
// never healthy. Restores are not executed from here: the console records each step of the
// runbook (isolated restore, impact assessment, fresh backup, explicit authorization, execution).
(function () {
  const A = window.HabittaAdmin;
  const { el, t } = A;

  A.addStrings({
    es: {
      'bk.title': 'Respaldo y recuperación',
      'bk.subtitle':
        'Evidencia de respaldos, verificaciones y ensayos de recuperación, exportaciones de clientes y solicitudes de restauración.',
      'bk.refresh': 'Actualizar',
      'bk.kpi.database': 'Último respaldo de base de datos',
      'bk.kpi.verification': 'Última verificación (ensayo)',
      'bk.kpi.rpo': 'RPO observado',
      'bk.kpi.rto': 'RTO observado',
      'bk.kpi.offsite': 'Copia independiente',
      'bk.kpi.alerts': 'Alertas',
      'bk.none': 'Sin evidencia',
      'bk.never': 'Nunca',
      'bk.target': 'Objetivo: {value}',
      'bk.rpo.note': 'Peor caso en 30 días: {value} · objetivo {target}',
      'bk.rto.note': 'Duración del último ensayo aislado · objetivo {target}',
      'bk.verified': 'Verificada',
      'bk.unverified': 'No verificable',
      'bk.tab.status': 'Estado',
      'bk.tab.history': 'Historial',
      'bk.tab.exports': 'Exportaciones de clientes',
      'bk.tab.recovery': 'Recuperación',
      'bk.tab.policy': 'Política',
      'bk.kind.database': 'Base de datos (PostgreSQL y Auth)',
      'bk.kind.objects': 'Archivos y comprobantes (R2)',
      'bk.kind.offsite_copy': 'Copia independiente fuera de Cloudflare',
      'bk.kind.restore_drill': 'Ensayo de restauración aislada',
      'bk.kind.retention_check': 'Retención configurada en R2',
      'bk.kind.condominium_recovery_plan': 'Plan de recuperación por condominio',
      'bk.status.succeeded': 'Exitoso',
      'bk.status.failed': 'Fallido',
      'bk.status.none': 'No verificable',
      'bk.col.component': 'Componente',
      'bk.col.result': 'Último resultado',
      'bk.col.lastSuccess': 'Último éxito',
      'bk.col.lastFailure': 'Último fallo',
      'bk.col.evidence': 'Evidencia',
      'bk.col.date': 'Fecha',
      'bk.col.kind': 'Tipo',
      'bk.col.duration': 'Duración',
      'bk.col.object': 'Objeto',
      'bk.col.detail': 'Detalle',
      'bk.col.condominium': 'Condominio',
      'bk.col.scope': 'Alcance',
      'bk.col.status': 'Estado',
      'bk.col.size': 'Tamaño',
      'bk.col.reference': 'Referencia',
      'bk.col.created': 'Creada',
      'bk.col.value': 'Valor',
      'bk.col.enforced': 'Aplicado por',
      'bk.col.verification': 'Verificación',
      'bk.run': 'Ver ejecución',
      'bk.filter.kind': 'Tipo de ejecución',
      'bk.filter.all': 'Todos',
      'bk.alerts.none': 'Sin alertas: toda la evidencia exigida está presente y vigente.',
      'bk.alert.database_backup_unverified':
        'No hay ningún respaldo de base de datos registrado. Hasta que el flujo lo registre, no se puede afirmar que exista.',
      'bk.alert.database_backup_stale':
        'El último respaldo de base de datos supera el RPO objetivo.',
      'bk.alert.database_backup_failed': 'La última ejecución del respaldo de base de datos falló.',
      'bk.alert.objects_backup_unverified':
        'No hay evidencia de respaldo de los archivos en R2. Un restore de la base de datos no recupera los archivos.',
      'bk.alert.objects_backup_failed': 'La última copia de los archivos en R2 falló.',
      'bk.alert.objects_missing_references':
        '{count} archivos referenciados por la base de datos faltan en R2 o no coinciden con su huella. Revisa el detalle del último respaldo de archivos.',
      'bk.alert.offsite_copy_unverified':
        'No hay evidencia de una copia independiente fuera de Cloudflare. Requiere configuración y autorización del fundador.',
      'bk.alert.offsite_copy_failed': 'La última copia independiente falló.',
      'bk.alert.restore_drill_missing': 'Nunca se ha registrado un ensayo de restauración.',
      'bk.alert.restore_drill_overdue':
        'El último ensayo de restauración es más antiguo que el intervalo de la política.',
      'bk.alert.retention_unverified':
        'La regla de retención en R2 no se ha comprobado: los respaldos podrían acumularse o borrarse antes de tiempo.',
      'bk.alert.customer_exports_failed':
        '{count} exportaciones de clientes fallaron en los últimos 7 días.',
      'bk.severity.critical': 'Crítica',
      'bk.severity.warning': 'Atención',
      'bk.exports.summary': 'Últimos 30 días',
      'bk.exports.schedules': '{count} programaciones activas',
      'bk.exports.status.queued': 'En cola',
      'bk.exports.status.running': 'Preparando',
      'bk.exports.status.succeeded': 'Lista',
      'bk.exports.status.failed': 'Falló',
      'bk.exports.status.cancelled': 'Cancelada',
      'bk.exports.status.expired': 'Vencida',
      'bk.exports.full': 'Completa',
      'bk.exports.custom': 'Personalizada ({count} módulos)',
      'bk.exports.note':
        'La consola ve el estado y el tamaño de cada exportación, nunca su contenido: solo la administración del condominio puede descargarla.',
      'bk.recovery.note':
        'Esta consola no restaura nada. Registra la evidencia de cada paso del runbook de recuperación: restauración en entorno aislado, evaluación de impacto, respaldo previo, autorización expresa y resultado.',
      'bk.recovery.new': 'Nueva solicitud',
      'bk.recovery.scope.platform': 'Toda la plataforma',
      'bk.recovery.scope.condominium': 'Un condominio',
      'bk.recovery.scope.documents': 'Documentos de un condominio',
      'bk.recovery.status.requested': 'Solicitada',
      'bk.recovery.status.isolated_restore_verified': 'Restauración aislada verificada',
      'bk.recovery.status.impact_assessed': 'Impacto evaluado',
      'bk.recovery.status.authorized': 'Autorizada',
      'bk.recovery.status.executed': 'Ejecutada',
      'bk.recovery.status.failed': 'Fallida',
      'bk.recovery.status.rejected': 'Rechazada',
      'bk.recovery.status.cancelled': 'Cancelada',
      'bk.recovery.reason': 'Motivo',
      'bk.recovery.incident': 'Momento del incidente',
      'bk.recovery.condominium': 'Condominio afectado',
      'bk.recovery.scope': 'Alcance',
      'bk.recovery.create': 'Crear solicitud',
      'bk.recovery.created': 'Solicitud {reference} creada.',
      'bk.recovery.empty': 'No hay solicitudes de recuperación.',
      'bk.recovery.step.isolated': '1. Restauración en entorno aislado',
      'bk.recovery.step.impact': '2. Evaluación de impacto',
      'bk.recovery.step.backup': '3. Respaldo previo a la restauración',
      'bk.recovery.step.authorize': '4. Autorización expresa',
      'bk.recovery.step.execution': '5. Ejecución según el runbook',
      'bk.recovery.chooseDrill': 'Ensayo de restauración exitoso',
      'bk.recovery.chooseBackup': 'Respaldo exitoso posterior a la solicitud',
      'bk.recovery.noDrill': 'No hay ensayos de restauración exitosos registrados.',
      'bk.recovery.noBackup': 'No hay respaldos exitosos posteriores a la solicitud.',
      'bk.recovery.assessment': 'Qué se restaurará, qué no y a quién afecta',
      'bk.recovery.authorization': 'Dónde y cuándo se dio la autorización expresa',
      'bk.recovery.executionRef': 'Evidencia de la ejecución (enlace o referencia)',
      'bk.recovery.result': 'Resultado',
      'bk.recovery.result.executed': 'Ejecutada y verificada',
      'bk.recovery.result.failed': 'Fallida',
      'bk.recovery.notes': 'Notas',
      'bk.recovery.record': 'Registrar',
      'bk.recovery.authorize': 'Registrar autorización',
      'bk.recovery.authorize.confirm':
        'Registrar la autorización deja constancia de que la restauración en producción fue autorizada expresamente. ¿Continuar?',
      'bk.recovery.reject': 'Rechazar',
      'bk.recovery.cancel': 'Cancelar solicitud',
      'bk.recovery.done': 'Paso registrado.',
      'bk.recovery.closed': 'Solicitud cerrada.',
      'bk.policy.daily_retention_days': 'Retención de respaldos diarios (días)',
      'bk.policy.monthly_retention_months': 'Retención de respaldos mensuales (meses)',
      'bk.policy.export_link_days': 'Vigencia de las descargas de clientes (días)',
      'bk.policy.rpo_target_hours': 'RPO objetivo (horas)',
      'bk.policy.rto_target_hours': 'RTO objetivo (horas)',
      'bk.policy.drill_interval_days': 'Intervalo de ensayos de recuperación (días)',
      'bk.policy.by.lifecycle': 'Regla de ciclo de vida en R2 (configuración externa)',
      'bk.policy.by.platform': 'Habitta (base de datos y Worker)',
      'bk.policy.by.alerts': 'Alertas de esta página',
      'bk.policy.edit': 'Editar política',
      'bk.policy.save': 'Guardar política',
      'bk.policy.saved': 'Política actualizada.',
      'bk.policy.note':
        'Son objetivos iniciales, no garantías comerciales. Cambiar la retención aquí no cambia la regla de R2: la verificación de retención compara ambas.',
      'bk.policy.verified': 'Comprobada {date}',
    },
    en: {
      'bk.title': 'Backup & recovery',
      'bk.subtitle':
        'Evidence of backups, verifications and recovery drills, customer exports and restore requests.',
      'bk.refresh': 'Refresh',
      'bk.kpi.database': 'Last database backup',
      'bk.kpi.verification': 'Last verification (drill)',
      'bk.kpi.rpo': 'Observed RPO',
      'bk.kpi.rto': 'Observed RTO',
      'bk.kpi.offsite': 'Independent copy',
      'bk.kpi.alerts': 'Alerts',
      'bk.none': 'No evidence',
      'bk.never': 'Never',
      'bk.target': 'Target: {value}',
      'bk.rpo.note': 'Worst case in 30 days: {value} · target {target}',
      'bk.rto.note': 'Duration of the last isolated drill · target {target}',
      'bk.verified': 'Verified',
      'bk.unverified': 'Not verifiable',
      'bk.tab.status': 'Status',
      'bk.tab.history': 'History',
      'bk.tab.exports': 'Customer exports',
      'bk.tab.recovery': 'Recovery',
      'bk.tab.policy': 'Policy',
      'bk.kind.database': 'Database (PostgreSQL and Auth)',
      'bk.kind.objects': 'Files and proofs (R2)',
      'bk.kind.offsite_copy': 'Independent copy outside Cloudflare',
      'bk.kind.restore_drill': 'Isolated restore drill',
      'bk.kind.retention_check': 'Retention configured in R2',
      'bk.kind.condominium_recovery_plan': 'Condominium recovery plan',
      'bk.status.succeeded': 'Succeeded',
      'bk.status.failed': 'Failed',
      'bk.status.none': 'Not verifiable',
      'bk.col.component': 'Component',
      'bk.col.result': 'Last result',
      'bk.col.lastSuccess': 'Last success',
      'bk.col.lastFailure': 'Last failure',
      'bk.col.evidence': 'Evidence',
      'bk.col.date': 'Date',
      'bk.col.kind': 'Type',
      'bk.col.duration': 'Duration',
      'bk.col.object': 'Object',
      'bk.col.detail': 'Detail',
      'bk.col.condominium': 'Condominium',
      'bk.col.scope': 'Scope',
      'bk.col.status': 'Status',
      'bk.col.size': 'Size',
      'bk.col.reference': 'Reference',
      'bk.col.created': 'Created',
      'bk.col.value': 'Value',
      'bk.col.enforced': 'Enforced by',
      'bk.col.verification': 'Verification',
      'bk.run': 'View run',
      'bk.filter.kind': 'Run type',
      'bk.filter.all': 'All',
      'bk.alerts.none': 'No alerts: all required evidence is present and current.',
      'bk.alert.database_backup_unverified':
        'No database backup has been recorded. Until the workflow records one, it cannot be claimed to exist.',
      'bk.alert.database_backup_stale': 'The last database backup is older than the RPO target.',
      'bk.alert.database_backup_failed': 'The last database backup run failed.',
      'bk.alert.objects_backup_unverified':
        'There is no evidence of a backup of the files in R2. A database restore does not bring files back.',
      'bk.alert.objects_backup_failed': 'The last copy of the files in R2 failed.',
      'bk.alert.objects_missing_references':
        '{count} files referenced by the database are missing from R2 or do not match their checksum. See the detail of the last file backup.',
      'bk.alert.offsite_copy_unverified':
        'There is no evidence of an independent copy outside Cloudflare. It needs configuration and the founder’s authorization.',
      'bk.alert.offsite_copy_failed': 'The last independent copy failed.',
      'bk.alert.restore_drill_missing': 'No restore drill has ever been recorded.',
      'bk.alert.restore_drill_overdue': 'The last restore drill is older than the policy interval.',
      'bk.alert.retention_unverified':
        'The R2 retention rule has not been checked: backups could pile up or be deleted too early.',
      'bk.alert.customer_exports_failed': '{count} customer exports failed in the last 7 days.',
      'bk.severity.critical': 'Critical',
      'bk.severity.warning': 'Attention',
      'bk.exports.summary': 'Last 30 days',
      'bk.exports.schedules': '{count} active schedules',
      'bk.exports.status.queued': 'Queued',
      'bk.exports.status.running': 'Preparing',
      'bk.exports.status.succeeded': 'Ready',
      'bk.exports.status.failed': 'Failed',
      'bk.exports.status.cancelled': 'Cancelled',
      'bk.exports.status.expired': 'Expired',
      'bk.exports.full': 'Complete',
      'bk.exports.custom': 'Custom ({count} modules)',
      'bk.exports.note':
        'The console sees the status and size of each export, never its content: only the condominium’s administration can download it.',
      'bk.recovery.note':
        'This console restores nothing. It records the evidence of each runbook step: isolated restore, impact assessment, prior backup, explicit authorization and result.',
      'bk.recovery.new': 'New request',
      'bk.recovery.scope.platform': 'Whole platform',
      'bk.recovery.scope.condominium': 'One condominium',
      'bk.recovery.scope.documents': 'Documents of one condominium',
      'bk.recovery.status.requested': 'Requested',
      'bk.recovery.status.isolated_restore_verified': 'Isolated restore verified',
      'bk.recovery.status.impact_assessed': 'Impact assessed',
      'bk.recovery.status.authorized': 'Authorized',
      'bk.recovery.status.executed': 'Executed',
      'bk.recovery.status.failed': 'Failed',
      'bk.recovery.status.rejected': 'Rejected',
      'bk.recovery.status.cancelled': 'Cancelled',
      'bk.recovery.reason': 'Reason',
      'bk.recovery.incident': 'Time of the incident',
      'bk.recovery.condominium': 'Affected condominium',
      'bk.recovery.scope': 'Scope',
      'bk.recovery.create': 'Create request',
      'bk.recovery.created': 'Request {reference} created.',
      'bk.recovery.empty': 'There are no recovery requests.',
      'bk.recovery.step.isolated': '1. Restore in an isolated environment',
      'bk.recovery.step.impact': '2. Impact assessment',
      'bk.recovery.step.backup': '3. Backup before the restore',
      'bk.recovery.step.authorize': '4. Explicit authorization',
      'bk.recovery.step.execution': '5. Execution following the runbook',
      'bk.recovery.chooseDrill': 'Successful restore drill',
      'bk.recovery.chooseBackup': 'Successful backup after the request',
      'bk.recovery.noDrill': 'No successful restore drill has been recorded.',
      'bk.recovery.noBackup': 'No successful backup after the request.',
      'bk.recovery.assessment': 'What will be restored, what will not, and who is affected',
      'bk.recovery.authorization': 'Where and when the explicit authorization was given',
      'bk.recovery.executionRef': 'Evidence of the execution (link or reference)',
      'bk.recovery.result': 'Result',
      'bk.recovery.result.executed': 'Executed and verified',
      'bk.recovery.result.failed': 'Failed',
      'bk.recovery.notes': 'Notes',
      'bk.recovery.record': 'Record',
      'bk.recovery.authorize': 'Record authorization',
      'bk.recovery.authorize.confirm':
        'Recording the authorization states that the production restore was explicitly authorized. Continue?',
      'bk.recovery.reject': 'Reject',
      'bk.recovery.cancel': 'Cancel request',
      'bk.recovery.done': 'Step recorded.',
      'bk.recovery.closed': 'Request closed.',
      'bk.policy.daily_retention_days': 'Daily backup retention (days)',
      'bk.policy.monthly_retention_months': 'Monthly backup retention (months)',
      'bk.policy.export_link_days': 'Customer download validity (days)',
      'bk.policy.rpo_target_hours': 'Target RPO (hours)',
      'bk.policy.rto_target_hours': 'Target RTO (hours)',
      'bk.policy.drill_interval_days': 'Recovery drill interval (days)',
      'bk.policy.by.lifecycle': 'R2 lifecycle rule (external configuration)',
      'bk.policy.by.platform': 'Habitta (database and Worker)',
      'bk.policy.by.alerts': 'Alerts on this page',
      'bk.policy.edit': 'Edit policy',
      'bk.policy.save': 'Save policy',
      'bk.policy.saved': 'Policy updated.',
      'bk.policy.note':
        'These are initial targets, not commercial guarantees. Changing retention here does not change the R2 rule: the retention check compares both.',
      'bk.policy.verified': 'Checked {date}',
    },
  });

  const KINDS = ['database', 'objects', 'offsite_copy', 'restore_drill', 'retention_check'];
  const view = { tab: A.params().get('tab') || 'status', overview: null, runs: null, kind: '' };
  const kpis = el('div');
  const tabArea = el('div');
  const panel = el('div', { role: 'tabpanel' });

  const minutes = (value) => {
    if (value === null || value === undefined) return null;
    const total = Number(value);
    if (total < 60) return `${total} min`;
    const hours = Math.floor(total / 60);
    return total % 60 ? `${hours} h ${total % 60} min` : `${hours} h`;
  };
  const bytes = (value) => {
    if (value === null || value === undefined) return '';
    const number = Number(value);
    if (number < 1024 * 1024) return `${Math.max(1, Math.round(number / 1024))} KB`;
    if (number < 1024 ** 3) return `${(number / 1024 ** 2).toFixed(1)} MB`;
    return `${(number / 1024 ** 3).toFixed(2)} GB`;
  };
  const statusBadge = (status) =>
    status === 'succeeded'
      ? A.badge(t('bk.status.succeeded'), 'success')
      : status === 'failed'
        ? A.badge(t('bk.status.failed'), 'danger')
        : A.badge(t('bk.status.none'), 'warning');
  const runLink = (reference) =>
    reference
      ? el('a', {
          href: reference,
          target: '_blank',
          rel: 'noopener noreferrer',
          text: t('bk.run'),
        })
      : null;
  // Details are counts and checksums recorded by the workflows; shown as plain key: value pairs.
  const details = (value) =>
    value && typeof value === 'object'
      ? Object.entries(value)
          .map(([key, item]) => `${key}: ${typeof item === 'object' ? JSON.stringify(item) : item}`)
          .join(' · ')
      : '';

  function renderKpis() {
    const overview = view.overview;
    const kinds = overview.kinds || {};
    const policy = overview.policy;
    const observed = overview.observed || {};
    const lastDb = kinds.database?.last_success;
    const lastDrill = kinds.restore_drill?.last_success;
    const offsite = kinds.offsite_copy?.last_success;
    const alerts = overview.alerts || [];
    A.fill(
      kpis,
      el('div', { class: 'kpi-grid' }, [
        A.kpi({
          label: t('bk.kpi.database'),
          value: lastDb ? A.formatDate(lastDb.finished_at, true) : t('bk.none'),
          note: lastDb ? bytes(lastDb.byte_size) : t('bk.unverified'),
          tone: lastDb ? null : 'danger',
        }),
        A.kpi({
          label: t('bk.kpi.verification'),
          value: lastDrill ? A.formatDate(lastDrill.finished_at, true) : t('bk.never'),
          note: t('bk.target', { value: `${policy.drill_interval_days} d` }),
          tone: lastDrill ? null : 'attention',
        }),
        A.kpi({
          label: t('bk.kpi.rpo'),
          value: minutes(observed.rpo_current_minutes) ?? t('bk.none'),
          note: t('bk.rpo.note', {
            value: minutes(observed.rpo_worst_30d_minutes) ?? '—',
            target: `${policy.rpo_target_hours} h`,
          }),
          tone:
            observed.rpo_current_minutes === null ||
            observed.rpo_current_minutes === undefined ||
            observed.rpo_current_minutes > policy.rpo_target_hours * 60
              ? 'attention'
              : null,
        }),
        A.kpi({
          label: t('bk.kpi.rto'),
          value: minutes(observed.rto_last_drill_minutes) ?? t('bk.none'),
          note: t('bk.rto.note', { target: `${policy.rto_target_hours} h` }),
          tone:
            observed.rto_last_drill_minutes === null ||
            observed.rto_last_drill_minutes === undefined
              ? 'attention'
              : null,
        }),
        A.kpi({
          label: t('bk.kpi.offsite'),
          value: offsite ? t('bk.verified') : t('bk.unverified'),
          note: offsite ? A.formatDate(offsite.finished_at, true) : null,
          tone: offsite ? null : 'attention',
        }),
        A.kpi({
          label: t('bk.kpi.alerts'),
          value: String(alerts.length),
          tone: alerts.some((alert) => alert.severity === 'critical')
            ? 'danger'
            : alerts.length
              ? 'attention'
              : null,
        }),
      ]),
    );
  }

  function renderTabs() {
    const bar = A.tabs({
      label: t('bk.title'),
      active: view.tab,
      items: [
        { id: 'status', label: t('bk.tab.status'), count: (view.overview.alerts || []).length },
        { id: 'history', label: t('bk.tab.history') },
        { id: 'exports', label: t('bk.tab.exports') },
        {
          id: 'recovery',
          label: t('bk.tab.recovery'),
          count: Number(view.overview.recovery?.open || 0),
        },
        { id: 'policy', label: t('bk.tab.policy') },
      ],
      onChange: (id) => {
        view.tab = id;
        A.setParams({ tab: id === 'status' ? null : id });
        renderPanel();
      },
    });
    A.fill(tabArea, bar.element);
  }

  function renderStatus() {
    const overview = view.overview;
    const alerts = overview.alerts || [];
    return [
      alerts.length
        ? el(
            'div',
            { style: 'display:grid;gap:0.5rem;margin-bottom:1rem' },
            alerts.map((alert) =>
              el(
                'p',
                { class: `notice notice--${alert.severity === 'critical' ? 'danger' : 'warning'}` },
                [
                  A.badge(
                    t(`bk.severity.${alert.severity}`),
                    alert.severity === 'critical' ? 'danger' : 'warning',
                  ),
                  ' ',
                  t(`bk.alert.${alert.code}`, { count: alert.count ?? '' }),
                ],
              ),
            ),
          )
        : el('p', { class: 'notice notice--success', text: t('bk.alerts.none') }),
      A.table({
        caption: t('bk.tab.status'),
        columns: [
          { label: t('bk.col.component'), render: (row) => t(`bk.kind.${row.kind}`) },
          { label: t('bk.col.result'), render: (row) => statusBadge(row.data?.last_status) },
          {
            label: t('bk.col.lastSuccess'),
            render: (row) =>
              row.data?.last_success
                ? A.formatDate(row.data.last_success.finished_at, true)
                : t('bk.never'),
          },
          {
            label: t('bk.col.lastFailure'),
            render: (row) =>
              row.data?.last_failure
                ? `${A.formatDate(row.data.last_failure.finished_at, true)}${
                    row.data.last_failure.error_summary
                      ? ` · ${row.data.last_failure.error_summary}`
                      : ''
                  }`
                : '—',
          },
          {
            label: t('bk.col.evidence'),
            render: (row) => {
              const success = row.data?.last_success;
              if (!success) return '—';
              return el('span', {}, [
                [success.object_key, bytes(success.byte_size), details(success.details)]
                  .filter(Boolean)
                  .join(' · '),
                success.run_reference ? ' · ' : '',
                runLink(success.run_reference),
              ]);
            },
          },
        ],
        rows: KINDS.map((kind) => ({ kind, data: overview.kinds?.[kind] })),
      }),
    ];
  }

  function renderHistory() {
    const container = el('div');
    const filter = A.select(
      [['', t('bk.filter.all')], ...KINDS.map((kind) => [kind, t(`bk.kind.${kind}`)])],
      view.kind,
      {
        onchange: (event) => {
          view.kind = event.target.value;
          renderPanel();
        },
      },
    );
    A.load(
      container,
      () => A.rpc('platform_list_backup_runs_v1', { p_kind: view.kind || null, p_limit: 100 }),
      (runs) =>
        A.table({
          caption: t('bk.tab.history'),
          empty: { title: t('bk.none') },
          columns: [
            { label: t('bk.col.date'), render: (row) => A.formatDate(row.finished_at, true) },
            { label: t('bk.col.kind'), render: (row) => t(`bk.kind.${row.kind}`) },
            { label: t('bk.col.result'), render: (row) => statusBadge(row.status) },
            {
              label: t('bk.col.duration'),
              numeric: true,
              render: (row) =>
                minutes(
                  Math.ceil((Date.parse(row.finished_at) - Date.parse(row.started_at)) / 60000),
                ),
            },
            {
              label: t('bk.col.object'),
              render: (row) => [row.object_key, bytes(row.byte_size)].filter(Boolean).join(' · '),
            },
            {
              label: t('bk.col.detail'),
              render: (row) => row.error_summary || details(row.details),
            },
            { label: t('bk.col.evidence'), render: (row) => runLink(row.run_reference) },
          ],
          rows: runs || [],
        }),
    );
    return [A.field({ label: t('bk.filter.kind'), control: filter }), container];
  }

  function renderExports() {
    const container = el('div');
    const summary = view.overview.exports || {};
    const counts = Object.entries(summary.last_30_days || {})
      .map(([status, count]) => `${t(`bk.exports.status.${status}`)}: ${count}`)
      .join(' · ');
    A.load(
      container,
      () => A.rpc('platform_list_data_exports_v1', { p_status: null, p_limit: 100 }),
      (jobs) =>
        A.table({
          caption: t('bk.tab.exports'),
          empty: { title: t('bk.none') },
          columns: [
            { label: t('bk.col.created'), render: (row) => A.formatDate(row.created_at, true) },
            { label: t('bk.col.condominium'), render: (row) => row.condominium_name },
            {
              label: t('bk.col.scope'),
              render: (row) =>
                row.scope === 'full'
                  ? t('bk.exports.full')
                  : t('bk.exports.custom', { count: (row.modules || []).length }),
            },
            {
              label: t('bk.col.status'),
              render: (row) =>
                A.badge(
                  t(`bk.exports.status.${row.status}`),
                  row.status === 'succeeded'
                    ? 'success'
                    : row.status === 'failed'
                      ? 'danger'
                      : row.status === 'queued' || row.status === 'running'
                        ? 'info'
                        : 'neutral',
                ),
            },
            { label: t('bk.col.size'), numeric: true, render: (row) => bytes(row.byte_size) },
            { label: t('bk.col.detail'), render: (row) => row.error_code || '' },
          ],
          rows: jobs || [],
        }),
    );
    return [
      el('p', { class: 'muted', text: t('bk.exports.note') }),
      el('p', {
        text: `${t('bk.exports.summary')}: ${counts || '—'} · ${t('bk.exports.schedules', {
          count: summary.active_schedules ?? 0,
        })}`,
      }),
      container,
    ];
  }

  async function advance(request, action, payload, message) {
    try {
      await A.rpc('platform_advance_recovery_request_v1', {
        p_request: request.id,
        p_action: action,
        p_payload: payload,
      });
      A.toast(message || t('bk.recovery.done'));
      await refresh();
      return true;
    } catch (error) {
      A.toast(error.message, 'error');
      return false;
    }
  }

  function textarea(props = {}) {
    return el('textarea', { rows: 3, ...props });
  }

  async function openRequest(request) {
    const runs = await A.rpc('platform_list_backup_runs_v1', { p_kind: null, p_limit: 200 });
    const drills = runs.filter((run) => run.kind === 'restore_drill' && run.status === 'succeeded');
    const backups = runs.filter(
      (run) =>
        run.kind === 'database' &&
        run.status === 'succeeded' &&
        Date.parse(run.finished_at) >= Date.parse(request.created_at),
    );
    const open = [
      'requested',
      'isolated_restore_verified',
      'impact_assessed',
      'authorized',
    ].includes(request.status);
    let close = () => undefined;
    const step = (title, done, content) =>
      el('section', { class: 'page-section' }, [
        el('h3', {}, [title, ' ', done ? A.badge(t('bk.status.succeeded'), 'success') : null]),
        content,
      ]);
    const runChoice = (list, emptyKey, action) => {
      if (!list.length) return el('p', { class: 'muted', text: t(emptyKey) });
      const choice = A.select(
        list.map((run) => [
          run.id,
          `${A.formatDate(run.finished_at, true)} · ${run.object_key || ''}`,
        ]),
        list[0].id,
      );
      return el('div', { class: 'form-actions' }, [
        choice,
        el('button', {
          class: 'secondary-button',
          type: 'button',
          text: t('bk.recovery.record'),
          onclick: async () => {
            if (await advance(request, action, { backup_run_id: choice.value })) close();
          },
        }),
      ]);
    };
    const assessment = textarea({ minlength: 20, maxlength: 4000 });
    const authorization = el('input', { type: 'text', minlength: 10, maxlength: 500 });
    const executionRef = el('input', { type: 'text', minlength: 10, maxlength: 500 });
    const executionNotes = textarea({ maxlength: 4000 });
    const result = A.select(
      [
        ['executed', t('bk.recovery.result.executed')],
        ['failed', t('bk.recovery.result.failed')],
      ],
      'executed',
    );
    const body = [
      el('p', { class: 'muted', text: t('bk.recovery.note') }),
      el('p', { text: request.reason }),
      step(
        t('bk.recovery.step.isolated'),
        Boolean(request.isolated_restore_run_id),
        request.isolated_restore
          ? el('p', {}, [
              A.formatDate(request.isolated_restore.finished_at, true),
              ' ',
              runLink(request.isolated_restore.run_reference),
            ])
          : open
            ? runChoice(drills, 'bk.recovery.noDrill', 'record_isolated_restore')
            : null,
      ),
      step(
        t('bk.recovery.step.impact'),
        Boolean(request.impact_assessment),
        request.impact_assessment
          ? el('p', { text: request.impact_assessment })
          : open && request.isolated_restore_run_id
            ? el('div', {}, [
                A.field({ label: t('bk.recovery.assessment'), control: assessment, full: true }),
                el('button', {
                  class: 'secondary-button',
                  type: 'button',
                  text: t('bk.recovery.record'),
                  onclick: async () => {
                    if (
                      await advance(request, 'record_impact_assessment', {
                        assessment: assessment.value,
                      })
                    )
                      close();
                  },
                }),
              ])
            : null,
      ),
      step(
        t('bk.recovery.step.backup'),
        Boolean(request.pre_restore_backup_run_id),
        request.pre_restore_backup
          ? el('p', {}, [
              A.formatDate(request.pre_restore_backup.finished_at, true),
              ' ',
              runLink(request.pre_restore_backup.run_reference),
            ])
          : open
            ? runChoice(backups, 'bk.recovery.noBackup', 'record_pre_restore_backup')
            : null,
      ),
      step(
        t('bk.recovery.step.authorize'),
        Boolean(request.authorized_at),
        request.authorized_at
          ? el('p', {
              text: `${A.formatDate(request.authorized_at, true)} · ${request.authorized_by_name || ''} · ${request.authorization_reference}`,
            })
          : request.status === 'impact_assessed' && request.pre_restore_backup_run_id
            ? el('div', {}, [
                A.field({
                  label: t('bk.recovery.authorization'),
                  control: authorization,
                  full: true,
                }),
                el('button', {
                  class: 'primary-button',
                  type: 'button',
                  text: t('bk.recovery.authorize'),
                  onclick: async () => {
                    const confirmed = await A.confirmAction({
                      title: t('bk.recovery.authorize'),
                      message: t('bk.recovery.authorize.confirm'),
                      confirmLabel: t('bk.recovery.authorize'),
                    });
                    if (
                      confirmed &&
                      (await advance(request, 'authorize', {
                        authorization_reference: authorization.value,
                      }))
                    )
                      close();
                  },
                }),
              ])
            : null,
      ),
      step(
        t('bk.recovery.step.execution'),
        Boolean(request.executed_at),
        request.executed_at
          ? el('p', {
              text: `${t(`bk.recovery.status.${request.status}`)} · ${A.formatDate(request.executed_at, true)} · ${request.execution_reference}${request.execution_notes ? ` · ${request.execution_notes}` : ''}`,
            })
          : request.status === 'authorized'
            ? el('div', {}, [
                A.field({ label: t('bk.recovery.result'), control: result }),
                A.field({
                  label: t('bk.recovery.executionRef'),
                  control: executionRef,
                  full: true,
                }),
                A.field({ label: t('bk.recovery.notes'), control: executionNotes, full: true }),
                el('button', {
                  class: 'primary-button',
                  type: 'button',
                  text: t('bk.recovery.record'),
                  onclick: async () => {
                    if (
                      await advance(request, 'record_execution', {
                        result: result.value,
                        execution_reference: executionRef.value,
                        notes: executionNotes.value,
                      })
                    )
                      close();
                  },
                }),
              ])
            : null,
      ),
    ];
    const footer = open
      ? [
          el('button', {
            class: 'secondary-button',
            type: 'button',
            text: t('bk.recovery.cancel'),
            onclick: async () => {
              if (await advance(request, 'cancel', {}, t('bk.recovery.closed'))) close();
            },
          }),
          el('button', {
            class: 'danger-button',
            type: 'button',
            text: t('bk.recovery.reject'),
            onclick: async () => {
              if (await advance(request, 'reject', {}, t('bk.recovery.closed'))) close();
            },
          }),
        ]
      : [];
    ({ close } = A.modal({
      title: `${request.reference} · ${t(`bk.recovery.scope.${request.scope}`)}`,
      subtitle: request.condominium_name || null,
      size: 'lg',
      body,
      footer,
    }));
  }

  async function newRequest() {
    let condominiums = [];
    try {
      condominiums = await A.rest('condominiums?select=id,name&order=name.asc&limit=500');
    } catch {
      condominiums = [];
    }
    const scope = A.select(
      ['platform', 'condominium', 'documents'].map((value) => [
        value,
        t(`bk.recovery.scope.${value}`),
      ]),
      'condominium',
    );
    const condominium = condominiums.length
      ? A.select(
          condominiums.map((row) => [row.id, row.name]),
          condominiums[0].id,
        )
      : el('input', { type: 'text', placeholder: '00000000-0000-0000-0000-000000000000' });
    const reason = textarea({ minlength: 10, maxlength: 2000, required: true });
    const incident = el('input', { type: 'datetime-local' });
    const { close } = A.modal({
      title: t('bk.recovery.new'),
      subtitle: t('bk.recovery.note'),
      body: [
        A.field({ label: t('bk.recovery.scope'), control: scope }),
        A.field({ label: t('bk.recovery.condominium'), control: condominium }),
        A.field({ label: t('bk.recovery.incident'), control: incident }),
        A.field({ label: t('bk.recovery.reason'), control: reason, full: true }),
      ],
      footer: [
        el('button', {
          class: 'primary-button',
          type: 'button',
          text: t('bk.recovery.create'),
          onclick: async () => {
            try {
              const created = await A.rpc('platform_create_recovery_request_v1', {
                p_scope: scope.value,
                p_condominium: scope.value === 'platform' ? null : condominium.value || null,
                p_reason: reason.value,
                p_incident_at: incident.value ? new Date(incident.value).toISOString() : null,
              });
              A.toast(t('bk.recovery.created', { reference: created.reference }));
              close();
              await refresh();
            } catch (error) {
              A.toast(error.message, 'error');
            }
          },
        }),
      ],
    });
  }

  function renderRecovery() {
    const container = el('div');
    A.load(
      container,
      () => A.rpc('platform_list_recovery_requests_v1'),
      (requests) =>
        A.table({
          caption: t('bk.tab.recovery'),
          empty: { title: t('bk.recovery.empty') },
          onRowClick: (row) => openRequest(row),
          columns: [
            { label: t('bk.col.reference'), render: (row) => row.reference },
            { label: t('bk.col.scope'), render: (row) => t(`bk.recovery.scope.${row.scope}`) },
            { label: t('bk.col.condominium'), render: (row) => row.condominium_name || '—' },
            {
              label: t('bk.col.status'),
              render: (row) =>
                A.badge(
                  t(`bk.recovery.status.${row.status}`),
                  row.status === 'executed'
                    ? 'success'
                    : ['failed', 'rejected'].includes(row.status)
                      ? 'danger'
                      : row.status === 'cancelled'
                        ? 'neutral'
                        : 'info',
                ),
            },
            { label: t('bk.col.created'), render: (row) => A.formatDate(row.created_at, true) },
          ],
          rows: requests || [],
        }),
    );
    return [
      el('p', { class: 'notice notice--warning', text: t('bk.recovery.note') }),
      el('div', { class: 'form-actions' }, [
        el('button', {
          class: 'primary-button',
          type: 'button',
          text: t('bk.recovery.new'),
          onclick: () => newRequest(),
        }),
      ]),
      container,
    ];
  }

  const POLICY = [
    ['daily_retention_days', 'lifecycle'],
    ['monthly_retention_months', 'lifecycle'],
    ['export_link_days', 'platform'],
    ['rpo_target_hours', 'alerts'],
    ['rto_target_hours', 'alerts'],
    ['drill_interval_days', 'alerts'],
  ];

  function editPolicy() {
    const policy = view.overview.policy;
    const inputs = Object.fromEntries(
      POLICY.map(([key]) => [key, el('input', { type: 'number', min: 1, value: policy[key] })]),
    );
    const { close } = A.modal({
      title: t('bk.policy.edit'),
      subtitle: t('bk.policy.note'),
      body: POLICY.map(([key]) => A.field({ label: t(`bk.policy.${key}`), control: inputs[key] })),
      footer: [
        el('button', {
          class: 'primary-button',
          type: 'button',
          text: t('bk.policy.save'),
          onclick: async () => {
            try {
              await A.rpc('platform_update_backup_policy_v1', {
                p_policy: Object.fromEntries(
                  POLICY.map(([key]) => [key, Number(inputs[key].value)]),
                ),
              });
              A.toast(t('bk.policy.saved'));
              close();
              await refresh();
            } catch (error) {
              A.toast(error.message, 'error');
            }
          },
        }),
      ],
    });
  }

  function renderPolicy() {
    const policy = view.overview.policy;
    const retention = view.overview.kinds?.retention_check;
    return [
      el('p', { class: 'muted', text: t('bk.policy.note') }),
      A.table({
        caption: t('bk.tab.policy'),
        columns: [
          { label: t('bk.col.component'), render: (row) => t(`bk.policy.${row[0]}`) },
          { label: t('bk.col.value'), numeric: true, render: (row) => String(policy[row[0]]) },
          { label: t('bk.col.enforced'), render: (row) => t(`bk.policy.by.${row[1]}`) },
          {
            label: t('bk.col.verification'),
            render: (row) =>
              row[1] !== 'lifecycle'
                ? A.badge(t('bk.verified'), 'success')
                : retention?.last_status === 'succeeded'
                  ? A.badge(
                      t('bk.policy.verified', {
                        date: A.formatDate(retention.last_success.finished_at),
                      }),
                      'success',
                    )
                  : statusBadge(retention?.last_status),
          },
        ],
        rows: POLICY,
      }),
      el('div', { class: 'form-actions' }, [
        el('button', {
          class: 'secondary-button',
          type: 'button',
          text: t('bk.policy.edit'),
          onclick: () => editPolicy(),
        }),
      ]),
    ];
  }

  function renderPanel() {
    panel.setAttribute('aria-labelledby', `tab-${view.tab}`);
    const views = {
      status: renderStatus,
      history: renderHistory,
      exports: renderExports,
      recovery: renderRecovery,
      policy: renderPolicy,
    };
    A.fill(panel, ...(views[view.tab] || renderStatus)());
  }

  async function refresh() {
    view.overview = await A.rpc('platform_get_backup_overview_v1');
    renderKpis();
    renderTabs();
    renderPanel();
  }

  A.mountShell({
    titleKey: 'bk.title',
    subtitleKey: 'bk.subtitle',
    actions: [
      el('button', {
        class: 'secondary-button',
        type: 'button',
        text: t('bk.refresh'),
        onclick: () => start(),
      }),
    ],
  });
  document.querySelector('#page-content').append(kpis, A.section({ body: [tabArea, panel] }));
  const start = () =>
    A.load(
      panel,
      () => A.rpc('platform_get_backup_overview_v1'),
      (overview) => {
        view.overview = overview;
        renderKpis();
        renderTabs();
        renderPanel();
        return null;
      },
    );
  if (A.requireSession()) start();
})();
