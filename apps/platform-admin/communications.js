// Comunicaciones (CR-C, Super Admin V2). In-app announcements to customer administrators and
// staff (never residents), with templates, drafts, validity and read tracking. Email delivery is
// not implemented and is never offered as a channel.
(function () {
  const A = window.HabittaAdmin;
  const { el, t } = A;

  A.addStrings({
    es: {
      'comms.title': 'Comunicaciones',
      'comms.subtitle':
        'Avisos de Habitta a los equipos de tus clientes, con plantillas, borradores, vigencia y lectura.',
      'comms.channel':
        'Canal disponible: aviso dentro de app.mihabitta.com para propietarios de organización y equipos de condominio. Nunca llega a residentes. El envío por correo todavía no está disponible.',
      'comms.new': 'Nuevo aviso',
      'comms.newTemplate': 'Nueva plantilla',
      'comms.tab.published': 'Publicados',
      'comms.tab.drafts': 'Borradores',
      'comms.tab.templates': 'Plantillas',
      'comms.tab.history': 'Historial',
      'comms.kpi.live': 'Avisos vigentes',
      'comms.kpi.drafts': 'Borradores',
      'comms.kpi.read': 'Lectura de avisos vigentes',
      'comms.kpi.read.note': '{reads} lecturas de {recipients} destinatarios',
      'comms.kpi.templates': 'Plantillas',
      'comms.col.title': 'Aviso',
      'comms.col.audience': 'Destinatarios',
      'comms.col.validity': 'Vigencia',
      'comms.col.reads': 'Lecturas',
      'comms.col.status': 'Estado',
      'comms.col.created': 'Creado',
      'comms.audience.all_customers': 'Todos los clientes',
      'comms.audience.organization': 'Un cliente',
      'comms.kind.informational': 'Informativo',
      'comms.kind.maintenance': 'Mantenimiento',
      'comms.kind.commercial': 'Comercial',
      'comms.kind.billing': 'Facturación',
      'comms.status.draft': 'Borrador',
      'comms.status.published': 'Publicado',
      'comms.status.withdrawn': 'Retirado',
      'comms.status.expired': 'Vencido',
      'comms.validity.open': 'Desde {from}, sin vencimiento',
      'comms.validity.range': '{from} → {to}',
      'comms.empty.published': 'No hay avisos publicados',
      'comms.empty.published.text':
        'Crea un aviso y publícalo para que los equipos de tus clientes lo vean al entrar a la app.',
      'comms.empty.drafts': 'No hay borradores',
      'comms.empty.drafts.text':
        'Guarda un aviso como borrador para revisarlo antes de publicarlo.',
      'comms.empty.templates': 'No hay plantillas',
      'comms.empty.templates.text':
        'Las plantillas guardan textos que usas a menudo, como mantenimientos programados.',
      'comms.empty.history': 'Sin historial',
      'comms.empty.history.text':
        'Los avisos retirados o vencidos aparecerán aquí con sus lecturas.',
      'comms.form.template': 'Partir de una plantilla',
      'comms.form.template.none': 'Sin plantilla',
      'comms.form.title': 'Título',
      'comms.form.body': 'Mensaje',
      'comms.form.kind': 'Tipo',
      'comms.form.audience': 'Destinatarios',
      'comms.form.organization': 'Cliente',
      'comms.form.organization.pick': 'Selecciona un cliente',
      'comms.form.expires': 'Visible hasta',
      'comms.form.expires.hint': 'Vacío: visible hasta que lo retires.',
      'comms.form.preview': 'Vista previa en la app',
      'comms.form.saveDraft': 'Guardar borrador',
      'comms.form.publish': 'Publicar',
      'comms.form.publishConfirm':
        'Publicar «{title}» para {audience}. Lo verán al entrar a app.mihabitta.com.',
      'comms.form.saved': 'Borrador guardado.',
      'comms.form.published': 'Aviso publicado para {count} destinatarios.',
      'comms.detail.withdraw': 'Retirar aviso',
      'comms.detail.withdrawConfirm':
        'El aviso dejará de mostrarse. Sus lecturas se conservan en el historial.',
      'comms.detail.withdrawn': 'Aviso retirado.',
      'comms.detail.edit': 'Editar borrador',
      'comms.template.name': 'Nombre interno',
      'comms.template.title': 'Plantilla',
      'comms.template.use': 'Usar plantilla',
      'comms.template.saved': 'Plantilla guardada.',
      'comms.template.edit': 'Editar',
    },
    en: {
      'comms.title': 'Communications',
      'comms.subtitle':
        'Habitta notices to your customers’ teams, with templates, drafts, validity and read tracking.',
      'comms.channel':
        'Available channel: in-app notice on app.mihabitta.com for organization owners and condominium teams. It never reaches residents. Email delivery is not available yet.',
      'comms.new': 'New notice',
      'comms.newTemplate': 'New template',
      'comms.tab.published': 'Published',
      'comms.tab.drafts': 'Drafts',
      'comms.tab.templates': 'Templates',
      'comms.tab.history': 'History',
      'comms.kpi.live': 'Live notices',
      'comms.kpi.drafts': 'Drafts',
      'comms.kpi.read': 'Read rate of live notices',
      'comms.kpi.read.note': '{reads} reads out of {recipients} recipients',
      'comms.kpi.templates': 'Templates',
      'comms.col.title': 'Notice',
      'comms.col.audience': 'Recipients',
      'comms.col.validity': 'Validity',
      'comms.col.reads': 'Reads',
      'comms.col.status': 'Status',
      'comms.col.created': 'Created',
      'comms.audience.all_customers': 'All customers',
      'comms.audience.organization': 'One customer',
      'comms.kind.informational': 'Informational',
      'comms.kind.maintenance': 'Maintenance',
      'comms.kind.commercial': 'Commercial',
      'comms.kind.billing': 'Billing',
      'comms.status.draft': 'Draft',
      'comms.status.published': 'Published',
      'comms.status.withdrawn': 'Withdrawn',
      'comms.status.expired': 'Expired',
      'comms.validity.open': 'From {from}, no end date',
      'comms.validity.range': '{from} → {to}',
      'comms.empty.published': 'No published notices',
      'comms.empty.published.text':
        'Create a notice and publish it so your customers’ teams see it when they open the app.',
      'comms.empty.drafts': 'No drafts',
      'comms.empty.drafts.text': 'Save a notice as a draft to review it before publishing.',
      'comms.empty.templates': 'No templates',
      'comms.empty.templates.text':
        'Templates keep texts you use often, such as scheduled maintenance.',
      'comms.empty.history': 'No history',
      'comms.empty.history.text': 'Withdrawn or expired notices show up here with their reads.',
      'comms.form.template': 'Start from a template',
      'comms.form.template.none': 'No template',
      'comms.form.title': 'Title',
      'comms.form.body': 'Message',
      'comms.form.kind': 'Type',
      'comms.form.audience': 'Recipients',
      'comms.form.organization': 'Customer',
      'comms.form.organization.pick': 'Choose a customer',
      'comms.form.expires': 'Visible until',
      'comms.form.expires.hint': 'Empty: visible until you withdraw it.',
      'comms.form.preview': 'In-app preview',
      'comms.form.saveDraft': 'Save draft',
      'comms.form.publish': 'Publish',
      'comms.form.publishConfirm':
        'Publish “{title}” to {audience}. They will see it when they open app.mihabitta.com.',
      'comms.form.saved': 'Draft saved.',
      'comms.form.published': 'Notice published to {count} recipients.',
      'comms.detail.withdraw': 'Withdraw notice',
      'comms.detail.withdrawConfirm':
        'The notice will stop showing. Its reads are kept in the history.',
      'comms.detail.withdrawn': 'Notice withdrawn.',
      'comms.detail.edit': 'Edit draft',
      'comms.template.name': 'Internal name',
      'comms.template.title': 'Template',
      'comms.template.use': 'Use template',
      'comms.template.saved': 'Template saved.',
      'comms.template.edit': 'Edit',
    },
  });

  const KINDS = ['informational', 'maintenance', 'commercial', 'billing'];
  const STATUS_TONES = {
    draft: 'neutral',
    published: 'success',
    withdrawn: 'neutral',
    expired: 'warning',
  };
  let announcements = [];
  let templates = [];
  let organizations = [];
  let activeTab = ['drafts', 'templates', 'history'].includes(A.params().get('tab'))
    ? A.params().get('tab')
    : 'published';

  const kpis = el('div');
  const tabArea = el('div');
  const panel = el('div', { role: 'tabpanel' });

  const isExpired = (row) => row.expires_at && new Date(row.expires_at) < new Date();
  const effectiveStatus = (row) =>
    row.status === 'published' && isExpired(row) ? 'expired' : row.status;
  const groups = () => ({
    published: announcements.filter((row) => effectiveStatus(row) === 'published'),
    drafts: announcements.filter((row) => row.status === 'draft'),
    history: announcements.filter((row) => ['withdrawn', 'expired'].includes(effectiveStatus(row))),
  });
  const audienceLabel = (row) =>
    row.audience === 'organization'
      ? row.organization_name || t('comms.audience.organization')
      : t('comms.audience.all_customers');
  const readsLabel = (row) =>
    row.recipient_count
      ? `${row.read_count} / ${row.recipient_count} (${Math.round((Number(row.read_count) / row.recipient_count) * 100)}%)`
      : '—';
  const validity = (row) =>
    row.expires_at
      ? t('comms.validity.range', {
          from: A.formatDate(row.published_at || row.created_at),
          to: A.formatDate(row.expires_at),
        })
      : t('comms.validity.open', { from: A.formatDate(row.published_at || row.created_at) });

  function renderKpis() {
    const { published, drafts } = groups();
    const reads = published.reduce((total, row) => total + Number(row.read_count || 0), 0);
    const recipients = published.reduce(
      (total, row) => total + Number(row.recipient_count || 0),
      0,
    );
    kpis.replaceChildren(
      el('div', { class: 'kpi-grid' }, [
        A.kpi({ label: t('comms.kpi.live'), value: String(published.length) }),
        A.kpi({ label: t('comms.kpi.drafts'), value: String(drafts.length) }),
        A.kpi({
          label: t('comms.kpi.read'),
          value: recipients ? `${Math.round((reads / recipients) * 100)}%` : '—',
          note: t('comms.kpi.read.note', { reads, recipients }),
        }),
        A.kpi({ label: t('comms.kpi.templates'), value: String(templates.length) }),
      ]),
    );
  }

  function renderTabs() {
    const { published, drafts, history } = groups();
    tabArea.replaceChildren(
      A.tabs({
        label: t('comms.title'),
        active: activeTab,
        items: [
          { id: 'published', label: t('comms.tab.published'), count: published.length },
          { id: 'drafts', label: t('comms.tab.drafts'), count: drafts.length },
          { id: 'templates', label: t('comms.tab.templates'), count: templates.length },
          { id: 'history', label: t('comms.tab.history'), count: history.length },
        ],
        onChange: (id) => {
          activeTab = id;
          A.setParams({ tab: id === 'published' ? null : id });
          renderPanel();
        },
      }).element,
    );
  }

  function announcementTable(rows, empty) {
    return A.table({
      rows,
      onRowClick: openAnnouncement,
      empty,
      columns: [
        {
          label: t('comms.col.title'),
          render: (row) =>
            el('span', {}, [
              el('span', { class: 'cell-title', text: row.title }),
              el('span', { class: 'cell-sub', text: t(`comms.kind.${row.kind}`, row.kind) }),
            ]),
        },
        { label: t('comms.col.audience'), render: audienceLabel },
        {
          label: t('comms.col.validity'),
          render: (row) => (row.status === 'draft' ? '—' : validity(row)),
        },
        { label: t('comms.col.reads'), numeric: true, render: readsLabel },
        {
          label: t('comms.col.status'),
          render: (row) =>
            A.badge(t(`comms.status.${effectiveStatus(row)}`), STATUS_TONES[effectiveStatus(row)]),
        },
      ],
    });
  }

  function renderPanel() {
    panel.setAttribute('aria-labelledby', `tab-${activeTab}`);
    const lists = groups();
    if (activeTab === 'templates') {
      panel.replaceChildren(
        A.table({
          rows: templates,
          empty: {
            title: t('comms.empty.templates'),
            text: t('comms.empty.templates.text'),
            action: { label: t('comms.newTemplate'), onClick: () => openTemplate(null) },
          },
          columns: [
            {
              label: t('comms.template.name'),
              render: (row) =>
                el('span', {}, [
                  el('span', { class: 'cell-title', text: row.name }),
                  el('span', { class: 'cell-sub', text: row.title }),
                ]),
            },
            {
              label: t('comms.col.created'),
              render: (row) => A.formatDate(row.updated_at || row.created_at),
            },
            {
              label: '',
              render: (row) =>
                el('span', { class: 'inline-actions' }, [
                  el('button', {
                    class: 'secondary-button button-sm',
                    type: 'button',
                    text: t('comms.template.use'),
                    onclick: () => openCompose({ template: row }),
                  }),
                  el('button', {
                    class: 'ghost-button button-sm',
                    type: 'button',
                    text: t('comms.template.edit'),
                    onclick: () => openTemplate(row),
                  }),
                ]),
            },
          ],
        }),
      );
      return;
    }
    const empty = {
      published: {
        title: t('comms.empty.published'),
        text: t('comms.empty.published.text'),
        action: { label: t('comms.new'), onClick: () => openCompose({}) },
      },
      drafts: { title: t('comms.empty.drafts'), text: t('comms.empty.drafts.text') },
      history: { title: t('comms.empty.history'), text: t('comms.empty.history.text') },
    }[activeTab];
    panel.replaceChildren(announcementTable(lists[activeTab], empty));
  }

  function preview(title, body, kind) {
    return el('div', { class: 'surface-card', style: 'border-left:4px solid var(--blue)' }, [
      el('small', { class: 'muted', text: `Habitta · ${t(`comms.kind.${kind}`, kind)}` }),
      el('h3', { style: 'margin:0.35rem 0', text: title || '—' }),
      el('p', { style: 'margin:0;white-space:pre-wrap', text: body || '—' }),
    ]);
  }

  async function ensureOrganizations() {
    if (organizations.length) return;
    const rows = await A.rpc('get_platform_operations_overview').catch(() => []);
    organizations = [
      ...new Map(
        rows
          .filter((row) => row.account_type === 'customer')
          .map((row) => [row.organization_id, row.organization_name]),
      ).entries(),
    ].sort((a, b) => a[1].localeCompare(b[1]));
  }

  async function openCompose({ draft = null, template = null }) {
    await ensureOrganizations();
    const source = draft || template || {};
    const title = el('input', {
      name: 'title',
      required: true,
      minlength: '3',
      maxlength: '140',
      value: source.title || '',
    });
    const body = el(
      'textarea',
      { name: 'body', rows: '6', required: true, minlength: '3', maxlength: '4000' },
      [source.body || ''],
    );
    const kind = A.select(
      KINDS.map((value) => [value, t(`comms.kind.${value}`)]),
      draft?.kind || 'informational',
      { name: 'kind' },
    );
    const audience = A.select(
      [
        ['all_customers', t('comms.audience.all_customers')],
        ['organization', t('comms.audience.organization')],
      ],
      draft?.audience || 'all_customers',
      { name: 'audience' },
    );
    const organization = A.select(
      [['', t('comms.form.organization.pick')], ...organizations],
      draft?.organization_id || '',
      { name: 'organization' },
    );
    const organizationField = A.field({
      label: t('comms.form.organization'),
      control: organization,
    });
    const expires = el('input', {
      name: 'expires',
      type: 'datetime-local',
      value: draft?.expires_at ? new Date(draft.expires_at).toISOString().slice(0, 16) : '',
    });
    const templateSelect = A.select(
      [['', t('comms.form.template.none')], ...templates.map((row) => [row.id, row.name])],
      template?.id || draft?.template_id || '',
      { name: 'template' },
    );
    const previewArea = el('div');
    const refreshPreview = () => {
      previewArea.replaceChildren(preview(title.value, body.value, kind.value));
      organizationField.hidden = audience.value !== 'organization';
      organization.required = audience.value === 'organization';
    };
    templateSelect.addEventListener('change', () => {
      const chosen = templates.find((row) => row.id === templateSelect.value);
      if (chosen) {
        title.value = chosen.title;
        body.value = chosen.body;
      }
      refreshPreview();
    });
    for (const control of [title, body, kind, audience])
      control.addEventListener('input', refreshPreview);
    audience.addEventListener('change', refreshPreview);
    const form = el('form', { class: 'admin-form', id: 'compose-form' }, [
      A.field({ label: t('comms.form.template'), full: true, control: templateSelect }),
      A.field({ label: t('comms.form.title'), full: true, control: title }),
      A.field({ label: t('comms.form.body'), full: true, control: body }),
      A.field({ label: t('comms.form.kind'), control: kind }),
      A.field({ label: t('comms.form.audience'), control: audience }),
      organizationField,
      A.field({
        label: t('comms.form.expires'),
        hint: t('comms.form.expires.hint'),
        control: expires,
      }),
      el('div', { class: 'full' }, [el('h3', { text: t('comms.form.preview') }), previewArea]),
    ]);
    refreshPreview();
    const saveDraft = el('button', {
      class: 'secondary-button',
      type: 'button',
      text: t('comms.form.saveDraft'),
    });
    const publish = el('button', {
      class: 'primary-button',
      type: 'button',
      text: t('comms.form.publish'),
    });
    const { close } = A.drawer({
      title: draft ? t('comms.detail.edit') : t('comms.new'),
      subtitle: t('comms.channel'),
      wide: true,
      body: form,
      footer: [
        el('button', {
          class: 'ghost-button',
          type: 'button',
          text: t('action.cancel'),
          onclick: () => close(),
        }),
        saveDraft,
        publish,
      ],
    });
    async function save() {
      if (!form.reportValidity()) return null;
      return A.rpc('platform_save_announcement', {
        p_id: draft?.id || null,
        p_title: title.value,
        p_body: body.value,
        p_kind: kind.value,
        p_audience: audience.value,
        p_organization: audience.value === 'organization' ? organization.value : null,
        p_template: templateSelect.value || null,
        p_expires_at: expires.value ? new Date(expires.value).toISOString() : null,
      });
    }
    saveDraft.addEventListener('click', async () => {
      saveDraft.disabled = true;
      try {
        if (await save()) {
          A.toast(t('comms.form.saved'));
          close();
          activeTab = 'drafts';
          await refresh();
        }
      } catch (error) {
        A.toast(error.message, 'error');
      } finally {
        saveDraft.disabled = false;
      }
    });
    publish.addEventListener('click', async () => {
      if (!form.reportValidity()) return;
      const audienceText =
        audience.value === 'organization'
          ? organization.selectedOptions[0]?.textContent
          : t('comms.audience.all_customers');
      const confirmed = await A.confirmAction({
        title: t('comms.form.publish'),
        message: t('comms.form.publishConfirm', { title: title.value, audience: audienceText }),
        confirmLabel: t('comms.form.publish'),
      });
      if (!confirmed) return;
      publish.disabled = true;
      try {
        const saved = await save();
        if (!saved) return;
        const published = await A.rpc('platform_publish_announcement', { p_id: saved.id });
        A.toast(t('comms.form.published', { count: published.recipient_count ?? 0 }));
        close();
        activeTab = 'published';
        await refresh();
      } catch (error) {
        A.toast(error.message, 'error');
      } finally {
        publish.disabled = false;
      }
    });
  }

  async function openAnnouncement(row) {
    const full =
      (await A.rest(`platform_announcements?id=eq.${row.id}&select=*`).catch(() => []))[0] || row;
    if (row.status === 'draft') {
      openCompose({ draft: { ...full, organization_id: row.organization_id } });
      return;
    }
    const footer = [];
    if (row.status === 'published') {
      footer.push(
        el('button', {
          class: 'danger-button',
          type: 'button',
          text: t('comms.detail.withdraw'),
          onclick: async () => {
            const confirmed = await A.confirmAction({
              title: t('comms.detail.withdraw'),
              message: t('comms.detail.withdrawConfirm'),
              confirmLabel: t('comms.detail.withdraw'),
              tone: 'danger',
            });
            if (!confirmed) return;
            try {
              await A.rpc('platform_withdraw_announcement', { p_id: row.id });
              A.toast(t('comms.detail.withdrawn'));
              close();
              await refresh();
            } catch (error) {
              A.toast(error.message, 'error');
            }
          },
        }),
      );
    }
    const { close } = A.drawer({
      title: row.title,
      subtitle: `${audienceLabel(row)} · ${t(`comms.status.${effectiveStatus(row)}`)}`,
      wide: true,
      body: [
        el('dl', { class: 'facts' }, [
          fact(t('comms.col.validity'), validity(row)),
          fact(t('comms.col.reads'), readsLabel(row)),
          fact(t('comms.form.kind'), t(`comms.kind.${row.kind}`, row.kind)),
        ]),
        preview(full.title, full.body, row.kind),
      ],
      footer,
    });
  }

  function fact(name, value) {
    return el('div', {}, [el('dt', { text: name }), el('dd', {}, [value])]);
  }

  function openTemplate(template) {
    const name = el('input', {
      required: true,
      minlength: '3',
      maxlength: '80',
      value: template?.name || '',
    });
    const title = el('input', {
      required: true,
      minlength: '3',
      maxlength: '140',
      value: template?.title || '',
    });
    const body = el('textarea', { rows: '6', required: true, minlength: '3', maxlength: '4000' }, [
      template?.body || '',
    ]);
    const form = el('form', { class: 'admin-form', id: 'template-form' }, [
      A.field({ label: t('comms.template.name'), full: true, control: name }),
      A.field({ label: t('comms.form.title'), full: true, control: title }),
      A.field({ label: t('comms.form.body'), full: true, control: body }),
    ]);
    const submit = el('button', {
      class: 'primary-button',
      type: 'submit',
      form: 'template-form',
      text: t('action.save'),
    });
    const { close } = A.drawer({
      title: template ? `${t('comms.template.title')} · ${template.name}` : t('comms.newTemplate'),
      body: form,
      footer: [
        el('button', {
          class: 'secondary-button',
          type: 'button',
          text: t('action.cancel'),
          onclick: () => close(),
        }),
        submit,
      ],
    });
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      submit.disabled = true;
      try {
        await A.rpc('platform_save_message_template', {
          p_id: template?.id || null,
          p_name: name.value,
          p_title: title.value,
          p_body: body.value,
        });
        A.toast(t('comms.template.saved'));
        close();
        activeTab = 'templates';
        await refresh();
      } catch (error) {
        A.toast(error.message, 'error');
        submit.disabled = false;
      }
    });
  }

  async function refresh() {
    await A.load(
      panel,
      () =>
        Promise.all([
          A.rpc('platform_list_announcements'),
          A.rpc('platform_list_message_templates'),
        ]),
      ([announcementRows, templateRows]) => {
        announcements = announcementRows;
        templates = templateRows;
        renderKpis();
        renderTabs();
        renderPanel();
        return null;
      },
    );
  }

  A.mountShell({
    titleKey: 'comms.title',
    subtitleKey: 'comms.subtitle',
    actions: [
      el('button', {
        class: 'secondary-button',
        type: 'button',
        text: t('comms.newTemplate'),
        onclick: () => openTemplate(null),
      }),
      el('button', {
        class: 'primary-button',
        type: 'button',
        text: t('comms.new'),
        onclick: () => openCompose({}),
      }),
    ],
  });
  document
    .querySelector('#page-content')
    .append(
      el('p', { class: 'notice', style: 'margin-bottom:1.25rem', text: t('comms.channel') }),
      kpis,
      A.section({ title: t('comms.title'), body: [tabArea, panel] }),
    );
  refresh();
})();
