// Usuarios (CR-C, Super Admin V2). Account directory with filters and an individual record.
// Opens on customer teams; residents appear only with their role, never with unit or personal
// data. Recovery, suspension and reactivation go through the Worker, which asks Postgres to
// authorize and audit first (platform_authorize_user_action).
(function () {
  const A = window.HabittaAdmin;
  const { el, t } = A;

  A.addStrings({
    es: {
      'users.title': 'Usuarios',
      'users.subtitle': 'Cuentas de clientes y de Habitta, su organización, rol y estado.',
      'users.kpi.total': 'Cuentas',
      'users.kpi.staff': 'Equipos de clientes',
      'users.kpi.suspended': 'Suspendidas',
      'users.kpi.unconfirmed': 'Correo sin confirmar',
      'users.filter.search': 'Correo u organización',
      'users.filter.type': 'Tipo de cuenta',
      'users.filter.org': 'Organización',
      'users.type.staff': 'Equipos de clientes',
      'users.type.resident': 'Residentes',
      'users.type.platform': 'Super Admin',
      'users.type.none': 'Sin acceso asignado',
      'users.status.active': 'Activa',
      'users.status.suspended': 'Suspendida',
      'users.status.unconfirmed': 'Correo sin confirmar',
      'users.col.account': 'Cuenta',
      'users.col.org': 'Organización',
      'users.col.role': 'Rol',
      'users.col.status': 'Estado',
      'users.col.last': 'Último acceso',
      'users.never': 'Nunca',
      'users.created': 'Creada el {date}',
      'users.empty': 'No hay cuentas con estos filtros',
      'users.privacy':
        'Los residentes se muestran solo con su rol. Habitta no expone unidades, saldos ni datos personales de residentes en esta consola.',
      'users.detail.memberships': 'Accesos',
      'users.detail.noMemberships': 'Esta cuenta no tiene accesos a organizaciones ni condominios.',
      'users.detail.actions': 'Acciones administrativas',
      'users.detail.platformLocked': 'Las cuentas Super Admin no se suspenden desde la consola.',
      'users.action.recovery': 'Enviar recuperación de contraseña',
      'users.action.suspend': 'Suspender cuenta',
      'users.action.reactivate': 'Reactivar cuenta',
      'users.reason': 'Motivo (queda en el historial)',
      'users.recovery.ok': 'Se envió el correo de recuperación.',
      'users.suspend.ok': 'Cuenta suspendida.',
      'users.reactivate.ok': 'Cuenta reactivada.',
      'users.suspend.confirm': 'La persona no podrá iniciar sesión hasta que la reactives.',
      'users.role.organization_owner': 'Propietario de la organización',
      'users.role.condominium_admin': 'Administrador del condominio',
      'users.role.accountant': 'Contador',
      'users.role.assistant': 'Asistente',
      'users.role.payment_reviewer': 'Revisor de pagos',
      'users.role.board_member': 'Miembro de junta',
      'users.role.owner': 'Propietario residente',
      'users.role.tenant': 'Inquilino',
      'users.role.family_member': 'Familiar',
      'users.role.authorized_occupant': 'Ocupante autorizado',
      'users.role.platform_admin': 'Super Admin',
    },
    en: {
      'users.title': 'Users',
      'users.subtitle': 'Customer and Habitta accounts, their organization, role and status.',
      'users.kpi.total': 'Accounts',
      'users.kpi.staff': 'Customer teams',
      'users.kpi.suspended': 'Suspended',
      'users.kpi.unconfirmed': 'Email not confirmed',
      'users.filter.search': 'Email or organization',
      'users.filter.type': 'Account type',
      'users.filter.org': 'Organization',
      'users.type.staff': 'Customer teams',
      'users.type.resident': 'Residents',
      'users.type.platform': 'Super Admin',
      'users.type.none': 'No access assigned',
      'users.status.active': 'Active',
      'users.status.suspended': 'Suspended',
      'users.status.unconfirmed': 'Email not confirmed',
      'users.col.account': 'Account',
      'users.col.org': 'Organization',
      'users.col.role': 'Role',
      'users.col.status': 'Status',
      'users.col.last': 'Last sign-in',
      'users.never': 'Never',
      'users.created': 'Created {date}',
      'users.empty': 'No accounts match these filters',
      'users.privacy':
        'Residents appear only with their role. Habitta does not expose resident units, balances or personal data in this console.',
      'users.detail.memberships': 'Access',
      'users.detail.noMemberships': 'This account has no access to organizations or condominiums.',
      'users.detail.actions': 'Administrative actions',
      'users.detail.platformLocked': 'Super Admin accounts are not suspended from the console.',
      'users.action.recovery': 'Send password recovery',
      'users.action.suspend': 'Suspend account',
      'users.action.reactivate': 'Reactivate account',
      'users.reason': 'Reason (kept in the history)',
      'users.recovery.ok': 'The recovery email was sent.',
      'users.suspend.ok': 'Account suspended.',
      'users.reactivate.ok': 'Account reactivated.',
      'users.suspend.confirm': 'The person cannot sign in until you reactivate the account.',
      'users.role.organization_owner': 'Organization owner',
      'users.role.condominium_admin': 'Condominium administrator',
      'users.role.accountant': 'Accountant',
      'users.role.assistant': 'Assistant',
      'users.role.payment_reviewer': 'Payment reviewer',
      'users.role.board_member': 'Board member',
      'users.role.owner': 'Resident owner',
      'users.role.tenant': 'Tenant',
      'users.role.family_member': 'Family member',
      'users.role.authorized_occupant': 'Authorised occupant',
      'users.role.platform_admin': 'Super Admin',
    },
  });

  const RESIDENT_ROLES = new Set(['owner', 'tenant', 'family_member', 'authorized_occupant']);
  let users = [];
  const filters = {
    search: A.params().get('q') || '',
    type: A.params().get('type') === 'all' ? '' : (A.params().get('type') ?? 'staff'),
    status: A.params().get('status') || '',
    organization: A.params().get('organization') || '',
  };

  const kpis = el('div');
  const listArea = el('div');

  const isSuspended = (user) => user.banned_until && new Date(user.banned_until) > new Date();
  const statusOf = (user) =>
    isSuspended(user) ? 'suspended' : user.email_confirmed ? 'active' : 'unconfirmed';
  const STATUS_TONES = { active: 'success', suspended: 'danger', unconfirmed: 'warning' };
  function typesOf(user) {
    const types = new Set();
    if (user.is_platform_admin) types.add('platform');
    if (user.organizations.length) types.add('staff');
    for (const role of user.condominium_roles)
      types.add(RESIDENT_ROLES.has(role.role) ? 'resident' : 'staff');
    if (!types.size) types.add('none');
    return types;
  }
  const roleLabel = (role) => t(`users.role.${role}`, role);
  function roles(user) {
    const list = [];
    if (user.is_platform_admin) list.push(roleLabel('platform_admin'));
    for (const membership of user.organizations) list.push(roleLabel(membership.role));
    for (const membership of user.condominium_roles) list.push(roleLabel(membership.role));
    return [...new Set(list)];
  }
  function organizationsOf(user) {
    const names = new Set(user.organizations.map((membership) => membership.name));
    return [...names];
  }

  function renderKpis() {
    kpis.replaceChildren(
      el('div', { class: 'kpi-grid' }, [
        A.kpi({ label: t('users.kpi.total'), value: A.formatNumber(users.length) }),
        A.kpi({
          label: t('users.kpi.staff'),
          value: A.formatNumber(users.filter((user) => typesOf(user).has('staff')).length),
        }),
        A.kpi({
          label: t('users.kpi.suspended'),
          value: A.formatNumber(users.filter(isSuspended).length),
          tone: users.some(isSuspended) ? 'attention' : null,
        }),
        A.kpi({
          label: t('users.kpi.unconfirmed'),
          value: A.formatNumber(users.filter((user) => statusOf(user) === 'unconfirmed').length),
        }),
      ]),
    );
  }

  function filtered() {
    return users.filter(
      (user) =>
        (!filters.type || typesOf(user).has(filters.type)) &&
        (!filters.status || statusOf(user) === filters.status) &&
        (!filters.organization ||
          user.organizations.some(
            (membership) => membership.organization_id === filters.organization,
          ) ||
          user.condominium_roles.some(
            (membership) => membership.organization_id === filters.organization,
          )),
    );
  }

  let searchTimer = null;
  function renderList() {
    const organizations = new Map();
    for (const user of users)
      for (const membership of user.organizations)
        organizations.set(membership.organization_id, membership.name);
    const update = (key) => (event) => {
      filters[key] = event.target.value;
      A.setParams({
        q: filters.search,
        type: filters.type === 'staff' ? null : filters.type || 'all',
        status: filters.status,
        organization: filters.organization,
      });
      if (key === 'search') {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(refresh, 350);
      } else renderList();
    };
    const rows = filtered();
    listArea.replaceChildren(
      el('div', { class: 'filter-bar' }, [
        el('label', { class: 'field field--search' }, [
          t('filter.search'),
          el('input', {
            type: 'search',
            value: filters.search,
            placeholder: t('users.filter.search'),
            oninput: update('search'),
          }),
        ]),
        A.field({
          label: t('users.filter.type'),
          control: A.select(
            [
              ['', t('filter.all')],
              ...['staff', 'resident', 'platform', 'none'].map((type) => [
                type,
                t(`users.type.${type}`),
              ]),
            ],
            filters.type,
            { onchange: update('type') },
          ),
        }),
        A.field({
          label: t('filter.status'),
          control: A.select(
            [
              ['', t('filter.all')],
              ...['active', 'suspended', 'unconfirmed'].map((status) => [
                status,
                t(`users.status.${status}`),
              ]),
            ],
            filters.status,
            { onchange: update('status') },
          ),
        }),
        A.field({
          label: t('users.filter.org'),
          control: A.select(
            [
              ['', t('filter.all')],
              ...[...organizations.entries()].sort((a, b) => a[1].localeCompare(b[1])),
            ],
            filters.organization,
            { onchange: update('organization') },
          ),
        }),
      ]),
      A.table({
        rows,
        onRowClick: openDetail,
        empty: { title: t('users.empty'), text: t('state.empty.filtered.hint') },
        columns: [
          {
            label: t('users.col.account'),
            render: (user) =>
              el('span', {}, [
                el('span', { class: 'cell-title', text: user.email }),
                el('span', {
                  class: 'cell-sub',
                  text: t('users.created', { date: A.formatDate(user.created_at) }),
                }),
              ]),
          },
          { label: t('users.col.org'), render: (user) => organizationsOf(user).join(', ') || '—' },
          { label: t('users.col.role'), render: (user) => roles(user).join(', ') || '—' },
          {
            label: t('users.col.status'),
            render: (user) =>
              A.badge(t(`users.status.${statusOf(user)}`), STATUS_TONES[statusOf(user)]),
          },
          {
            label: t('users.col.last'),
            render: (user) =>
              user.last_sign_in_at ? A.formatDate(user.last_sign_in_at, true) : t('users.never'),
          },
        ],
      }),
    );
  }

  function openDetail(user) {
    const memberships = [
      ...user.organizations.map((membership) => ({
        scope: membership.name,
        role: membership.role,
        href: `/customers.html?organization=${membership.organization_id}`,
      })),
      ...user.condominium_roles.map((membership) => ({
        scope: membership.name,
        role: membership.role,
        href: RESIDENT_ROLES.has(membership.role)
          ? null
          : `/customers.html?organization=${membership.organization_id}`,
      })),
    ];
    const actionsArea = el('div', { class: 'inline-actions' });
    const { close } = A.drawer({
      title: user.email,
      subtitle: roles(user).join(' · ') || t('users.type.none'),
      body: [
        el('dl', { class: 'facts' }, [
          fact(
            t('users.col.status'),
            A.badge(t(`users.status.${statusOf(user)}`), STATUS_TONES[statusOf(user)]),
          ),
          fact(
            t('users.col.last'),
            user.last_sign_in_at ? A.formatDate(user.last_sign_in_at, true) : t('users.never'),
          ),
          fact(A.language === 'en' ? 'Created' : 'Creada', A.formatDate(user.created_at, true)),
        ]),
        el('h3', { text: t('users.detail.memberships') }),
        memberships.length
          ? el(
              'ul',
              { class: 'item-list' },
              memberships.map((membership) =>
                el('li', {}, [
                  membership.href
                    ? el('a', { href: membership.href, text: membership.scope })
                    : el('span', { text: membership.scope }),
                  A.badge(
                    roleLabel(membership.role),
                    RESIDENT_ROLES.has(membership.role) ? 'neutral' : 'info',
                  ),
                ]),
              ),
            )
          : el('p', { class: 'muted', text: t('users.detail.noMemberships') }),
        el('h3', { style: 'margin-top:1.25rem', text: t('users.detail.actions') }),
        actionsArea,
      ],
    });
    if (user.is_platform_admin) {
      actionsArea.append(el('p', { class: 'muted', text: t('users.detail.platformLocked') }));
    }
    actionsArea.append(
      el('button', {
        class: 'secondary-button',
        type: 'button',
        text: t('users.action.recovery'),
        onclick: () => act(user, 'recovery', close),
      }),
    );
    if (!user.is_platform_admin) {
      actionsArea.append(
        isSuspended(user)
          ? el('button', {
              class: 'primary-button',
              type: 'button',
              text: t('users.action.reactivate'),
              onclick: () => act(user, 'reactivate', close),
            })
          : el('button', {
              class: 'danger-button',
              type: 'button',
              text: t('users.action.suspend'),
              onclick: () => act(user, 'suspend', close),
            }),
      );
    }
  }

  function fact(label, value) {
    return el('div', {}, [el('dt', { text: label }), el('dd', {}, [value])]);
  }

  async function act(user, action, closeDetail) {
    const labels = {
      recovery: 'users.action.recovery',
      suspend: 'users.action.suspend',
      reactivate: 'users.action.reactivate',
    };
    const reason = await new Promise((resolve) => {
      let value = null;
      const input = el('textarea', { rows: '3', maxlength: '300' });
      const { close } = A.drawer({
        title: `${t(labels[action])} · ${user.email}`,
        body: [
          action === 'suspend'
            ? el('p', { class: 'notice notice--warning', text: t('users.suspend.confirm') })
            : null,
          el('div', { style: 'height:0.75rem' }),
          A.field({ label: t('users.reason'), control: input, full: true }),
        ],
        footer: [
          el('button', {
            class: 'secondary-button',
            type: 'button',
            text: t('action.cancel'),
            onclick: () => close(),
          }),
          el('button', {
            class: action === 'suspend' ? 'danger-button' : 'primary-button',
            type: 'button',
            text: t(labels[action]),
            onclick: () => {
              value = input.value.trim();
              close();
            },
          }),
        ],
        onClose: () => resolve(value),
      });
    });
    if (reason === null) return;
    try {
      await A.worker(`/v1/platform/users/${user.user_id}/${action}`, {
        method: 'POST',
        body: { reason: reason || undefined },
      });
      A.toast(t(`users.${action}.ok`));
      closeDetail();
      await refresh();
    } catch (error) {
      A.toast(error.message, 'error');
    }
  }

  async function refresh() {
    await A.load(
      listArea,
      () => A.rpc('platform_list_users', { p_search: filters.search || null, p_limit: 500 }),
      (rows) => {
        users = rows;
        renderKpis();
        renderList();
        return null;
      },
    );
  }

  A.mountShell({ titleKey: 'users.title', subtitleKey: 'users.subtitle' });
  document.querySelector('#page-content').append(
    kpis,
    A.section({
      title: t('users.title'),
      body: [
        el('p', { class: 'notice', style: 'margin-bottom:1rem', text: t('users.privacy') }),
        listArea,
      ],
    }),
  );
  refresh();
})();
