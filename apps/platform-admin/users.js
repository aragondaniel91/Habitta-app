// Usuarios (CR-C). Accounts with their organizations and role names only: no condominium
// financial data, people records or documents. Recovery, suspension and reactivation go through
// the Worker after Postgres authorizes and audits them.
(function () {
  const A = window.HabittaAdmin;
  const { el, t } = A;
  A.addStrings({
    es: {
      'users.title': 'Usuarios',
      'users.subtitle':
        'Cuentas, organización, roles y estado. Sin acceso a datos internos de los condominios.',
      'users.search': 'Buscar por correo u organización',
      'users.email': 'Correo',
      'users.organizations': 'Organizaciones',
      'users.roles': 'Roles en condominios',
      'users.last_sign_in': 'Último acceso',
      'users.state': 'Estado',
      'users.recovery': 'Enviar recuperación de contraseña',
      'users.suspend': 'Suspender',
      'users.reactivate': 'Reactivar',
      'users.history': 'Historial administrativo',
      'users.active': 'Activa',
      'users.suspended': 'Suspendida',
      'users.unconfirmed': 'Correo sin confirmar',
      'users.platform': 'Super Admin',
    },
    en: {
      'users.title': 'Users',
      'users.subtitle':
        'Accounts, organization, roles and status. No access to condominium internals.',
      'users.search': 'Search by email or organization',
      'users.email': 'Email',
      'users.organizations': 'Organizations',
      'users.roles': 'Condominium roles',
      'users.last_sign_in': 'Last sign-in',
      'users.state': 'Status',
      'users.recovery': 'Send password recovery',
      'users.suspend': 'Suspend',
      'users.reactivate': 'Reactivate',
      'users.history': 'Admin history',
      'users.active': 'Active',
      'users.suspended': 'Suspended',
      'users.unconfirmed': 'Email not confirmed',
      'users.platform': 'Super Admin',
    },
  });

  const ROLE = {
    es: {
      organization_owner: 'Propietario',
      condominium_admin: 'Administrador',
      accountant: 'Contador',
      assistant: 'Asistente',
      payment_reviewer: 'Revisor de pagos',
      board_member: 'Junta',
      owner: 'Propietario de unidad',
      tenant: 'Inquilino',
      maintenance: 'Mantenimiento',
    },
    en: {
      organization_owner: 'Owner',
      condominium_admin: 'Administrator',
      accountant: 'Accountant',
      assistant: 'Assistant',
      payment_reviewer: 'Payment reviewer',
      board_member: 'Board',
      owner: 'Unit owner',
      tenant: 'Tenant',
      maintenance: 'Maintenance',
    },
  };
  const role = (value) => ROLE[A.language][value] ?? value;

  A.mountShell({ titleKey: 'users.title', subtitleKey: 'users.subtitle' });
  const main = document.querySelector('#platform-main');
  const search = el('input', {
    type: 'search',
    placeholder: t('users.search'),
    'aria-label': t('users.search'),
  });
  const body = el('tbody');
  const detail = el('section', { class: 'page-section' });
  main.append(
    el('div', { class: 'split' }, [
      el('section', { class: 'page-section' }, [
        el('header', {}, [el('h2', { text: t('users.title') }), search]),
        el('div', { class: 'admin-table-wrap' }, [
          el('table', { class: 'admin-table' }, [
            el('thead', {}, [
              el('tr', {}, [
                el('th', { text: t('users.email') }),
                el('th', { text: t('users.organizations') }),
                el('th', { text: t('users.last_sign_in') }),
                el('th', { text: t('users.state') }),
              ]),
            ]),
            body,
          ]),
        ]),
      ]),
      detail,
    ]),
  );

  const isSuspended = (user) => user.banned_until && new Date(user.banned_until) > new Date();

  function stateBadge(user) {
    if (isSuspended(user)) return A.badge(t('users.suspended'), 'danger');
    if (!user.email_confirmed) return A.badge(t('users.unconfirmed'), 'warning');
    return A.badge(t('users.active'), 'success');
  }

  async function showUser(user) {
    const history = await A.rpc('platform_list_audit_events', {
      p_target_type: 'user',
      p_target_id: user.user_id,
      p_limit: 20,
      p_before: null,
    }).catch(() => []);
    const act = async (action, needsReason) => {
      const reason = needsReason
        ? window.prompt(
            A.language === 'en'
              ? 'Reason (kept in the audit trail)'
              : 'Motivo (queda en la auditoría)',
          )
        : null;
      if (needsReason && !reason) return;
      try {
        await A.worker(`/v1/platform/users/${user.user_id}/${action}`, {
          method: 'POST',
          body: reason ? { reason } : {},
        });
        A.toast(t('state.saved'));
        await load();
      } catch (error) {
        A.toast(error.message, 'error');
      }
    };
    detail.replaceChildren(
      el('header', {}, [el('h2', { text: user.email }), stateBadge(user)]),
      user.is_platform_admin ? el('p', { class: 'notice', text: t('users.platform') }) : null,
      el('h3', { text: t('users.organizations') }),
      el(
        'ul',
        {},
        user.organizations.length
          ? user.organizations.map((o) =>
              el('li', { text: `${o.name} · ${role(o.role)} · ${o.account_type}` }),
            )
          : [el('li', { class: 'muted', text: '—' })],
      ),
      el('h3', { text: t('users.roles') }),
      el(
        'ul',
        {},
        user.condominium_roles.length
          ? user.condominium_roles.map((r) => el('li', { text: `${r.name} · ${role(r.role)}` }))
          : [el('li', { class: 'muted', text: '—' })],
      ),
      el('div', { class: 'form-actions' }, [
        el('button', {
          class: 'secondary-button',
          type: 'button',
          text: t('users.recovery'),
          onclick: () => act('recovery', false),
        }),
        isSuspended(user)
          ? el('button', {
              class: 'secondary-button',
              type: 'button',
              text: t('users.reactivate'),
              onclick: () => act('reactivate', true),
            })
          : user.is_platform_admin
            ? null
            : el('button', {
                class: 'secondary-button',
                type: 'button',
                text: t('users.suspend'),
                onclick: () => act('suspend', true),
              }),
      ]),
      el('h3', { text: t('users.history') }),
      el(
        'ul',
        {},
        history.length
          ? history.map((h) =>
              el('li', {
                text: `${A.formatDate(h.created_at, true)} · ${h.action}${h.metadata?.reason ? ' · ' + h.metadata.reason : ''}`,
              }),
            )
          : [el('li', { class: 'muted', text: t('state.empty') })],
      ),
    );
  }

  let timer;
  async function load() {
    body.replaceChildren(el('tr', {}, [el('td', { colspan: '4', text: t('state.loading') })]));
    try {
      const users = await A.rpc('platform_list_users', {
        p_search: search.value || null,
        p_limit: 200,
      });
      body.replaceChildren(
        ...users.map((user) =>
          el('tr', { 'data-selectable': true, onclick: () => showUser(user) }, [
            el('td', { text: user.email }),
            el('td', { text: user.organizations.map((o) => o.name).join(', ') || '—' }),
            el('td', { text: A.formatDate(user.last_sign_in_at, true) }),
            el('td', {}, [stateBadge(user)]),
          ]),
        ),
      );
      if (!users.length)
        body.append(
          el('tr', {}, [el('td', { colspan: '4', class: 'muted', text: t('state.empty') })]),
        );
    } catch (error) {
      body.replaceChildren(el('tr', {}, [el('td', { colspan: '4', text: error.message })]));
    }
  }

  search.addEventListener('input', () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(load, 300);
  });
  if (A.requireSession()) void load();
})();
