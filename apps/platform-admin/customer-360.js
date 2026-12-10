// Customer 360 as the operating center of a customer (CR Super Admin V2). customers.js keeps
// rendering the HAB-464 commercial view into its ids; this script arranges it in tabs and adds
// Facturación, Usuarios (staff only, residents counted), Soporte and the audited history from
// platform_get_customer_workspace. Commercial changes stay in Acciones comerciales and Billing,
// reached through deep links with the customer preselected, so no operation is duplicated.
(function () {
  const A = window.HabittaAdmin;
  const { el, t } = A;

  A.addStrings({
    es: {
      'c360.tabs': 'Secciones del cliente',
      'c360.tab.summary': 'Resumen',
      'c360.tab.organization': 'Organización y condominios',
      'c360.tab.subscription': 'Suscripción',
      'c360.tab.billing': 'Facturación',
      'c360.tab.users': 'Usuarios',
      'c360.tab.support': 'Soporte',
      'c360.tab.history': 'Historial',
      'c360.manageCommercial': 'Gestionar en Acciones comerciales',
      'c360.issue': 'Emitir documento de cobro',
      'c360.allDocuments': 'Ver en Facturación',
      'c360.outstanding': 'Pendiente de cobro',
      'c360.paid': 'Cobrado (histórico)',
      'c360.documents': 'Documentos de cobro',
      'c360.documents.empty': 'Este cliente no tiene documentos de cobro.',
      'c360.payments': 'Pagos recibidos',
      'c360.payments.empty': 'Sin pagos registrados.',
      'c360.staff': 'Equipo del cliente',
      'c360.staff.empty': 'Sin cuentas de equipo registradas.',
      'c360.residents': '{count} residentes con acceso (no se listan por privacidad).',
      'c360.allUsers': 'Ver en Usuarios',
      'c360.support.empty': 'Este cliente no tiene solicitudes de soporte.',
      'c360.allSupport': 'Ver en Soporte',
      'c360.audit': 'Acciones de Super Admin sobre este cliente',
      'c360.audit.empty': 'Sin acciones registradas para este cliente.',
      'c360.announcements': 'Avisos recibidos',
      'c360.col.document': 'Documento',
      'c360.col.period': 'Período',
      'c360.col.amount': 'Monto',
      'c360.col.state': 'Estado',
      'c360.col.account': 'Cuenta',
      'c360.col.role': 'Rol',
      'c360.col.scope': 'Ámbito',
      'c360.col.last': 'Último acceso',
      'c360.col.request': 'Solicitud',
      'c360.col.status': 'Estado',
      'c360.col.date': 'Fecha',
      'c360.col.action': 'Acción',
      'c360.never': 'Nunca',
      'c360.scope.organization': 'Organización',
    },
    en: {
      'c360.tabs': 'Customer sections',
      'c360.tab.summary': 'Summary',
      'c360.tab.organization': 'Organization & condominiums',
      'c360.tab.subscription': 'Subscription',
      'c360.tab.billing': 'Billing',
      'c360.tab.users': 'Users',
      'c360.tab.support': 'Support',
      'c360.tab.history': 'History',
      'c360.manageCommercial': 'Manage in Commercial actions',
      'c360.issue': 'Issue a billing document',
      'c360.allDocuments': 'Open in Billing',
      'c360.outstanding': 'Outstanding',
      'c360.paid': 'Collected (all time)',
      'c360.documents': 'Billing documents',
      'c360.documents.empty': 'This customer has no billing documents.',
      'c360.payments': 'Payments received',
      'c360.payments.empty': 'No payments recorded.',
      'c360.staff': 'Customer team',
      'c360.staff.empty': 'No team accounts recorded.',
      'c360.residents': '{count} residents with access (not listed, for privacy).',
      'c360.allUsers': 'Open in Users',
      'c360.support.empty': 'This customer has no support requests.',
      'c360.allSupport': 'Open in Support',
      'c360.audit': 'Super Admin actions on this customer',
      'c360.audit.empty': 'No recorded actions for this customer.',
      'c360.announcements': 'Notices received',
      'c360.col.document': 'Document',
      'c360.col.period': 'Period',
      'c360.col.amount': 'Amount',
      'c360.col.state': 'Status',
      'c360.col.account': 'Account',
      'c360.col.role': 'Role',
      'c360.col.scope': 'Scope',
      'c360.col.last': 'Last sign-in',
      'c360.col.request': 'Request',
      'c360.col.status': 'Status',
      'c360.col.date': 'Date',
      'c360.col.action': 'Action',
      'c360.never': 'Never',
      'c360.scope.organization': 'Organization',
    },
  });

  const STATE_LABELS = {
    es: {
      pending: 'Pendiente',
      partially_paid: 'Pago parcial',
      paid: 'Pagado',
      overdue: 'Vencido',
      void: 'Anulado',
    },
    en: {
      pending: 'Pending',
      partially_paid: 'Partially paid',
      paid: 'Paid',
      overdue: 'Overdue',
      void: 'Void',
    },
  };
  const STATE_TONES = {
    pending: 'info',
    partially_paid: 'warning',
    paid: 'success',
    overdue: 'danger',
    void: 'neutral',
  };
  const ROLE_LABELS = {
    es: {
      organization_owner: 'Propietario de la organización',
      condominium_admin: 'Administrador',
      accountant: 'Contador',
      assistant: 'Asistente',
      payment_reviewer: 'Revisor de pagos',
      board_member: 'Miembro de junta',
    },
    en: {
      organization_owner: 'Organization owner',
      condominium_admin: 'Administrator',
      accountant: 'Accountant',
      assistant: 'Assistant',
      payment_reviewer: 'Payment reviewer',
      board_member: 'Board member',
    },
  };
  const SUPPORT_STATUS = {
    es: {
      open: 'Nueva',
      in_progress: 'En curso',
      waiting_customer: 'Esperando al cliente',
      resolved: 'Resuelta',
      closed: 'Cerrada',
    },
    en: {
      open: 'New',
      in_progress: 'In progress',
      waiting_customer: 'Waiting for customer',
      resolved: 'Resolved',
      closed: 'Closed',
    },
  };
  // Existing HAB-464 cards, found by their heading, and the tab each one belongs to.
  const SECTION_TABS = {
    'Suscripción y términos': 'subscription',
    'Ajustes comerciales': 'subscription',
    'Historial comercial': 'history',
    'Uso seguro': 'summary',
    Condominios: 'organization',
    'Subscription and terms': 'subscription',
    'Commercial adjustments': 'subscription',
    'Commercial history': 'history',
    'Safe usage': 'summary',
    Condominiums: 'organization',
  };
  const TAB_IDS = [
    'summary',
    'organization',
    'subscription',
    'billing',
    'users',
    'support',
    'history',
  ];

  const panels = {};
  let tabsControl = null;
  let loadedFor = null;
  let activeTab = TAB_IDS.includes(A.params().get('tab')) ? A.params().get('tab') : 'summary';

  function organizationId() {
    return A.params().get('organization');
  }

  function arrange() {
    const content = document.querySelector('#customer-detail-content');
    const grid = content?.querySelector('.detail-grid');
    if (!content || !grid || content.querySelector('[data-c360-tabs]')) return false;
    for (const id of TAB_IDS) {
      panels[id] = el('div', {
        role: 'tabpanel',
        id: `c360-panel-${id}`,
        'aria-labelledby': `tab-${id}`,
        class: 'stack',
        'data-c360-panel': id,
        // New panels are rendered in the operator's language already; the legacy layer skips them.
        'data-i18n-skip': ['billing', 'users', 'support'].includes(id) ? true : null,
      });
    }
    for (const card of grid.querySelectorAll('section.detail-card')) {
      const heading = card.querySelector('h2')?.textContent.trim();
      const tab = SECTION_TABS[heading];
      if (tab) panels[tab].append(card);
    }
    const attention = content.querySelector('.customer-attention-panel');
    if (attention) panels.summary.prepend(el('section', { class: 'detail-card' }, [attention]));
    panels.subscription.prepend(actionBar());
    tabsControl = A.tabs({
      label: t('c360.tabs'),
      active: activeTab,
      items: TAB_IDS.map((id) => ({ id, label: t(`c360.tab.${id}`) })),
      onChange: show,
    });
    tabsControl.element.setAttribute('data-i18n-skip', '');
    const wrapper = el('div', { 'data-c360-tabs': true }, [
      tabsControl.element,
      ...TAB_IDS.map((id) => panels[id]),
    ]);
    grid.replaceWith(wrapper);
    show(activeTab);
    return true;
  }

  function show(id) {
    activeTab = id;
    A.setParams({ tab: id === 'summary' ? null : id });
    for (const tab of TAB_IDS) panels[tab].hidden = tab !== id;
  }

  function actionBar() {
    const bar = el('div', {
      class: 'inline-actions',
      'data-c360-actions': true,
      'data-i18n-skip': true,
    });
    return bar;
  }

  function refreshActionBar(orgId) {
    const bar = panels.subscription?.querySelector('[data-c360-actions]');
    if (!bar) return;
    bar.replaceChildren(
      el('a', {
        class: 'primary-button',
        href: `/commercial.html?organization=${orgId}`,
        text: t('c360.manageCommercial'),
      }),
      el('a', {
        class: 'secondary-button',
        href: `/billing.html?organization=${orgId}&issue=1`,
        text: t('c360.issue'),
      }),
    );
  }

  function block(title, body, link) {
    return el('section', { class: 'detail-card page-section' }, [
      el('header', { class: 'section-header' }, [
        el('h2', { text: title }),
        link
          ? el('a', { class: 'secondary-button button-sm', href: link.href, text: link.label })
          : null,
      ]),
      body,
    ]);
  }

  function renderWorkspace(orgId, data) {
    const lang = A.language;
    const currency = data.invoices[0]?.currency || 'USD';
    const outstanding = data.invoices.reduce(
      (total, row) => total + Number(row.outstanding_amount || 0),
      0,
    );
    const paid = data.invoices.reduce((total, row) => total + Number(row.paid_amount || 0), 0);
    panels.billing.replaceChildren(
      el('div', { class: 'kpi-grid' }, [
        A.kpi({
          label: t('c360.outstanding'),
          value: A.formatMoney(outstanding, currency),
          tone: data.invoices.some((row) => row.payment_state === 'overdue') ? 'danger' : null,
        }),
        A.kpi({ label: t('c360.paid'), value: A.formatMoney(paid, currency) }),
      ]),
      block(
        t('c360.documents'),
        A.table({
          rows: data.invoices,
          onRowClick: () => window.location.assign(`/billing.html?organization=${orgId}`),
          empty: {
            title: t('c360.documents.empty'),
            action: { label: t('c360.issue'), href: `/billing.html?organization=${orgId}&issue=1` },
          },
          columns: [
            {
              label: t('c360.col.document'),
              render: (row) =>
                el('span', {}, [
                  el('span', { class: 'cell-title', text: row.invoice_number }),
                  el('span', { class: 'cell-sub', text: row.description }),
                ]),
            },
            {
              label: t('c360.col.period'),
              render: (row) =>
                `${A.formatDate(row.period_start)} – ${A.formatDate(row.period_end)}`,
            },
            {
              label: t('c360.col.amount'),
              numeric: true,
              render: (row) => A.formatMoney(row.amount, row.currency),
            },
            {
              label: t('c360.col.state'),
              render: (row) =>
                A.badge(
                  STATE_LABELS[lang][row.payment_state] ?? row.payment_state,
                  STATE_TONES[row.payment_state],
                ),
            },
          ],
        }),
        { href: `/billing.html?organization=${orgId}`, label: t('c360.allDocuments') },
      ),
      block(
        t('c360.payments'),
        A.table({
          rows: data.payments,
          empty: { title: t('c360.payments.empty') },
          columns: [
            { label: t('c360.col.date'), render: (row) => A.formatDate(row.received_on) },
            { label: t('c360.col.document'), render: (row) => row.invoice_number },
            {
              label: t('c360.col.amount'),
              numeric: true,
              render: (row) => A.formatMoney(row.amount, row.currency),
            },
            {
              label: t('c360.col.state'),
              render: (row) =>
                row.reversed_at
                  ? A.badge(lang === 'en' ? 'Reversed' : 'Reversado', 'neutral')
                  : A.badge(lang === 'en' ? 'Recorded' : 'Registrado', 'success'),
            },
          ],
        }),
      ),
    );

    panels.users.replaceChildren(
      block(
        t('c360.staff'),
        el('div', {}, [
          A.table({
            rows: data.staff,
            empty: { title: t('c360.staff.empty') },
            columns: [
              { label: t('c360.col.account'), render: (row) => row.email },
              {
                label: t('c360.col.role'),
                render: (row) => ROLE_LABELS[lang][row.role] ?? row.role,
              },
              {
                label: t('c360.col.scope'),
                render: (row) =>
                  row.scope === 'organization'
                    ? t('c360.scope.organization')
                    : row.condominium_name,
              },
              {
                label: t('c360.col.last'),
                render: (row) =>
                  row.last_sign_in_at ? A.formatDate(row.last_sign_in_at, true) : t('c360.never'),
              },
            ],
          }),
          el('p', {
            class: 'section-note',
            style: 'margin:0.75rem 0 0',
            text: t('c360.residents', { count: data.resident_count }),
          }),
        ]),
        { href: `/users.html?organization=${orgId}`, label: t('c360.allUsers') },
      ),
    );

    panels.support.replaceChildren(
      block(
        t('c360.tab.support'),
        A.table({
          rows: data.support,
          onRowClick: () => window.location.assign('/support.html'),
          empty: { title: t('c360.support.empty') },
          columns: [
            {
              label: t('c360.col.request'),
              render: (row) =>
                el('span', {}, [
                  el('span', { class: 'cell-title', text: row.subject }),
                  el('span', { class: 'cell-sub', text: row.reference }),
                ]),
            },
            {
              label: t('c360.col.status'),
              render: (row) =>
                A.badge(
                  SUPPORT_STATUS[lang][row.status] ?? row.status,
                  row.status === 'resolved' || row.status === 'closed' ? 'success' : 'info',
                ),
            },
            { label: t('c360.col.date'), render: (row) => A.formatDate(row.updated_at, true) },
          ],
        }),
        { href: '/support.html', label: t('c360.allSupport') },
      ),
      block(
        t('c360.announcements'),
        data.announcements.length
          ? el(
              'ul',
              { class: 'item-list' },
              data.announcements.map((row) =>
                el('li', {}, [
                  el('span', { text: row.title }),
                  el('span', {
                    class: 'cell-sub',
                    text: A.formatDate(row.published_at || row.created_at),
                  }),
                ]),
              ),
            )
          : el('p', { class: 'muted', text: '—' }),
      ),
    );

    panels.history.querySelector('[data-c360-audit]')?.remove();
    panels.history.append(
      el('div', { 'data-c360-audit': true, 'data-i18n-skip': true }, [
        block(
          t('c360.audit'),
          A.table({
            rows: data.audit,
            empty: { title: t('c360.audit.empty') },
            columns: [
              { label: t('c360.col.date'), render: (row) => A.formatDate(row.created_at, true) },
              {
                label: t('c360.col.action'),
                render: (row) =>
                  el('span', {}, [
                    el('span', { class: 'cell-title', text: row.summary }),
                    el('span', {
                      class: 'cell-sub',
                      text: `${row.action}${row.actor_email ? ` · ${row.actor_email}` : ''}`,
                    }),
                  ]),
              },
            ],
          }),
        ),
      ]),
    );
  }

  async function loadWorkspace() {
    const orgId = organizationId();
    const view = document.querySelector('#customer-detail-view');
    if (!orgId || !view || view.hidden || !A.getSession()?.access_token) return;
    if (!arrange() && !panels.billing) return;
    if (loadedFor === orgId) return;
    loadedFor = orgId;
    refreshActionBar(orgId);
    for (const id of ['billing', 'users', 'support']) panels[id].replaceChildren(A.state.loading());
    try {
      const data = await A.rpc('platform_get_customer_workspace', { p_organization: orgId });
      if (organizationId() === orgId) renderWorkspace(orgId, data);
    } catch (error) {
      loadedFor = null;
      for (const id of ['billing', 'users', 'support'])
        panels[id].replaceChildren(A.state.error(error, loadWorkspace));
    }
  }

  function start() {
    const view = document.querySelector('#customer-detail-view');
    if (!view) return;
    new MutationObserver(() => {
      if (view.hidden) loadedFor = null;
      else loadWorkspace();
    }).observe(view, { attributes: true, attributeFilter: ['hidden'] });
    window.addEventListener('popstate', () => {
      loadedFor = null;
      loadWorkspace();
    });
    loadWorkspace();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
