// Shared core for the Super Admin console (CR-C). Classic script, no bundler, same session key as
// the existing pages. Every permission is enforced in Postgres (is_platform_admin) or in the
// Worker; this file only carries the operator's own JWT.
(function () {
  const config = window.HABITTA_ADMIN_CONFIG || {};
  const SESSION_KEY = 'habitta-admin-session';
  const LANG_KEY = 'habitta-admin-lang';

  const dictionaries = {
    es: {
      'nav.overview': 'Resumen',
      'nav.customers': 'Clientes',
      'nav.onboarding': 'Altas',
      'nav.subscriptions': 'Suscripciones',
      'nav.billing': 'Facturación',
      'nav.plans': 'Planes y precios',
      'nav.commercial': 'Acciones comerciales',
      'nav.users': 'Usuarios',
      'nav.support': 'Soporte',
      'nav.communications': 'Comunicaciones',
      'nav.health': 'Salud de la plataforma',
      'nav.settings': 'Configuración',
      'nav.group.business': 'Negocio',
      'nav.group.customers': 'Clientes',
      'nav.group.operations': 'Operación',
      'action.logout': 'Cerrar sesión',
      'action.save': 'Guardar',
      'action.cancel': 'Cancelar',
      'action.refresh': 'Actualizar',
      'state.loading': 'Cargando…',
      'state.empty': 'No hay registros todavía.',
      'state.error': 'No se pudo cargar la información.',
      'state.saved': 'Cambios guardados.',
      'session.expired': 'Tu sesión venció. Vuelve a iniciar sesión.',
      'lang.switch': 'English',
    },
    en: {
      'nav.overview': 'Overview',
      'nav.customers': 'Customers',
      'nav.onboarding': 'Onboarding',
      'nav.subscriptions': 'Subscriptions',
      'nav.billing': 'Billing',
      'nav.plans': 'Plans & pricing',
      'nav.commercial': 'Commercial actions',
      'nav.users': 'Users',
      'nav.support': 'Support',
      'nav.communications': 'Communications',
      'nav.health': 'Platform health',
      'nav.settings': 'Settings',
      'nav.group.business': 'Business',
      'nav.group.customers': 'Customers',
      'nav.group.operations': 'Operations',
      'action.logout': 'Sign out',
      'action.save': 'Save',
      'action.cancel': 'Cancel',
      'action.refresh': 'Refresh',
      'state.loading': 'Loading…',
      'state.empty': 'Nothing here yet.',
      'state.error': 'The information could not be loaded.',
      'state.saved': 'Changes saved.',
      'session.expired': 'Your session expired. Please sign in again.',
      'lang.switch': 'Español',
    },
  };

  let language = localStorage.getItem(LANG_KEY) === 'en' ? 'en' : 'es';
  const extra = { es: {}, en: {} };

  function t(key, fallback) {
    return (
      extra[language][key] ??
      dictionaries[language][key] ??
      extra.es[key] ??
      dictionaries.es[key] ??
      fallback ??
      key
    );
  }

  /** Pages register their own strings: HabittaAdmin.addStrings({ es: {...}, en: {...} }). */
  function addStrings(strings) {
    Object.assign(extra.es, strings.es || {});
    Object.assign(extra.en, strings.en || {});
  }

  function applyTranslations(root = document) {
    root.querySelectorAll('[data-i18n]').forEach((element) => {
      element.textContent = t(element.dataset.i18n, element.textContent);
    });
    root.querySelectorAll('[data-i18n-placeholder]').forEach((element) => {
      element.setAttribute('placeholder', t(element.dataset.i18nPlaceholder));
    });
    document.documentElement.lang = language;
  }

  function setLanguage(next) {
    language = next === 'en' ? 'en' : 'es';
    localStorage.setItem(LANG_KEY, language);
    renderNav();
    applyTranslations();
    document.dispatchEvent(new CustomEvent('habitta:language', { detail: language }));
  }

  function getSession() {
    try {
      return JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? 'null');
    } catch {
      return null;
    }
  }

  function clearSession() {
    sessionStorage.removeItem(SESSION_KEY);
  }

  function requireSession() {
    const session = getSession();
    if (!session?.access_token) {
      window.location.replace('/');
      return null;
    }
    return session;
  }

  class AdminRequestError extends Error {
    constructor(message, status, code) {
      super(message);
      this.status = status;
      this.code = code;
    }
  }

  async function handle(response) {
    const payload = await response.json().catch(() => null);
    if (response.status === 401) {
      clearSession();
      window.location.replace('/');
      throw new AdminRequestError(t('session.expired'), 401, null);
    }
    if (!response.ok) {
      const message = payload?.message || payload?.error || payload?.detail || t('state.error');
      throw new AdminRequestError(message, response.status, payload?.code ?? null);
    }
    return payload;
  }

  async function rpc(name, body = {}) {
    const session = requireSession();
    if (!session) throw new AdminRequestError(t('session.expired'), 401, null);
    return handle(
      await fetch(`${config.supabaseUrl}/rest/v1/rpc/${name}`, {
        method: 'POST',
        headers: {
          apikey: config.supabaseAnonKey,
          Authorization: `Bearer ${session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      }),
    );
  }

  async function rest(path) {
    const session = requireSession();
    if (!session) throw new AdminRequestError(t('session.expired'), 401, null);
    return handle(
      await fetch(`${config.supabaseUrl}/rest/v1/${path}`, {
        headers: {
          apikey: config.supabaseAnonKey,
          Authorization: `Bearer ${session.access_token}`,
        },
      }),
    );
  }

  function apiBaseUrl() {
    if (config.apiBaseUrl) return String(config.apiBaseUrl).replace(/\/$/, '');
    if (window.location.hostname === 'admin.mihabitta.com')
      return 'https://habitta-api-prod.aragondaniel91.workers.dev';
    if (window.location.hostname === 'admin-preview.mihabitta.com')
      return 'https://habitta-api-dev.aragondaniel91.workers.dev';
    return 'http://localhost:8787';
  }

  async function worker(path, { method = 'GET', body } = {}) {
    const session = requireSession();
    if (!session) throw new AdminRequestError(t('session.expired'), 401, null);
    return handle(
      await fetch(`${apiBaseUrl()}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
  }

  function locale() {
    return language === 'en' ? 'en-US' : 'es-VE';
  }

  function formatDate(value, withTime = false) {
    if (!value) return '—';
    return new Date(value).toLocaleString(
      locale(),
      withTime
        ? { year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' }
        : { year: 'numeric', month: 'short', day: '2-digit' },
    );
  }

  function formatMoney(value, currency = 'USD') {
    if (value === null || value === undefined || value === '') return '—';
    return new Intl.NumberFormat(locale(), {
      style: 'currency',
      currency: currency || 'USD',
      maximumFractionDigits: 2,
    }).format(Number(value));
  }

  /** Small DOM helper: el('tag', { class, text, ...attributes }, children). Never uses innerHTML. */
  function el(tag, props = {}, children = []) {
    const element = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === 'class') element.className = value;
      else if (key === 'text') element.textContent = value;
      else if (key.startsWith('on') && typeof value === 'function')
        element.addEventListener(key.slice(2), value);
      else element.setAttribute(key, value === true ? '' : String(value));
    }
    for (const child of [].concat(children)) {
      if (child === null || child === undefined || child === false) continue;
      element.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return element;
  }

  function badge(text, tone = 'neutral') {
    return el('span', { class: `status-badge status-badge--${tone}`, text });
  }

  function toast(message, tone = 'success') {
    const region =
      document.querySelector('#admin-toast') ||
      document.body.appendChild(
        el('div', { id: 'admin-toast', role: 'status', 'aria-live': 'polite' }),
      );
    region.replaceChildren(el('p', { class: `admin-toast admin-toast-${tone}`, text: message }));
    window.setTimeout(() => region.replaceChildren(), 6000);
  }

  // ------------------------------------------------------------------- shared navigation
  const NAV = [
    {
      group: 'nav.group.business',
      items: [
        { key: 'overview', href: '/', icon: 'overview' },
        { key: 'billing', href: '/billing.html', icon: 'revenue' },
        { key: 'plans', href: '/plans.html', icon: 'subscriptions' },
      ],
    },
    {
      group: 'nav.group.customers',
      items: [
        { key: 'customers', href: '/customers.html', icon: 'customers' },
        { key: 'onboarding', href: '/onboarding.html', icon: 'customers' },
        { key: 'subscriptions', href: '/subscriptions.html', icon: 'subscriptions' },
        { key: 'commercial', href: '/commercial.html', icon: 'commercial' },
        { key: 'users', href: '/users.html', icon: 'customers' },
      ],
    },
    {
      group: 'nav.group.operations',
      items: [
        { key: 'support', href: '/support.html', icon: 'activity' },
        { key: 'communications', href: '/communications.html', icon: 'activity' },
        { key: 'health', href: '/health.html', icon: 'activity' },
        { key: 'settings', href: '/settings.html', icon: 'settings' },
      ],
    },
  ];

  function currentKey() {
    const path = window.location.pathname.replace(/\/index\.html$/, '/');
    for (const group of NAV) {
      for (const item of group.items) if (item.href === path) return item.key;
    }
    return null;
  }

  function renderNav() {
    const nav = document.querySelector('.platform-nav');
    if (!nav) return;
    const active = currentKey();
    const fragment = document.createDocumentFragment();
    for (const group of NAV) {
      fragment.append(el('p', { class: 'platform-nav-group', text: t(group.group) }));
      for (const item of group.items) {
        fragment.append(
          el('a', {
            href: item.href,
            'data-icon': item.icon,
            'aria-current': item.key === active ? 'page' : null,
            text: t(`nav.${item.key}`),
          }),
        );
      }
    }
    nav.replaceChildren(fragment);
    const footer = document.querySelector('.sidebar-footer');
    if (footer && !footer.querySelector('[data-language-toggle]')) {
      footer.append(
        el('button', {
          class: 'ghost-button language-toggle',
          type: 'button',
          'data-language-toggle': true,
          onclick: () => setLanguage(language === 'es' ? 'en' : 'es'),
        }),
      );
    }
    const toggle = footer?.querySelector('[data-language-toggle]');
    if (toggle) toggle.textContent = t('lang.switch');
  }

  /** Builds the page shell for the new pages (existing pages keep their own markup). */
  function mountShell({ titleKey, subtitleKey }) {
    const body = document.body;
    const content = document.querySelector('#page-content');
    const layout = el('div', { class: 'platform-layout' }, [
      el('aside', { class: 'platform-sidebar', 'aria-label': 'Super Admin' }, [
        el('a', { class: 'platform-brand', href: '/' }, [
          el('img', { alt: '', src: '/logo-mark.svg' }),
          el('div', {}, [el('strong', { text: 'HABITTA' }), el('span', { text: 'Super Admin' })]),
        ]),
        el('nav', { class: 'platform-nav', 'aria-label': 'Navegación principal' }),
        el('div', { class: 'sidebar-footer' }, [el('strong', { text: 'Habitta Super Admin' })]),
      ]),
      el('div', { class: 'platform-stage' }, [
        el('header', { class: 'platform-topbar' }, [
          el('div', { class: 'page-heading' }, [
            el('h1', { 'data-i18n': titleKey, text: t(titleKey) }),
            subtitleKey
              ? el('p', { class: 'page-subtitle', 'data-i18n': subtitleKey, text: t(subtitleKey) })
              : null,
          ]),
          el('div', { class: 'platform-user-actions' }, [
            el('button', {
              class: 'ghost-button',
              type: 'button',
              'data-i18n': 'action.logout',
              text: t('action.logout'),
              onclick: () => {
                clearSession();
                window.location.replace('/');
              },
            }),
          ]),
        ]),
        el(
          'main',
          { class: 'platform-content', id: 'platform-main', tabindex: '-1' },
          content ? [content] : [],
        ),
      ]),
    ]);
    body.prepend(layout);
    renderNav();
    applyTranslations();
  }

  window.HabittaAdmin = {
    t,
    addStrings,
    applyTranslations,
    setLanguage,
    get language() {
      return language;
    },
    getSession,
    clearSession,
    requireSession,
    rpc,
    rest,
    worker,
    apiBaseUrl,
    formatDate,
    formatMoney,
    el,
    badge,
    toast,
    mountShell,
    renderNav,
    AdminRequestError,
  };

  // Existing pages: unify their sidebar without touching their own scripts.
  document.addEventListener('DOMContentLoaded', () => {
    renderNav();
  });
})();
