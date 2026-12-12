// Salud de la plataforma (CR-C, Super Admin V2): operations center. Every card shows where its
// signal comes from: the Worker's public /health and its configuration report (booleans and
// modes, never secrets), Supabase Auth's health endpoint, and the database read model
// platform_get_operations_health. Latency is the round trip measured from this browser now; there
// is no uptime history, and what the console cannot observe is labelled so, never invented.
(function () {
  const A = window.HabittaAdmin;
  const { el, t } = A;
  const config = window.HABITTA_ADMIN_CONFIG || {};

  A.addStrings({
    es: {
      'health.title': 'Salud de la plataforma',
      'health.subtitle':
        'Estado verificable de cada servicio de Habitta y de dónde sale cada dato.',
      'health.observed': 'Observado el {date}',
      'health.refresh': 'Actualizar',
      'health.ok': 'Operativo',
      'health.attention': 'Requiere atención',
      'health.down': 'No responde',
      'health.notConfigured': 'Sin configurar',
      'health.unobservable': 'No observable aquí',
      'health.source': 'Fuente: {source}',
      'health.latency': 'Latencia',
      'health.latency.note': 'Medida ahora desde este navegador.',
      'health.worker': 'Worker y API',
      'health.worker.url': 'Dirección',
      'health.worker.env': 'Entorno',
      'health.worker.commit': 'Versión desplegada',
      'health.worker.down':
        'El Worker no respondió en {url}. Si es una vista previa, revisa que la consola apunte al Worker (config.js → apiBaseUrl) y que esté en marcha.',
      'health.auth': 'Supabase Auth',
      'health.auth.down': 'Auth no respondió en {url}.',
      'health.db': 'Base de datos',
      'health.db.size': 'Tamaño',
      'health.db.migrations': 'Migraciones aplicadas',
      'health.db.latest': 'Última migración',
      'health.storage': 'Almacenamiento R2 (comprobantes)',
      'health.storage.bound': 'Bucket enlazado al Worker',
      'health.storage.note': 'El uso y la disponibilidad de R2 no se observan desde la consola.',
      'health.queues': 'Colas (Cloudflare Queues)',
      'health.queues.notifications': 'Cola de notificaciones enlazada',
      'health.queues.integrations': 'Cola de integraciones enlazada',
      'health.queues.outbox': 'Outbox de integraciones',
      'health.queues.events': 'Eventos pendientes / fallidos',
      'health.email': 'Correo transaccional',
      'health.email.mode': 'Modo',
      'health.email.provider': 'Proveedor',
      'health.email.credential': 'Credencial configurada',
      'health.email.pending': 'Pendientes',
      'health.email.sent': 'Enviados (24 h)',
      'health.email.dead': 'Descartados (24 h)',
      'health.cron': 'Tareas programadas (cron)',
      'health.cron.last': 'Última notificación procesada',
      'health.cron.trials': 'Pruebas vencidas sin procesar',
      'health.cron.note':
        'Observado indirectamente: el cron procesa notificaciones y pruebas vencidas.',
      'health.billing': 'Stripe Billing (suscripciones)',
      'health.billing.provider': 'Proveedor',
      'health.billing.key': 'Clave',
      'health.billing.webhook': 'Secreto de webhook',
      'health.billing.events': 'Eventos (24 h)',
      'health.billing.rejected': 'Rechazados (24 h)',
      'health.billing.last': 'Último evento',
      'health.connect': 'Stripe Connect (cobros de condominios)',
      'health.connect.connections': 'Conexiones',
      'health.connect.alerts': 'Alertas abiertas',
      'health.backups': 'Respaldos',
      'health.backups.note':
        'Los flujos de respaldo registran cada ejecución como evidencia. El estado verificado (último respaldo, ensayos, copia independiente y alertas) está en Respaldo y recuperación.',
      'health.backups.open': 'Abrir Respaldo y recuperación',
      'health.incidents': 'Incidencias',
      'health.incidents.open': 'Soporte urgente abierto',
      'health.incidents.note':
        'No existe un registro de incidencias aparte; se usan las solicitudes urgentes de Soporte.',
      'health.mode.test': 'Modo prueba',
      'health.mode.live': 'Modo real',
      'health.mode.configured': 'Configurada',
      'health.mode.not_configured': 'Sin configurar',
      'health.never': 'Nunca',
      'health.integrationsDown': 'El Worker no devolvió su configuración: {message}',
    },
    en: {
      'health.title': 'Platform health',
      'health.subtitle':
        'Verifiable status of each Habitta service and where each figure comes from.',
      'health.observed': 'Observed {date}',
      'health.refresh': 'Refresh',
      'health.ok': 'Operational',
      'health.attention': 'Needs attention',
      'health.down': 'Not responding',
      'health.notConfigured': 'Not configured',
      'health.unobservable': 'Not observable here',
      'health.source': 'Source: {source}',
      'health.latency': 'Latency',
      'health.latency.note': 'Measured now from this browser.',
      'health.worker': 'Worker & API',
      'health.worker.url': 'Address',
      'health.worker.env': 'Environment',
      'health.worker.commit': 'Deployed version',
      'health.worker.down':
        'The Worker did not respond at {url}. In a preview, check that the console points to the Worker (config.js → apiBaseUrl) and that it is running.',
      'health.auth': 'Supabase Auth',
      'health.auth.down': 'Auth did not respond at {url}.',
      'health.db': 'Database',
      'health.db.size': 'Size',
      'health.db.migrations': 'Applied migrations',
      'health.db.latest': 'Latest migration',
      'health.storage': 'R2 storage (payment proofs)',
      'health.storage.bound': 'Bucket bound to the Worker',
      'health.storage.note': 'R2 usage and availability are not observed from the console.',
      'health.queues': 'Queues (Cloudflare Queues)',
      'health.queues.notifications': 'Notification queue bound',
      'health.queues.integrations': 'Integration queue bound',
      'health.queues.outbox': 'Integration outbox',
      'health.queues.events': 'Pending / failed events',
      'health.email': 'Transactional email',
      'health.email.mode': 'Mode',
      'health.email.provider': 'Provider',
      'health.email.credential': 'Credential configured',
      'health.email.pending': 'Pending',
      'health.email.sent': 'Sent (24 h)',
      'health.email.dead': 'Discarded (24 h)',
      'health.cron': 'Scheduled jobs (cron)',
      'health.cron.last': 'Last notification processed',
      'health.cron.trials': 'Expired trials not processed',
      'health.cron.note':
        'Observed indirectly: the cron processes notifications and expired trials.',
      'health.billing': 'Stripe Billing (subscriptions)',
      'health.billing.provider': 'Provider',
      'health.billing.key': 'Key',
      'health.billing.webhook': 'Webhook secret',
      'health.billing.events': 'Events (24 h)',
      'health.billing.rejected': 'Rejected (24 h)',
      'health.billing.last': 'Last event',
      'health.connect': 'Stripe Connect (condominium collections)',
      'health.connect.connections': 'Connections',
      'health.connect.alerts': 'Open alerts',
      'health.backups': 'Backups',
      'health.backups.note':
        'The backup workflows record every run as evidence. The verified state (last backup, drills, independent copy and alerts) is in Backup & recovery.',
      'health.backups.open': 'Open Backup & recovery',
      'health.incidents': 'Incidents',
      'health.incidents.open': 'Open urgent support',
      'health.incidents.note':
        'There is no separate incident log; urgent Support requests are used.',
      'health.mode.test': 'Test mode',
      'health.mode.live': 'Live mode',
      'health.mode.configured': 'Configured',
      'health.mode.not_configured': 'Not configured',
      'health.never': 'Never',
      'health.integrationsDown': 'The Worker did not return its configuration: {message}',
    },
  });

  const STATUS = {
    ok: ['health.ok', 'success'],
    attention: ['health.attention', 'warning'],
    down: ['health.down', 'danger'],
    notConfigured: ['health.notConfigured', 'neutral'],
    unobservable: ['health.unobservable', 'neutral'],
  };
  const yesNo = (value) => (value ? t('common.yes') : t('common.no'));
  const when = (value) => (value ? A.formatDate(value, true) : t('health.never'));
  const mode = (value) => t(`health.mode.${value}`, value);

  async function timed(url, init) {
    const started = performance.now();
    try {
      const response = await fetch(url, { cache: 'no-store', ...init });
      const body = await response.json().catch(() => null);
      return {
        ok: response.ok,
        status: response.status,
        body,
        ms: Math.round(performance.now() - started),
      };
    } catch (error) {
      return { ok: false, status: 0, body: null, ms: null, error };
    }
  }

  function card({ title, status, facts = [], note, source }) {
    const [labelKey, tone] = STATUS[status];
    return el('article', { class: 'surface-card' }, [
      el('header', { class: 'section-header', style: 'margin-bottom:0.75rem' }, [
        el('h2', { text: title }),
        A.badge(t(labelKey), tone),
      ]),
      facts.length
        ? el(
            'dl',
            { class: 'facts', style: 'margin-bottom:0.75rem' },
            facts
              .filter(Boolean)
              .map(([name, value]) =>
                el('div', {}, [el('dt', { text: name }), el('dd', {}, [value ?? '—'])]),
              ),
          )
        : null,
      note
        ? el('p', {
            class: 'section-note',
            style: 'margin:0 0 0.5rem;font-size:0.85rem',
            text: note,
          })
        : null,
      source
        ? el('p', { class: 'field-hint', style: 'margin:0', text: t('health.source', { source }) })
        : null,
    ]);
  }

  async function collect() {
    const workerUrl = A.apiBaseUrl();
    const authUrl = `${config.supabaseUrl}/auth/v1/health`;
    const [workerHealth, authHealth, db, integrations] = await Promise.all([
      timed(`${workerUrl}/health`),
      timed(authUrl, { headers: { apikey: config.supabaseAnonKey } }),
      A.rpc('platform_get_operations_health'),
      A.worker('/v1/platform/integrations').then(
        (value) => ({ value }),
        (error) => ({ error }),
      ),
    ]);
    return { workerUrl, authUrl, workerHealth, authHealth, db, integrations };
  }

  function render({ workerUrl, authUrl, workerHealth, authHealth, db, integrations }) {
    const cfg = integrations.value;
    const email = db.email || {};
    const events = db.notification_events || {};
    const billing = db.saas_billing || {};
    const connect = db.stripe_connect || {};
    const scheduled = db.scheduled_work || {};
    const outbox = db.integration_outbox || {};
    const outboxFailed = Number(outbox.failed || 0) + Number(outbox.dead || 0);
    const cards = [
      card({
        title: t('health.worker'),
        status: workerHealth.ok ? 'ok' : 'down',
        facts: [
          [t('health.worker.url'), workerUrl],
          [t('health.latency'), workerHealth.ms === null ? '—' : `${workerHealth.ms} ms`],
          workerHealth.body ? [t('health.worker.env'), workerHealth.body.environment] : null,
          workerHealth.body
            ? [
                t('health.worker.commit'),
                [workerHealth.body.version, workerHealth.body.commit]
                  .filter((value) => value && value !== 'unknown')
                  .join(' · ') || '—',
              ]
            : null,
        ],
        note: workerHealth.ok
          ? t('health.latency.note')
          : t('health.worker.down', { url: workerUrl }),
        source: 'GET /health',
      }),
      card({
        title: t('health.auth'),
        status: authHealth.ok ? 'ok' : 'down',
        facts: [
          [t('health.worker.url'), config.supabaseUrl],
          [t('health.latency'), authHealth.ms === null ? '—' : `${authHealth.ms} ms`],
        ],
        note: authHealth.ok ? t('health.latency.note') : t('health.auth.down', { url: authUrl }),
        source: 'GET /auth/v1/health',
      }),
      card({
        title: t('health.db'),
        status: db.database?.reachable ? 'ok' : 'down',
        facts: [
          [
            t('health.db.size'),
            db.database?.size_bytes ? `${(db.database.size_bytes / 1048576).toFixed(1)} MB` : '—',
          ],
          [t('health.db.migrations'), db.database?.migrations_applied ?? '—'],
          [t('health.db.latest'), db.database?.latest_migration ?? '—'],
        ],
        source: 'platform_get_operations_health',
      }),
      card({
        title: t('health.storage'),
        status: cfg
          ? cfg.storage.paymentProofsBucketBound
            ? 'ok'
            : 'notConfigured'
          : 'unobservable',
        facts: cfg
          ? [[t('health.storage.bound'), yesNo(cfg.storage.paymentProofsBucketBound)]]
          : [],
        note: t('health.storage.note'),
        source: 'GET /v1/platform/integrations',
      }),
      card({
        title: t('health.queues'),
        status: !cfg
          ? 'unobservable'
          : !cfg.queues.notificationsBound
            ? 'notConfigured'
            : Number(events.failed || 0) > 0 || outboxFailed > 0
              ? 'attention'
              : 'ok',
        facts: [
          cfg ? [t('health.queues.notifications'), yesNo(cfg.queues.notificationsBound)] : null,
          cfg ? [t('health.queues.integrations'), yesNo(cfg.queues.integrationsBound)] : null,
          [t('health.queues.events'), `${events.pending ?? 0} / ${events.failed ?? 0}`],
          [
            t('health.queues.outbox'),
            Object.entries(outbox)
              .map(([key, value]) => `${key}: ${value}`)
              .join(' · ') || '—',
          ],
        ],
        source: 'GET /v1/platform/integrations · platform_get_operations_health',
      }),
      card({
        title: t('health.email'),
        status: !cfg
          ? Number(email.dead_24h || 0) > 0
            ? 'attention'
            : 'unobservable'
          : cfg.email.mode === 'disabled'
            ? 'notConfigured'
            : !cfg.email.credentialConfigured || Number(email.dead_24h || 0) > 0
              ? 'attention'
              : 'ok',
        facts: [
          cfg ? [t('health.email.mode'), cfg.email.mode] : null,
          cfg ? [t('health.email.provider'), cfg.email.provider] : null,
          cfg ? [t('health.email.credential'), yesNo(cfg.email.credentialConfigured)] : null,
          [t('health.email.pending'), email.pending ?? 0],
          [t('health.email.sent'), email.sent_24h ?? 0],
          [t('health.email.dead'), email.dead_24h ?? 0],
        ],
        source: 'GET /v1/platform/integrations · notification_deliveries',
      }),
      card({
        title: t('health.cron'),
        status:
          Number(scheduled.expired_trials_pending || 0) > 0
            ? 'attention'
            : scheduled.last_notification_processed_at
              ? 'ok'
              : 'unobservable',
        facts: [
          [t('health.cron.last'), when(scheduled.last_notification_processed_at)],
          [t('health.cron.trials'), scheduled.expired_trials_pending ?? 0],
        ],
        note: t('health.cron.note'),
        source: 'platform_get_operations_health',
      }),
      card({
        title: t('health.billing'),
        status: !cfg
          ? 'unobservable'
          : cfg.stripeBilling.keyMode === 'not_configured'
            ? 'notConfigured'
            : Number(billing.provider_events_rejected_24h || 0) > 0 ||
                !cfg.stripeBilling.webhookSecretConfigured
              ? 'attention'
              : 'ok',
        facts: [
          cfg ? [t('health.billing.provider'), cfg.stripeBilling.provider] : null,
          cfg ? [t('health.billing.key'), mode(cfg.stripeBilling.keyMode)] : null,
          cfg
            ? [t('health.billing.webhook'), yesNo(cfg.stripeBilling.webhookSecretConfigured)]
            : null,
          [t('health.billing.events'), billing.provider_events_24h ?? 0],
          [t('health.billing.rejected'), billing.provider_events_rejected_24h ?? 0],
          [t('health.billing.last'), when(billing.last_provider_event_at)],
        ],
        source: 'GET /v1/platform/integrations · billing_provider_events',
      }),
      card({
        title: t('health.connect'),
        status: !cfg
          ? 'unobservable'
          : cfg.stripeConnect.keyMode === 'not_configured'
            ? 'notConfigured'
            : Number(connect.open_alerts || 0) > 0
              ? 'attention'
              : 'ok',
        facts: [
          cfg ? [t('health.billing.key'), mode(cfg.stripeConnect.keyMode)] : null,
          cfg
            ? [t('health.billing.webhook'), yesNo(cfg.stripeConnect.webhookSecretConfigured)]
            : null,
          [
            t('health.connect.connections'),
            Object.entries(connect.connections_by_status || {})
              .map(([key, value]) => `${key}: ${value}`)
              .join(' · ') || '0',
          ],
          [t('health.billing.events'), connect.events_24h ?? 0],
          [t('health.connect.alerts'), connect.open_alerts ?? 0],
        ],
        source: 'GET /v1/platform/integrations · payment_provider_events',
      }),
      card({
        title: t('health.backups'),
        status: 'unobservable',
        facts: [
          [t('health.backups'), el('a', { href: '/backups.html', text: t('health.backups.open') })],
        ],
        note: t('health.backups.note'),
      }),
      card({
        title: t('health.incidents'),
        status: Number(db.support?.urgent_open || 0) > 0 ? 'attention' : 'ok',
        facts: [
          [
            t('health.incidents.open'),
            el('a', {
              href: '/support.html?priority=high',
              text: String(db.support?.urgent_open ?? 0),
            }),
          ],
        ],
        note: t('health.incidents.note'),
        source: 'support_requests',
      }),
    ];
    return [
      el('p', { class: 'muted', style: 'margin:0 0 1rem' }, [
        t('health.observed', { date: A.formatDate(db.observed_at, true) }),
      ]),
      integrations.error
        ? el('p', {
            class: 'notice notice--warning',
            style: 'margin-bottom:1rem',
            text: t('health.integrationsDown', { message: integrations.error.message }),
          })
        : null,
      el(
        'div',
        { style: 'display:grid;gap:1rem;grid-template-columns:repeat(auto-fit,minmax(320px,1fr))' },
        cards,
      ),
    ].filter(Boolean);
  }

  const container = el('div');
  const refresh = () => A.load(container, collect, render);
  A.mountShell({
    titleKey: 'health.title',
    subtitleKey: 'health.subtitle',
    actions: [
      el('button', {
        class: 'secondary-button',
        type: 'button',
        text: t('health.refresh'),
        onclick: refresh,
      }),
    ],
  });
  document.querySelector('#page-content').append(container);
  refresh();
})();
