// Configuración comercial (CR-C, CR-B, CR-D01, CR-D04, CR-D05). Business data, receiving accounts,
// legal documents and their acceptance mode, financial providers and the admin audit trail.
(function () {
  const A = window.HabittaAdmin;
  const { el, t } = A;
  A.addStrings({
    es: {
      'settings.title': 'Configuración',
      'settings.subtitle':
        'Datos del negocio, cuentas de cobro, documentos legales, proveedores financieros e historial.',
      'settings.tab.business': 'Negocio',
      'settings.tab.accounts': 'Cuentas de cobro',
      'settings.tab.legal': 'Documentos legales',
      'settings.tab.providers': 'Proveedores financieros',
      'settings.tab.audit': 'Historial',
      'settings.entity_pending':
        'La empresa todavía no está constituida. Los datos legales quedan vacíos hasta formalizarla (CR-D01).',
      'settings.legal_warning':
        'Publicar un documento lo vuelve inmutable, pero no exige aceptarlo. La aceptación solo se registra si aquí el modo es «enforced» y además el Worker de ese entorno lo permite. En producción sigue apagada hasta tener textos definitivos aprobados.',
      'settings.legal_mode': 'Modo de aceptación',
      'settings.retention':
        'Retención de evidencia tras borrar la cuenta (días; vacío = pendiente de revisión legal)',
      'settings.user_agent': 'Guardar el navegador como evidencia (mínimo, sin huella digital)',
      'settings.new_draft': 'Nuevo borrador',
      'settings.publish': 'Publicar',
      'settings.retire': 'Retirar',
      'settings.providers_note':
        'Cada condominio conecta su propia cuenta desde la app. La activación real (F5) requiere la empresa constituida, la aprobación de Stripe y tu autorización.',
    },
    en: {
      'settings.title': 'Settings',
      'settings.subtitle':
        'Business data, receiving accounts, legal documents, financial providers and history.',
      'settings.tab.business': 'Business',
      'settings.tab.accounts': 'Receiving accounts',
      'settings.tab.legal': 'Legal documents',
      'settings.tab.providers': 'Financial providers',
      'settings.tab.audit': 'History',
      'settings.entity_pending':
        'The company is not incorporated yet. Legal data stays empty until it is (CR-D01).',
      'settings.legal_warning':
        'Publishing freezes a document but does not require accepting it. Acceptance is recorded only when this mode is "enforced" and the Worker of that environment also allows it. Production stays off until final approved texts exist.',
      'settings.legal_mode': 'Acceptance mode',
      'settings.retention':
        'Evidence retention after account deletion (days; empty = pending legal review)',
      'settings.user_agent': 'Store the browser as evidence (minimal, no fingerprinting)',
      'settings.new_draft': 'New draft',
      'settings.publish': 'Publish',
      'settings.retire': 'Retire',
      'settings.providers_note':
        'Each condominium connects its own account from the app. Real activation (F5) needs the incorporated company, Stripe approval and your authorization.',
    },
  });

  A.mountShell({ titleKey: 'settings.title', subtitleKey: 'settings.subtitle' });
  const main = document.querySelector('#platform-main');
  const tabs = ['business', 'accounts', 'legal', 'providers', 'audit'];
  const tabBar = el('div', { class: 'tab-bar', role: 'tablist' });
  const panel = el('section', { class: 'page-section', role: 'tabpanel' });
  main.append(tabBar, panel);

  const params = new URLSearchParams(window.location.search);
  let active = tabs.includes(params.get('tab')) ? params.get('tab') : 'business';

  function renderTabs() {
    tabBar.replaceChildren(
      ...tabs.map((tab) =>
        el('button', {
          type: 'button',
          role: 'tab',
          'aria-selected': tab === active ? 'true' : 'false',
          text: t(`settings.tab.${tab}`),
          onclick: () => {
            active = tab;
            history.replaceState(null, '', `?tab=${tab}`);
            renderTabs();
            void renderPanel();
          },
        }),
      ),
    );
  }

  const field = (label, input, full = false) =>
    el('label', { class: full ? 'full' : null }, [label, input]);
  const table = (rows) =>
    el('div', { class: 'admin-table-wrap' }, [
      el('table', { class: 'admin-table' }, [el('tbody', {}, rows)]),
    ]);
  const save = async (fn) => {
    try {
      await fn();
      A.toast(t('state.saved'));
      await renderPanel();
    } catch (e) {
      A.toast(e.message, 'error');
    }
  };

  async function business() {
    const s = await A.rpc('platform_get_business_settings');
    const form = el('form', { class: 'admin-form' }, [
      field(
        'Nombre comercial',
        el('input', { name: 'business_display_name', value: s.business_display_name }),
      ),
      field(
        'Estado de la empresa',
        el('select', { name: 'legal_entity_status' }, [
          el('option', {
            value: 'pending_incorporation',
            text: 'Pendiente de constitución',
            selected: s.legal_entity_status === 'pending_incorporation',
          }),
          el('option', {
            value: 'incorporated',
            text: 'Constituida',
            selected: s.legal_entity_status === 'incorporated',
          }),
        ]),
      ),
      field(
        'Razón social',
        el('input', { name: 'legal_entity_name', value: s.legal_entity_name ?? '' }),
      ),
      field(
        'Identificación fiscal',
        el('input', { name: 'tax_identifier', value: s.tax_identifier ?? '' }),
      ),
      field(
        'Domicilio legal',
        el('input', { name: 'legal_address', value: s.legal_address ?? '' }),
        true,
      ),
      field(
        'Correo de soporte',
        el('input', { name: 'support_email', type: 'email', value: s.support_email ?? '' }),
      ),
      field(
        'Correo comercial',
        el('input', { name: 'sales_email', type: 'email', value: s.sales_email ?? '' }),
      ),
      field(
        'Correo de privacidad',
        el('input', { name: 'privacy_email', type: 'email', value: s.privacy_email ?? '' }),
      ),
      field(
        'Moneda por defecto',
        el('input', { name: 'default_currency', maxlength: '3', value: s.default_currency }),
      ),
      field(
        'Días para vencer una factura',
        el('input', {
          name: 'invoice_due_days',
          type: 'number',
          min: '0',
          max: '90',
          value: s.invoice_due_days,
        }),
      ),
      field('Prefijo de factura', el('input', { name: 'invoice_prefix', value: s.invoice_prefix })),
      field(
        'Política de cancelación',
        el('textarea', { name: 'cancellation_policy' }, [s.cancellation_policy ?? '']),
        true,
      ),
      field(
        'Condiciones de pago',
        el('textarea', { name: 'payment_terms' }, [s.payment_terms ?? '']),
        true,
      ),
      el('div', { class: 'form-actions' }, [
        el('button', { class: 'primary-button', type: 'submit', text: t('action.save') }),
      ]),
    ]);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const values = Object.fromEntries(new FormData(form));
      values.invoice_due_days = Number(values.invoice_due_days);
      void save(() => A.rpc('platform_update_business_settings', { p_settings: values }));
    });
    return [
      s.legal_entity_status === 'pending_incorporation'
        ? el('p', { class: 'notice notice--warning', text: t('settings.entity_pending') })
        : null,
      form,
    ];
  }

  async function accounts() {
    const rows = await A.rpc('platform_list_collection_accounts');
    const form = el('form', { class: 'admin-form' }, [
      field('Nombre', el('input', { name: 'label', required: true })),
      field(
        'Método',
        el(
          'select',
          { name: 'method' },
          [
            'bank_transfer',
            'international_transfer',
            'zelle',
            'cash',
            'card_provider',
            'other',
          ].map((m) => el('option', { value: m, text: m })),
        ),
      ),
      field(
        'Moneda',
        el('input', { name: 'currency', maxlength: '3', value: 'USD', required: true }),
      ),
      field('Instrucciones para el cliente', el('textarea', { name: 'instructions' }), true),
      el('div', { class: 'form-actions' }, [
        el('button', { class: 'primary-button', type: 'submit', text: t('action.save') }),
      ]),
    ]);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const d = new FormData(form);
      void save(() =>
        A.rpc('platform_save_collection_account', {
          p_id: null,
          p_label: d.get('label'),
          p_method: d.get('method'),
          p_currency: d.get('currency'),
          p_instructions: d.get('instructions'),
          p_is_active: true,
        }),
      );
    });
    const accountRows = rows.map((a) =>
      el('tr', {}, [
        el('td', { text: a.label }),
        el('td', { text: a.method }),
        el('td', { text: a.currency }),
        el('td', {}, [
          A.badge(a.is_active ? 'activa' : 'inactiva', a.is_active ? 'success' : 'neutral'),
        ]),
        el('td', {}, [
          el('button', {
            class: 'ghost-button',
            type: 'button',
            text: a.is_active ? 'Desactivar' : 'Activar',
            onclick: () =>
              save(() =>
                A.rpc('platform_save_collection_account', {
                  p_id: a.id,
                  p_label: a.label,
                  p_method: a.method,
                  p_currency: a.currency,
                  p_instructions: a.instructions,
                  p_is_active: !a.is_active,
                }),
              ),
          }),
        ]),
      ]),
    );
    return [table(accountRows), el('h3', { text: 'Nueva cuenta' }), form];
  }

  async function legal() {
    const [docs, settings] = await Promise.all([
      A.rpc('platform_list_legal_documents'),
      A.rpc('platform_get_legal_settings'),
    ]);
    const settingsForm = el('form', { class: 'admin-form' }, [
      field(
        t('settings.legal_mode'),
        el(
          'select',
          { name: 'mode' },
          ['off', 'preview', 'enforced'].map((m) =>
            el('option', { value: m, text: m, selected: settings.acceptance_enforcement === m }),
          ),
        ),
      ),
      field(
        t('settings.retention'),
        el('input', {
          name: 'retention',
          type: 'number',
          min: '1',
          max: '3650',
          value: settings.evidence_retention_days ?? '',
        }),
      ),
      el('label', { class: 'check full' }, [
        el('input', { type: 'checkbox', name: 'ua', checked: settings.store_user_agent }),
        t('settings.user_agent'),
      ]),
      el('div', { class: 'form-actions' }, [
        el('button', { class: 'secondary-button', type: 'submit', text: t('action.save') }),
      ]),
    ]);
    settingsForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const d = new FormData(settingsForm);
      void save(() =>
        A.rpc('platform_update_legal_settings', {
          p_acceptance_enforcement: d.get('mode'),
          p_evidence_retention_days: d.get('retention') ? Number(d.get('retention')) : null,
          p_store_user_agent: d.get('ua') === 'on',
        }),
      );
    });
    const editor = el('div');
    const openEditor = async (id) => {
      const doc = id ? await A.rpc('platform_get_legal_document', { p_id: id }) : null;
      const readOnly = doc && doc.status !== 'draft';
      const form = el('form', { class: 'admin-form' }, [
        field(
          'Tipo',
          el('select', { name: 'kind', disabled: readOnly }, [
            el('option', {
              value: 'terms',
              text: 'Términos y condiciones',
              selected: doc?.kind === 'terms',
            }),
            el('option', {
              value: 'privacy',
              text: 'Política de privacidad',
              selected: doc?.kind === 'privacy',
            }),
          ]),
        ),
        field(
          'Idioma',
          el('select', { name: 'language', disabled: readOnly }, [
            el('option', { value: 'es', text: 'es', selected: doc?.language !== 'en' }),
            el('option', { value: 'en', text: 'en', selected: doc?.language === 'en' }),
          ]),
        ),
        field(
          'Versión',
          el('input', {
            name: 'version',
            required: true,
            pattern: '[0-9]{1,3}\\.[0-9]{1,3}(\\.[0-9]{1,3})?',
            value: doc?.version ?? '0.1',
            readonly: readOnly,
          }),
        ),
        field(
          'Título',
          el('input', {
            name: 'title',
            required: true,
            value: doc?.title ?? '',
            readonly: readOnly,
          }),
        ),
        field(
          'Texto (Markdown)',
          el('textarea', { name: 'body', required: true, rows: '18', readonly: readOnly }, [
            doc?.body_markdown ?? '',
          ]),
          true,
        ),
        field(
          'Resumen de cambios',
          el('input', { name: 'summary', value: doc?.change_summary ?? '', readonly: readOnly }),
          true,
        ),
        el('label', { class: 'check full' }, [
          el('input', {
            type: 'checkbox',
            name: 'reaccept',
            checked: doc?.requires_reacceptance ?? false,
            disabled: readOnly,
          }),
          'Pedir nueva aceptación a quienes aceptaron una versión anterior',
        ]),
        readOnly
          ? el('p', { class: 'full muted', text: `Huella sha256: ${doc.content_sha256}` })
          : el('div', { class: 'form-actions' }, [
              el('button', { class: 'primary-button', type: 'submit', text: t('action.save') }),
            ]),
      ]);
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        const d = new FormData(form);
        void save(() =>
          A.rpc('platform_save_legal_document_draft', {
            p_id: doc?.id ?? null,
            p_kind: d.get('kind'),
            p_language: d.get('language'),
            p_version: d.get('version'),
            p_title: d.get('title'),
            p_body_markdown: d.get('body'),
            p_change_summary: d.get('summary') || null,
            p_requires_reacceptance: d.get('reaccept') === 'on',
          }),
        );
      });
      editor.replaceChildren(
        el('h3', { text: doc ? `${doc.title} · ${doc.version}` : t('settings.new_draft') }),
        form,
      );
    };
    const publish = (doc) => {
      const when = window.prompt(
        'Fecha y hora de entrada en vigor (AAAA-MM-DD HH:MM, vacío = ahora). Publicar es irreversible.',
        '',
      );
      if (when === null) return;
      void save(() =>
        A.rpc('platform_publish_legal_document', {
          p_id: doc.id,
          p_effective_at: when ? new Date(when.replace(' ', 'T')).toISOString() : null,
        }),
      );
    };
    return [
      el('p', { class: 'notice notice--warning', text: t('settings.legal_warning') }),
      settingsForm,
      el('header', {}, [
        el('h3', { text: t('settings.tab.legal') }),
        el('button', {
          class: 'secondary-button',
          type: 'button',
          text: t('settings.new_draft'),
          onclick: () => openEditor(null),
        }),
      ]),
      el('div', { class: 'admin-table-wrap' }, [
        el('table', { class: 'admin-table' }, [
          el(
            'tbody',
            {},
            docs.map((d) =>
              el('tr', {}, [
                el('td', {}, [
                  el('strong', { text: d.title }),
                  el('br'),
                  el('small', {
                    class: 'muted',
                    text: `${d.kind} · ${d.language} · v${d.version}`,
                  }),
                ]),
                el('td', {}, [
                  A.badge(
                    d.lifecycle_state,
                    {
                      draft: 'neutral',
                      scheduled: 'info',
                      current: 'success',
                      superseded: 'neutral',
                      retired: 'danger',
                    }[d.lifecycle_state],
                  ),
                ]),
                el('td', { text: d.effective_at ? A.formatDate(d.effective_at, true) : '—' }),
                el('td', { class: 'numeric', text: String(d.acceptance_count) }),
                el('td', {}, [
                  el('button', {
                    class: 'ghost-button',
                    type: 'button',
                    text: d.status === 'draft' ? 'Editar' : 'Ver',
                    onclick: () => openEditor(d.id),
                  }),
                  d.status === 'draft'
                    ? el('button', {
                        class: 'secondary-button',
                        type: 'button',
                        text: t('settings.publish'),
                        onclick: () => publish(d),
                      })
                    : null,
                  d.status === 'published'
                    ? el('button', {
                        class: 'ghost-button',
                        type: 'button',
                        text: t('settings.retire'),
                        onclick: () =>
                          window.confirm('¿Retirar este documento?') &&
                          save(() => A.rpc('platform_retire_legal_document', { p_id: d.id })),
                      })
                    : null,
                ]),
              ]),
            ),
          ),
        ]),
      ]),
      editor,
    ];
  }

  async function providers() {
    const rows = await A.rest('payment_provider_definitions?select=*');
    return [
      el('p', { class: 'notice', text: t('settings.providers_note') }),
      el('div', { class: 'admin-table-wrap' }, [
        el('table', { class: 'admin-table' }, [
          el(
            'tbody',
            {},
            rows.map((p) =>
              el('tr', {}, [
                el('td', { text: p.display_name }),
                el('td', { text: p.charge_model }),
                el('td', { text: p.country_policy }),
                el('td', {}, [
                  A.badge(
                    p.availability,
                    p.availability === 'live'
                      ? 'success'
                      : p.availability === 'test_only'
                        ? 'info'
                        : 'neutral',
                  ),
                ]),
                el('td', {}, [
                  el('a', {
                    href: p.documentation_url,
                    target: '_blank',
                    rel: 'noopener',
                    text: 'Documentación',
                  }),
                ]),
              ]),
            ),
          ),
        ]),
      ]),
    ];
  }

  async function audit() {
    const rows = await A.rpc('platform_list_audit_events', {
      p_target_type: null,
      p_target_id: null,
      p_limit: 100,
      p_before: null,
    });
    return [
      el('div', { class: 'admin-table-wrap' }, [
        el('table', { class: 'admin-table' }, [
          el(
            'tbody',
            {},
            rows.map((e) =>
              el('tr', {}, [
                el('td', { text: A.formatDate(e.created_at, true) }),
                el('td', { text: e.action }),
                el('td', { text: `${e.target_type}${e.summary ? ' · ' + e.summary : ''}` }),
              ]),
            ),
          ),
        ]),
      ]),
    ];
  }

  async function renderPanel() {
    panel.replaceChildren(el('p', { text: t('state.loading') }));
    try {
      const content = await { business, accounts, legal, providers, audit }[active]();
      panel.replaceChildren(...content.filter(Boolean));
    } catch (error) {
      panel.replaceChildren(el('p', { class: 'notice notice--danger', text: error.message }));
    }
  }

  if (A.requireSession()) {
    renderTabs();
    void renderPanel();
  }
})();
