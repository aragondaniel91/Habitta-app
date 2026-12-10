// Facturación (CR-D05, Super Admin V2). Habitta's own collection documents and the payments it
// receives: never condominium money. Issuing lives in a drawer, apart from the list; the monthly
// run generates documents from subscriptions through platform_generate_subscription_invoices,
// previewed before anything is issued. They are collection documents, not tax invoices.
(function () {
  const A = window.HabittaAdmin;
  const { el, t } = A;

  A.addStrings({
    es: {
      'billing.title': 'Facturación',
      'billing.subtitle':
        'Documentos de cobro de Habitta a sus clientes y pagos recibidos. Separado del dinero de los condominios.',
      'billing.notice':
        'Son documentos de cobro, no facturas fiscales. Habitta no emitirá facturas fiscales hasta que la empresa esté constituida y se definan los requisitos legales.',
      'billing.issue': 'Emitir documento',
      'billing.run': 'Generar cobros del mes',
      'billing.kpi.invoiced': 'Emitido este mes',
      'billing.kpi.collected': 'Cobrado este mes',
      'billing.kpi.outstanding': 'Pendiente de cobro',
      'billing.kpi.overdue': 'Vencido',
      'billing.kpi.open': '{count} documentos abiertos',
      'billing.kpi.overdueCount': '{count} documentos vencidos',
      'billing.list': 'Documentos de cobro',
      'billing.list.hint':
        'Selecciona un documento para ver su detalle, registrar un pago o anularlo.',
      'billing.filter.search': 'Número, cliente o concepto',
      'billing.filter.customer': 'Cliente',
      'billing.filter.month': 'Período',
      'billing.empty': 'Todavía no hay documentos de cobro',
      'billing.empty.text':
        'Emite el primero o genera los cobros del mes desde las suscripciones activas.',
      'billing.col.number': 'Documento',
      'billing.col.customer': 'Cliente',
      'billing.col.period': 'Período',
      'billing.col.due': 'Vence',
      'billing.col.amount': 'Monto',
      'billing.col.outstanding': 'Pendiente',
      'billing.col.state': 'Estado',
      'billing.state.pending': 'Pendiente',
      'billing.state.partially_paid': 'Pago parcial',
      'billing.state.paid': 'Pagado',
      'billing.state.overdue': 'Vencido',
      'billing.state.void': 'Anulado',
      'billing.method.bank_transfer': 'Transferencia bancaria',
      'billing.method.international_transfer': 'Transferencia internacional',
      'billing.method.zelle': 'Zelle',
      'billing.method.cash': 'Efectivo',
      'billing.method.card_provider': 'Proveedor de tarjetas',
      'billing.method.other': 'Otro',
      'billing.detail.collection': 'Cobro',
      'billing.detail.automatic': 'Automático (proveedor)',
      'billing.detail.manual': 'Manual',
      'billing.detail.payments': 'Pagos registrados',
      'billing.detail.noPayments': 'Sin pagos registrados.',
      'billing.detail.reversed': 'Reversado: {reason}',
      'billing.detail.reverse': 'Reversar',
      'billing.detail.void': 'Anular documento',
      'billing.detail.voidReason': 'Motivo de la anulación',
      'billing.detail.reverseReason': 'Motivo del reverso',
      'billing.detail.voidConfirm':
        'Anular {number}. El documento queda visible como anulado y no se puede reabrir.',
      'billing.detail.voided': 'Documento anulado.',
      'billing.detail.reversedOk': 'Pago reversado.',
      'billing.pay.title': 'Registrar pago',
      'billing.pay.amount': 'Monto recibido',
      'billing.pay.date': 'Fecha de recepción',
      'billing.pay.method': 'Método',
      'billing.pay.reference': 'Referencia',
      'billing.pay.reference.hint': 'Número de transferencia o comprobante. No se puede repetir.',
      'billing.pay.account': 'Cuenta de cobro',
      'billing.pay.account.none': 'Sin cuenta específica',
      'billing.pay.notes': 'Notas',
      'billing.pay.submit': 'Registrar pago',
      'billing.pay.ok': 'Pago registrado.',
      'billing.form.title': 'Emitir documento de cobro',
      'billing.form.subtitle':
        'El número se asigna al emitir. El documento no es una factura fiscal.',
      'billing.form.customer': 'Cliente',
      'billing.form.customer.pick': 'Selecciona un cliente',
      'billing.form.condo': 'Condominio',
      'billing.form.condo.any': 'Toda la organización',
      'billing.form.description': 'Concepto',
      'billing.form.start': 'Inicio del período',
      'billing.form.end': 'Fin del período',
      'billing.form.currency': 'Moneda',
      'billing.form.amount': 'Monto',
      'billing.form.due': 'Vencimiento',
      'billing.form.due.hint': 'Vacío: se aplica el plazo de Configuración.',
      'billing.form.notes': 'Notas internas',
      'billing.form.submit': 'Emitir documento',
      'billing.form.ok': 'Documento {number} emitido.',
      'billing.run.title': 'Generar cobros del mes',
      'billing.run.subtitle':
        'Crea un documento por suscripción activa y confirmada. Revisa la vista previa antes de emitir.',
      'billing.run.month': 'Mes a cobrar',
      'billing.run.preview': 'Revisar',
      'billing.run.rules':
        'No se cobran pruebas, cuentas demo o internas, suscripciones con cobro automático del proveedor ni montos en cero. Volver a ejecutar el mismo mes no duplica documentos.',
      'billing.run.confirm': 'Emitir {count} documentos',
      'billing.run.nothing': 'No hay documentos nuevos que emitir para este mes.',
      'billing.run.done': '{count} documentos emitidos.',
      'billing.run.outcome': 'Resultado',
      'billing.outcome.would_issue': 'Se emitirá',
      'billing.outcome.issued': 'Emitido',
      'billing.outcome.already_issued': 'Ya emitido',
      'billing.outcome.skipped_status': 'No activa',
      'billing.outcome.skipped_not_confirmed': 'Sin confirmación comercial',
      'billing.outcome.skipped_automatic_billing': 'Cobro automático',
      'billing.outcome.skipped_zero_amount': 'Monto cero',
      'billing.outcome.not_due': 'Anual: no corresponde',
    },
    en: {
      'billing.title': 'Billing',
      'billing.subtitle':
        'Habitta’s collection documents to its customers and the payments received. Kept apart from condominium money.',
      'billing.notice':
        'These are collection documents, not tax invoices. Habitta will not issue tax invoices until the company is incorporated and the legal requirements are defined.',
      'billing.issue': 'Issue document',
      'billing.run': 'Run monthly billing',
      'billing.kpi.invoiced': 'Issued this month',
      'billing.kpi.collected': 'Collected this month',
      'billing.kpi.outstanding': 'Outstanding',
      'billing.kpi.overdue': 'Overdue',
      'billing.kpi.open': '{count} open documents',
      'billing.kpi.overdueCount': '{count} overdue documents',
      'billing.list': 'Collection documents',
      'billing.list.hint': 'Select a document to see its detail, record a payment or void it.',
      'billing.filter.search': 'Number, customer or concept',
      'billing.filter.customer': 'Customer',
      'billing.filter.month': 'Period',
      'billing.empty': 'No collection documents yet',
      'billing.empty.text':
        'Issue the first one or run this month’s billing from active subscriptions.',
      'billing.col.number': 'Document',
      'billing.col.customer': 'Customer',
      'billing.col.period': 'Period',
      'billing.col.due': 'Due',
      'billing.col.amount': 'Amount',
      'billing.col.outstanding': 'Outstanding',
      'billing.col.state': 'Status',
      'billing.state.pending': 'Pending',
      'billing.state.partially_paid': 'Partially paid',
      'billing.state.paid': 'Paid',
      'billing.state.overdue': 'Overdue',
      'billing.state.void': 'Void',
      'billing.method.bank_transfer': 'Bank transfer',
      'billing.method.international_transfer': 'International transfer',
      'billing.method.zelle': 'Zelle',
      'billing.method.cash': 'Cash',
      'billing.method.card_provider': 'Card provider',
      'billing.method.other': 'Other',
      'billing.detail.collection': 'Collection',
      'billing.detail.automatic': 'Automatic (provider)',
      'billing.detail.manual': 'Manual',
      'billing.detail.payments': 'Recorded payments',
      'billing.detail.noPayments': 'No payments recorded.',
      'billing.detail.reversed': 'Reversed: {reason}',
      'billing.detail.reverse': 'Reverse',
      'billing.detail.void': 'Void document',
      'billing.detail.voidReason': 'Reason for voiding',
      'billing.detail.reverseReason': 'Reason for the reversal',
      'billing.detail.voidConfirm':
        'Void {number}. The document stays visible as void and cannot be reopened.',
      'billing.detail.voided': 'Document voided.',
      'billing.detail.reversedOk': 'Payment reversed.',
      'billing.pay.title': 'Record payment',
      'billing.pay.amount': 'Amount received',
      'billing.pay.date': 'Date received',
      'billing.pay.method': 'Method',
      'billing.pay.reference': 'Reference',
      'billing.pay.reference.hint': 'Transfer number or receipt. It cannot repeat.',
      'billing.pay.account': 'Receiving account',
      'billing.pay.account.none': 'No specific account',
      'billing.pay.notes': 'Notes',
      'billing.pay.submit': 'Record payment',
      'billing.pay.ok': 'Payment recorded.',
      'billing.form.title': 'Issue a collection document',
      'billing.form.subtitle':
        'The number is assigned on issue. The document is not a tax invoice.',
      'billing.form.customer': 'Customer',
      'billing.form.customer.pick': 'Choose a customer',
      'billing.form.condo': 'Condominium',
      'billing.form.condo.any': 'Whole organization',
      'billing.form.description': 'Concept',
      'billing.form.start': 'Period start',
      'billing.form.end': 'Period end',
      'billing.form.currency': 'Currency',
      'billing.form.amount': 'Amount',
      'billing.form.due': 'Due date',
      'billing.form.due.hint': 'Empty: the term from Settings applies.',
      'billing.form.notes': 'Internal notes',
      'billing.form.submit': 'Issue document',
      'billing.form.ok': 'Document {number} issued.',
      'billing.run.title': 'Run monthly billing',
      'billing.run.subtitle':
        'Creates one document per active, confirmed subscription. Review the preview before issuing.',
      'billing.run.month': 'Month to bill',
      'billing.run.preview': 'Review',
      'billing.run.rules':
        'Trials, demo or internal accounts, subscriptions billed automatically by the provider and zero amounts are never billed. Running the same month again never duplicates documents.',
      'billing.run.confirm': 'Issue {count} documents',
      'billing.run.nothing': 'There are no new documents to issue for this month.',
      'billing.run.done': '{count} documents issued.',
      'billing.run.outcome': 'Outcome',
      'billing.outcome.would_issue': 'Will issue',
      'billing.outcome.issued': 'Issued',
      'billing.outcome.already_issued': 'Already issued',
      'billing.outcome.skipped_status': 'Not active',
      'billing.outcome.skipped_not_confirmed': 'Not commercially confirmed',
      'billing.outcome.skipped_automatic_billing': 'Automatic billing',
      'billing.outcome.skipped_zero_amount': 'Zero amount',
      'billing.outcome.not_due': 'Annual: not due',
    },
  });

  const STATE_TONES = {
    pending: 'info',
    partially_paid: 'warning',
    paid: 'success',
    overdue: 'danger',
    void: 'neutral',
  };
  const METHODS = [
    'bank_transfer',
    'international_transfer',
    'zelle',
    'cash',
    'card_provider',
    'other',
  ];
  const OUTCOME_TONES = {
    would_issue: 'info',
    issued: 'success',
    already_issued: 'neutral',
    not_due: 'neutral',
  };

  let invoices = [];
  let customers = [];
  let accounts = [];
  const filters = {
    search: A.params().get('q') || '',
    state: A.params().get('state') || '',
    organization: A.params().get('organization') || '',
    month: A.params().get('month') || '',
  };

  const today = () => new Date().toISOString().slice(0, 10);
  const monthStart = () => `${today().slice(0, 8)}01`;
  const monthEnd = () => {
    const date = new Date();
    return new Date(date.getFullYear(), date.getMonth() + 1, 0).toISOString().slice(0, 10);
  };
  const stateBadge = (state) =>
    A.badge(t(`billing.state.${state}`, state), STATE_TONES[state] || 'neutral');

  const kpiContainer = el('div');
  const listContainer = el('div');

  function renderKpis(summary) {
    const row = summary[0] || { currency: 'USD' };
    return el('div', { class: 'kpi-grid' }, [
      A.kpi({
        label: t('billing.kpi.invoiced'),
        value: A.formatMoney(row.invoiced_this_month || 0, row.currency),
      }),
      A.kpi({
        label: t('billing.kpi.collected'),
        value: A.formatMoney(row.collected_this_month || 0, row.currency),
      }),
      A.kpi({
        label: t('billing.kpi.outstanding'),
        value: A.formatMoney(row.outstanding_total || 0, row.currency),
        note: t('billing.kpi.open', { count: row.open_invoices || 0 }),
      }),
      A.kpi({
        label: t('billing.kpi.overdue'),
        value: A.formatMoney(row.overdue_total || 0, row.currency),
        note: t('billing.kpi.overdueCount', { count: row.overdue_invoices || 0 }),
        tone: Number(row.overdue_invoices) > 0 ? 'danger' : null,
      }),
    ]);
  }

  function filtered() {
    const needle = filters.search.trim().toLowerCase();
    return invoices.filter(
      (row) =>
        (!filters.state || row.payment_state === filters.state) &&
        (!filters.organization || row.organization_id === filters.organization) &&
        (!filters.month || String(row.period_start).startsWith(filters.month)) &&
        (!needle ||
          [row.invoice_number, row.organization_name, row.condominium_name, row.description]
            .filter(Boolean)
            .some((value) => value.toLowerCase().includes(needle))),
    );
  }

  function filterBar() {
    const update = (key) => (event) => {
      filters[key] = event.target.value;
      A.setParams({
        q: filters.search,
        state: filters.state,
        organization: filters.organization,
        month: filters.month,
      });
      renderList();
    };
    const organizations = [
      ...new Map(invoices.map((row) => [row.organization_id, row.organization_name])).entries(),
    ].sort((a, b) => a[1].localeCompare(b[1]));
    return el('div', { class: 'filter-bar' }, [
      el('label', { class: 'field field--search' }, [
        t('filter.search'),
        el('input', {
          type: 'search',
          value: filters.search,
          placeholder: t('billing.filter.search'),
          oninput: update('search'),
        }),
      ]),
      A.field({
        label: t('filter.status'),
        control: A.select(
          [
            ['', t('filter.all')],
            ...Object.keys(STATE_TONES).map((state) => [state, t(`billing.state.${state}`)]),
          ],
          filters.state,
          { onchange: update('state') },
        ),
      }),
      A.field({
        label: t('billing.filter.customer'),
        control: A.select([['', t('filter.all')], ...organizations], filters.organization, {
          onchange: update('organization'),
        }),
      }),
      A.field({
        label: t('billing.filter.month'),
        control: el('input', { type: 'month', value: filters.month, onchange: update('month') }),
      }),
    ]);
  }

  function renderList() {
    const rows = filtered();
    const anyFilter = Object.values(filters).some(Boolean);
    listContainer.replaceChildren(
      filterBar(),
      A.table({
        rows,
        onRowClick: openDetail,
        empty: anyFilter
          ? {
              title: t('state.empty.filtered'),
              text: t('state.empty.filtered.hint'),
              action: { label: t('action.clear'), onClick: clearFilters },
            }
          : {
              title: t('billing.empty'),
              text: t('billing.empty.text'),
              action: { label: t('billing.issue'), onClick: openIssue },
            },
        columns: [
          {
            label: t('billing.col.number'),
            render: (row) =>
              el('span', {}, [
                el('span', { class: 'cell-title', text: row.invoice_number }),
                el('span', { class: 'cell-sub', text: row.description }),
              ]),
          },
          {
            label: t('billing.col.customer'),
            render: (row) =>
              el('span', {}, [
                el('span', { class: 'cell-title', text: row.organization_name }),
                row.condominium_name
                  ? el('span', { class: 'cell-sub', text: row.condominium_name })
                  : null,
              ]),
          },
          {
            label: t('billing.col.period'),
            render: (row) => `${A.formatDate(row.period_start)} – ${A.formatDate(row.period_end)}`,
          },
          { label: t('billing.col.due'), render: (row) => A.formatDate(row.due_date) },
          {
            label: t('billing.col.amount'),
            numeric: true,
            render: (row) => A.formatMoney(row.amount, row.currency),
          },
          {
            label: t('billing.col.outstanding'),
            numeric: true,
            render: (row) => A.formatMoney(row.outstanding_amount, row.currency),
          },
          { label: t('billing.col.state'), render: (row) => stateBadge(row.payment_state) },
        ],
      }),
    );
  }

  function clearFilters() {
    Object.assign(filters, { search: '', state: '', organization: '', month: '' });
    A.setParams({ q: null, state: null, organization: null, month: null });
    renderList();
  }

  async function refresh() {
    await Promise.all([
      A.load(kpiContainer, () => A.rpc('platform_billing_summary'), renderKpis),
      A.load(
        listContainer,
        () =>
          A.rpc('platform_list_saas_invoices', {
            p_organization: null,
            p_state: null,
            p_limit: 500,
          }),
        (rows) => {
          invoices = rows;
          renderList();
          return null;
        },
      ),
    ]);
  }

  // ----------------------------------------------------------------------------- detail
  async function openDetail(invoice) {
    const body = el('div', {}, [A.state.loading()]);
    const footer = [];
    if (invoice.payment_state !== 'void' && Number(invoice.paid_amount) === 0) {
      footer.push(
        el('button', {
          class: 'secondary-button',
          type: 'button',
          text: t('billing.detail.void'),
          onclick: () => voidInvoice(invoice, close),
        }),
      );
    }
    const { close } = A.drawer({
      title: invoice.invoice_number,
      subtitle: `${invoice.organization_name}${invoice.condominium_name ? ` · ${invoice.condominium_name}` : ''}`,
      body,
      footer,
      wide: true,
    });
    try {
      const payments = await A.rpc('platform_list_saas_payments', { p_invoice: invoice.id });
      body.replaceChildren(
        el('dl', { class: 'facts' }, [
          fact(t('billing.col.state'), stateBadge(invoice.payment_state)),
          fact(t('billing.col.amount'), A.formatMoney(invoice.amount, invoice.currency)),
          fact(
            t('billing.col.outstanding'),
            A.formatMoney(invoice.outstanding_amount, invoice.currency),
          ),
          fact(
            t('billing.col.period'),
            `${A.formatDate(invoice.period_start)} – ${A.formatDate(invoice.period_end)}`,
          ),
          fact(t('billing.col.due'), A.formatDate(invoice.due_date)),
          fact(
            t('billing.detail.collection'),
            t(
              invoice.collection_method === 'automatic'
                ? 'billing.detail.automatic'
                : 'billing.detail.manual',
            ),
          ),
          fact(t('billing.form.description'), invoice.description, true),
        ]),
        el('h3', { text: t('billing.detail.payments') }),
        payments.length
          ? el(
              'ul',
              { class: 'item-list' },
              payments.map((payment) =>
                el('li', {}, [
                  el('span', {}, [
                    el('span', {
                      class: 'cell-title',
                      text: `${A.formatMoney(payment.amount, payment.currency)} · ${t(`billing.method.${payment.method}`, payment.method)}`,
                    }),
                    el('span', {
                      class: 'cell-sub',
                      text: `${A.formatDate(payment.received_on)}${payment.reference ? ` · ${payment.reference}` : ''}`,
                    }),
                    payment.reversed_at
                      ? el('span', {
                          class: 'cell-sub',
                          text: t('billing.detail.reversed', {
                            reason: payment.reversal_reason || '',
                          }),
                        })
                      : null,
                  ]),
                  payment.reversed_at
                    ? A.badge(t('billing.detail.reverse'), 'neutral')
                    : el('button', {
                        class: 'secondary-button button-sm',
                        type: 'button',
                        text: t('billing.detail.reverse'),
                        onclick: () => reversePayment(payment, close),
                      }),
                ]),
              ),
            )
          : el('p', { class: 'muted', text: t('billing.detail.noPayments') }),
        invoice.payment_state !== 'void' && Number(invoice.outstanding_amount) > 0
          ? paymentForm(invoice, close)
          : null,
      );
    } catch (error) {
      body.replaceChildren(A.state.error(error));
    }
  }

  function fact(label, value, full) {
    return el('div', { style: full ? 'grid-column:1/-1' : null }, [
      el('dt', { text: label }),
      el('dd', {}, [value]),
    ]);
  }

  function paymentForm(invoice, close) {
    const form = el('form', { class: 'admin-form', style: 'margin-top:1.25rem' }, [
      el('h3', { class: 'full', text: t('billing.pay.title') }),
      A.field({
        label: t('billing.pay.amount'),
        control: el('input', {
          name: 'amount',
          type: 'number',
          min: '0.01',
          step: '0.01',
          required: true,
          value: invoice.outstanding_amount,
        }),
      }),
      A.field({
        label: t('billing.pay.date'),
        control: el('input', {
          name: 'received_on',
          type: 'date',
          required: true,
          value: today(),
          max: today(),
        }),
      }),
      A.field({
        label: t('billing.pay.method'),
        control: A.select(
          METHODS.map((method) => [method, t(`billing.method.${method}`)]),
          'bank_transfer',
          { name: 'method' },
        ),
      }),
      A.field({
        label: t('billing.pay.reference'),
        hint: t('billing.pay.reference.hint'),
        control: el('input', { name: 'reference', maxlength: '120' }),
      }),
      A.field({
        label: t('billing.pay.account'),
        control: A.select(
          [
            ['', t('billing.pay.account.none')],
            ...accounts
              .filter((account) => account.is_active)
              .map((account) => [account.id, `${account.label} · ${account.currency}`]),
          ],
          '',
          { name: 'account' },
        ),
      }),
      A.field({
        label: t('billing.pay.notes'),
        full: true,
        control: el('textarea', { name: 'notes', rows: '2', maxlength: '1000' }),
      }),
      el('div', { class: 'form-actions full' }, [
        el('button', { class: 'primary-button', type: 'submit', text: t('billing.pay.submit') }),
      ]),
    ]);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const data = new FormData(form);
      const submit = form.querySelector('[type=submit]');
      submit.disabled = true;
      try {
        await A.rpc('platform_record_saas_payment', {
          p_invoice: invoice.id,
          p_amount: Number(data.get('amount')),
          p_currency: invoice.currency,
          p_received_on: data.get('received_on'),
          p_method: data.get('method'),
          p_reference: data.get('reference') || null,
          p_collection_account: data.get('account') || null,
          p_notes: data.get('notes') || null,
        });
        A.toast(t('billing.pay.ok'));
        close();
        await refresh();
      } catch (error) {
        A.toast(error.message, 'error');
        submit.disabled = false;
      }
    });
    return form;
  }

  async function askReason(title, label, confirmLabel) {
    return new Promise((resolve) => {
      let value = null;
      const input = el('textarea', { rows: '3', minlength: '3', maxlength: '300', required: true });
      const { close } = A.drawer({
        title,
        body: A.field({ label, control: input, full: true }),
        footer: [
          el('button', {
            class: 'secondary-button',
            type: 'button',
            text: t('action.cancel'),
            onclick: () => close(),
          }),
          el('button', {
            class: 'danger-button',
            type: 'button',
            text: confirmLabel,
            onclick: () => {
              if (input.value.trim().length < 3) {
                input.reportValidity();
                return;
              }
              value = input.value.trim();
              close();
            },
          }),
        ],
        onClose: () => resolve(value),
      });
    });
  }

  async function voidInvoice(invoice, closeDetail) {
    const reason = await askReason(
      t('billing.detail.voidConfirm', { number: invoice.invoice_number }),
      t('billing.detail.voidReason'),
      t('billing.detail.void'),
    );
    if (!reason) return;
    try {
      await A.rpc('platform_void_saas_invoice', { p_invoice: invoice.id, p_reason: reason });
      A.toast(t('billing.detail.voided'));
      closeDetail();
      await refresh();
    } catch (error) {
      A.toast(error.message, 'error');
    }
  }

  async function reversePayment(payment, closeDetail) {
    const reason = await askReason(
      t('billing.detail.reverse'),
      t('billing.detail.reverseReason'),
      t('billing.detail.reverse'),
    );
    if (!reason) return;
    try {
      await A.rpc('platform_reverse_saas_payment', { p_payment: payment.id, p_reason: reason });
      A.toast(t('billing.detail.reversedOk'));
      closeDetail();
      await refresh();
    } catch (error) {
      A.toast(error.message, 'error');
    }
  }

  // ------------------------------------------------------------------------------ issue
  async function openIssue() {
    if (!customers.length) {
      const rows = await A.rpc('get_platform_operations_overview').catch(() => []);
      const map = new Map();
      for (const row of rows) {
        if (row.account_type !== 'customer') continue;
        if (!map.has(row.organization_id))
          map.set(row.organization_id, {
            id: row.organization_id,
            name: row.organization_name,
            condos: [],
          });
        if (row.condominium_id)
          map.get(row.organization_id).condos.push([row.condominium_id, row.condominium_name]);
      }
      customers = [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
    }
    const condoSelect = A.select([['', t('billing.form.condo.any')]], '', { name: 'condominium' });
    const customerSelect = A.select(
      [
        ['', t('billing.form.customer.pick')],
        ...customers.map((customer) => [customer.id, customer.name]),
      ],
      filters.organization,
      {
        name: 'organization',
        required: true,
        onchange: (event) => fillCondos(event.target.value),
      },
    );
    function fillCondos(organizationId) {
      const customer = customers.find((item) => item.id === organizationId);
      condoSelect.replaceChildren(
        ...[['', t('billing.form.condo.any')], ...(customer?.condos || [])].map(([value, label]) =>
          el('option', { value }, [label]),
        ),
      );
    }
    fillCondos(filters.organization);
    const form = el('form', { class: 'admin-form', id: 'issue-form' }, [
      A.field({ label: t('billing.form.customer'), control: customerSelect }),
      A.field({ label: t('billing.form.condo'), control: condoSelect }),
      A.field({
        label: t('billing.form.description'),
        full: true,
        control: el('input', {
          name: 'description',
          required: true,
          minlength: '3',
          maxlength: '300',
        }),
      }),
      A.field({
        label: t('billing.form.start'),
        control: el('input', {
          name: 'period_start',
          type: 'date',
          required: true,
          value: monthStart(),
        }),
      }),
      A.field({
        label: t('billing.form.end'),
        control: el('input', {
          name: 'period_end',
          type: 'date',
          required: true,
          value: monthEnd(),
        }),
      }),
      A.field({
        label: t('billing.form.currency'),
        control: el('input', {
          name: 'currency',
          required: true,
          value: 'USD',
          pattern: '[A-Za-z]{3}',
          maxlength: '3',
        }),
      }),
      A.field({
        label: t('billing.form.amount'),
        control: el('input', {
          name: 'amount',
          type: 'number',
          min: '0.01',
          step: '0.01',
          required: true,
        }),
      }),
      A.field({
        label: t('billing.form.due'),
        hint: t('billing.form.due.hint'),
        control: el('input', { name: 'due', type: 'date' }),
      }),
      A.field({
        label: t('billing.form.notes'),
        full: true,
        control: el('textarea', { name: 'notes', rows: '2', maxlength: '1000' }),
      }),
    ]);
    const submit = el('button', {
      class: 'primary-button',
      type: 'submit',
      form: 'issue-form',
      text: t('billing.form.submit'),
    });
    const { close } = A.drawer({
      title: t('billing.form.title'),
      subtitle: t('billing.form.subtitle'),
      body: [
        el('p', { class: 'notice', text: t('billing.notice') }),
        el('div', { style: 'height:1rem' }),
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
        const invoice = await A.rpc('platform_issue_saas_invoice', {
          p_organization: data.get('organization'),
          p_condominium: data.get('condominium') || null,
          p_description: data.get('description'),
          p_period_start: data.get('period_start'),
          p_period_end: data.get('period_end'),
          p_currency: String(data.get('currency')).toUpperCase(),
          p_amount: Number(data.get('amount')),
          p_due_date: data.get('due') || null,
          p_notes: data.get('notes') || null,
        });
        A.toast(t('billing.form.ok', { number: invoice.invoice_number }));
        close();
        await refresh();
      } catch (error) {
        A.toast(error.message, 'error');
        submit.disabled = false;
      }
    });
  }

  // -------------------------------------------------------------------------------- run
  function openRun() {
    const monthInput = el('input', { type: 'month', value: today().slice(0, 7), required: true });
    const result = el('div');
    const confirm = el('button', { class: 'primary-button', type: 'button', hidden: true });
    let ready = 0;
    async function preview() {
      confirm.hidden = true;
      await A.load(
        result,
        () =>
          A.rpc('platform_generate_subscription_invoices', {
            p_period_month: `${monthInput.value}-01`,
            p_dry_run: true,
          }),
        (rows) => {
          ready = rows.filter((row) => row.outcome === 'would_issue').length;
          confirm.hidden = ready === 0;
          confirm.textContent = t('billing.run.confirm', { count: ready });
          return [
            ready ? null : el('p', { class: 'notice', text: t('billing.run.nothing') }),
            outcomeTable(rows),
          ];
        },
      );
    }
    confirm.addEventListener('click', async () => {
      confirm.disabled = true;
      try {
        const rows = await A.rpc('platform_generate_subscription_invoices', {
          p_period_month: `${monthInput.value}-01`,
          p_dry_run: false,
        });
        const issued = rows.filter((row) => row.outcome === 'issued').length;
        A.toast(t('billing.run.done', { count: issued }));
        result.replaceChildren(outcomeTable(rows));
        confirm.hidden = true;
        await refresh();
      } catch (error) {
        A.toast(error.message, 'error');
      } finally {
        confirm.disabled = false;
      }
    });
    A.drawer({
      title: t('billing.run.title'),
      subtitle: t('billing.run.subtitle'),
      wide: true,
      body: [
        el('p', { class: 'notice', text: t('billing.run.rules') }),
        el('div', { class: 'filter-bar', style: 'margin-top:1rem' }, [
          A.field({ label: t('billing.run.month'), control: monthInput }),
          el('button', {
            class: 'secondary-button',
            type: 'button',
            text: t('billing.run.preview'),
            onclick: preview,
          }),
        ]),
        result,
      ],
      footer: [confirm],
    });
    preview();
  }

  function outcomeTable(rows) {
    return A.table({
      rows,
      empty: { title: t('billing.run.nothing') },
      columns: [
        {
          label: t('billing.col.customer'),
          render: (row) =>
            el('span', {}, [
              el('span', { class: 'cell-title', text: row.organization_name }),
              el('span', { class: 'cell-sub', text: row.condominium_name }),
            ]),
        },
        {
          label: 'Plan',
          render: (row) =>
            `${row.plan_code} · ${row.billing_period === 'annual' ? (A.language === 'en' ? 'annual' : 'anual') : A.language === 'en' ? 'monthly' : 'mensual'}`,
        },
        {
          label: t('billing.col.amount'),
          numeric: true,
          render: (row) => A.formatMoney(row.amount, row.currency),
        },
        {
          label: t('billing.run.outcome'),
          render: (row) =>
            el('span', {}, [
              A.badge(
                t(`billing.outcome.${row.outcome}`, row.outcome),
                OUTCOME_TONES[row.outcome] || 'warning',
              ),
              row.invoice_number
                ? el('span', { class: 'cell-sub', text: row.invoice_number })
                : null,
            ]),
        },
      ],
    });
  }

  // ------------------------------------------------------------------------------ mount
  A.mountShell({
    titleKey: 'billing.title',
    subtitleKey: 'billing.subtitle',
    actions: [
      el('button', {
        class: 'secondary-button',
        type: 'button',
        text: t('billing.run'),
        onclick: openRun,
      }),
      el('button', {
        class: 'primary-button',
        type: 'button',
        text: t('billing.issue'),
        onclick: openIssue,
      }),
    ],
  });
  document.querySelector('#page-content').append(
    el('p', { class: 'notice', text: t('billing.notice'), style: 'margin-bottom:1.25rem' }),
    kpiContainer,
    A.section({
      title: t('billing.list'),
      description: t('billing.list.hint'),
      body: listContainer,
    }),
  );
  A.rpc('platform_list_collection_accounts')
    .then((rows) => (accounts = rows))
    .catch(() => {});
  refresh().then(() => {
    if (A.params().get('run') === '1') openRun();
    if (A.params().get('issue') === '1') openIssue();
  });
})();
