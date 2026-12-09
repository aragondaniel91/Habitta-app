// Comunicaciones (CR-C). Announcements from Habitta to customer administrators, shown inside the
// app. They never reach residents. Email delivery of these announcements is not built yet and the
// page says so.
(function () {
  const A = window.HabittaAdmin;
  const { el, t } = A;
  A.addStrings({
    es: {
      'comms.title': 'Comunicaciones',
      'comms.subtitle':
        'Avisos de Habitta a los administradores de los clientes, con plantillas e historial.',
      'comms.email_note':
        'Los avisos se muestran dentro de la app a propietarios de organización y personal de los condominios. El envío por correo de estos avisos todavía no está construido.',
      'comms.new': 'Nuevo aviso',
      'comms.history': 'Historial de envíos',
      'comms.templates': 'Plantillas',
      'comms.template': 'Plantilla',
      'comms.template_name': 'Nombre de la plantilla',
      'comms.save_template': 'Guardar como plantilla',
      'comms.title_field': 'Título',
      'comms.body': 'Mensaje',
      'comms.kind': 'Tipo',
      'comms.audience': 'Destinatarios',
      'comms.audience.all': 'Todos los clientes',
      'comms.audience.org': 'Un cliente',
      'comms.expires': 'Visible hasta',
      'comms.save_draft': 'Guardar borrador',
      'comms.publish': 'Publicar',
      'comms.withdraw': 'Retirar',
      'comms.recipients': 'Destinatarios',
      'comms.reads': 'Leídos',
    },
    en: {
      'comms.title': 'Communications',
      'comms.subtitle':
        'Notices from Habitta to customer administrators, with templates and history.',
      'comms.email_note':
        'Notices are shown inside the app to organization owners and condominium staff. Email delivery for these notices is not built yet.',
      'comms.new': 'New notice',
      'comms.history': 'Sent history',
      'comms.templates': 'Templates',
      'comms.template': 'Template',
      'comms.template_name': 'Template name',
      'comms.save_template': 'Save as template',
      'comms.title_field': 'Title',
      'comms.body': 'Message',
      'comms.kind': 'Type',
      'comms.audience': 'Recipients',
      'comms.audience.all': 'All customers',
      'comms.audience.org': 'One customer',
      'comms.expires': 'Visible until',
      'comms.save_draft': 'Save draft',
      'comms.publish': 'Publish',
      'comms.withdraw': 'Withdraw',
      'comms.recipients': 'Recipients',
      'comms.reads': 'Read',
    },
  });
  const KIND = {
    es: {
      informational: 'Informativo',
      maintenance: 'Mantenimiento',
      commercial: 'Comercial',
      billing: 'Facturación',
    },
    en: {
      informational: 'Informational',
      maintenance: 'Maintenance',
      commercial: 'Commercial',
      billing: 'Billing',
    },
  };
  const STATUS_TONE = { draft: 'neutral', published: 'success', withdrawn: 'danger' };

  A.mountShell({ titleKey: 'comms.title', subtitleKey: 'comms.subtitle' });
  const main = document.querySelector('#platform-main');
  const historyBody = el('tbody');
  const form = el('form', { class: 'admin-form' });
  main.append(
    el('p', { class: 'notice', text: t('comms.email_note') }),
    el('section', { class: 'page-section' }, [
      el('header', {}, [el('h2', { text: t('comms.new') })]),
      form,
    ]),
    el('section', { class: 'page-section' }, [
      el('header', {}, [el('h2', { text: t('comms.history') })]),
      el('div', { class: 'admin-table-wrap' }, [
        el('table', { class: 'admin-table' }, [historyBody]),
      ]),
    ]),
  );

  let templates = [];
  let organizations = [];

  async function loadTemplates() {
    templates = await A.rpc('platform_list_message_templates').catch(() => []);
  }

  function renderForm() {
    const titleInput = el('input', { name: 'title', required: true, maxlength: '140' });
    const bodyInput = el('textarea', { name: 'body', required: true, maxlength: '4000' });
    const templateSelect = el('select', { name: 'template' }, [
      el('option', { value: '', text: '—' }),
      ...templates.map((tpl) => el('option', { value: tpl.id, text: tpl.name })),
    ]);
    templateSelect.addEventListener('change', () => {
      const tpl = templates.find((x) => x.id === templateSelect.value);
      if (tpl) {
        titleInput.value = tpl.title;
        bodyInput.value = tpl.body;
      }
    });
    const audience = el('select', { name: 'audience' }, [
      el('option', { value: 'all_customers', text: t('comms.audience.all') }),
      el('option', { value: 'organization', text: t('comms.audience.org') }),
    ]);
    const orgSelect = el(
      'select',
      { name: 'organization', disabled: true },
      organizations.map((o) => el('option', { value: o.id, text: o.name })),
    );
    audience.addEventListener('change', () => {
      orgSelect.disabled = audience.value !== 'organization';
    });
    form.replaceChildren(
      el('label', {}, [t('comms.template'), templateSelect]),
      el('label', {}, [
        t('comms.kind'),
        el(
          'select',
          { name: 'kind' },
          Object.keys(KIND.es).map((k) => el('option', { value: k, text: KIND[A.language][k] })),
        ),
      ]),
      el('label', {}, [t('comms.audience'), audience]),
      el('label', {}, [t('comms.audience.org'), orgSelect]),
      el('label', { class: 'full' }, [t('comms.title_field'), titleInput]),
      el('label', { class: 'full' }, [t('comms.body'), bodyInput]),
      el('label', {}, [t('comms.expires'), el('input', { name: 'expires', type: 'date' })]),
      el('label', {}, [
        t('comms.template_name'),
        el('input', { name: 'template_name', maxlength: '80' }),
      ]),
      el('div', { class: 'form-actions' }, [
        el('button', {
          class: 'secondary-button',
          type: 'submit',
          value: 'draft',
          text: t('comms.save_draft'),
        }),
        el('button', {
          class: 'primary-button',
          type: 'submit',
          value: 'publish',
          text: t('comms.publish'),
        }),
        el('button', {
          class: 'ghost-button',
          type: 'submit',
          value: 'template',
          text: t('comms.save_template'),
        }),
      ]),
    );
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const intent = event.submitter?.value ?? 'draft';
    const data = new FormData(form);
    try {
      if (intent === 'template') {
        await A.rpc('platform_save_message_template', {
          p_id: null,
          p_name: data.get('template_name') || data.get('title'),
          p_title: data.get('title'),
          p_body: data.get('body'),
        });
        await loadTemplates();
        renderForm();
        A.toast(t('state.saved'));
        return;
      }
      const saved = await A.rpc('platform_save_announcement', {
        p_id: null,
        p_title: data.get('title'),
        p_body: data.get('body'),
        p_kind: data.get('kind'),
        p_audience: data.get('audience'),
        p_organization: data.get('audience') === 'organization' ? data.get('organization') : null,
        p_template: data.get('template') || null,
        p_expires_at: data.get('expires')
          ? new Date(`${data.get('expires')}T23:59:59`).toISOString()
          : null,
      });
      if (intent === 'publish') {
        const confirmed = window.confirm(
          A.language === 'en'
            ? 'Publish this notice to the selected customers now?'
            : '¿Publicar este aviso ahora a los clientes seleccionados?',
        );
        if (confirmed) await A.rpc('platform_publish_announcement', { p_id: saved.id });
      }
      form.reset();
      A.toast(t('state.saved'));
      await loadHistory();
    } catch (error) {
      A.toast(error.message, 'error');
    }
  });

  async function loadHistory() {
    try {
      const rows = await A.rpc('platform_list_announcements');
      historyBody.replaceChildren(
        ...rows.map((row) =>
          el('tr', {}, [
            el('td', {}, [
              el('strong', { text: row.title }),
              el('br'),
              el('small', {
                class: 'muted',
                text: `${KIND[A.language][row.kind] ?? row.kind} · ${row.audience === 'organization' ? row.organization_name : t('comms.audience.all')}`,
              }),
            ]),
            el('td', {}, [A.badge(row.status, STATUS_TONE[row.status])]),
            el('td', { text: A.formatDate(row.published_at, true) }),
            el('td', {
              class: 'numeric',
              text: row.recipient_count === null ? '—' : `${row.read_count}/${row.recipient_count}`,
            }),
            el('td', {}, [
              row.status === 'draft'
                ? el('button', {
                    class: 'secondary-button',
                    type: 'button',
                    text: t('comms.publish'),
                    onclick: async () => {
                      try {
                        await A.rpc('platform_publish_announcement', { p_id: row.id });
                        await loadHistory();
                      } catch (e) {
                        A.toast(e.message, 'error');
                      }
                    },
                  })
                : null,
              row.status === 'published'
                ? el('button', {
                    class: 'ghost-button',
                    type: 'button',
                    text: t('comms.withdraw'),
                    onclick: async () => {
                      try {
                        await A.rpc('platform_withdraw_announcement', { p_id: row.id });
                        await loadHistory();
                      } catch (e) {
                        A.toast(e.message, 'error');
                      }
                    },
                  })
                : null,
            ]),
          ]),
        ),
      );
      if (!rows.length)
        historyBody.append(
          el('tr', {}, [el('td', { colspan: '5', class: 'muted', text: t('state.empty') })]),
        );
    } catch (error) {
      historyBody.replaceChildren(el('tr', {}, [el('td', { colspan: '5', text: error.message })]));
    }
  }

  async function init() {
    if (!A.requireSession()) return;
    const overview = await A.rpc('get_platform_operations_overview').catch(() => []);
    const seen = new Map();
    for (const row of overview)
      if (row.account_type === 'customer') seen.set(row.organization_id, row.organization_name);
    organizations = [...seen].map(([id, name]) => ({ id, name }));
    await loadTemplates();
    renderForm();
    await loadHistory();
  }
  void init();
})();
