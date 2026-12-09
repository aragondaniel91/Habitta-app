// Planes y precios (CR-C, CR-01). The catalogue edited here is what mihabitta.com shows through
// /public/v1/plans and what onboarding offers. Changing a price never changes a contracted
// subscription: those amounts live in subscription_terms.
(function () {
  const A = window.HabittaAdmin;
  const { el, t } = A;
  A.addStrings({
    es: {
      'plans.title': 'Planes y precios',
      'plans.subtitle':
        'Catálogo comercial público. Cambiar un precio no modifica suscripciones ya contratadas.',
      'plans.list': 'Catálogo',
      'plans.edit': 'Editar plan',
      'plans.new': 'Nuevo plan',
      'plans.code': 'Código',
      'plans.name': 'Nombre',
      'plans.monthly': 'Precio mensual (USD)',
      'plans.annual': 'Precio anual (USD)',
      'plans.units': 'Límite de unidades',
      'plans.public': 'Visible en mihabitta.com',
      'plans.order': 'Orden',
      'plans.capabilities': 'Funcionalidades incluidas',
      'plans.subscriptions': 'Suscripciones vigentes',
      'plans.trial_note':
        'Prueba gratuita: 30 días para Esencial y Comunidad, fijada en el alta de clientes. Hacerla configurable está en el backlog.',
      'plans.currency_note':
        'El catálogo público está en USD; los contratos pueden pactarse en otra moneda desde Acciones comerciales.',
    },
    en: {
      'plans.title': 'Plans & pricing',
      'plans.subtitle':
        'Public commercial catalogue. Changing a price never alters subscriptions already contracted.',
      'plans.list': 'Catalogue',
      'plans.edit': 'Edit plan',
      'plans.new': 'New plan',
      'plans.code': 'Code',
      'plans.name': 'Name',
      'plans.monthly': 'Monthly price (USD)',
      'plans.annual': 'Annual price (USD)',
      'plans.units': 'Unit limit',
      'plans.public': 'Visible on mihabitta.com',
      'plans.order': 'Order',
      'plans.capabilities': 'Included capabilities',
      'plans.subscriptions': 'Active subscriptions',
      'plans.trial_note':
        'Free trial: 30 days for Esencial and Comunidad, set at customer onboarding. Making it configurable is in the backlog.',
      'plans.currency_note':
        'The public catalogue is in USD; contracts can be agreed in another currency from Commercial actions.',
    },
  });

  let plans = [];
  let capabilities = [];

  A.mountShell({ titleKey: 'plans.title', subtitleKey: 'plans.subtitle' });
  const main = document.querySelector('#platform-main');
  const tableBody = el('tbody');
  const editor = el('section', { class: 'page-section' });
  main.append(
    el('p', { class: 'notice', text: `${t('plans.trial_note')} ${t('plans.currency_note')}` }),
    el('div', { class: 'split' }, [
      el('section', { class: 'page-section' }, [
        el('header', {}, [
          el('h2', { text: t('plans.list') }),
          el('button', {
            class: 'secondary-button',
            type: 'button',
            text: t('plans.new'),
            onclick: () => renderEditor(null),
          }),
        ]),
        el('div', { class: 'admin-table-wrap' }, [
          el('table', { class: 'admin-table' }, [
            el('thead', {}, [
              el('tr', {}, [
                el('th', { text: t('plans.name') }),
                el('th', { class: 'numeric', text: t('plans.monthly') }),
                el('th', { class: 'numeric', text: t('plans.annual') }),
                el('th', { class: 'numeric', text: t('plans.units') }),
                el('th', { class: 'numeric', text: t('plans.subscriptions') }),
                el('th', { text: '' }),
              ]),
            ]),
            tableBody,
          ]),
        ]),
      ]),
      editor,
    ]),
  );

  function renderTable() {
    tableBody.replaceChildren(
      ...plans.map((plan) =>
        el('tr', { 'data-selectable': true, onclick: () => renderEditor(plan) }, [
          el('td', {}, [
            el('strong', { text: plan.name }),
            el('br'),
            el('small', { class: 'muted', text: plan.code }),
          ]),
          el('td', { class: 'numeric', text: A.formatMoney(plan.catalog_monthly_usd, 'USD') }),
          el('td', { class: 'numeric', text: A.formatMoney(plan.catalog_annual_usd, 'USD') }),
          el('td', { class: 'numeric', text: String(plan.default_unit_limit) }),
          el('td', { class: 'numeric', text: String(plan.active_subscriptions) }),
          el('td', {}, [
            A.badge(
              plan.is_public
                ? A.language === 'en'
                  ? 'Public'
                  : 'Público'
                : A.language === 'en'
                  ? 'Hidden'
                  : 'Oculto',
              plan.is_public ? 'success' : 'neutral',
            ),
          ]),
        ]),
      ),
    );
  }

  function renderEditor(plan) {
    const included = new Set(plan?.capabilities ?? []);
    const form = el('form', { class: 'admin-form' }, [
      el('label', {}, [
        t('plans.code'),
        el('input', {
          name: 'code',
          required: true,
          pattern: '[a-z][a-z0-9_]{1,30}',
          value: plan?.code ?? '',
          readonly: plan ? true : null,
        }),
      ]),
      el('label', {}, [
        t('plans.name'),
        el('input', { name: 'name', required: true, maxlength: '80', value: plan?.name ?? '' }),
      ]),
      el('label', {}, [
        t('plans.monthly'),
        el('input', {
          name: 'monthly',
          type: 'number',
          step: '0.01',
          min: '0.01',
          required: true,
          value: plan?.catalog_monthly_usd ?? '',
        }),
      ]),
      el('label', {}, [
        t('plans.annual'),
        el('input', {
          name: 'annual',
          type: 'number',
          step: '0.01',
          min: '0.01',
          required: true,
          value: plan?.catalog_annual_usd ?? '',
        }),
      ]),
      el('label', {}, [
        t('plans.units'),
        el('input', {
          name: 'units',
          type: 'number',
          min: '1',
          required: true,
          value: plan?.default_unit_limit ?? '',
        }),
      ]),
      el('label', {}, [
        t('plans.order'),
        el('input', { name: 'order', type: 'number', min: '0', value: plan?.sort_order ?? 9 }),
      ]),
      el('label', { class: 'check full' }, [
        el('input', { name: 'public', type: 'checkbox', checked: plan ? plan.is_public : false }),
        t('plans.public'),
      ]),
      el('fieldset', { class: 'full' }, [
        el('legend', { text: t('plans.capabilities') }),
        ...capabilities.map((capability) =>
          el('label', { class: 'check' }, [
            el('input', {
              type: 'checkbox',
              name: 'capability',
              value: capability.code,
              checked: included.has(capability.code),
            }),
            `${capability.name} · ${capability.domain}${capability.status !== 'available' ? ` (${capability.status})` : ''}`,
          ]),
        ),
      ]),
      el('div', { class: 'form-actions' }, [
        el('button', { class: 'primary-button', type: 'submit', text: t('action.save') }),
      ]),
    ]);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const data = new FormData(form);
      try {
        await A.rpc('platform_save_plan', {
          p_code: data.get('code'),
          p_name: data.get('name'),
          p_catalog_monthly_usd: Number(data.get('monthly')),
          p_catalog_annual_usd: Number(data.get('annual')),
          p_default_unit_limit: Number(data.get('units')),
          p_is_public: data.get('public') === 'on',
          p_sort_order: Number(data.get('order')),
          p_capabilities: data.getAll('capability'),
        });
        A.toast(t('state.saved'));
        await load();
      } catch (error) {
        A.toast(error.message, 'error');
      }
    });
    editor.replaceChildren(
      el('header', {}, [
        el('h2', { text: plan ? `${t('plans.edit')} · ${plan.name}` : t('plans.new') }),
      ]),
      form,
    );
  }

  async function load() {
    try {
      [plans, capabilities] = await Promise.all([
        A.rpc('platform_list_plans'),
        A.rpc('platform_list_capabilities'),
      ]);
      renderTable();
      if (!editor.childElementCount) renderEditor(plans[0] ?? null);
    } catch (error) {
      tableBody.replaceChildren(el('tr', {}, [el('td', { colspan: '6', text: error.message })]));
    }
  }

  if (A.requireSession()) void load();
})();
