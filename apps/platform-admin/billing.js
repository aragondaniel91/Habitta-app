// Facturación e ingresos (CR-C, CR-D05). Manual collection of Habitta subscriptions: invoices,
// payments received, reversals. Real recorded amounts only; Habitta revenue never touches any
// condominium's funds or ledger.
(function () {
  const A = window.HabittaAdmin;
  const { el, t } = A;
  A.addStrings({
    es: {
      'billing.title': 'Facturación e ingresos',
      'billing.subtitle':
        'Facturas de suscripción, cobros recibidos y saldos. Solo dinero registrado, nunca estimaciones.',
      'billing.kpi.invoiced': 'Facturado este mes',
      'billing.kpi.collected': 'Cobrado este mes',
      'billing.kpi.outstanding': 'Pendiente de cobro',
      'billing.kpi.overdue': 'Vencido',
      'billing.issue': 'Emitir factura',
      'billing.invoices': 'Facturas',
      'billing.payments': 'Cobros de la factura',
      'billing.record': 'Registrar cobro',
      'billing.void': 'Anular factura',
      'billing.reverse': 'Reversar cobro',
      'billing.customer': 'Cliente y condominio',
      'billing.description': 'Concepto',
      'billing.period_start': 'Inicio del periodo',
      'billing.period_end': 'Fin del periodo',
      'billing.amount': 'Importe',
      'billing.currency': 'Moneda',
      'billing.due': 'Vence',
      'billing.notes': 'Notas internas',
      'billing.received_on': 'Fecha de cobro',
      'billing.method': 'Método',
      'billing.reference': 'Referencia',
      'billing.account': 'Cuenta receptora',
      'billing.state.all': 'Todos los estados',
      'billing.no_currency': 'Todavía no hay facturas: los indicadores aparecen con la primera.',
      'billing.select_invoice': 'Selecciona una factura para ver sus cobros o registrar uno.',
    },
    en: {
      'billing.title': 'Billing & revenue',
      'billing.subtitle':
        'Subscription invoices, payments received and balances. Recorded money only, never estimates.',
      'billing.kpi.invoiced': 'Invoiced this month',
      'billing.kpi.collected': 'Collected this month',
      'billing.kpi.outstanding': 'Outstanding',
      'billing.kpi.overdue': 'Overdue',
      'billing.issue': 'Issue invoice',
      'billing.invoices': 'Invoices',
      'billing.payments': 'Payments for this invoice',
      'billing.record': 'Record payment',
      'billing.void': 'Void invoice',
      'billing.reverse': 'Reverse payment',
      'billing.customer': 'Customer and condominium',
      'billing.description': 'Description',
      'billing.period_start': 'Period start',
      'billing.period_end': 'Period end',
      'billing.amount': 'Amount',
      'billing.currency': 'Currency',
      'billing.due': 'Due',
      'billing.notes': 'Internal notes',
      'billing.received_on': 'Received on',
      'billing.method': 'Method',
      'billing.reference': 'Reference',
      'billing.account': 'Receiving account',
      'billing.state.all': 'All states',
      'billing.no_currency': 'No invoices yet: indicators appear with the first one.',
      'billing.select_invoice': 'Select an invoice to see its payments or record one.',
    },
  });

  const STATE_TONE = {
    paid: 'success',
    partially_paid: 'info',
    pending: 'neutral',
    overdue: 'warning',
    void: 'danger',
  };
  const STATE_LABEL = {
    es: {
      paid: 'Pagada',
      partially_paid: 'Pago parcial',
      pending: 'Pendiente',
      overdue: 'Vencida',
      void: 'Anulada',
    },
    en: {
      paid: 'Paid',
      partially_paid: 'Partially paid',
      pending: 'Pending',
      overdue: 'Overdue',
      void: 'Void',
    },
  };
  const METHODS = [
    'bank_transfer',
    'international_transfer',
    'zelle',
    'cash',
    'card_provider',
    'other',
  ];
  const METHOD_LABEL = {
    es: {
      bank_transfer: 'Transferencia bancaria',
      international_transfer: 'Transferencia internacional',
      zelle: 'Zelle',
      cash: 'Efectivo',
      card_provider: 'Tarjeta (proveedor)',
      other: 'Otro',
    },
    en: {
      bank_transfer: 'Bank transfer',
      international_transfer: 'International transfer',
      zelle: 'Zelle',
      cash: 'Cash',
      card_provider: 'Card (provider)',
      other: 'Other',
    },
  };

  let customers = [];
  let accounts = [];
  let selected = null;

  A.mountShell({ titleKey: 'billing.title', subtitleKey: 'billing.subtitle' });
  const main = document.querySelector('#platform-main');
  const kpis = el('div', { class: 'kpi-grid' });
  const invoicesBody = el('tbody');
  const stateFilter = el('select', { 'aria-label': t('billing.state.all') });
  const detail = el('div', {}, [el('p', { class: 'muted', text: t('billing.select_invoice') })]);

  const issueForm = el('form', { class: 'admin-form' });
  main.append(
    kpis,
    el('div', { class: 'split' }, [
      el('section', { class: 'page-section' }, [
        el('header', {}, [el('h2', { text: t('billing.invoices') }), stateFilter]),
        el('div', { class: 'admin-table-wrap' }, [
          el('table', { class: 'admin-table' }, [
            el('thead', {}, [
              el('tr', {}, [
                el('th', { text: '#' }),
                el('th', { text: t('billing.customer') }),
                el('th', { text: t('billing.due') }),
                el('th', { class: 'numeric', text: t('billing.amount') }),
                el('th', { class: 'numeric', text: t('billing.kpi.outstanding') }),
                el('th', { text: '' }),
              ]),
            ]),
            invoicesBody,
          ]),
        ]),
      ]),
      el('section', { class: 'page-section' }, [detail]),
    ]),
    el('section', { class: 'page-section' }, [
      el('header', {}, [el('h2', { text: t('billing.issue') })]),
      issueForm,
    ]),
  );

  const stateLabel = (state) => STATE_LABEL[A.language][state] ?? state;

  function renderKpis(summary) {
    kpis.replaceChildren();
    if (!summary.length) {
      kpis.append(el('p', { class: 'notice', text: t('billing.no_currency') }));
      return;
    }
    for (const row of summary) {
      kpis.append(
        el('div', { class: 'kpi' }, [
          el('p', { text: `${t('billing.kpi.invoiced')} · ${row.currency}` }),
          el('strong', { text: A.formatMoney(row.invoiced_this_month, row.currency) }),
        ]),
        el('div', { class: 'kpi' }, [
          el('p', { text: `${t('billing.kpi.collected')} · ${row.currency}` }),
          el('strong', { text: A.formatMoney(row.collected_this_month, row.currency) }),
        ]),
        el('div', { class: 'kpi' }, [
          el('p', { text: `${t('billing.kpi.outstanding')} · ${row.currency}` }),
          el('strong', { text: A.formatMoney(row.outstanding_total, row.currency) }),
          el('small', { text: `${row.open_invoices}` }),
        ]),
        el('div', { class: `kpi${Number(row.overdue_invoices) > 0 ? ' kpi--attention' : ''}` }, [
          el('p', { text: `${t('billing.kpi.overdue')} · ${row.currency}` }),
          el('strong', { text: A.formatMoney(row.overdue_total, row.currency) }),
          el('small', { text: `${row.overdue_invoices}` }),
        ]),
      );
    }
  }

  async function loadInvoices() {
    invoicesBody.replaceChildren(
      el('tr', {}, [el('td', { colspan: '6', text: t('state.loading') })]),
    );
    try {
      const [summary, invoices] = await Promise.all([
        A.rpc('platform_billing_summary'),
        A.rpc('platform_list_saas_invoices', {
          p_organization: null,
          p_state: stateFilter.value || null,
          p_limit: 200,
        }),
      ]);
      renderKpis(summary);
      invoicesBody.replaceChildren();
      if (!invoices.length)
        invoicesBody.append(
          el('tr', {}, [el('td', { colspan: '6', class: 'muted', text: t('state.empty') })]),
        );
      for (const invoice of invoices) {
        const row = el(
          'tr',
          {
            'data-selectable': true,
            'aria-selected': selected?.id === invoice.id ? 'true' : 'false',
            onclick: () => showInvoice(invoice),
          },
          [
            el('td', { text: invoice.invoice_number }),
            el('td', {}, [
              el('strong', { text: invoice.organization_name }),
              el('br'),
              el('small', { class: 'muted', text: invoice.condominium_name ?? '' }),
            ]),
            el('td', { text: A.formatDate(invoice.due_date) }),
            el('td', { class: 'numeric', text: A.formatMoney(invoice.amount, invoice.currency) }),
            el('td', {
              class: 'numeric',
              text: A.formatMoney(invoice.outstanding_amount, invoice.currency),
            }),
            el('td', {}, [
              A.badge(stateLabel(invoice.payment_state), STATE_TONE[invoice.payment_state]),
            ]),
          ],
        );
        invoicesBody.append(row);
      }
    } catch (error) {
      invoicesBody.replaceChildren(el('tr', {}, [el('td', { colspan: '6', text: error.message })]));
    }
  }

  async function showInvoice(invoice) {
    selected = invoice;
    detail.replaceChildren(el('p', { text: t('state.loading') }));
    try {
      const payments = await A.rpc('platform_list_saas_payments', { p_invoice: invoice.id });
      const list = el('tbody');
      for (const payment of payments) {
        list.append(
          el('tr', {}, [
            el('td', { text: A.formatDate(payment.received_on) }),
            el('td', { text: METHOD_LABEL[A.language][payment.method] ?? payment.method }),
            el('td', { text: payment.reference ?? '—' }),
            el('td', { class: 'numeric', text: A.formatMoney(payment.amount, payment.currency) }),
            el(
              'td',
              {},
              payment.reversed_at
                ? [A.badge(A.language === 'en' ? 'Reversed' : 'Reversado', 'danger')]
                : [
                    el('button', {
                      class: 'ghost-button',
                      type: 'button',
                      text: t('billing.reverse'),
                      onclick: () => reversePayment(payment),
                    }),
                  ],
            ),
          ]),
        );
      }
      const form = el('form', { class: 'admin-form' }, [
        el('label', {}, [
          t('billing.amount'),
          el('input', {
            name: 'amount',
            type: 'number',
            step: '0.01',
            min: '0.01',
            required: true,
            value: invoice.outstanding_amount,
          }),
        ]),
        el('label', {}, [
          t('billing.received_on'),
          el('input', {
            name: 'received_on',
            type: 'date',
            required: true,
            value: new Date().toISOString().slice(0, 10),
          }),
        ]),
        el('label', {}, [
          t('billing.method'),
          el(
            'select',
            { name: 'method' },
            METHODS.map((m) => el('option', { value: m, text: METHOD_LABEL[A.language][m] })),
          ),
        ]),
        el('label', {}, [
          t('billing.reference'),
          el('input', { name: 'reference', maxlength: '120' }),
        ]),
        el('label', { class: 'full' }, [
          t('billing.account'),
          el('select', { name: 'account' }, [
            el('option', { value: '', text: '—' }),
            ...accounts
              .filter((a) => a.is_active && a.currency === invoice.currency)
              .map((a) => el('option', { value: a.id, text: a.label })),
          ]),
        ]),
        el('div', { class: 'form-actions' }, [
          el('button', { class: 'primary-button', type: 'submit', text: t('billing.record') }),
        ]),
      ]);
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const data = new FormData(form);
        try {
          await A.rpc('platform_record_saas_payment', {
            p_invoice: invoice.id,
            p_amount: Number(data.get('amount')),
            p_currency: invoice.currency,
            p_received_on: data.get('received_on'),
            p_method: data.get('method'),
            p_reference: data.get('reference') || null,
            p_collection_account: data.get('account') || null,
            p_notes: null,
          });
          A.toast(t('state.saved'));
          await loadInvoices();
          const refreshed = (
            await A.rpc('platform_list_saas_invoices', {
              p_organization: null,
              p_state: null,
              p_limit: 500,
            })
          ).find((i) => i.id === invoice.id);
          if (refreshed) await showInvoice(refreshed);
        } catch (error) {
          A.toast(error.message, 'error');
        }
      });
      detail.replaceChildren(
        el('header', {}, [
          el('h2', { text: `${invoice.invoice_number} · ${invoice.organization_name}` }),
          A.badge(stateLabel(invoice.payment_state), STATE_TONE[invoice.payment_state]),
        ]),
        el('p', {
          class: 'section-note',
          text: `${invoice.description} · ${A.formatDate(invoice.period_start)} – ${A.formatDate(invoice.period_end)}`,
        }),
        el('h3', { text: t('billing.payments') }),
        el('div', { class: 'admin-table-wrap' }, [el('table', { class: 'admin-table' }, [list])]),
        invoice.payment_state === 'void' || Number(invoice.outstanding_amount) <= 0 ? null : form,
        invoice.payment_state === 'void'
          ? null
          : el('div', { class: 'form-actions' }, [
              el('button', {
                class: 'secondary-button',
                type: 'button',
                text: t('billing.void'),
                onclick: () => voidInvoice(invoice),
              }),
            ]),
      );
    } catch (error) {
      detail.replaceChildren(el('p', { class: 'notice notice--danger', text: error.message }));
    }
  }

  async function voidInvoice(invoice) {
    const reason = window.prompt(
      A.language === 'en' ? 'Reason for voiding' : 'Motivo de la anulación',
    );
    if (!reason) return;
    try {
      await A.rpc('platform_void_saas_invoice', { p_invoice: invoice.id, p_reason: reason });
      A.toast(t('state.saved'));
      selected = null;
      detail.replaceChildren(el('p', { class: 'muted', text: t('billing.select_invoice') }));
      await loadInvoices();
    } catch (error) {
      A.toast(error.message, 'error');
    }
  }

  async function reversePayment(payment) {
    const reason = window.prompt(
      A.language === 'en' ? 'Reason for the reversal' : 'Motivo del reverso',
    );
    if (!reason) return;
    try {
      await A.rpc('platform_reverse_saas_payment', { p_payment: payment.id, p_reason: reason });
      A.toast(t('state.saved'));
      await loadInvoices();
      if (selected) {
        const refreshed = (
          await A.rpc('platform_list_saas_invoices', {
            p_organization: null,
            p_state: null,
            p_limit: 500,
          })
        ).find((i) => i.id === selected.id);
        if (refreshed) await showInvoice(refreshed);
      }
    } catch (error) {
      A.toast(error.message, 'error');
    }
  }

  function renderIssueForm() {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10);
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0).toISOString().slice(0, 10);
    const customerSelect = el('select', { name: 'customer', required: true }, [
      el('option', { value: '', text: '—' }),
      ...customers
        .filter((c) => c.account_type === 'customer')
        .map((c) =>
          el('option', {
            value: `${c.organization_id}|${c.condominium_id ?? ''}`,
            text: `${c.organization_name}${c.condominium_name ? ' · ' + c.condominium_name : ''}`,
          }),
        ),
    ]);
    const amount = el('input', {
      name: 'amount',
      type: 'number',
      step: '0.01',
      min: '0.01',
      required: true,
    });
    const currency = el('input', {
      name: 'currency',
      maxlength: '3',
      required: true,
      value: 'USD',
    });
    const description = el('input', { name: 'description', required: true, maxlength: '300' });
    customerSelect.addEventListener('change', () => {
      const [org, condo] = customerSelect.value.split('|');
      const match = customers.find(
        (c) => c.organization_id === org && (c.condominium_id ?? '') === condo,
      );
      if (match?.contracted_period_amount) amount.value = match.contracted_period_amount;
      if (match?.currency) currency.value = match.currency;
      if (match?.plan_name)
        description.value = `${match.plan_name} · ${match.billing_period === 'annual' ? (A.language === 'en' ? 'annual' : 'anual') : A.language === 'en' ? 'monthly' : 'mensual'}`;
    });
    issueForm.replaceChildren(
      el('label', { class: 'full' }, [t('billing.customer'), customerSelect]),
      el('label', { class: 'full' }, [t('billing.description'), description]),
      el('label', {}, [
        t('billing.period_start'),
        el('input', { name: 'period_start', type: 'date', required: true, value: start }),
      ]),
      el('label', {}, [
        t('billing.period_end'),
        el('input', { name: 'period_end', type: 'date', required: true, value: end }),
      ]),
      el('label', {}, [t('billing.amount'), amount]),
      el('label', {}, [t('billing.currency'), currency]),
      el('label', {}, [t('billing.due'), el('input', { name: 'due', type: 'date' })]),
      el('label', { class: 'full' }, [
        t('billing.notes'),
        el('textarea', { name: 'notes', maxlength: '1000' }),
      ]),
      el('div', { class: 'form-actions' }, [
        el('button', { class: 'primary-button', type: 'submit', text: t('billing.issue') }),
      ]),
    );
  }

  issueForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(issueForm);
    const [org, condo] = String(data.get('customer')).split('|');
    try {
      await A.rpc('platform_issue_saas_invoice', {
        p_organization: org,
        p_condominium: condo || null,
        p_description: data.get('description'),
        p_period_start: data.get('period_start'),
        p_period_end: data.get('period_end'),
        p_currency: String(data.get('currency')).toUpperCase(),
        p_amount: Number(data.get('amount')),
        p_due_date: data.get('due') || null,
        p_notes: data.get('notes') || null,
      });
      A.toast(t('state.saved'));
      issueForm.reset();
      await loadInvoices();
    } catch (error) {
      A.toast(error.message, 'error');
    }
  });

  stateFilter.addEventListener('change', loadInvoices);

  async function init() {
    if (!A.requireSession()) return;
    stateFilter.replaceChildren(
      el('option', { value: '', text: t('billing.state.all') }),
      ...['pending', 'overdue', 'partially_paid', 'paid', 'void'].map((s) =>
        el('option', { value: s, text: stateLabel(s) }),
      ),
    );
    try {
      [customers, accounts] = await Promise.all([
        A.rpc('get_platform_operations_overview'),
        A.rpc('platform_list_collection_accounts').catch(() => []),
      ]);
    } catch (error) {
      A.toast(error.message, 'error');
    }
    renderIssueForm();
    await loadInvoices();
  }

  void init();
})();
