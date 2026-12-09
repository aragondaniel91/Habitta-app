// Dashboard ejecutivo (CR-C): actions that need the founder today, from real records only. Sits
// under the existing Overview metrics without replacing them.
(function () {
  const A = window.HabittaAdmin;
  const { el } = A;

  async function render(container) {
    const [billing, health, support, legal] = await Promise.all([
      A.rpc('platform_billing_summary').catch(() => []),
      A.rpc('platform_get_health').catch(() => null),
      A.rpc('platform_list_support_requests', {
        p_status: 'open',
        p_category: null,
        p_limit: 50,
      }).catch(() => []),
      A.rpc('platform_get_legal_settings').catch(() => null),
    ]);
    const items = [];
    for (const row of billing) {
      if (Number(row.overdue_invoices) > 0) {
        items.push({
          tone: 'warning',
          text: `${row.overdue_invoices} factura(s) vencida(s) · ${A.formatMoney(row.overdue_total, row.currency)}`,
          href: '/billing.html',
        });
      }
      if (Number(row.outstanding_total) > 0) {
        items.push({
          tone: 'info',
          text: `Pendiente de cobro · ${A.formatMoney(row.outstanding_total, row.currency)}`,
          href: '/billing.html',
        });
      }
    }
    const demos = support.filter((r) => r.category === 'sales_demo').length;
    if (demos)
      items.push({
        tone: 'info',
        text: `${demos} solicitud(es) de demostración sin atender`,
        href: '/support.html',
      });
    const urgent = support.filter((r) => r.priority === 'urgent' || r.priority === 'high').length;
    if (urgent)
      items.push({
        tone: 'danger',
        text: `${urgent} solicitud(es) de soporte prioritarias`,
        href: '/support.html',
      });
    if (health && Number(health.email?.dead_24h) > 0) {
      items.push({
        tone: 'danger',
        text: `${health.email.dead_24h} correo(s) fallidos en 24 h`,
        href: '/health.html',
      });
    }
    if (legal && legal.acceptance_enforcement !== 'enforced') {
      items.push({
        tone: 'neutral',
        text: 'Aceptación de términos y privacidad desactivada (borradores pendientes de revisión legal)',
        href: '/settings.html?tab=legal',
      });
    }
    container.replaceChildren(
      el('header', {}, [
        el('h2', { text: 'Acciones requeridas' }),
        el('a', { class: 'secondary-button', href: '/health.html', text: 'Salud' }),
      ]),
      items.length
        ? el(
            'ul',
            { class: 'thread' },
            items.map((item) =>
              el('li', { class: 'thread-message' }, [
                A.badge('•', item.tone),
                ' ',
                el('a', { href: item.href, text: item.text }),
              ]),
            ),
          )
        : el('p', { class: 'muted', text: 'Nada pendiente con los datos registrados.' }),
    );
  }

  function mount() {
    const dashboard = document.querySelector('#dashboard-view');
    const anchor = document.querySelector('.attention-grid');
    if (!dashboard || dashboard.hidden || !anchor || !A.getSession()?.access_token) return false;
    if (document.querySelector('#executive-panel')) return true;
    const container = el(
      'section',
      { class: 'page-section', id: 'executive-panel', 'aria-live': 'polite' },
      [el('p', { text: 'Cargando…' })],
    );
    anchor.after(container);
    void render(container);
    return true;
  }

  // The existing Overview script owns login; wait until it shows the dashboard.
  const timer = window.setInterval(() => {
    if (mount()) window.clearInterval(timer);
  }, 800);
})();
