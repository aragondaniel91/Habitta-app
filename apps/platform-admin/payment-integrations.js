// Integraciones de pago (Super Admin) — Release E. The technical catalog of collection connectors
// (provider, country, capabilities, review source) moved here from the condominium's Settings.
// Read only: every catalog entry is "pending" in the database itself (lifecycle_status is
// constrained to 'pending'), and activating a provider in production requires a separately
// approved adapter plus the founder's express authorization. Nothing here asks for credentials.
(function () {
  const A = window.HabittaAdmin;
  const { el, t } = A;

  A.addStrings({
    es: {
      'pi.title': 'Integraciones de pago',
      'pi.subtitle':
        'Catálogo técnico de proveedores de cobro para residentes: países, capacidades y estado de integración.',
      'pi.refresh': 'Actualizar',
      'pi.kpi.providers': 'Proveedores en catálogo',
      'pi.kpi.countries': 'Países revisados',
      'pi.kpi.active': 'Integraciones activas',
      'pi.kpi.active.note': 'Ningún proveedor del catálogo está activo en producción.',
      'pi.kpi.connect': 'Stripe Connect',
      'pi.connect.not_configured': 'Sin configurar',
      'pi.connect.test': 'Modo de prueba',
      'pi.connect.live': 'Claves de producción',
      'pi.connect.configured': 'Configurado',
      'pi.connect.unknown': 'No verificable',
      'pi.connect.note': 'Estado informado por el Worker; las claves nunca se muestran.',
      'pi.policy':
        'Este catálogo es informativo. Activar un proveedor requiere un adaptador aprobado por separado y la autorización expresa del fundador. Los condominios no ven este catálogo: en Configuración → Métodos de cobro solo aparecen los métodos que realmente pueden usar.',
      'pi.section.matrix': 'Matriz por país',
      'pi.section.matrix.description':
        'Cada fila es una combinación proveedor-país documentada y revisada. La ausencia de un país no afirma que el proveedor no opere allí.',
      'pi.section.providers': 'Proveedores',
      'pi.col.provider': 'Proveedor',
      'pi.col.country': 'País',
      'pi.col.capabilities': 'Capacidades',
      'pi.col.status': 'Estado',
      'pi.col.reviewed': 'Revisado',
      'pi.col.source': 'Fuente',
      'pi.col.countries': 'Países',
      'pi.status.pending': 'Pendiente de integración',
      'pi.capability.card': 'Tarjeta',
      'pi.capability.wallet': 'Billetera',
      'pi.capability.bank_transfer': 'Transferencia bancaria',
      'pi.capability.ach': 'Débito ACH',
      'pi.capability.pix': 'Pix',
      'pi.capability.cash': 'Efectivo',
      'pi.filter.provider': 'Proveedor',
      'pi.filter.all': 'Todos',
      'pi.empty': 'El catálogo no tiene entradas.',
      'pi.source.open': 'Documentación',
      'pi.connectDown': 'El Worker no devolvió su configuración.',
    },
    en: {
      'pi.title': 'Payment integrations',
      'pi.subtitle':
        'Technical catalog of resident payment providers: countries, capabilities and integration status.',
      'pi.refresh': 'Refresh',
      'pi.kpi.providers': 'Providers in catalog',
      'pi.kpi.countries': 'Reviewed countries',
      'pi.kpi.active': 'Active integrations',
      'pi.kpi.active.note': 'No catalog provider is active in production.',
      'pi.kpi.connect': 'Stripe Connect',
      'pi.connect.not_configured': 'Not configured',
      'pi.connect.test': 'Test mode',
      'pi.connect.live': 'Live keys',
      'pi.connect.configured': 'Configured',
      'pi.connect.unknown': 'Not verifiable',
      'pi.connect.note': 'Status reported by the Worker; keys are never shown.',
      'pi.policy':
        'This catalog is informational. Activating a provider requires a separately approved adapter and the founder’s express authorization. Condominiums do not see this catalog: Settings → Payment Collection shows only the methods they can actually use.',
      'pi.section.matrix': 'Country matrix',
      'pi.section.matrix.description':
        'Each row is a documented, reviewed provider-country combination. A missing country is not a claim that the provider does not operate there.',
      'pi.section.providers': 'Providers',
      'pi.col.provider': 'Provider',
      'pi.col.country': 'Country',
      'pi.col.capabilities': 'Capabilities',
      'pi.col.status': 'Status',
      'pi.col.reviewed': 'Reviewed',
      'pi.col.source': 'Source',
      'pi.col.countries': 'Countries',
      'pi.status.pending': 'Integration pending',
      'pi.capability.card': 'Card',
      'pi.capability.wallet': 'Wallet',
      'pi.capability.bank_transfer': 'Bank transfer',
      'pi.capability.ach': 'ACH debit',
      'pi.capability.pix': 'Pix',
      'pi.capability.cash': 'Cash',
      'pi.filter.provider': 'Provider',
      'pi.filter.all': 'All',
      'pi.empty': 'The catalog has no entries.',
      'pi.source.open': 'Documentation',
      'pi.connectDown': 'The Worker did not return its configuration.',
    },
  });

  const view = { provider: A.params().get('provider') || '', data: null };
  const kpis = el('div', { class: 'kpi-grid' });
  const panel = el('div', { 'aria-live': 'polite' });

  const capability = (key) => {
    const label = t(`pi.capability.${key}`);
    return label === `pi.capability.${key}` ? key : label;
  };
  const countryName = (code) => {
    try {
      return (
        new Intl.DisplayNames([A.language === 'en' ? 'en' : 'es'], { type: 'region' }).of(code) ||
        code
      );
    } catch {
      return code;
    }
  };
  const connectLabel = (mode) => {
    const label = t(`pi.connect.${mode}`);
    return label === `pi.connect.${mode}` ? t('pi.connect.unknown') : label;
  };

  function renderKpis() {
    const { catalog, connect } = view.data;
    const providers = new Set(catalog.map((row) => row.provider_key));
    const countries = new Set(catalog.map((row) => row.country_code));
    const active = catalog.filter((row) => row.lifecycle_status !== 'pending').length;
    A.fill(
      kpis,
      A.kpi({ label: t('pi.kpi.providers'), value: A.formatNumber(providers.size) }),
      A.kpi({ label: t('pi.kpi.countries'), value: A.formatNumber(countries.size) }),
      A.kpi({
        label: t('pi.kpi.active'),
        value: A.formatNumber(active),
        note: active ? null : t('pi.kpi.active.note'),
      }),
      A.kpi({
        label: t('pi.kpi.connect'),
        value: connect ? connectLabel(connect.keyMode) : t('pi.connect.unknown'),
        note: connect ? t('pi.connect.note') : t('pi.connectDown'),
        tone: connect && connect.keyMode === 'live' ? 'warning' : undefined,
      }),
    );
  }

  function renderPanel() {
    const { catalog } = view.data;
    const providerKeys = [...new Set(catalog.map((row) => row.provider_key))].sort();
    const byProvider = providerKeys.map((key) => {
      const rows = catalog.filter((row) => row.provider_key === key);
      return {
        key,
        name: rows[0].display_name,
        countries: rows.map((row) => row.country_code).sort(),
        capabilities: [...new Set(rows.flatMap((row) => row.capabilities || []))],
      };
    });
    const rows = catalog
      .filter((row) => !view.provider || row.provider_key === view.provider)
      .sort(
        (left, right) =>
          left.display_name.localeCompare(right.display_name) ||
          countryName(left.country_code).localeCompare(countryName(right.country_code)),
      );

    const filter = A.field({
      label: t('pi.filter.provider'),
      control: A.select(
        [['', t('pi.filter.all')]].concat(
          byProvider.map((provider) => [provider.key, provider.name]),
        ),
        view.provider,
        {
          onchange: (event) => {
            view.provider = event.target.value;
            A.setParams({ provider: view.provider });
            renderPanel();
          },
        },
      ),
    });

    A.fill(
      panel,
      el('p', { class: 'notice notice--warning', role: 'note', text: t('pi.policy') }),
      A.section({
        title: t('pi.section.providers'),
        body: A.table({
          caption: t('pi.section.providers'),
          empty: t('pi.empty'),
          rows: byProvider,
          columns: [
            { label: t('pi.col.provider'), render: (row) => row.name },
            {
              label: t('pi.col.countries'),
              render: (row) => row.countries.map(countryName).join(', '),
            },
            {
              label: t('pi.col.capabilities'),
              render: (row) => row.capabilities.map(capability).join(', '),
            },
            { label: t('pi.col.status'), render: () => A.badge(t('pi.status.pending'), 'warning') },
          ],
        }),
      }),
      A.section({
        title: t('pi.section.matrix'),
        description: t('pi.section.matrix.description'),
        actions: [filter],
        body: A.table({
          caption: t('pi.section.matrix'),
          empty: t('pi.empty'),
          rows,
          columns: [
            { label: t('pi.col.provider'), render: (row) => row.display_name },
            {
              label: t('pi.col.country'),
              render: (row) => `${countryName(row.country_code)} (${row.country_code})`,
            },
            {
              label: t('pi.col.capabilities'),
              render: (row) => (row.capabilities || []).map(capability).join(', '),
            },
            {
              label: t('pi.col.status'),
              render: (row) =>
                row.lifecycle_status === 'pending'
                  ? A.badge(t('pi.status.pending'), 'warning')
                  : A.badge(row.lifecycle_status, 'neutral'),
            },
            { label: t('pi.col.reviewed'), render: (row) => A.formatDate(row.reviewed_at) },
            {
              label: t('pi.col.source'),
              render: (row) =>
                /^https:\/\//.test(row.source_url || '')
                  ? el('a', {
                      href: row.source_url,
                      rel: 'noopener noreferrer',
                      target: '_blank',
                      text: t('pi.source.open'),
                    })
                  : null,
            },
          ],
        }),
      }),
    );
  }

  async function loadData() {
    const [catalog, integrations] = await Promise.all([
      A.rest(
        'collection_provider_catalog?select=provider_key,country_code,display_name,capabilities,lifecycle_status,source_url,reviewed_at&order=provider_key.asc,country_code.asc',
      ),
      // The Worker's configuration is optional context: the catalog still renders without it.
      A.worker('/v1/platform/integrations').then(
        (value) => value,
        () => null,
      ),
    ]);
    return {
      catalog: Array.isArray(catalog) ? catalog : [],
      connect: integrations && integrations.stripeConnect ? integrations.stripeConnect : null,
    };
  }

  A.mountShell({
    titleKey: 'pi.title',
    subtitleKey: 'pi.subtitle',
    actions: [
      el('button', {
        class: 'secondary-button',
        type: 'button',
        text: t('pi.refresh'),
        onclick: () => start(),
      }),
    ],
  });
  document.querySelector('#page-content').append(kpis, panel);
  const start = () =>
    A.load(panel, loadData, (data) => {
      view.data = data;
      renderKpis();
      renderPanel();
      return null;
    });
  if (A.requireSession()) start();
})();
