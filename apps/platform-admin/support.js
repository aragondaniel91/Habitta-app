// Soporte (CR-C). One queue for requests opened from the app and demo requests from the website.
(function () {
  const A = window.HabittaAdmin;
  const { el, t } = A;
  A.addStrings({
    es: {
      'support.title': 'Soporte',
      'support.subtitle':
        'Solicitudes de clientes y de demostración: clasificación, prioridad, seguimiento y resolución.',
      'support.queue': 'Cola',
      'support.status.all': 'Todos los estados',
      'support.category.all': 'Todas las categorías',
      'support.reply': 'Responder al cliente',
      'support.note': 'Nota interna (el cliente no la ve)',
      'support.send': 'Enviar',
      'support.update': 'Actualizar solicitud',
      'support.assign': 'Asignármela',
      'support.resolution': 'Resolución',
      'support.contact': 'Contacto',
      'support.select': 'Selecciona una solicitud para ver la conversación.',
    },
    en: {
      'support.title': 'Support',
      'support.subtitle': 'Customer and demo requests: triage, priority, follow-up and resolution.',
      'support.queue': 'Queue',
      'support.status.all': 'All statuses',
      'support.category.all': 'All categories',
      'support.reply': 'Reply to the customer',
      'support.note': 'Internal note (hidden from the customer)',
      'support.send': 'Send',
      'support.update': 'Update request',
      'support.assign': 'Assign to me',
      'support.resolution': 'Resolution',
      'support.contact': 'Contact',
      'support.select': 'Select a request to see the conversation.',
    },
  });
  const LABELS = {
    es: {
      status: {
        open: 'Abierta',
        in_progress: 'En curso',
        waiting_customer: 'Esperando al cliente',
        resolved: 'Resuelta',
        closed: 'Cerrada',
      },
      priority: { low: 'Baja', normal: 'Normal', high: 'Alta', urgent: 'Urgente' },
      category: {
        billing: 'Facturación',
        technical: 'Técnica',
        account: 'Cuenta',
        onboarding: 'Alta',
        feature_request: 'Mejora',
        sales_demo: 'Demo comercial',
        other: 'Otra',
      },
    },
    en: {
      status: {
        open: 'Open',
        in_progress: 'In progress',
        waiting_customer: 'Waiting on customer',
        resolved: 'Resolved',
        closed: 'Closed',
      },
      priority: { low: 'Low', normal: 'Normal', high: 'High', urgent: 'Urgent' },
      category: {
        billing: 'Billing',
        technical: 'Technical',
        account: 'Account',
        onboarding: 'Onboarding',
        feature_request: 'Feature request',
        sales_demo: 'Sales demo',
        other: 'Other',
      },
    },
  };
  const L = (kind, value) => LABELS[A.language][kind][value] ?? value;
  const PRIORITY_TONE = { urgent: 'danger', high: 'warning', normal: 'neutral', low: 'neutral' };

  A.mountShell({ titleKey: 'support.title', subtitleKey: 'support.subtitle' });
  const main = document.querySelector('#platform-main');
  const statusFilter = el('select', { 'aria-label': t('support.status.all') });
  const categoryFilter = el('select', { 'aria-label': t('support.category.all') });
  const body = el('tbody');
  const detail = el('section', { class: 'page-section' }, [
    el('p', { class: 'muted', text: t('support.select') }),
  ]);
  main.append(
    el('div', { class: 'split' }, [
      el('section', { class: 'page-section' }, [
        el('header', {}, [
          el('h2', { text: t('support.queue') }),
          el('div', { class: 'form-actions' }, [statusFilter, categoryFilter]),
        ]),
        el('div', { class: 'admin-table-wrap' }, [el('table', { class: 'admin-table' }, [body])]),
      ]),
      detail,
    ]),
  );

  async function show(item) {
    try {
      const [request, thread] = await Promise.all([
        A.rpc('platform_get_support_request', { p_request: item.id }),
        A.rpc('get_support_request_thread', { p_request: item.id }),
      ]);
      const options = (kind, current) =>
        Object.keys(LABELS.es[kind]).map((key) =>
          el('option', { value: key, text: L(kind, key), selected: key === current }),
        );
      const update = el('form', { class: 'admin-form' }, [
        el('label', {}, [
          'Estado / Status',
          el('select', { name: 'status' }, options('status', request.status)),
        ]),
        el('label', {}, [
          'Prioridad / Priority',
          el('select', { name: 'priority' }, options('priority', request.priority)),
        ]),
        el('label', {}, [
          'Categoría / Category',
          el('select', { name: 'category' }, options('category', request.category)),
        ]),
        el('label', { class: 'check' }, [
          el('input', { type: 'checkbox', name: 'assign' }),
          t('support.assign'),
        ]),
        el('label', { class: 'full' }, [
          t('support.resolution'),
          el('textarea', { name: 'resolution', maxlength: '2000' }, [request.resolution ?? '']),
        ]),
        el('div', { class: 'form-actions' }, [
          el('button', { class: 'secondary-button', type: 'submit', text: t('support.update') }),
        ]),
      ]);
      update.addEventListener('submit', async (event) => {
        event.preventDefault();
        const data = new FormData(update);
        try {
          await A.rpc('platform_update_support_request', {
            p_request: item.id,
            p_status: data.get('status'),
            p_priority: data.get('priority'),
            p_category: data.get('category'),
            p_assign_to_me: data.get('assign') === 'on',
            p_resolution: data.get('resolution') || null,
          });
          A.toast(t('state.saved'));
          await load();
          await show(item);
        } catch (error) {
          A.toast(error.message, 'error');
        }
      });
      const reply = el('form', { class: 'admin-form' }, [
        el('label', { class: 'full' }, [
          t('support.reply'),
          el('textarea', { name: 'body', required: true, maxlength: '5000' }),
        ]),
        el('label', { class: 'check full' }, [
          el('input', { type: 'checkbox', name: 'internal' }),
          t('support.note'),
        ]),
        el('div', { class: 'form-actions' }, [
          el('button', { class: 'primary-button', type: 'submit', text: t('support.send') }),
        ]),
      ]);
      reply.addEventListener('submit', async (event) => {
        event.preventDefault();
        const data = new FormData(reply);
        try {
          await A.rpc('add_support_request_message', {
            p_request: item.id,
            p_body: data.get('body'),
            p_internal: data.get('internal') === 'on',
          });
          await show(item);
          await load();
        } catch (error) {
          A.toast(error.message, 'error');
        }
      });
      detail.replaceChildren(
        el('header', {}, [
          el('h2', { text: `${request.reference} · ${request.subject}` }),
          A.badge(L('priority', request.priority), PRIORITY_TONE[request.priority]),
        ]),
        el('p', {
          class: 'section-note',
          text: `${t('support.contact')}: ${[request.contact_name, request.contact_email, request.contact_phone, request.company_name].filter(Boolean).join(' · ') || '—'}${request.unit_count_estimate ? ` · ${request.unit_count_estimate} u.` : ''}`,
        }),
        el('div', { class: 'thread' }, [
          el('div', { class: 'thread-message' }, [
            el('small', { text: A.formatDate(request.created_at, true) }),
            request.description,
          ]),
          ...thread.map((m) =>
            el(
              'div',
              { class: `thread-message${m.internal_note ? ' thread-message--internal' : ''}` },
              [
                el('small', {
                  text: `${A.formatDate(m.created_at, true)} · ${m.author_kind === 'platform' ? 'Habitta' : A.language === 'en' ? 'Customer' : 'Cliente'}${m.internal_note ? ' · ' + (A.language === 'en' ? 'internal' : 'interna') : ''}`,
                }),
                m.body,
              ],
            ),
          ),
        ]),
        reply,
        update,
      );
    } catch (error) {
      detail.replaceChildren(el('p', { class: 'notice notice--danger', text: error.message }));
    }
  }

  async function load() {
    try {
      const items = await A.rpc('platform_list_support_requests', {
        p_status: statusFilter.value || null,
        p_category: categoryFilter.value || null,
        p_limit: 200,
      });
      body.replaceChildren(
        ...items.map((item) =>
          el('tr', { 'data-selectable': true, onclick: () => show(item) }, [
            el('td', {}, [
              el('strong', { text: item.subject }),
              el('br'),
              el('small', {
                class: 'muted',
                text: `${item.reference} · ${item.organization_name ?? item.company_name ?? item.requester_email ?? ''}`,
              }),
            ]),
            el('td', { text: L('category', item.category) }),
            el('td', {}, [A.badge(L('priority', item.priority), PRIORITY_TONE[item.priority])]),
            el('td', { text: L('status', item.status) }),
            el('td', { text: A.formatDate(item.updated_at, true) }),
          ]),
        ),
      );
      if (!items.length)
        body.append(
          el('tr', {}, [el('td', { colspan: '5', class: 'muted', text: t('state.empty') })]),
        );
    } catch (error) {
      body.replaceChildren(el('tr', {}, [el('td', { colspan: '5', text: error.message })]));
    }
  }

  statusFilter.append(
    el('option', { value: '', text: t('support.status.all') }),
    ...Object.keys(LABELS.es.status).map((k) => el('option', { value: k, text: L('status', k) })),
  );
  categoryFilter.append(
    el('option', { value: '', text: t('support.category.all') }),
    ...Object.keys(LABELS.es.category).map((k) =>
      el('option', { value: k, text: L('category', k) }),
    ),
  );
  statusFilter.addEventListener('change', load);
  categoryFilter.addEventListener('change', load);
  if (A.requireSession()) void load();
})();
