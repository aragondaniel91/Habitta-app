// Configuración (CR-C, Super Admin V2). Organised by category. Credentials and secrets live only
// in the Worker's environment: Integraciones reports whether they are configured, never their
// values. Legal data cannot be recorded while the company is pending incorporation (CR-D01).
(function () {
  const A = window.HabittaAdmin;
  const { el, t } = A;

  A.addStrings({
    es: {
      'settings.title': 'Configuración',
      'settings.subtitle':
        'Datos de Habitta, reglas comerciales, cobro, integraciones, documentos legales y seguridad.',
      'settings.tab.company': 'Empresa',
      'settings.tab.commercial': 'Comercial',
      'settings.tab.billing': 'Facturación',
      'settings.tab.accounts': 'Cuentas de cobro',
      'settings.tab.integrations': 'Integraciones',
      'settings.tab.legal': 'Documentos legales',
      'settings.tab.preferences': 'Preferencias',
      'settings.tab.security': 'Seguridad e historial',
      'settings.saved': 'Configuración guardada.',
      'settings.company.name': 'Nombre comercial',
      'settings.company.status': 'Situación legal',
      'settings.company.pending': 'En constitución',
      'settings.company.incorporated': 'Constituida',
      'settings.company.legalName': 'Razón social',
      'settings.company.taxId': 'Identificación fiscal',
      'settings.company.address': 'Dirección legal',
      'settings.company.pendingNote':
        'Mientras la empresa esté en constitución, Habitta no registra razón social, identificación fiscal ni dirección legal, y no se presenta como entidad registrada.',
      'settings.company.support': 'Correo de soporte',
      'settings.company.sales': 'Correo comercial',
      'settings.company.privacy': 'Correo de privacidad',
      'settings.commercial.trial': 'Duración de la prueba gratuita (días)',
      'settings.commercial.trial.hint': 'Entre 7 y 90. Solo afecta a las pruebas nuevas.',
      'settings.commercial.cancellation': 'Política de cancelación',
      'settings.commercial.terms': 'Condiciones de pago',
      'settings.commercial.plans': 'Precios y funcionalidades se gestionan en Planes y precios.',
      'settings.billing.currency': 'Moneda por defecto',
      'settings.billing.due': 'Plazo de vencimiento (días)',
      'settings.billing.prefix': 'Prefijo de numeración',
      'settings.billing.note':
        'Los documentos de cobro no son facturas fiscales. La numeración es correlativa por año.',
      'settings.accounts.new': 'Nueva cuenta de cobro',
      'settings.accounts.hint':
        'Cuentas donde Habitta recibe los pagos de sus clientes. Nunca se usan para dinero de los condominios.',
      'settings.accounts.empty': 'No hay cuentas de cobro',
      'settings.accounts.empty.text':
        'Agrega la cuenta donde recibes transferencias para registrarla en cada pago.',
      'settings.accounts.label': 'Nombre',
      'settings.accounts.method': 'Método',
      'settings.accounts.currency': 'Moneda',
      'settings.accounts.instructions': 'Instrucciones de pago',
      'settings.accounts.active': 'Activa',
      'settings.accounts.saved': 'Cuenta de cobro guardada.',
      'settings.integrations.note':
        'Las credenciales se guardan como secretos del Worker en Cloudflare. Esta consola solo muestra si están configuradas; nunca su valor.',
      'settings.integrations.email': 'Correo transaccional',
      'settings.integrations.billing': 'Stripe Billing (suscripciones de Habitta)',
      'settings.integrations.connect': 'Stripe Connect (cobros de los condominios)',
      'settings.integrations.storage': 'Almacenamiento R2',
      'settings.integrations.legal': 'Aceptación legal en el Worker',
      'settings.integrations.health': 'Ver el estado en Salud de la plataforma',
      'settings.legal.new': 'Nuevo borrador',
      'settings.legal.acceptance': 'Aceptación de términos',
      'settings.legal.enforcement': 'Exigencia',
      'settings.legal.enforcement.off': 'Desactivada',
      'settings.legal.enforcement.preview': 'Vista previa (no bloquea)',
      'settings.legal.enforcement.enforced': 'Obligatoria',
      'settings.legal.enforcement.hint':
        'Obligatoria requiere Términos y Privacidad vigentes. El Worker también debe permitirlo.',
      'settings.legal.retention': 'Retención de evidencia (días)',
      'settings.legal.retention.hint':
        'Vacío: sin período aprobado; la evidencia de una cuenta eliminada se borra con ella.',
      'settings.legal.userAgent': 'Guardar el navegador usado al aceptar',
      'settings.legal.docs': 'Versiones',
      'settings.legal.empty': 'No hay documentos legales',
      'settings.legal.empty.text':
        'Crea un borrador de Términos o de Privacidad. Los borradores nunca se muestran a los usuarios.',
      'settings.legal.kind.terms': 'Términos y condiciones',
      'settings.legal.kind.privacy': 'Política de privacidad',
      'settings.legal.state.draft': 'Borrador',
      'settings.legal.state.scheduled': 'Programado',
      'settings.legal.state.current': 'Vigente',
      'settings.legal.state.superseded': 'Reemplazado',
      'settings.legal.state.retired': 'Retirado',
      'settings.legal.col.document': 'Documento',
      'settings.legal.col.version': 'Versión',
      'settings.legal.col.state': 'Estado',
      'settings.legal.col.effective': 'Vigente desde',
      'settings.legal.col.acceptances': 'Aceptaciones',
      'settings.legal.form.kind': 'Documento',
      'settings.legal.form.language': 'Idioma',
      'settings.legal.form.version': 'Versión',
      'settings.legal.form.title': 'Título',
      'settings.legal.form.body': 'Texto (Markdown)',
      'settings.legal.form.summary': 'Resumen de cambios',
      'settings.legal.form.reaccept':
        'Pedir nueva aceptación a quienes aceptaron una versión anterior',
      'settings.legal.form.saved': 'Borrador guardado.',
      'settings.legal.publish': 'Publicar',
      'settings.legal.publish.date': 'Vigente desde',
      'settings.legal.publish.hint':
        'Vacío: desde ahora. Una versión publicada no se puede editar.',
      'settings.legal.publish.confirm':
        'Publicar {title} v{version}. Será el texto oficial visible en mihabitta.com y no se podrá editar.',
      'settings.legal.published': 'Documento publicado.',
      'settings.legal.retire': 'Retirar',
      'settings.legal.retired': 'Documento retirado.',
      'settings.legal.retire.confirm':
        'Retirar {title} v{version}. Dejará de mostrarse si es la versión vigente.',
      'settings.legal.edit': 'Editar borrador',
      'settings.preferences.language': 'Idioma de la consola',
      'settings.preferences.language.hint':
        'Se guarda en este navegador. Fechas y montos siguen el idioma elegido.',
      'settings.preferences.apply': 'Aplicar idioma',
      'settings.security.note':
        'Tu sesión se guarda solo en esta pestaña y vence al cerrarla. Todas las acciones de Super Admin quedan en el historial.',
      'settings.security.history': 'Historial de acciones de Super Admin',
      'settings.security.filter': 'Tipo de registro',
      'settings.security.empty': 'Sin acciones registradas',
      'settings.security.col.when': 'Fecha',
      'settings.security.col.action': 'Acción',
      'settings.security.col.summary': 'Detalle',
    },
    en: {
      'settings.title': 'Settings',
      'settings.subtitle':
        'Habitta details, commercial rules, billing, integrations, legal documents and security.',
      'settings.tab.company': 'Company',
      'settings.tab.commercial': 'Commercial',
      'settings.tab.billing': 'Billing',
      'settings.tab.accounts': 'Receiving accounts',
      'settings.tab.integrations': 'Integrations',
      'settings.tab.legal': 'Legal documents',
      'settings.tab.preferences': 'Preferences',
      'settings.tab.security': 'Security & history',
      'settings.saved': 'Settings saved.',
      'settings.company.name': 'Trade name',
      'settings.company.status': 'Legal status',
      'settings.company.pending': 'Pending incorporation',
      'settings.company.incorporated': 'Incorporated',
      'settings.company.legalName': 'Legal name',
      'settings.company.taxId': 'Tax ID',
      'settings.company.address': 'Legal address',
      'settings.company.pendingNote':
        'While the company is pending incorporation, Habitta records no legal name, tax ID or legal address, and does not present itself as a registered entity.',
      'settings.company.support': 'Support email',
      'settings.company.sales': 'Sales email',
      'settings.company.privacy': 'Privacy email',
      'settings.commercial.trial': 'Free-trial length (days)',
      'settings.commercial.trial.hint': 'Between 7 and 90. Only affects new trials.',
      'settings.commercial.cancellation': 'Cancellation policy',
      'settings.commercial.terms': 'Payment terms',
      'settings.commercial.plans': 'Prices and features are managed in Plans & pricing.',
      'settings.billing.currency': 'Default currency',
      'settings.billing.due': 'Payment term (days)',
      'settings.billing.prefix': 'Numbering prefix',
      'settings.billing.note':
        'Collection documents are not tax invoices. Numbering is sequential per year.',
      'settings.accounts.new': 'New receiving account',
      'settings.accounts.hint':
        'Accounts where Habitta receives its customers’ payments. Never used for condominium money.',
      'settings.accounts.empty': 'No receiving accounts',
      'settings.accounts.empty.text':
        'Add the account where you receive transfers so you can attach it to each payment.',
      'settings.accounts.label': 'Name',
      'settings.accounts.method': 'Method',
      'settings.accounts.currency': 'Currency',
      'settings.accounts.instructions': 'Payment instructions',
      'settings.accounts.active': 'Active',
      'settings.accounts.saved': 'Receiving account saved.',
      'settings.integrations.note':
        'Credentials are kept as Worker secrets in Cloudflare. This console only shows whether they are configured, never their value.',
      'settings.integrations.email': 'Transactional email',
      'settings.integrations.billing': 'Stripe Billing (Habitta subscriptions)',
      'settings.integrations.connect': 'Stripe Connect (condominium collections)',
      'settings.integrations.storage': 'R2 storage',
      'settings.integrations.legal': 'Legal acceptance in the Worker',
      'settings.integrations.health': 'See the status in Platform health',
      'settings.legal.new': 'New draft',
      'settings.legal.acceptance': 'Terms acceptance',
      'settings.legal.enforcement': 'Enforcement',
      'settings.legal.enforcement.off': 'Off',
      'settings.legal.enforcement.preview': 'Preview (does not block)',
      'settings.legal.enforcement.enforced': 'Required',
      'settings.legal.enforcement.hint':
        'Required needs current Terms and Privacy. The Worker must allow it too.',
      'settings.legal.retention': 'Evidence retention (days)',
      'settings.legal.retention.hint':
        'Empty: no approved period; evidence of a deleted account is purged with it.',
      'settings.legal.userAgent': 'Store the browser used when accepting',
      'settings.legal.docs': 'Versions',
      'settings.legal.empty': 'No legal documents',
      'settings.legal.empty.text':
        'Create a Terms or Privacy draft. Drafts are never shown to users.',
      'settings.legal.kind.terms': 'Terms and conditions',
      'settings.legal.kind.privacy': 'Privacy policy',
      'settings.legal.state.draft': 'Draft',
      'settings.legal.state.scheduled': 'Scheduled',
      'settings.legal.state.current': 'Current',
      'settings.legal.state.superseded': 'Superseded',
      'settings.legal.state.retired': 'Retired',
      'settings.legal.col.document': 'Document',
      'settings.legal.col.version': 'Version',
      'settings.legal.col.state': 'Status',
      'settings.legal.col.effective': 'Effective from',
      'settings.legal.col.acceptances': 'Acceptances',
      'settings.legal.form.kind': 'Document',
      'settings.legal.form.language': 'Language',
      'settings.legal.form.version': 'Version',
      'settings.legal.form.title': 'Title',
      'settings.legal.form.body': 'Text (Markdown)',
      'settings.legal.form.summary': 'Summary of changes',
      'settings.legal.form.reaccept': 'Ask people who accepted an earlier version to accept again',
      'settings.legal.form.saved': 'Draft saved.',
      'settings.legal.publish': 'Publish',
      'settings.legal.publish.date': 'Effective from',
      'settings.legal.publish.hint': 'Empty: from now. A published version cannot be edited.',
      'settings.legal.publish.confirm':
        'Publish {title} v{version}. It becomes the official text shown on mihabitta.com and cannot be edited.',
      'settings.legal.published': 'Document published.',
      'settings.legal.retire': 'Retire',
      'settings.legal.retired': 'Document retired.',
      'settings.legal.retire.confirm':
        'Retire {title} v{version}. It stops showing if it is the current version.',
      'settings.legal.edit': 'Edit draft',
      'settings.preferences.language': 'Console language',
      'settings.preferences.language.hint':
        'Saved in this browser. Dates and amounts follow the chosen language.',
      'settings.preferences.apply': 'Apply language',
      'settings.security.note':
        'Your session is kept only in this tab and ends when you close it. Every Super Admin action is recorded in the history.',
      'settings.security.history': 'Super Admin action history',
      'settings.security.filter': 'Record type',
      'settings.security.empty': 'No recorded actions',
      'settings.security.col.when': 'Date',
      'settings.security.col.action': 'Action',
      'settings.security.col.summary': 'Detail',
    },
  });

  const TABS = [
    'company',
    'commercial',
    'billing',
    'accounts',
    'integrations',
    'legal',
    'preferences',
    'security',
  ];
  const METHODS = [
    'bank_transfer',
    'international_transfer',
    'zelle',
    'cash',
    'card_provider',
    'other',
  ];
  const METHOD_LABELS = {
    es: {
      bank_transfer: 'Transferencia bancaria',
      international_transfer: 'Transferencia internacional',
      zelle: 'Zelle',
      cash: 'Efectivo',
      card_provider: 'Proveedor de tarjetas',
      other: 'Otro',
    },
    en: {
      bank_transfer: 'Bank transfer',
      international_transfer: 'International transfer',
      zelle: 'Zelle',
      cash: 'Cash',
      card_provider: 'Card provider',
      other: 'Other',
    },
  };
  const LEGAL_TONES = {
    draft: 'neutral',
    scheduled: 'info',
    current: 'success',
    superseded: 'neutral',
    retired: 'neutral',
  };
  let active = TABS.includes(A.params().get('tab')) ? A.params().get('tab') : 'company';
  let business = null;

  const tabArea = el('div');
  const panel = el('div', { role: 'tabpanel' });
  const methodLabel = (method) => METHOD_LABELS[A.language][method] ?? method;

  function renderTabs() {
    tabArea.replaceChildren(
      A.tabs({
        label: t('settings.title'),
        active,
        items: TABS.map((id) => ({ id, label: t(`settings.tab.${id}`) })),
        onChange: (id) => {
          active = id;
          A.setParams({ tab: id === 'company' ? null : id });
          renderPanel();
        },
      }).element,
    );
  }

  function renderPanel() {
    panel.setAttribute('aria-labelledby', `tab-${active}`);
    const loaders = {
      company,
      commercial,
      billing,
      accounts,
      integrations,
      legal,
      preferences,
      security,
    };
    loaders[active]();
  }

  async function ensureBusiness() {
    if (!business) {
      const row = await A.rpc('platform_get_business_settings');
      business = Array.isArray(row) ? row[0] : row;
    }
    return business;
  }

  function settingsForm(fields, toPayload, extra) {
    const form = el('form', { class: 'admin-form' }, [
      ...fields,
      el('div', { class: 'form-actions full' }, [
        el('button', { class: 'primary-button', type: 'submit', text: t('action.save') }),
      ]),
    ]);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const submit = form.querySelector('[type=submit]');
      submit.disabled = true;
      try {
        const data = new FormData(form);
        if (extra) await extra(data);
        const payload = toPayload(data);
        if (payload && Object.keys(payload).length) {
          const row = await A.rpc('platform_update_business_settings', { p_settings: payload });
          business = Array.isArray(row) ? row[0] : row;
        }
        business = null;
        A.toast(t('settings.saved'));
        renderPanel();
      } catch (error) {
        A.toast(error.message, 'error');
        submit.disabled = false;
      }
    });
    return form;
  }

  const input = (name, value, props = {}) => el('input', { name, value: value ?? '', ...props });

  function company() {
    A.load(panel, ensureBusiness, (settings) => {
      const pending = settings.legal_entity_status === 'pending_incorporation';
      const status = A.select(
        [
          ['pending_incorporation', t('settings.company.pending')],
          ['incorporated', t('settings.company.incorporated')],
        ],
        settings.legal_entity_status,
        { name: 'legal_entity_status' },
      );
      const legalFields = [
        A.field({
          label: t('settings.company.legalName'),
          control: input('legal_entity_name', settings.legal_entity_name, {
            disabled: pending,
            maxlength: '160',
          }),
        }),
        A.field({
          label: t('settings.company.taxId'),
          control: input('tax_identifier', settings.tax_identifier, {
            disabled: pending,
            maxlength: '60',
          }),
        }),
        A.field({
          label: t('settings.company.address'),
          full: true,
          control: input('legal_address', settings.legal_address, {
            disabled: pending,
            maxlength: '300',
          }),
        }),
      ];
      status.addEventListener('change', () => {
        for (const control of panel.querySelectorAll(
          '[name=legal_entity_name],[name=tax_identifier],[name=legal_address]',
        ))
          control.disabled = status.value === 'pending_incorporation';
      });
      return [
        pending
          ? el('p', {
              class: 'notice notice--warning',
              style: 'margin-bottom:1rem',
              text: t('settings.company.pendingNote'),
            })
          : null,
        settingsForm(
          [
            A.field({
              label: t('settings.company.name'),
              control: input('business_display_name', settings.business_display_name, {
                required: true,
                maxlength: '120',
              }),
            }),
            A.field({ label: t('settings.company.status'), control: status }),
            ...legalFields,
            A.field({
              label: t('settings.company.support'),
              control: input('support_email', settings.support_email, { type: 'email' }),
            }),
            A.field({
              label: t('settings.company.sales'),
              control: input('sales_email', settings.sales_email, { type: 'email' }),
            }),
            A.field({
              label: t('settings.company.privacy'),
              control: input('privacy_email', settings.privacy_email, { type: 'email' }),
            }),
          ],
          (data) => {
            const payload = {
              business_display_name: data.get('business_display_name'),
              legal_entity_status: data.get('legal_entity_status'),
              support_email: data.get('support_email'),
              sales_email: data.get('sales_email'),
              privacy_email: data.get('privacy_email'),
            };
            if (data.get('legal_entity_status') === 'incorporated') {
              payload.legal_entity_name = data.get('legal_entity_name');
              payload.tax_identifier = data.get('tax_identifier');
              payload.legal_address = data.get('legal_address');
            }
            return payload;
          },
        ),
      ];
    });
  }

  function commercial() {
    A.load(panel, ensureBusiness, (settings) => [
      el('p', { class: 'notice', style: 'margin-bottom:1rem' }, [
        t('settings.commercial.plans'),
        ' ',
        el('a', { href: '/plans.html', text: t('nav.plans') }),
      ]),
      settingsForm(
        [
          A.field({
            label: t('settings.commercial.trial'),
            hint: t('settings.commercial.trial.hint'),
            control: input('trial_days', settings.trial_days ?? 30, {
              type: 'number',
              min: '7',
              max: '90',
              required: true,
            }),
          }),
          A.field({
            label: t('settings.commercial.cancellation'),
            full: true,
            control: el('textarea', { name: 'cancellation_policy', rows: '3', maxlength: '2000' }, [
              settings.cancellation_policy || '',
            ]),
          }),
          A.field({
            label: t('settings.commercial.terms'),
            full: true,
            control: el('textarea', { name: 'payment_terms', rows: '3', maxlength: '2000' }, [
              settings.payment_terms || '',
            ]),
          }),
        ],
        (data) => ({
          cancellation_policy: data.get('cancellation_policy'),
          payment_terms: data.get('payment_terms'),
        }),
        async (data) => {
          if (Number(data.get('trial_days')) !== Number(settings.trial_days ?? 30))
            await A.rpc('platform_set_trial_days', { p_days: Number(data.get('trial_days')) });
        },
      ),
    ]);
  }

  function billing() {
    A.load(panel, ensureBusiness, (settings) => [
      el('p', { class: 'notice', style: 'margin-bottom:1rem', text: t('settings.billing.note') }),
      settingsForm(
        [
          A.field({
            label: t('settings.billing.currency'),
            control: input('default_currency', settings.default_currency, {
              pattern: '[A-Za-z]{3}',
              maxlength: '3',
              required: true,
            }),
          }),
          A.field({
            label: t('settings.billing.due'),
            control: input('invoice_due_days', settings.invoice_due_days, {
              type: 'number',
              min: '0',
              max: '90',
              required: true,
            }),
          }),
          A.field({
            label: t('settings.billing.prefix'),
            control: input('invoice_prefix', settings.invoice_prefix, {
              maxlength: '10',
              required: true,
            }),
          }),
        ],
        (data) => ({
          default_currency: String(data.get('default_currency')).toUpperCase(),
          invoice_due_days: Number(data.get('invoice_due_days')),
          invoice_prefix: data.get('invoice_prefix'),
        }),
      ),
    ]);
  }

  function accounts() {
    A.load(
      panel,
      () => A.rpc('platform_list_collection_accounts'),
      (rows) => [
        el('div', { class: 'toolbar' }, [
          el('p', { class: 'section-note', style: 'margin:0', text: t('settings.accounts.hint') }),
          el('button', {
            class: 'primary-button',
            type: 'button',
            text: t('settings.accounts.new'),
            onclick: () => editAccount(null),
          }),
        ]),
        A.table({
          rows,
          onRowClick: editAccount,
          empty: {
            title: t('settings.accounts.empty'),
            text: t('settings.accounts.empty.text'),
            action: { label: t('settings.accounts.new'), onClick: () => editAccount(null) },
          },
          columns: [
            {
              label: t('settings.accounts.label'),
              render: (row) =>
                el('span', {}, [
                  el('span', { class: 'cell-title', text: row.label }),
                  el('span', { class: 'cell-sub', text: row.instructions || '' }),
                ]),
            },
            { label: t('settings.accounts.method'), render: (row) => methodLabel(row.method) },
            { label: t('settings.accounts.currency'), render: (row) => row.currency },
            {
              label: t('filter.status'),
              render: (row) =>
                A.badge(
                  row.is_active ? t('settings.accounts.active') : t('common.no'),
                  row.is_active ? 'success' : 'neutral',
                ),
            },
          ],
        }),
      ],
    );
  }

  function editAccount(account) {
    const form = el('form', { class: 'admin-form', id: 'account-form' }, [
      A.field({
        label: t('settings.accounts.label'),
        full: true,
        control: input('label', account?.label, { required: true, maxlength: '80' }),
      }),
      A.field({
        label: t('settings.accounts.method'),
        control: A.select(
          METHODS.map((method) => [method, methodLabel(method)]),
          account?.method || 'bank_transfer',
          { name: 'method' },
        ),
      }),
      A.field({
        label: t('settings.accounts.currency'),
        control: input('currency', account?.currency || 'USD', {
          pattern: '[A-Za-z]{3}',
          maxlength: '3',
          required: true,
        }),
      }),
      A.field({
        label: t('settings.accounts.instructions'),
        full: true,
        control: el('textarea', { name: 'instructions', rows: '4', maxlength: '1000' }, [
          account?.instructions || '',
        ]),
      }),
      el('label', { class: 'check full' }, [
        el('input', {
          type: 'checkbox',
          name: 'active',
          checked: account ? account.is_active : true,
        }),
        t('settings.accounts.active'),
      ]),
    ]);
    const submit = el('button', {
      class: 'primary-button',
      type: 'submit',
      form: 'account-form',
      text: t('action.save'),
    });
    const { close } = A.drawer({
      title: account ? account.label : t('settings.accounts.new'),
      subtitle: t('settings.accounts.hint'),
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
      const data = new FormData(form);
      submit.disabled = true;
      try {
        await A.rpc('platform_save_collection_account', {
          p_id: account?.id || null,
          p_label: data.get('label'),
          p_method: data.get('method'),
          p_currency: String(data.get('currency')).toUpperCase(),
          p_instructions: data.get('instructions') || null,
          p_is_active: data.get('active') === 'on',
        });
        A.toast(t('settings.accounts.saved'));
        close();
        accounts();
      } catch (error) {
        A.toast(error.message, 'error');
        submit.disabled = false;
      }
    });
  }

  function integrations() {
    const mode = (value) =>
      ({
        test: A.language === 'en' ? 'Test mode' : 'Modo prueba',
        live: A.language === 'en' ? 'Live mode' : 'Modo real',
        configured: A.language === 'en' ? 'Configured' : 'Configurada',
        not_configured: A.language === 'en' ? 'Not configured' : 'Sin configurar',
      })[value] ?? value;
    const yes = (value) =>
      A.badge(value ? t('common.yes') : t('common.no'), value ? 'success' : 'neutral');
    A.load(
      panel,
      () => A.worker('/v1/platform/integrations'),
      (cfg) => {
        const block = (title, rows) =>
          el('article', { class: 'surface-card' }, [
            el('h2', { style: 'margin:0 0 0.75rem;font-size:1rem', text: title }),
            el(
              'dl',
              { class: 'facts', style: 'margin:0' },
              rows.map(([name, value]) =>
                el('div', {}, [el('dt', { text: name }), el('dd', {}, [value])]),
              ),
            ),
          ]);
        return [
          el('p', { class: 'notice', style: 'margin-bottom:1rem' }, [
            t('settings.integrations.note'),
            ' ',
            el('a', { href: '/health.html', text: t('settings.integrations.health') }),
          ]),
          el(
            'div',
            {
              style:
                'display:grid;gap:1rem;grid-template-columns:repeat(auto-fit,minmax(300px,1fr))',
            },
            [
              block(t('settings.integrations.email'), [
                [A.language === 'en' ? 'Mode' : 'Modo', cfg.email.mode],
                [A.language === 'en' ? 'Provider' : 'Proveedor', cfg.email.provider],
                [
                  A.language === 'en' ? 'Credential' : 'Credencial',
                  yes(cfg.email.credentialConfigured),
                ],
              ]),
              block(t('settings.integrations.billing'), [
                [A.language === 'en' ? 'Provider' : 'Proveedor', cfg.stripeBilling.provider],
                [A.language === 'en' ? 'Key' : 'Clave', mode(cfg.stripeBilling.keyMode)],
                ['Webhook', yes(cfg.stripeBilling.webhookSecretConfigured)],
              ]),
              block(t('settings.integrations.connect'), [
                [A.language === 'en' ? 'Key' : 'Clave', mode(cfg.stripeConnect.keyMode)],
                ['Webhook', yes(cfg.stripeConnect.webhookSecretConfigured)],
              ]),
              block(t('settings.integrations.storage'), [
                [
                  A.language === 'en' ? 'Bucket bound' : 'Bucket enlazado',
                  yes(cfg.storage.paymentProofsBucketBound),
                ],
              ]),
              block(t('settings.integrations.legal'), [
                [A.language === 'en' ? 'Mode' : 'Modo', cfg.legalAcceptanceMode],
              ]),
            ],
          ),
        ];
      },
    );
  }

  function legal() {
    A.load(
      panel,
      () =>
        Promise.all([A.rpc('platform_list_legal_documents'), A.rpc('platform_get_legal_settings')]),
      ([docs, settings]) => {
        const legalSettings = Array.isArray(settings) ? settings[0] : settings;
        const enforcement = A.select(
          ['off', 'preview', 'enforced'].map((value) => [
            value,
            t(`settings.legal.enforcement.${value}`),
          ]),
          legalSettings.acceptance_enforcement,
          { name: 'enforcement' },
        );
        const retention = input('retention', legalSettings.evidence_retention_days, {
          type: 'number',
          min: '1',
        });
        const userAgent = el('input', {
          type: 'checkbox',
          name: 'user_agent',
          checked: legalSettings.store_user_agent,
        });
        const acceptanceForm = el('form', { class: 'admin-form' }, [
          A.field({
            label: t('settings.legal.enforcement'),
            hint: t('settings.legal.enforcement.hint'),
            control: enforcement,
          }),
          A.field({
            label: t('settings.legal.retention'),
            hint: t('settings.legal.retention.hint'),
            control: retention,
          }),
          el('label', { class: 'check full' }, [userAgent, t('settings.legal.userAgent')]),
          el('div', { class: 'form-actions full' }, [
            el('button', { class: 'primary-button', type: 'submit', text: t('action.save') }),
          ]),
        ]);
        acceptanceForm.addEventListener('submit', async (event) => {
          event.preventDefault();
          try {
            await A.rpc('platform_update_legal_settings', {
              p_acceptance_enforcement: enforcement.value,
              p_evidence_retention_days: retention.value ? Number(retention.value) : null,
              p_store_user_agent: userAgent.checked,
            });
            A.toast(t('settings.saved'));
            legal();
          } catch (error) {
            A.toast(error.message, 'error');
          }
        });
        return [
          el('div', { class: 'toolbar' }, [
            el('h2', { style: 'margin:0;font-size:1.05rem', text: t('settings.legal.docs') }),
            el('button', {
              class: 'primary-button',
              type: 'button',
              text: t('settings.legal.new'),
              onclick: () => editLegal(null),
            }),
          ]),
          A.table({
            rows: docs,
            onRowClick: openLegal,
            empty: {
              title: t('settings.legal.empty'),
              text: t('settings.legal.empty.text'),
              action: { label: t('settings.legal.new'), onClick: () => editLegal(null) },
            },
            columns: [
              {
                label: t('settings.legal.col.document'),
                render: (row) =>
                  el('span', {}, [
                    el('span', { class: 'cell-title', text: row.title }),
                    el('span', {
                      class: 'cell-sub',
                      text: `${t(`settings.legal.kind.${row.kind}`)} · ${row.language.toUpperCase()}`,
                    }),
                  ]),
              },
              { label: t('settings.legal.col.version'), render: (row) => row.version },
              {
                label: t('settings.legal.col.state'),
                render: (row) =>
                  A.badge(
                    t(`settings.legal.state.${row.lifecycle_state}`),
                    LEGAL_TONES[row.lifecycle_state],
                  ),
              },
              {
                label: t('settings.legal.col.effective'),
                render: (row) => (row.effective_at ? A.formatDate(row.effective_at, true) : '—'),
              },
              {
                label: t('settings.legal.col.acceptances'),
                numeric: true,
                render: (row) => A.formatNumber(row.acceptance_count),
              },
            ],
          }),
          el('h2', {
            style: 'margin:1.5rem 0 0.75rem;font-size:1.05rem',
            text: t('settings.legal.acceptance'),
          }),
          acceptanceForm,
        ];
      },
    );
  }

  async function openLegal(row) {
    if (row.status === 'draft') {
      const full = await A.rpc('platform_get_legal_document', { p_id: row.id });
      editLegal(full);
      return;
    }
    const footer = [];
    if (row.status === 'published') {
      footer.push(
        el('button', {
          class: 'danger-button',
          type: 'button',
          text: t('settings.legal.retire'),
          onclick: async () => {
            const ok = await A.confirmAction({
              title: t('settings.legal.retire'),
              message: t('settings.legal.retire.confirm', {
                title: row.title,
                version: row.version,
              }),
              confirmLabel: t('settings.legal.retire'),
              tone: 'danger',
            });
            if (!ok) return;
            try {
              await A.rpc('platform_retire_legal_document', { p_id: row.id });
              A.toast(t('settings.legal.retired'));
              close();
              legal();
            } catch (error) {
              A.toast(error.message, 'error');
            }
          },
        }),
      );
    }
    const full = await A.rpc('platform_get_legal_document', { p_id: row.id }).catch(() => null);
    const { close } = A.drawer({
      title: `${row.title} · v${row.version}`,
      subtitle: `${t(`settings.legal.state.${row.lifecycle_state}`)} · ${row.content_sha256?.slice(0, 12) ?? ''}`,
      wide: true,
      body: el('pre', {
        style: 'white-space:pre-wrap;font:inherit;margin:0',
        text: full?.body_markdown || '',
      }),
      footer,
    });
  }

  function editLegal(doc) {
    const form = el('form', { class: 'admin-form', id: 'legal-form' }, [
      A.field({
        label: t('settings.legal.form.kind'),
        control: A.select(
          [
            ['terms', t('settings.legal.kind.terms')],
            ['privacy', t('settings.legal.kind.privacy')],
          ],
          doc?.kind || 'terms',
          { name: 'kind' },
        ),
      }),
      A.field({
        label: t('settings.legal.form.language'),
        control: A.select(
          [
            ['es', 'Español'],
            ['en', 'English'],
          ],
          doc?.language || 'es',
          { name: 'language' },
        ),
      }),
      A.field({
        label: t('settings.legal.form.version'),
        control: input('version', doc?.version, {
          required: true,
          maxlength: '20',
          placeholder: '1.0',
        }),
      }),
      A.field({
        label: t('settings.legal.form.title'),
        full: true,
        control: input('title', doc?.title, { required: true, maxlength: '160' }),
      }),
      A.field({
        label: t('settings.legal.form.body'),
        full: true,
        control: el('textarea', { name: 'body', rows: '14', required: true }, [
          doc?.body_markdown || '',
        ]),
      }),
      A.field({
        label: t('settings.legal.form.summary'),
        full: true,
        control: input('summary', doc?.change_summary, { maxlength: '300' }),
      }),
      el('label', { class: 'check full' }, [
        el('input', { type: 'checkbox', name: 'reaccept', checked: doc?.requires_reacceptance }),
        t('settings.legal.form.reaccept'),
      ]),
    ]);
    const save = el('button', {
      class: 'secondary-button',
      type: 'submit',
      form: 'legal-form',
      text: t('action.save'),
    });
    const footer = [
      el('button', {
        class: 'ghost-button',
        type: 'button',
        text: t('action.cancel'),
        onclick: () => close(),
      }),
      save,
    ];
    let publishDate = null;
    if (doc?.id) {
      publishDate = el('input', { type: 'datetime-local' });
      footer.push(
        el('button', {
          class: 'primary-button',
          type: 'button',
          text: t('settings.legal.publish'),
          onclick: async () => {
            const ok = await A.confirmAction({
              title: t('settings.legal.publish'),
              message: t('settings.legal.publish.confirm', {
                title: doc.title,
                version: doc.version,
              }),
              confirmLabel: t('settings.legal.publish'),
            });
            if (!ok) return;
            try {
              await A.rpc('platform_publish_legal_document', {
                p_id: doc.id,
                p_effective_at: publishDate.value
                  ? new Date(publishDate.value).toISOString()
                  : null,
              });
              A.toast(t('settings.legal.published'));
              close();
              legal();
            } catch (error) {
              A.toast(error.message, 'error');
            }
          },
        }),
      );
    }
    const { close } = A.drawer({
      title: doc ? t('settings.legal.edit') : t('settings.legal.new'),
      wide: true,
      body: [
        form,
        publishDate
          ? A.field({
              label: t('settings.legal.publish.date'),
              hint: t('settings.legal.publish.hint'),
              control: publishDate,
            })
          : null,
      ],
      footer,
    });
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const data = new FormData(form);
      save.disabled = true;
      try {
        await A.rpc('platform_save_legal_document_draft', {
          p_id: doc?.id || null,
          p_kind: data.get('kind'),
          p_language: data.get('language'),
          p_version: data.get('version'),
          p_title: data.get('title'),
          p_body_markdown: data.get('body'),
          p_change_summary: data.get('summary') || null,
          p_requires_reacceptance: data.get('reaccept') === 'on',
        });
        A.toast(t('settings.legal.form.saved'));
        close();
        legal();
      } catch (error) {
        A.toast(error.message, 'error');
        save.disabled = false;
      }
    });
  }

  function preferences() {
    const language = A.select(
      [
        ['es', 'Español'],
        ['en', 'English'],
      ],
      A.language,
    );
    panel.replaceChildren(
      el(
        'form',
        {
          class: 'admin-form',
          onsubmit: (event) => {
            event.preventDefault();
            A.setLanguage(language.value);
          },
        },
        [
          A.field({
            label: t('settings.preferences.language'),
            hint: t('settings.preferences.language.hint'),
            control: language,
          }),
          el('div', { class: 'form-actions full' }, [
            el('button', {
              class: 'primary-button',
              type: 'submit',
              text: t('settings.preferences.apply'),
            }),
          ]),
        ],
      ),
    );
  }

  function security() {
    let filter = '';
    A.load(
      panel,
      () =>
        A.rpc('platform_list_audit_events', {
          p_target_type: null,
          p_target_id: null,
          p_limit: 200,
          p_before: null,
        }),
      (rows) => {
        const types = [...new Set(rows.map((row) => row.target_type))].sort();
        const list = el('div');
        const draw = () =>
          list.replaceChildren(
            A.table({
              rows: rows.filter((row) => !filter || row.target_type === filter),
              empty: { title: t('settings.security.empty') },
              columns: [
                {
                  label: t('settings.security.col.when'),
                  render: (row) => A.formatDate(row.created_at, true),
                },
                {
                  label: t('settings.security.col.action'),
                  render: (row) =>
                    el('span', {}, [
                      el('span', { class: 'cell-title', text: row.action }),
                      el('span', { class: 'cell-sub', text: row.target_type }),
                    ]),
                },
                { label: t('settings.security.col.summary'), render: (row) => row.summary },
              ],
            }),
          );
        draw();
        return [
          el('p', {
            class: 'notice',
            style: 'margin-bottom:1rem',
            text: t('settings.security.note'),
          }),
          el('div', { class: 'toolbar' }, [
            el('h2', { style: 'margin:0;font-size:1.05rem', text: t('settings.security.history') }),
            A.field({
              label: t('settings.security.filter'),
              control: A.select([['', t('filter.all')], ...types.map((type) => [type, type])], '', {
                onchange: (event) => {
                  filter = event.target.value;
                  draw();
                },
              }),
            }),
          ]),
          list,
        ];
      },
    );
  }

  A.mountShell({ titleKey: 'settings.title', subtitleKey: 'settings.subtitle' });
  document
    .querySelector('#page-content')
    .append(A.section({ title: t('settings.title'), body: [tabArea, panel] }));
  renderTabs();
  renderPanel();
})();
