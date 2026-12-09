// Salud de la plataforma (CR-C). Real signals only: the Worker's own /health answer and what
// Postgres can observe. What neither can see (R2, Cloudflare queues, cron schedule) is listed as
// such, with where to look, instead of showing invented numbers.
(function () {
  const A = window.HabittaAdmin;
  const { el, t } = A;
  A.addStrings({
    es: {
      'health.title': 'Salud de la plataforma',
      'health.subtitle': 'Señales reales del Worker y de la base de datos. Nada simulado.',
      'health.worker': 'Worker y API',
      'health.database': 'Base de datos',
      'health.email': 'Correo',
      'health.events': 'Eventos de notificación',
      'health.outbox': 'Integraciones (outbox)',
      'health.billing': 'Cobro de suscripciones (proveedor)',
      'health.support': 'Soporte',
      'health.unobservable': 'No observable desde la consola',
      'health.unobservable.note':
        'Revisar en el panel de Cloudflare (R2, Queues, Cron Triggers) y en los workflows de GitHub.',
      'health.unreachable': 'No responde',
    },
    en: {
      'health.title': 'Platform health',
      'health.subtitle': 'Real signals from the Worker and the database. Nothing simulated.',
      'health.worker': 'Worker & API',
      'health.database': 'Database',
      'health.email': 'Email',
      'health.events': 'Notification events',
      'health.outbox': 'Integrations (outbox)',
      'health.billing': 'Subscription billing (provider)',
      'health.support': 'Support',
      'health.unobservable': 'Not observable from the console',
      'health.unobservable.note':
        'Check the Cloudflare dashboard (R2, Queues, Cron Triggers) and the GitHub workflows.',
      'health.unreachable': 'Not responding',
    },
  });

  A.mountShell({ titleKey: 'health.title', subtitleKey: 'health.subtitle' });
  const main = document.querySelector('#platform-main');
  const grid = el('div', { class: 'health-grid' });
  main.append(
    el('section', { class: 'page-section' }, [
      el('header', {}, [
        el('p', { class: 'section-note', id: 'observed-at' }),
        el('button', {
          class: 'secondary-button',
          type: 'button',
          text: t('action.refresh'),
          onclick: () => load(),
        }),
      ]),
      grid,
    ]),
  );

  const card = (titleKey, rows, tone) =>
    el('article', { class: 'health-card' }, [
      el('h3', {}, [t(titleKey), ' ', tone ? A.badge(tone === 'danger' ? '!' : '✓', tone) : null]),
      el(
        'dl',
        {},
        rows.flatMap(([label, value]) => [
          el('dt', { text: label }),
          el('dd', { text: value ?? '—' }),
        ]),
      ),
    ]);

  async function load() {
    grid.replaceChildren(el('p', { text: t('state.loading') }));
    const [health, worker] = await Promise.all([
      A.rpc('platform_get_health').catch((error) => ({ error: error.message })),
      fetch(`${A.apiBaseUrl()}/health`)
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    ]);
    grid.replaceChildren();
    grid.append(
      card(
        'health.worker',
        worker
          ? [
              ['Estado', worker.status],
              ['Entorno', worker.environment],
              ['Commit', String(worker.commit).slice(0, 8)],
              ['Correo', worker.notificationsEmailMode],
            ]
          : [[t('health.unreachable'), A.apiBaseUrl()]],
        worker ? 'success' : 'danger',
      ),
    );
    if (health.error) {
      grid.append(el('p', { class: 'notice notice--danger', text: health.error }));
      return;
    }
    document.querySelector('#observed-at').textContent = A.formatDate(health.observed_at, true);
    const db = health.database;
    grid.append(
      card(
        'health.database',
        [
          ['Accesible', db.reachable ? 'sí' : 'no'],
          ['Tamaño', db.size_bytes ? `${(db.size_bytes / 1024 / 1024).toFixed(1)} MB` : '—'],
          ['Migraciones', db.migrations_applied ?? '—'],
          ['Última', db.latest_migration ?? '—'],
        ],
        'success',
      ),
    );
    const email = health.email;
    grid.append(
      card(
        'health.email',
        [
          ['Pendientes', email.pending],
          ['En proceso', email.processing],
          ['Enviados 24 h', email.sent_24h],
          ['Fallidos 24 h', email.dead_24h],
          ['Pendiente más antiguo', A.formatDate(email.oldest_pending_at, true)],
        ],
        Number(email.dead_24h) > 0 ? 'danger' : 'success',
      ),
    );
    grid.append(
      card(
        'health.events',
        [
          ['Pendientes', health.notification_events.pending],
          ['Fallidos', health.notification_events.failed],
          [
            'Último procesado (actividad del cron)',
            A.formatDate(health.notification_events.last_processed_at, true),
          ],
        ],
        Number(health.notification_events.failed) > 0 ? 'warning' : 'success',
      ),
    );
    grid.append(
      card(
        'health.outbox',
        Object.entries(health.integration_outbox).length
          ? Object.entries(health.integration_outbox)
          : [['—', '0']],
      ),
    );
    grid.append(
      card('health.billing', [
        ['Eventos 24 h', health.saas_billing.provider_events_24h],
        ['Rechazados 24 h', health.saas_billing.provider_events_rejected_24h],
        ['Último evento', A.formatDate(health.saas_billing.last_provider_event_at, true)],
      ]),
    );
    grid.append(
      card(
        'health.support',
        [
          ['Abiertas', health.support.open],
          ['Urgentes', health.support.urgent_open],
        ],
        Number(health.support.urgent_open) > 0 ? 'warning' : null,
      ),
    );
    grid.append(
      el('article', { class: 'health-card' }, [
        el('h3', { text: t('health.unobservable') }),
        el('p', {
          class: 'muted',
          text: `${health.not_observable_here.join(', ')}. ${t('health.unobservable.note')}`,
        }),
      ]),
    );
  }

  if (A.requireSession()) void load();
})();
