// Soporte (CR-C, Super Admin V2). Customer tickets (created from app.mihabitta.com → Soporte) and
// commercial demo requests (mihabitta.com) are kept apart. Each ticket opens a drawer with the
// conversation, replies, internal notes the customer never sees, classification, assignment and
// resolution. Every change is a platform RPC gated by is_platform_admin().
(function () {
  const A = window.HabittaAdmin;
  const { el, t } = A;

  A.addStrings({
    es: {
      'support.title': 'Soporte',
      'support.subtitle':
        'Solicitudes de los clientes desde la app y solicitudes de demostración del sitio web.',
      'support.tab.customers': 'Solicitudes de clientes',
      'support.tab.demo': 'Demostraciones comerciales',
      'support.kpi.open': 'Abiertas',
      'support.kpi.urgent': 'Urgentes o altas',
      'support.kpi.unassigned': 'Sin asignar',
      'support.kpi.waiting': 'Esperando al cliente',
      'support.how':
        'Los clientes crean solicitudes desde app.mihabitta.com → Soporte (botón en la barra superior). Las demostraciones llegan del formulario de mihabitta.com.',
      'support.filter.search': 'Referencia, asunto o cliente',
      'support.filter.priority': 'Prioridad',
      'support.filter.category': 'Categoría',
      'support.col.ticket': 'Solicitud',
      'support.col.customer': 'Cliente',
      'support.col.contact': 'Contacto',
      'support.col.category': 'Categoría',
      'support.col.priority': 'Prioridad',
      'support.col.status': 'Estado',
      'support.col.updated': 'Actualizada',
      'support.empty.customers': 'No hay solicitudes de clientes',
      'support.empty.customers.text':
        'Cuando un cliente cree una solicitud desde la app, aparecerá aquí.',
      'support.empty.demo': 'No hay solicitudes de demostración',
      'support.empty.demo.text': 'Las solicitudes del formulario de mihabitta.com aparecerán aquí.',
      'support.status.open': 'Nueva',
      'support.status.in_progress': 'En curso',
      'support.status.waiting_customer': 'Esperando al cliente',
      'support.status.resolved': 'Resuelta',
      'support.status.closed': 'Cerrada',
      'support.priority.low': 'Baja',
      'support.priority.normal': 'Normal',
      'support.priority.high': 'Alta',
      'support.priority.urgent': 'Urgente',
      'support.category.billing': 'Facturación',
      'support.category.technical': 'Técnica',
      'support.category.account': 'Cuenta y accesos',
      'support.category.onboarding': 'Alta y configuración',
      'support.category.feature_request': 'Sugerencia',
      'support.category.sales_demo': 'Demostración comercial',
      'support.category.other': 'Otra',
      'support.source.app': 'App',
      'support.source.website': 'Sitio web',
      'support.source.admin': 'Super Admin',
      'support.detail.source': 'Origen',
      'support.detail.created': 'Creada',
      'support.detail.assigned': 'Asignada',
      'support.detail.unassigned': 'Sin asignar',
      'support.detail.assignedOther': 'Otro operador',
      'support.detail.assignedMe': 'A ti',
      'support.detail.company': 'Empresa',
      'support.detail.units': 'Unidades estimadas',
      'support.detail.phone': 'Teléfono',
      'support.detail.description': 'Descripción',
      'support.detail.conversation': 'Conversación',
      'support.detail.noMessages': 'Sin mensajes todavía.',
      'support.detail.customer': 'Cliente',
      'support.detail.habitta': 'Habitta',
      'support.detail.internal': 'Nota interna',
      'support.reply': 'Responder',
      'support.reply.internal': 'Nota interna: el cliente no la ve',
      'support.reply.send': 'Enviar respuesta',
      'support.reply.note': 'Guardar nota',
      'support.reply.ok': 'Mensaje agregado.',
      'support.reply.email':
        'La respuesta queda visible para el cliente en app.mihabitta.com → Soporte. Habitta todavía no envía avisos por correo.',
      'support.demo.contact':
        'Responde a la persona por correo desde tu buzón ({email}). Aquí se registra el seguimiento.',
      'support.manage': 'Gestión',
      'support.manage.assign': 'Asignarme esta solicitud',
      'support.manage.resolution': 'Resolución',
      'support.manage.resolution.hint': 'Obligatoria al resolver o cerrar. El cliente la ve.',
      'support.manage.save': 'Guardar cambios',
      'support.manage.ok': 'Solicitud actualizada.',
      'support.open.customer': 'Abrir Customer 360',
    },
    en: {
      'support.title': 'Support',
      'support.subtitle': 'Customer requests from the app and demo requests from the website.',
      'support.tab.customers': 'Customer requests',
      'support.tab.demo': 'Sales demos',
      'support.kpi.open': 'Open',
      'support.kpi.urgent': 'Urgent or high',
      'support.kpi.unassigned': 'Unassigned',
      'support.kpi.waiting': 'Waiting for customer',
      'support.how':
        'Customers create requests from app.mihabitta.com → Support (button in the top bar). Demo requests come from the mihabitta.com form.',
      'support.filter.search': 'Reference, subject or customer',
      'support.filter.priority': 'Priority',
      'support.filter.category': 'Category',
      'support.col.ticket': 'Request',
      'support.col.customer': 'Customer',
      'support.col.contact': 'Contact',
      'support.col.category': 'Category',
      'support.col.priority': 'Priority',
      'support.col.status': 'Status',
      'support.col.updated': 'Updated',
      'support.empty.customers': 'No customer requests',
      'support.empty.customers.text':
        'When a customer creates a request from the app, it shows up here.',
      'support.empty.demo': 'No demo requests',
      'support.empty.demo.text': 'Requests from the mihabitta.com form show up here.',
      'support.status.open': 'New',
      'support.status.in_progress': 'In progress',
      'support.status.waiting_customer': 'Waiting for customer',
      'support.status.resolved': 'Resolved',
      'support.status.closed': 'Closed',
      'support.priority.low': 'Low',
      'support.priority.normal': 'Normal',
      'support.priority.high': 'High',
      'support.priority.urgent': 'Urgent',
      'support.category.billing': 'Billing',
      'support.category.technical': 'Technical',
      'support.category.account': 'Account & access',
      'support.category.onboarding': 'Onboarding & setup',
      'support.category.feature_request': 'Suggestion',
      'support.category.sales_demo': 'Sales demo',
      'support.category.other': 'Other',
      'support.source.app': 'App',
      'support.source.website': 'Website',
      'support.source.admin': 'Super Admin',
      'support.detail.source': 'Source',
      'support.detail.created': 'Created',
      'support.detail.assigned': 'Assigned',
      'support.detail.unassigned': 'Unassigned',
      'support.detail.assignedOther': 'Another operator',
      'support.detail.assignedMe': 'You',
      'support.detail.company': 'Company',
      'support.detail.units': 'Estimated units',
      'support.detail.phone': 'Phone',
      'support.detail.description': 'Description',
      'support.detail.conversation': 'Conversation',
      'support.detail.noMessages': 'No messages yet.',
      'support.detail.customer': 'Customer',
      'support.detail.habitta': 'Habitta',
      'support.detail.internal': 'Internal note',
      'support.reply': 'Reply',
      'support.reply.internal': 'Internal note: the customer does not see it',
      'support.reply.send': 'Send reply',
      'support.reply.note': 'Save note',
      'support.reply.ok': 'Message added.',
      'support.reply.email':
        'The reply is visible to the customer in app.mihabitta.com → Support. Habitta does not send email notices yet.',
      'support.demo.contact':
        'Reply to the person by email from your mailbox ({email}). Follow-up is recorded here.',
      'support.manage': 'Handling',
      'support.manage.assign': 'Assign this request to me',
      'support.manage.resolution': 'Resolution',
      'support.manage.resolution.hint': 'Required when resolving or closing. The customer sees it.',
      'support.manage.save': 'Save changes',
      'support.manage.ok': 'Request updated.',
      'support.open.customer': 'Open Customer 360',
    },
  });

  const STATUSES = ['open', 'in_progress', 'waiting_customer', 'resolved', 'closed'];
  const PRIORITIES = ['low', 'normal', 'high', 'urgent'];
  const CATEGORIES = [
    'billing',
    'technical',
    'account',
    'onboarding',
    'feature_request',
    'sales_demo',
    'other',
  ];
  const STATUS_TONES = {
    open: 'info',
    in_progress: 'warning',
    waiting_customer: 'neutral',
    resolved: 'success',
    closed: 'neutral',
  };
  const PRIORITY_TONES = { low: 'neutral', normal: 'neutral', high: 'warning', urgent: 'danger' };
  const isDemo = (row) => row.category === 'sales_demo' || row.source === 'website';
  const isOpen = (row) => ['open', 'in_progress', 'waiting_customer'].includes(row.status);

  let requests = [];
  const myId = A.getSession()?.user?.id;
  const urlPriority = A.params().get('priority');
  const filters = {
    view: A.params().get('view') === 'demo' ? 'demo' : 'customers',
    search: '',
    status: A.params().get('status') || '',
    priority: urlPriority === 'high' ? 'high+' : urlPriority || '',
    category: '',
  };

  const kpis = el('div');
  const tabArea = el('div');
  const panel = el('div', { role: 'tabpanel' });

  const label = (prefix, value) => t(`support.${prefix}.${value}`, value);

  function renderKpis() {
    const open = requests.filter(isOpen);
    kpis.replaceChildren(
      el('div', { class: 'kpi-grid' }, [
        A.kpi({ label: t('support.kpi.open'), value: String(open.length) }),
        A.kpi({
          label: t('support.kpi.urgent'),
          value: String(open.filter((row) => ['urgent', 'high'].includes(row.priority)).length),
          tone: open.some((row) => row.priority === 'urgent') ? 'danger' : null,
        }),
        A.kpi({
          label: t('support.kpi.unassigned'),
          value: String(open.filter((row) => !row.assigned_to).length),
        }),
        A.kpi({
          label: t('support.kpi.waiting'),
          value: String(requests.filter((row) => row.status === 'waiting_customer').length),
        }),
      ]),
    );
  }

  function renderTabs() {
    const customers = requests.filter((row) => !isDemo(row));
    const demos = requests.filter(isDemo);
    tabArea.replaceChildren(
      A.tabs({
        label: t('support.title'),
        active: filters.view,
        items: [
          {
            id: 'customers',
            label: t('support.tab.customers'),
            count: customers.filter(isOpen).length,
          },
          { id: 'demo', label: t('support.tab.demo'), count: demos.filter(isOpen).length },
        ],
        onChange: (id) => {
          filters.view = id;
          A.setParams({ view: id === 'demo' ? 'demo' : null });
          renderPanel();
        },
      }).element,
    );
  }

  function filtered() {
    const needle = filters.search.trim().toLowerCase();
    return requests.filter(
      (row) =>
        (filters.view === 'demo' ? isDemo(row) : !isDemo(row)) &&
        (!filters.status || row.status === filters.status) &&
        (!filters.priority ||
          (filters.priority === 'high+'
            ? ['high', 'urgent'].includes(row.priority)
            : row.priority === filters.priority)) &&
        (!filters.category || row.category === filters.category) &&
        (!needle ||
          [
            row.reference,
            row.subject,
            row.organization_name,
            row.condominium_name,
            row.company_name,
            row.contact_name,
            row.requester_email,
          ]
            .filter(Boolean)
            .some((value) => value.toLowerCase().includes(needle))),
    );
  }

  function renderPanel() {
    panel.setAttribute('aria-labelledby', `tab-${filters.view}`);
    const update = (key) => (event) => {
      filters[key] = event.target.value;
      renderPanel();
      const input = panel.querySelector(`[data-filter="${key}"]`);
      if (input && key === 'search') {
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
      }
    };
    const demo = filters.view === 'demo';
    panel.replaceChildren(
      el('div', { class: 'filter-bar' }, [
        el('label', { class: 'field field--search' }, [
          t('filter.search'),
          el('input', {
            type: 'search',
            'data-filter': 'search',
            value: filters.search,
            placeholder: t('support.filter.search'),
            oninput: update('search'),
          }),
        ]),
        A.field({
          label: t('filter.status'),
          control: A.select(
            [['', t('filter.all')], ...STATUSES.map((value) => [value, label('status', value)])],
            filters.status,
            { onchange: update('status') },
          ),
        }),
        A.field({
          label: t('support.filter.priority'),
          control: A.select(
            [
              ['', t('filter.all')],
              ['high+', `${label('priority', 'high')} + ${label('priority', 'urgent')}`],
              ...PRIORITIES.map((value) => [value, label('priority', value)]),
            ],
            filters.priority,
            { onchange: update('priority') },
          ),
        }),
        demo
          ? null
          : A.field({
              label: t('support.filter.category'),
              control: A.select(
                [
                  ['', t('filter.all')],
                  ...CATEGORIES.filter((value) => value !== 'sales_demo').map((value) => [
                    value,
                    label('category', value),
                  ]),
                ],
                filters.category,
                { onchange: update('category') },
              ),
            }),
      ]),
      A.table({
        rows: filtered(),
        onRowClick: openDetail,
        empty: demo
          ? { title: t('support.empty.demo'), text: t('support.empty.demo.text') }
          : { title: t('support.empty.customers'), text: t('support.empty.customers.text') },
        columns: [
          {
            label: t('support.col.ticket'),
            render: (row) =>
              el('span', {}, [
                el('span', { class: 'cell-title', text: row.subject }),
                el('span', {
                  class: 'cell-sub',
                  text: `${row.reference} · ${label('source', row.source)}`,
                }),
              ]),
          },
          demo
            ? {
                label: t('support.col.contact'),
                render: (row) =>
                  el('span', {}, [
                    el('span', {
                      class: 'cell-title',
                      text: row.company_name || row.contact_name || '—',
                    }),
                    el('span', {
                      class: 'cell-sub',
                      text: row.requester_email || row.contact_name || '',
                    }),
                  ]),
              }
            : {
                label: t('support.col.customer'),
                render: (row) =>
                  el('span', {}, [
                    el('span', { class: 'cell-title', text: row.organization_name || '—' }),
                    el('span', {
                      class: 'cell-sub',
                      text: row.condominium_name || row.requester_email || '',
                    }),
                  ]),
              },
          demo
            ? null
            : {
                label: t('support.col.category'),
                render: (row) => label('category', row.category),
              },
          {
            label: t('support.col.priority'),
            render: (row) => A.badge(label('priority', row.priority), PRIORITY_TONES[row.priority]),
          },
          {
            label: t('support.col.status'),
            render: (row) => A.badge(label('status', row.status), STATUS_TONES[row.status]),
          },
          { label: t('support.col.updated'), render: (row) => A.formatDate(row.updated_at, true) },
        ].filter(Boolean),
      }),
    );
  }

  async function openDetail(row) {
    const body = el('div', {}, [A.state.loading()]);
    const { close } = A.drawer({
      title: row.subject,
      subtitle: `${row.reference} · ${label('category', row.category)}`,
      body,
      wide: true,
    });
    try {
      const [request, thread] = await Promise.all([
        A.rpc('platform_get_support_request', { p_request: row.id }),
        A.rpc('get_support_request_thread', { p_request: row.id }),
      ]);
      const demo = isDemo(request);
      const assigned = request.assigned_to
        ? request.assigned_to === myId
          ? t('support.detail.assignedMe')
          : t('support.detail.assignedOther')
        : t('support.detail.unassigned');
      body.replaceChildren(
        el('dl', { class: 'facts' }, [
          fact(
            t('support.col.status'),
            A.badge(label('status', request.status), STATUS_TONES[request.status]),
          ),
          fact(
            t('support.col.priority'),
            A.badge(label('priority', request.priority), PRIORITY_TONES[request.priority]),
          ),
          fact(t('support.detail.source'), label('source', request.source)),
          fact(t('support.detail.created'), A.formatDate(request.created_at, true)),
          fact(t('support.detail.assigned'), assigned),
          demo
            ? fact(t('support.detail.company'), request.company_name || '—')
            : fact(
                t('support.col.customer'),
                row.organization_id
                  ? el('a', {
                      href: `/customers.html?organization=${row.organization_id}`,
                      text: row.organization_name,
                    })
                  : '—',
              ),
          demo
            ? fact(
                t('support.col.contact'),
                `${request.contact_name || ''} ${request.contact_email ? `· ${request.contact_email}` : ''}`,
              )
            : fact(t('support.col.contact'), row.requester_email || '—'),
          demo && request.contact_phone
            ? fact(t('support.detail.phone'), request.contact_phone)
            : null,
          demo && request.unit_count_estimate
            ? fact(t('support.detail.units'), A.formatNumber(request.unit_count_estimate))
            : null,
        ]),
        el('h3', { text: t('support.detail.description') }),
        el('div', { class: 'thread-message' }, [el('p', { text: request.description })]),
        demo && request.contact_email
          ? el('p', {
              class: 'notice',
              style: 'margin-top:1rem',
              text: t('support.demo.contact', { email: request.contact_email }),
            })
          : null,
        el('h3', { style: 'margin-top:1.25rem', text: t('support.detail.conversation') }),
        thread.length
          ? el(
              'div',
              { class: 'thread' },
              thread.map((message) =>
                el(
                  'article',
                  {
                    class: `thread-message${message.internal_note ? ' thread-message--internal' : message.author_kind === 'platform' ? ' thread-message--platform' : ''}`,
                  },
                  [
                    el('small', {
                      text: `${message.internal_note ? t('support.detail.internal') : message.author_kind === 'platform' ? t('support.detail.habitta') : t('support.detail.customer')} · ${A.formatDate(message.created_at, true)}`,
                    }),
                    el('p', { text: message.body }),
                  ],
                ),
              ),
            )
          : el('p', { class: 'muted', text: t('support.detail.noMessages') }),
        replyForm(request, close, demo),
        manageForm(request, close),
      );
    } catch (error) {
      body.replaceChildren(A.state.error(error));
    }
  }

  function fact(name, value) {
    return el('div', {}, [el('dt', { text: name }), el('dd', {}, [value])]);
  }

  function replyForm(request, close, demo) {
    const internal = el('input', { type: 'checkbox', name: 'internal', checked: demo });
    const text = el('textarea', { name: 'body', rows: '4', required: true, maxlength: '5000' });
    const submit = el('button', {
      class: 'primary-button',
      type: 'submit',
      text: demo ? t('support.reply.note') : t('support.reply.send'),
    });
    internal.addEventListener('change', () => {
      submit.textContent = internal.checked ? t('support.reply.note') : t('support.reply.send');
    });
    const form = el('form', { class: 'admin-form', style: 'margin-top:1.25rem' }, [
      el('h3', { class: 'full', text: t('support.reply') }),
      demo ? null : el('p', { class: 'field-hint full', text: t('support.reply.email') }),
      A.field({ label: t('support.reply'), full: true, control: text }),
      el('label', { class: 'check full' }, [internal, t('support.reply.internal')]),
      el('div', { class: 'form-actions full' }, [submit]),
    ]);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      submit.disabled = true;
      try {
        await A.rpc('add_support_request_message', {
          p_request: request.id,
          p_body: text.value,
          p_internal: internal.checked,
        });
        A.toast(t('support.reply.ok'));
        close();
        await refresh();
        openDetail(requests.find((row) => row.id === request.id) || request);
      } catch (error) {
        A.toast(error.message, 'error');
        submit.disabled = false;
      }
    });
    return form;
  }

  function manageForm(request, close) {
    const status = A.select(
      STATUSES.map((value) => [value, label('status', value)]),
      request.status,
      { name: 'status' },
    );
    const priority = A.select(
      PRIORITIES.map((value) => [value, label('priority', value)]),
      request.priority,
      { name: 'priority' },
    );
    const category = A.select(
      CATEGORIES.map((value) => [value, label('category', value)]),
      request.category,
      { name: 'category' },
    );
    const assign = el('input', { type: 'checkbox', name: 'assign', checked: !request.assigned_to });
    const resolution = el('textarea', { name: 'resolution', rows: '3', maxlength: '2000' }, [
      request.resolution || '',
    ]);
    const submit = el('button', {
      class: 'secondary-button',
      type: 'submit',
      text: t('support.manage.save'),
    });
    const form = el(
      'form',
      {
        class: 'admin-form',
        style: 'margin-top:1.5rem;padding-top:1.25rem;border-top:1px solid var(--border)',
      },
      [
        el('h3', { class: 'full', text: t('support.manage') }),
        A.field({ label: t('support.col.status'), control: status }),
        A.field({ label: t('support.col.priority'), control: priority }),
        A.field({ label: t('support.col.category'), control: category }),
        request.assigned_to === myId
          ? null
          : el('label', { class: 'check' }, [assign, t('support.manage.assign')]),
        A.field({
          label: t('support.manage.resolution'),
          hint: t('support.manage.resolution.hint'),
          full: true,
          control: resolution,
        }),
        el('div', { class: 'form-actions full' }, [submit]),
      ],
    );
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (['resolved', 'closed'].includes(status.value) && resolution.value.trim().length < 3) {
        resolution.setCustomValidity(t('support.manage.resolution.hint'));
        resolution.reportValidity();
        resolution.addEventListener('input', () => resolution.setCustomValidity(''), {
          once: true,
        });
        return;
      }
      submit.disabled = true;
      try {
        await A.rpc('platform_update_support_request', {
          p_request: request.id,
          p_status: status.value,
          p_priority: priority.value,
          p_category: category.value,
          p_assign_to_me: request.assigned_to !== myId && assign.checked,
          p_resolution: resolution.value.trim() || null,
        });
        A.toast(t('support.manage.ok'));
        close();
        await refresh();
      } catch (error) {
        A.toast(error.message, 'error');
        submit.disabled = false;
      }
    });
    return form;
  }

  async function refresh() {
    await A.load(
      panel,
      () =>
        A.rpc('platform_list_support_requests', { p_status: null, p_category: null, p_limit: 500 }),
      (rows) => {
        requests = rows;
        renderKpis();
        renderTabs();
        renderPanel();
        return null;
      },
    );
  }

  A.mountShell({ titleKey: 'support.title', subtitleKey: 'support.subtitle' });
  document.querySelector('#page-content').append(
    kpis,
    A.section({
      title: t('support.title'),
      body: [
        el('p', { class: 'notice', style: 'margin-bottom:1rem', text: t('support.how') }),
        tabArea,
        panel,
      ],
    }),
  );
  refresh();
})();
