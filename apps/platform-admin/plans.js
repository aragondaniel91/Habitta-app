// Planes y precios (CR-C, Super Admin V2). The five existing plans and their prices are kept; this
// page compares them by feature category and edits them in a drawer. Catalogue prices apply to new
// sales only: contracted terms keep their own amounts. The trial length is a platform setting.
(function () {
  const A = window.HabittaAdmin;
  const { el, t } = A;

  A.addStrings({
    es: {
      'plans.title': 'Planes y precios',
      'plans.subtitle':
        'Catálogo comercial, funcionalidades por plan y duración de la prueba gratuita.',
      'plans.kpi.plans': 'Planes',
      'plans.kpi.public': '{count} visibles en mihabitta.com',
      'plans.kpi.subs': 'Suscripciones en planes',
      'plans.kpi.subs.note': 'Activas, en prueba o con pago vencido',
      'plans.kpi.trial': 'Prueba gratuita',
      'plans.kpi.trial.value': '{days} días',
      'plans.kpi.trial.note': 'Solo afecta a las pruebas nuevas.',
      'plans.trial.change': 'Cambiar duración',
      'plans.trial.title': 'Duración de la prueba gratuita',
      'plans.trial.subtitle': 'Entre 7 y 90 días. Las pruebas en curso conservan su fecha de fin.',
      'plans.trial.days': 'Días de prueba',
      'plans.trial.ok': 'Las pruebas nuevas durarán {days} días.',
      'plans.tab.compare': 'Comparación',
      'plans.tab.catalog': 'Catálogo',
      'plans.compare.hint': 'Funcionalidades incluidas por plan, agrupadas por categoría.',
      'plans.feature': 'Funcionalidad',
      'plans.monthly': '{price}/mes',
      'plans.annual': '{price}/año',
      'plans.units': 'Hasta {count} unidades',
      'plans.units.none': 'Sin límite de catálogo',
      'plans.public': 'Visible en el sitio',
      'plans.private': 'Solo venta guiada',
      'plans.active': '{count} suscripciones',
      'plans.edit': 'Editar plan',
      'plans.edit.subtitle':
        'Los precios de catálogo aplican a ventas nuevas. Los términos ya contratados no cambian.',
      'plans.field.name': 'Nombre comercial',
      'plans.field.monthly': 'Precio mensual (USD)',
      'plans.field.annual': 'Precio anual (USD)',
      'plans.field.units': 'Límite de unidades',
      'plans.field.order': 'Orden en el catálogo',
      'plans.field.public': 'Visible en mihabitta.com',
      'plans.field.features': 'Funcionalidades incluidas',
      'plans.currency':
        'El catálogo se publica en USD. La moneda de cada cliente se fija en su término contratado.',
      'plans.saved': 'Plan {name} guardado.',
      'plans.status.planned': 'En desarrollo',
      'plans.domain.finance': 'Finanzas',
      'plans.domain.governance': 'Gobierno y juntas',
      'plans.domain.operations': 'Operación',
      'plans.domain.people': 'Personas',
      'plans.domain.structure': 'Estructura',
      'plans.domain.platform': 'Plataforma',
      'plans.domain.communications': 'Comunicaciones',
      'plans.domain.other': 'Otras',
    },
    en: {
      'plans.title': 'Plans & pricing',
      'plans.subtitle': 'Commercial catalogue, features per plan and free-trial length.',
      'plans.kpi.plans': 'Plans',
      'plans.kpi.public': '{count} shown on mihabitta.com',
      'plans.kpi.subs': 'Subscriptions on plans',
      'plans.kpi.subs.note': 'Active, in trial or past due',
      'plans.kpi.trial': 'Free trial',
      'plans.kpi.trial.value': '{days} days',
      'plans.kpi.trial.note': 'Only affects new trials.',
      'plans.trial.change': 'Change length',
      'plans.trial.title': 'Free-trial length',
      'plans.trial.subtitle': 'Between 7 and 90 days. Running trials keep their end date.',
      'plans.trial.days': 'Trial days',
      'plans.trial.ok': 'New trials will last {days} days.',
      'plans.tab.compare': 'Comparison',
      'plans.tab.catalog': 'Catalogue',
      'plans.compare.hint': 'Features included per plan, grouped by category.',
      'plans.feature': 'Feature',
      'plans.monthly': '{price}/month',
      'plans.annual': '{price}/year',
      'plans.units': 'Up to {count} units',
      'plans.units.none': 'No catalogue limit',
      'plans.public': 'Shown on the website',
      'plans.private': 'Guided sale only',
      'plans.active': '{count} subscriptions',
      'plans.edit': 'Edit plan',
      'plans.edit.subtitle': 'Catalogue prices apply to new sales. Contracted terms do not change.',
      'plans.field.name': 'Commercial name',
      'plans.field.monthly': 'Monthly price (USD)',
      'plans.field.annual': 'Annual price (USD)',
      'plans.field.units': 'Unit limit',
      'plans.field.order': 'Catalogue order',
      'plans.field.public': 'Shown on mihabitta.com',
      'plans.field.features': 'Included features',
      'plans.currency':
        'The catalogue is published in USD. Each customer’s currency is set in their contracted term.',
      'plans.saved': 'Plan {name} saved.',
      'plans.status.planned': 'In development',
      'plans.domain.finance': 'Finance',
      'plans.domain.governance': 'Governance & boards',
      'plans.domain.operations': 'Operations',
      'plans.domain.people': 'People',
      'plans.domain.structure': 'Structure',
      'plans.domain.platform': 'Platform',
      'plans.domain.communications': 'Communications',
      'plans.domain.other': 'Other',
    },
  });

  let plans = [];
  let capabilities = [];
  let settings = null;
  let activeTab = A.params().get('tab') === 'catalog' ? 'catalog' : 'compare';

  const kpis = el('div');
  const tabArea = el('div');
  const panel = el('div', { role: 'tabpanel' });

  const domainLabel = (domain) => t(`plans.domain.${domain}`, t('plans.domain.other'));
  const byDomain = () => {
    const groups = new Map();
    for (const capability of capabilities) {
      const key = capability.domain || 'other';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(capability);
    }
    return [...groups.entries()];
  };

  function renderKpis() {
    kpis.replaceChildren(
      el('div', { class: 'kpi-grid' }, [
        A.kpi({
          label: t('plans.kpi.plans'),
          value: String(plans.length),
          note: t('plans.kpi.public', { count: plans.filter((plan) => plan.is_public).length }),
        }),
        A.kpi({
          label: t('plans.kpi.subs'),
          value: A.formatNumber(
            plans.reduce((total, plan) => total + Number(plan.active_subscriptions || 0), 0),
          ),
          note: t('plans.kpi.subs.note'),
          href: '/subscriptions.html',
        }),
        el('article', { class: 'kpi' }, [
          el('p', { text: t('plans.kpi.trial') }),
          el('strong', { text: t('plans.kpi.trial.value', { days: settings?.trial_days ?? 30 }) }),
          el('small', { text: t('plans.kpi.trial.note') }),
          el('button', {
            class: 'secondary-button button-sm',
            type: 'button',
            style: 'justify-self:start;margin-top:0.35rem',
            text: t('plans.trial.change'),
            onclick: openTrial,
          }),
        ]),
      ]),
    );
  }

  function planHeader(plan) {
    return el('div', {}, [
      el('span', { class: 'cell-title', text: plan.name }),
      el('span', {
        class: 'cell-sub',
        text: t('plans.monthly', { price: A.formatMoney(plan.catalog_monthly_usd, 'USD') }),
      }),
      el('span', {
        class: 'cell-sub',
        text: t('plans.annual', { price: A.formatMoney(plan.catalog_annual_usd, 'USD') }),
      }),
      el('span', {
        class: 'cell-sub',
        text: plan.default_unit_limit
          ? t('plans.units', { count: plan.default_unit_limit })
          : t('plans.units.none'),
      }),
      el('div', { style: 'margin-top:0.4rem' }, [
        A.badge(
          plan.is_public ? t('plans.public') : t('plans.private'),
          plan.is_public ? 'success' : 'neutral',
        ),
      ]),
      el('button', {
        class: 'secondary-button button-sm',
        type: 'button',
        style: 'margin-top:0.5rem',
        text: t('plans.edit'),
        onclick: () => openEdit(plan),
      }),
    ]);
  }

  function renderCompare() {
    const rows = [];
    for (const [domain, items] of byDomain()) {
      rows.push(
        el('tr', { class: 'category-row' }, [
          el('td', { colspan: String(plans.length + 1), text: domainLabel(domain) }),
        ]),
      );
      for (const capability of items) {
        rows.push(
          el('tr', {}, [
            el('td', {}, [
              el('span', { class: 'cell-title', text: capability.name }),
              capability.description
                ? el('span', { class: 'cell-sub', text: capability.description })
                : null,
              capability.status &&
              capability.status !== 'available' &&
              capability.status !== 'active'
                ? A.badge(t('plans.status.planned'), 'warning')
                : null,
            ]),
            ...plans.map((plan) =>
              el('td', { style: 'text-align:center' }, [
                plan.capabilities.includes(capability.code)
                  ? el('span', {
                      class: 'compare-mark',
                      'aria-label': A.language === 'en' ? 'Included' : 'Incluida',
                      text: '✓',
                    })
                  : el('span', {
                      class: 'compare-none',
                      'aria-label': A.language === 'en' ? 'Not included' : 'No incluida',
                      text: '—',
                    }),
              ]),
            ),
          ]),
        );
      }
    }
    return [
      el('p', { class: 'section-note', text: t('plans.compare.hint') }),
      el('div', { class: 'admin-table-wrap' }, [
        el('table', { class: 'admin-table compare-table' }, [
          el('thead', {}, [
            el('tr', {}, [
              el('th', { scope: 'col', text: t('plans.feature') }),
              ...plans.map((plan) =>
                el(
                  'th',
                  { scope: 'col', style: 'text-transform:none;letter-spacing:0;min-width:150px' },
                  [planHeader(plan)],
                ),
              ),
            ]),
          ]),
          el('tbody', {}, rows),
        ]),
      ]),
    ];
  }

  function renderCatalog() {
    return [
      el('p', { class: 'notice', text: t('plans.currency') }),
      el(
        'div',
        { class: 'kpi-grid', style: 'margin-top:1rem' },
        plans.map((plan) =>
          el('article', { class: 'kpi' }, [
            el('p', { text: plan.code }),
            el('strong', { text: plan.name }),
            el('small', {
              text: `${t('plans.monthly', { price: A.formatMoney(plan.catalog_monthly_usd, 'USD') })} · ${t('plans.annual', { price: A.formatMoney(plan.catalog_annual_usd, 'USD') })}`,
            }),
            el('small', {
              text: plan.default_unit_limit
                ? t('plans.units', { count: plan.default_unit_limit })
                : t('plans.units.none'),
            }),
            el('small', { text: t('plans.active', { count: plan.active_subscriptions }) }),
            el('div', { class: 'inline-actions', style: 'margin-top:0.4rem' }, [
              A.badge(
                plan.is_public ? t('plans.public') : t('plans.private'),
                plan.is_public ? 'success' : 'neutral',
              ),
              el('button', {
                class: 'secondary-button button-sm',
                type: 'button',
                text: t('plans.edit'),
                onclick: () => openEdit(plan),
              }),
            ]),
          ]),
        ),
      ),
    ];
  }

  function renderTabs() {
    const bar = A.tabs({
      label: t('plans.title'),
      active: activeTab,
      items: [
        { id: 'compare', label: t('plans.tab.compare') },
        { id: 'catalog', label: t('plans.tab.catalog'), count: plans.length },
      ],
      onChange: (id) => {
        activeTab = id;
        A.setParams({ tab: id === 'compare' ? null : id });
        renderPanel();
      },
    });
    tabArea.replaceChildren(bar.element);
    renderPanel();
  }

  function renderPanel() {
    panel.setAttribute('aria-labelledby', `tab-${activeTab}`);
    panel.replaceChildren(...(activeTab === 'compare' ? renderCompare() : renderCatalog()));
  }

  function openEdit(plan) {
    const groups = byDomain().map(([domain, items]) =>
      el(
        'fieldset',
        {
          class: 'full',
          style:
            'border:1px solid var(--border);border-radius:var(--hq-radius-control);padding:0.75rem 1rem',
        },
        [
          el('legend', { style: 'font-weight:700;padding:0 0.35rem', text: domainLabel(domain) }),
          el(
            'div',
            {
              style:
                'display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:0.4rem 1rem',
            },
            items.map((capability) =>
              el('label', { class: 'check' }, [
                el('input', {
                  type: 'checkbox',
                  name: 'capability',
                  value: capability.code,
                  checked: plan.capabilities.includes(capability.code),
                }),
                capability.name,
              ]),
            ),
          ),
        ],
      ),
    );
    const form = el('form', { class: 'admin-form', id: 'plan-form' }, [
      A.field({
        label: t('plans.field.name'),
        full: true,
        control: el('input', { name: 'name', required: true, value: plan.name, maxlength: '80' }),
      }),
      A.field({
        label: t('plans.field.monthly'),
        control: el('input', {
          name: 'monthly',
          type: 'number',
          min: '0',
          step: '0.01',
          required: true,
          value: plan.catalog_monthly_usd,
        }),
      }),
      A.field({
        label: t('plans.field.annual'),
        control: el('input', {
          name: 'annual',
          type: 'number',
          min: '0',
          step: '0.01',
          required: true,
          value: plan.catalog_annual_usd,
        }),
      }),
      A.field({
        label: t('plans.field.units'),
        control: el('input', {
          name: 'units',
          type: 'number',
          min: '1',
          step: '1',
          value: plan.default_unit_limit ?? '',
        }),
      }),
      A.field({
        label: t('plans.field.order'),
        control: el('input', {
          name: 'order',
          type: 'number',
          min: '0',
          step: '1',
          required: true,
          value: plan.sort_order,
        }),
      }),
      el('label', { class: 'check full' }, [
        el('input', { type: 'checkbox', name: 'public', checked: plan.is_public }),
        t('plans.field.public'),
      ]),
      el('h3', { class: 'full', style: 'margin:0.5rem 0 0', text: t('plans.field.features') }),
      ...groups,
    ]);
    const submit = el('button', {
      class: 'primary-button',
      type: 'submit',
      form: 'plan-form',
      text: t('action.save'),
    });
    const { close } = A.drawer({
      title: `${t('plans.edit')} · ${plan.name}`,
      subtitle: t('plans.edit.subtitle'),
      wide: true,
      body: [
        el('p', { class: 'notice', text: t('plans.currency'), style: 'margin-bottom:1rem' }),
        form,
      ],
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
        await A.rpc('platform_save_plan', {
          p_code: plan.code,
          p_name: data.get('name'),
          p_catalog_monthly_usd: Number(data.get('monthly')),
          p_catalog_annual_usd: Number(data.get('annual')),
          p_default_unit_limit: data.get('units') ? Number(data.get('units')) : null,
          p_is_public: data.get('public') === 'on',
          p_sort_order: Number(data.get('order')),
          p_capabilities: data.getAll('capability'),
        });
        A.toast(t('plans.saved', { name: data.get('name') }));
        close();
        await refresh();
      } catch (error) {
        A.toast(error.message, 'error');
        submit.disabled = false;
      }
    });
  }

  function openTrial() {
    const input = el('input', {
      type: 'number',
      min: '7',
      max: '90',
      step: '1',
      required: true,
      value: settings?.trial_days ?? 30,
    });
    const form = el('form', { class: 'admin-form', id: 'trial-form' }, [
      A.field({ label: t('plans.trial.days'), control: input }),
    ]);
    const submit = el('button', {
      class: 'primary-button',
      type: 'submit',
      form: 'trial-form',
      text: t('action.save'),
    });
    const { close } = A.drawer({
      title: t('plans.trial.title'),
      subtitle: t('plans.trial.subtitle'),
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
        const days = await A.rpc('platform_set_trial_days', { p_days: Number(input.value) });
        A.toast(t('plans.trial.ok', { days }));
        close();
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
          A.rpc('platform_list_plans'),
          A.rpc('platform_list_capabilities'),
          A.rpc('platform_get_business_settings'),
        ]),
      ([planRows, capabilityRows, businessSettings]) => {
        plans = planRows;
        capabilities = capabilityRows;
        settings = Array.isArray(businessSettings) ? businessSettings[0] : businessSettings;
        renderKpis();
        renderTabs();
        return null;
      },
    );
  }

  A.mountShell({ titleKey: 'plans.title', subtitleKey: 'plans.subtitle' });
  document
    .querySelector('#page-content')
    .append(kpis, A.section({ title: t('plans.title'), body: [tabArea, panel] }));
  refresh();
})();
