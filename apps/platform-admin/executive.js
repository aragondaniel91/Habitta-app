// Executive dashboard (CR Super Admin V2). Real records only: platform_dashboard_summary (one
// read model), the billing-run dry run and the open support queue. Every figure links to the
// records behind it. It replaces the legacy metric tiles on Overview, which app.js still fills.
(function () {
  const A = window.HabittaAdmin;
  const { el, t } = A;

  A.addStrings({
    es: {
      'dash.title': 'Panel ejecutivo',
      'dash.subtitle': 'Clientes, ingresos, cobros, soporte y lo que requiere tu atención hoy.',
      'dash.mrr': 'MRR confirmado',
      'dash.mrr.note': 'Suscripciones activas confirmadas; las pruebas no suman.',
      'dash.customers': 'Clientes',
      'dash.customers.note': '{demo} demo · {internal} internas aparte',
      'dash.subscriptions': 'Suscripciones activas',
      'dash.subscriptions.note': '{trialing} en prueba · {pastDue} con pago vencido',
      'dash.collected': 'Cobrado este mes',
      'dash.collected.note': 'Solo pagos registrados, sin reversos.',
      'dash.outstanding': 'Pendiente de cobro',
      'dash.outstanding.note': '{count} documentos vencen en 7 días',
      'dash.overdue': 'Vencido',
      'dash.overdue.note': '{count} documentos vencidos',
      'dash.support': 'Soporte abierto',
      'dash.support.note': '{urgent} urgentes o altos · {unassigned} sin asignar',
      'dash.onboarding': 'Altas pendientes',
      'dash.onboarding.note': '{accepted} aceptadas en 30 días',
      'dash.actions': 'Acciones requeridas',
      'dash.actions.hint': 'Ordenadas por impacto. Cada una abre el registro correspondiente.',
      'dash.actions.none': 'Nada pendiente',
      'dash.actions.none.text':
        'No hay cobros vencidos, pruebas por vencer, tickets urgentes ni altas detenidas.',
      'dash.action.overdue': '{count} documento(s) de cobro vencido(s) por {amount}',
      'dash.action.due': '{count} documento(s) vencen en los próximos 7 días',
      'dash.action.run': '{count} suscripción(es) listas para generar el cobro de este mes',
      'dash.action.pastdue': '{name}: suscripción con pago vencido',
      'dash.action.trial': '{name}: la prueba vence el {date}',
      'dash.action.urgent': '{count} ticket(s) urgente(s) o de prioridad alta',
      'dash.action.unassigned': '{count} ticket(s) nuevo(s) sin asignar',
      'dash.action.demo': '{count} solicitud(es) de demostración del sitio web',
      'dash.action.invites': '{count} invitación(es) vencen en 3 días',
      'dash.action.legal': 'Términos o Privacidad sin versión vigente publicada',
      'dash.collections': 'Cobrado por mes',
      'dash.collections.hint': 'Últimos 6 meses, pagos registrados en {currency}.',
      'dash.collections.empty': 'Sin cobros registrados',
      'dash.collections.empty.text':
        'Los pagos que registres en Facturación aparecerán aquí por mes.',
      'dash.plans': 'Suscripciones por plan',
      'dash.plans.empty': 'Todavía no hay suscripciones de clientes.',
      'dash.trials': 'Pruebas que vencen en 14 días',
      'dash.trials.empty': 'Ninguna prueba vence en los próximos 14 días.',
      'dash.col.customer': 'Cliente',
      'dash.col.condo': 'Condominio',
      'dash.col.ends': 'Vence',
      'dash.col.days': 'Días',
      'dash.portfolio': 'Portafolio',
      'dash.trialDays': 'Las pruebas nuevas duran {days} días.',
    },
    en: {
      'dash.title': 'Executive dashboard',
      'dash.subtitle':
        'Customers, revenue, collections, support and what needs your attention today.',
      'dash.mrr': 'Confirmed MRR',
      'dash.mrr.note': 'Confirmed active subscriptions; trials are not added.',
      'dash.customers': 'Customers',
      'dash.customers.note': '{demo} demo · {internal} internal kept apart',
      'dash.subscriptions': 'Active subscriptions',
      'dash.subscriptions.note': '{trialing} in trial · {pastDue} past due',
      'dash.collected': 'Collected this month',
      'dash.collected.note': 'Recorded payments only, reversals excluded.',
      'dash.outstanding': 'Outstanding',
      'dash.outstanding.note': '{count} documents due in 7 days',
      'dash.overdue': 'Overdue',
      'dash.overdue.note': '{count} overdue documents',
      'dash.support': 'Open support',
      'dash.support.note': '{urgent} urgent or high · {unassigned} unassigned',
      'dash.onboarding': 'Pending onboarding',
      'dash.onboarding.note': '{accepted} accepted in 30 days',
      'dash.actions': 'Required actions',
      'dash.actions.hint': 'Sorted by impact. Each one opens the related record.',
      'dash.actions.none': 'Nothing pending',
      'dash.actions.none.text':
        'No overdue collections, trials ending, urgent tickets or stalled onboarding.',
      'dash.action.overdue': '{count} overdue billing document(s) totalling {amount}',
      'dash.action.due': '{count} document(s) due in the next 7 days',
      'dash.action.run': '{count} subscription(s) ready for this month’s billing run',
      'dash.action.pastdue': '{name}: subscription past due',
      'dash.action.trial': '{name}: trial ends on {date}',
      'dash.action.urgent': '{count} urgent or high-priority ticket(s)',
      'dash.action.unassigned': '{count} new unassigned ticket(s)',
      'dash.action.demo': '{count} demo request(s) from the website',
      'dash.action.invites': '{count} invitation(s) expire within 3 days',
      'dash.action.legal': 'Terms or Privacy has no published current version',
      'dash.collections': 'Collected by month',
      'dash.collections.hint': 'Last 6 months, payments recorded in {currency}.',
      'dash.collections.empty': 'No collections recorded',
      'dash.collections.empty.text': 'Payments you record in Billing will show here by month.',
      'dash.plans': 'Subscriptions by plan',
      'dash.plans.empty': 'There are no customer subscriptions yet.',
      'dash.trials': 'Trials ending within 14 days',
      'dash.trials.empty': 'No trial ends in the next 14 days.',
      'dash.col.customer': 'Customer',
      'dash.col.condo': 'Condominium',
      'dash.col.ends': 'Ends',
      'dash.col.days': 'Days',
      'dash.portfolio': 'Portfolio',
      'dash.trialDays': 'New trials last {days} days.',
    },
  });

  const sum = (rows, key) => rows.reduce((total, row) => total + Number(row[key] || 0), 0);

  function primaryCurrency(summary) {
    return summary.mrr?.[0]?.currency || summary.invoicing?.[0]?.currency || 'USD';
  }

  function kpis(summary) {
    const currency = primaryCurrency(summary);
    const orgs = summary.organizations || {};
    const subs = summary.subscriptions || {};
    const invoicing = (summary.invoicing || []).filter((row) => row.currency === currency);
    const collectedThisMonth = (summary.collections_by_month || [])
      .filter(
        (row) => row.currency === currency && row.month === new Date().toISOString().slice(0, 7),
      )
      .reduce((total, row) => total + Number(row.amount), 0);
    const overdue = sum(invoicing, 'overdue');
    const support = summary.support || {};
    return el('div', { class: 'kpi-grid' }, [
      A.kpi({
        label: t('dash.mrr'),
        value: A.formatMoney(
          sum(
            (summary.mrr || []).filter((row) => row.currency === currency),
            'amount',
          ),
          currency,
        ),
        note: t('dash.mrr.note'),
        href: '/subscriptions.html',
      }),
      A.kpi({
        label: t('dash.customers'),
        value: A.formatNumber(orgs.customer || 0),
        note: t('dash.customers.note', { demo: orgs.demo || 0, internal: orgs.internal || 0 }),
        href: '/customers.html',
      }),
      A.kpi({
        label: t('dash.subscriptions'),
        value: A.formatNumber(subs.active || 0),
        note: t('dash.subscriptions.note', {
          trialing: subs.trialing || 0,
          pastDue: subs.past_due || 0,
        }),
        href: '/subscriptions.html',
        tone: subs.past_due ? 'attention' : null,
      }),
      A.kpi({
        label: t('dash.collected'),
        value: A.formatMoney(collectedThisMonth, currency),
        note: t('dash.collected.note'),
        href: '/billing.html',
      }),
      A.kpi({
        label: t('dash.outstanding'),
        value: A.formatMoney(sum(invoicing, 'outstanding'), currency),
        note: t('dash.outstanding.note', { count: sum(invoicing, 'due_next_7_days') }),
        href: '/billing.html?state=pending',
      }),
      A.kpi({
        label: t('dash.overdue'),
        value: A.formatMoney(overdue, currency),
        note: t('dash.overdue.note', { count: sum(invoicing, 'overdue_count') }),
        href: '/billing.html?state=overdue',
        tone: overdue > 0 ? 'danger' : null,
      }),
      A.kpi({
        label: t('dash.support'),
        value: A.formatNumber(support.open || 0),
        note: t('dash.support.note', {
          urgent: support.urgent || 0,
          unassigned: support.unassigned || 0,
        }),
        href: '/support.html',
        tone: support.urgent ? 'attention' : null,
      }),
      A.kpi({
        label: t('dash.onboarding'),
        value: A.formatNumber(summary.onboarding?.pending || 0),
        note: t('dash.onboarding.note', { accepted: summary.onboarding?.accepted_30_days || 0 }),
        href: '/onboarding.html',
      }),
    ]);
  }

  function actions(summary, billingRun) {
    const items = [];
    const push = (tone, text, href) => items.push({ tone, text, href });
    for (const row of summary.invoicing || []) {
      if (Number(row.overdue_count) > 0)
        push(
          'danger',
          t('dash.action.overdue', {
            count: row.overdue_count,
            amount: A.formatMoney(row.overdue, row.currency),
          }),
          '/billing.html?state=overdue',
        );
    }
    for (const row of summary.past_due || [])
      push(
        'danger',
        t('dash.action.pastdue', { name: `${row.organization_name} · ${row.condominium_name}` }),
        `/customers.html?organization=${row.organization_id}`,
      );
    const support = summary.support || {};
    if (support.urgent)
      push(
        'danger',
        t('dash.action.urgent', { count: support.urgent }),
        '/support.html?priority=high',
      );
    const ready = billingRun.filter((row) => row.outcome === 'would_issue').length;
    if (ready) push('warning', t('dash.action.run', { count: ready }), '/billing.html?run=1');
    for (const row of summary.invoicing || []) {
      if (Number(row.due_next_7_days) > 0)
        push(
          'warning',
          t('dash.action.due', { count: row.due_next_7_days }),
          '/billing.html?state=pending',
        );
    }
    for (const row of summary.trials_ending || [])
      push(
        'warning',
        t('dash.action.trial', {
          name: `${row.organization_name} · ${row.condominium_name}`,
          date: A.formatDate(row.trial_ends_at),
        }),
        `/customers.html?organization=${row.organization_id}`,
      );
    if (support.unassigned)
      push(
        'info',
        t('dash.action.unassigned', { count: support.unassigned }),
        '/support.html?status=open',
      );
    if (support.demo_requests_open)
      push(
        'info',
        t('dash.action.demo', { count: support.demo_requests_open }),
        '/support.html?view=demo',
      );
    if (summary.onboarding?.expiring_3_days)
      push(
        'info',
        t('dash.action.invites', { count: summary.onboarding.expiring_3_days }),
        '/onboarding.html',
      );
    if (!summary.legal?.terms_current || !summary.legal?.privacy_current)
      push('info', t('dash.action.legal'), '/settings.html?tab=legal');

    const body = items.length
      ? el(
          'ul',
          { class: 'item-list' },
          items.map((item) =>
            el('li', {}, [
              el('a', { href: item.href, text: item.text }),
              A.badge(
                item.tone === 'danger'
                  ? A.language === 'en'
                    ? 'Urgent'
                    : 'Urgente'
                  : item.tone === 'warning'
                    ? A.language === 'en'
                      ? 'Soon'
                      : 'Pronto'
                    : A.language === 'en'
                      ? 'Review'
                      : 'Revisar',
                item.tone,
              ),
            ]),
          ),
        )
      : A.state.empty({ title: t('dash.actions.none'), text: t('dash.actions.none.text') });
    return A.section({ title: t('dash.actions'), description: t('dash.actions.hint'), body });
  }

  function collections(summary) {
    const currency = primaryCurrency(summary);
    const months = [];
    const now = new Date();
    for (let offset = 5; offset >= 0; offset -= 1) {
      const date = new Date(now.getFullYear(), now.getMonth() - offset, 1);
      months.push(`${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`);
    }
    const values = months.map((month) =>
      (summary.collections_by_month || [])
        .filter((row) => row.month === month && row.currency === currency)
        .reduce((total, row) => total + Number(row.amount), 0),
    );
    const max = Math.max(...values, 0);
    const body = max
      ? el(
          'div',
          { class: 'bar-chart', role: 'table', 'aria-label': t('dash.collections') },
          months.map((month, index) => {
            const label = new Date(`${month}-15T12:00:00`).toLocaleDateString(
              A.language === 'en' ? 'en-US' : 'es-VE',
              { month: 'short', year: '2-digit' },
            );
            return el(
              'div',
              {
                class: 'bar-row',
                role: 'row',
                title: `${label}: ${A.formatMoney(values[index], currency)}`,
              },
              [
                el('span', { role: 'rowheader', text: label }),
                el('div', { class: 'bar-track', 'aria-hidden': 'true' }, [
                  el('div', { class: 'bar-fill', style: `width:${(values[index] / max) * 100}%` }),
                ]),
                el('span', {
                  role: 'cell',
                  class: 'numeric',
                  text: A.formatMoney(values[index], currency),
                }),
              ],
            );
          }),
        )
      : A.state.empty({
          title: t('dash.collections.empty'),
          text: t('dash.collections.empty.text'),
          action: { label: t('nav.billing'), href: '/billing.html' },
        });
    return A.section({
      title: t('dash.collections'),
      description: t('dash.collections.hint', { currency }),
      body,
    });
  }

  function plans(summary) {
    const rows = summary.subscriptions_by_plan || [];
    const max = Math.max(...rows.map((row) => Number(row.count)), 0);
    const body = rows.length
      ? el(
          'div',
          { class: 'bar-chart' },
          rows.map((row) =>
            el('div', { class: 'bar-row' }, [
              el('span', { text: row.plan_code }),
              el('div', { class: 'bar-track', 'aria-hidden': 'true' }, [
                el('div', {
                  class: 'bar-fill',
                  style: `width:${(Number(row.count) / max) * 100}%;background:var(--chart-green)`,
                }),
              ]),
              el('span', { class: 'numeric', text: A.formatNumber(row.count) }),
            ]),
          ),
        )
      : A.state.empty({ title: t('dash.plans.empty') });
    return A.section({
      title: t('dash.plans'),
      description: t('dash.trialDays', { days: summary.trial_days }),
      body,
    });
  }

  function trials(summary) {
    return A.section({
      title: t('dash.trials'),
      body: A.table({
        rows: summary.trials_ending || [],
        empty: { title: t('dash.trials.empty') },
        onRowClick: (row) =>
          window.location.assign(`/customers.html?organization=${row.organization_id}`),
        columns: [
          { label: t('dash.col.customer'), render: (row) => row.organization_name },
          { label: t('dash.col.condo'), render: (row) => row.condominium_name },
          { label: t('dash.col.ends'), render: (row) => A.formatDate(row.trial_ends_at) },
          {
            label: t('dash.col.days'),
            numeric: true,
            render: (row) => String(A.daysUntil(row.trial_ends_at)),
          },
        ],
      }),
    });
  }

  async function mount() {
    const main =
      document.querySelector('#dashboard-view #platform-main') ||
      document.querySelector('#platform-main');
    if (!main || document.querySelector('#executive-dashboard')) return;
    const heading = main.querySelector('.page-heading');
    const container = el('div', { id: 'executive-dashboard', 'data-i18n-skip': true });
    if (heading) heading.after(container);
    else main.prepend(container);
    // The new tiles replace the legacy metric blocks; app.js keeps filling them, hidden.
    for (const legacy of main.querySelectorAll('.metrics-grid, .attention-grid'))
      legacy.hidden = true;
    const legacyTable = main.querySelector('.table-surface');
    if (legacyTable && !legacyTable.querySelector('[data-portfolio-title]')) {
      legacyTable.before(
        el('h2', {
          class: 'portfolio-heading',
          'data-portfolio-title': true,
          text: t('dash.portfolio'),
        }),
      );
    }
    await A.load(
      container,
      async () => {
        const [summary, billingRun] = await Promise.all([
          A.rpc('platform_dashboard_summary'),
          A.rpc('platform_generate_subscription_invoices', {
            p_period_month: new Date().toISOString().slice(0, 10),
            p_dry_run: true,
          }).catch(() => []),
        ]);
        return { summary, billingRun };
      },
      ({ summary, billingRun }) => [
        kpis(summary),
        el('div', { class: 'layout-grid' }, [
          el('div', { class: 'stack' }, [actions(summary, billingRun), trials(summary)]),
          el('div', { class: 'stack' }, [collections(summary), plans(summary)]),
        ]),
      ],
    );
  }

  function whenDashboardVisible() {
    const view = document.querySelector('#dashboard-view');
    if (!view) return;
    if (!view.hidden && A.getSession()?.access_token) {
      mount();
      return;
    }
    const observer = new MutationObserver(() => {
      if (!view.hidden && A.getSession()?.access_token) {
        observer.disconnect();
        mount();
      }
    });
    observer.observe(view, { attributes: true, attributeFilter: ['hidden'] });
  }

  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', whenDashboardVisible);
  else whenDashboardVisible();
})();
