// Shared core for the Super Admin console (CR-C, V2). Classic script, no bundler, same session key
// as the existing pages. Every permission is enforced in Postgres (is_platform_admin) or in the
// Worker; this file only carries the operator's own JWT. It also owns the console's shared UI
// vocabulary (drawer, tabs, tables, KPI tiles, loading/empty/error states) and the language layer.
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
      'nav.website': 'Website y marketing',
      'nav.commercial': 'Acciones comerciales',
      'nav.users': 'Usuarios',
      'nav.support': 'Soporte',
      'nav.communications': 'Comunicaciones',
      'nav.health': 'Salud de la plataforma',
      'nav.backups': 'Respaldo y recuperación',
      'nav.paymentIntegrations': 'Integraciones de pago',
      'nav.settings': 'Configuración',
      'nav.group.business': 'Negocio',
      'nav.group.customers': 'Clientes',
      'nav.group.operations': 'Operación',
      'nav.main': 'Navegación principal',
      'action.logout': 'Cerrar sesión',
      'action.save': 'Guardar',
      'action.cancel': 'Cancelar',
      'action.close': 'Cerrar',
      'action.refresh': 'Actualizar',
      'action.retry': 'Reintentar',
      'action.confirm': 'Confirmar',
      'action.open': 'Abrir',
      'action.clear': 'Limpiar filtros',
      'state.loading': 'Cargando…',
      'state.empty': 'No hay registros todavía.',
      'state.empty.filtered': 'Ningún registro coincide con los filtros.',
      'state.empty.filtered.hint': 'Cambia o limpia los filtros para ver más resultados.',
      'state.error': 'No se pudo cargar la información.',
      'state.error.hint':
        'Revisa tu conexión y vuelve a intentarlo. Si persiste, consulta Salud de la plataforma.',
      'state.saved': 'Cambios guardados.',
      'state.network':
        'No se pudo conectar con {service}. Revisa la conexión o la configuración del entorno.',
      'service.database': 'la base de datos',
      'service.worker': 'el Worker de Habitta',
      'session.expired': 'Tu sesión venció. Vuelve a iniciar sesión.',
      'lang.switch': 'English',
      'lang.label': 'Idioma',
      'filter.search': 'Buscar',
      'filter.status': 'Estado',
      'filter.all': 'Todos',
      'common.yes': 'Sí',
      'common.no': 'No',
      'common.none': '—',
      'common.of': 'de',
      'title.suffix': 'Habitta Super Admin',
    },
    en: {
      'nav.overview': 'Overview',
      'nav.customers': 'Customers',
      'nav.onboarding': 'Onboarding',
      'nav.subscriptions': 'Subscriptions',
      'nav.billing': 'Billing',
      'nav.plans': 'Plans & pricing',
      'nav.website': 'Website & marketing',
      'nav.commercial': 'Commercial actions',
      'nav.users': 'Users',
      'nav.support': 'Support',
      'nav.communications': 'Communications',
      'nav.health': 'Platform health',
      'nav.backups': 'Backup & recovery',
      'nav.paymentIntegrations': 'Payment integrations',
      'nav.settings': 'Settings',
      'nav.group.business': 'Business',
      'nav.group.customers': 'Customers',
      'nav.group.operations': 'Operations',
      'nav.main': 'Main navigation',
      'action.logout': 'Sign out',
      'action.save': 'Save',
      'action.cancel': 'Cancel',
      'action.close': 'Close',
      'action.refresh': 'Refresh',
      'action.retry': 'Try again',
      'action.confirm': 'Confirm',
      'action.open': 'Open',
      'action.clear': 'Clear filters',
      'state.loading': 'Loading…',
      'state.empty': 'Nothing here yet.',
      'state.empty.filtered': 'No records match the filters.',
      'state.empty.filtered.hint': 'Change or clear the filters to see more results.',
      'state.error': 'The information could not be loaded.',
      'state.error.hint':
        'Check your connection and try again. If it persists, see Platform health.',
      'state.saved': 'Changes saved.',
      'state.network':
        'Could not reach {service}. Check the connection or the environment configuration.',
      'service.database': 'the database',
      'service.worker': 'the Habitta Worker',
      'session.expired': 'Your session expired. Please sign in again.',
      'lang.switch': 'Español',
      'lang.label': 'Language',
      'filter.search': 'Search',
      'filter.status': 'Status',
      'filter.all': 'All',
      'common.yes': 'Yes',
      'common.no': 'No',
      'common.none': '—',
      'common.of': 'of',
      'title.suffix': 'Habitta Super Admin',
    },
  };

  let language = localStorage.getItem(LANG_KEY) === 'en' ? 'en' : 'es';
  const extra = { es: {}, en: {} };

  function t(key, fallbackOrParams, maybeParams) {
    const params = typeof fallbackOrParams === 'object' ? fallbackOrParams : maybeParams;
    const fallback = typeof fallbackOrParams === 'string' ? fallbackOrParams : undefined;
    let text =
      extra[language][key] ??
      dictionaries[language][key] ??
      extra.es[key] ??
      dictionaries.es[key] ??
      fallback ??
      key;
    if (params) {
      for (const [name, value] of Object.entries(params)) {
        text = text.replaceAll(`{${name}}`, String(value));
      }
    }
    return text;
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
    root.querySelectorAll('[data-i18n-aria-label]').forEach((element) => {
      element.setAttribute('aria-label', t(element.dataset.i18nAriaLabel));
    });
    document.documentElement.lang = language;
  }

  function setLanguage(next) {
    language = next === 'en' ? 'en' : 'es';
    localStorage.setItem(LANG_KEY, language);
    // Legacy pages are translated as they render; a reload re-renders every string in one pass.
    window.location.reload();
  }

  // ------------------------------------------------------------------ legacy language layer
  // The older pages (Resumen, Clientes, Altas, Suscripciones, Acciones comerciales) keep their
  // source strings, which contract tests pin. At runtime their mixed English/Spanish copy is
  // normalised to Spanish, and translated to English when the operator chooses English.
  const LEGACY_ES = {
    'Estado SaaS, preparación de billing y atención comercial por condominio usando contratos autoritativos.':
      'Estado de suscripción, preparación de cobro y atención comercial por condominio, con datos verificados.',
    'Auto-billing activo': 'Cobro automático activo',
    'Confirma la suscripción como activa, pero NO registra un pago, NO configura método/consentimiento y NO habilita auto-billing.':
      'Confirma la suscripción como activa, pero NO registra un pago, NO configura método ni consentimiento y NO habilita el cobro automático.',
    'Cuenta no facturable: las señales de revenue no aplican.':
      'Cuenta no facturable: las señales de ingresos no aplican.',
    'Este es un onboarding guiado. El workspace se crea primero y la activación comercial se completa explícitamente en Platform Admin.':
      'Este es un alta guiada. El espacio de trabajo se crea primero y la activación comercial se completa explícitamente en Super Admin.',
    'No se cobrará hoy. Auto-billing permanece apagado y el trial solo puede usar planes públicos autorizados.':
      'No se cobrará hoy. El cobro automático permanece apagado y la prueba solo puede usar planes públicos autorizados.',
    'Pruebas activas, vencimientos próximos y readiness necesario para continuar al ciclo de cobro.':
      'Pruebas activas, vencimientos próximos y preparación necesaria para continuar al ciclo de cobro.',
    'Restaura acceso activo y confirmado hoy mismo. El consentimiento, el método de pago y auto-billing anteriores NO se restauran: hay que configurarlos de nuevo si aplica.':
      'Restaura el acceso activo y confirmado hoy mismo. El consentimiento, el método de pago y el cobro automático anteriores NO se restauran: hay que configurarlos de nuevo si aplica.',
    'Habitta Platform Admin': 'Habitta Super Admin',
    'Platform Admin': 'Super Admin',
    Overview: 'Resumen',
    Settings: 'Configuración',
    Billing: 'Facturación',
    'Billing readiness': 'Preparación de cobro',
    'Billing requiere atención': 'El cobro requiere atención',
    'Billing: todos': 'Cobro: todos',
    'Billing incompleto': 'Cobro incompleto',
    'Atención de billing': 'Atención de cobro',
    'Auto-billing': 'Cobro automático',
    Revenue: 'Ingresos',
    Trials: 'Pruebas',
    Trial: 'Prueba',
    'Trials activos': 'Pruebas activas',
    'Trials por vencer': 'Pruebas por vencer',
    'Trial por vencer': 'Prueba por vencer',
    'Trials ≤ 7 días': 'Pruebas ≤ 7 días',
    'Trial más próximo': 'Prueba más próxima',
    'Trial / período': 'Prueba / período',
    'Trials customer vigentes.': 'Pruebas vigentes de clientes.',
    'Suscripciones actualmente trialing.': 'Suscripciones actualmente en prueba.',
    'Condominios customer con estado active.': 'Condominios de clientes con suscripción activa.',
    'Customers confirmados active/past_due; trials y no facturables excluidos.':
      'Clientes confirmados activos o con pago vencido; pruebas y cuentas no facturables excluidas.',
    'Solo customers confirmados active/past_due.':
      'Solo clientes confirmados activos o con pago vencido.',
    'Organizaciones clasificadas como customer.': 'Organizaciones clasificadas como cliente.',
    'Solo organizaciones customer.': 'Solo organizaciones cliente.',
    'Customer provisioning': 'Alta de clientes',
    'Owner backoffice': 'Operación de Habitta',
    'Owner backoffice · fase comercial': 'Operación de Habitta · fase comercial',
    'ARR run-rate': 'ARR proyectado',
    'MRR efectivo × 12; no es revenue histórico reconocido.':
      'MRR efectivo × 12; no son ingresos históricos reconocidos.',
    'Cómo se calcula revenue': 'Cómo se calculan los ingresos',
    'Cargando suscripciones y revenue…': 'Cargando suscripciones e ingresos…',
    Onboarding: 'Altas',
    'Onboarding de clientes': 'Altas de clientes',
    'Cargando onboarding…': 'Cargando altas…',
    'Buscar en onboarding': 'Buscar en altas',
    'Métricas de onboarding': 'Métricas de altas',
    'Cola de onboarding': 'Cola de altas',
    'Tabla de onboarding': 'Tabla de altas',
    'Estado de onboarding': 'Estado del alta',
    Email: 'Correo',
    'Email con atención': 'Correo con incidencia',
    'Email: todos': 'Correo: todos',
    'Email falló': 'Falló el correo',
    'Workspace pendiente': 'Espacio de trabajo pendiente',
    'Iniciar 30 días': 'Iniciar prueba',
    'Ejecuta únicamente operaciones SaaS ya autorizadas y revisa su historial auditable sin salir del Platform Admin.':
      'Ejecuta únicamente operaciones comerciales autorizadas y revisa su historial sin salir de Super Admin.',
    'La sesión actual no tiene autorización de Platform Admin.':
      'La sesión actual no tiene autorización de Super Admin.',
    'Cada cambio se ejecuta con el JWT del Platform Admin y queda sujeto a las reglas de autorización, idempotencia y auditoría existentes. Nunca registra pagos del condominio ni toca el ledger de residentes.':
      'Cada cambio se ejecuta con tu sesión de Super Admin y queda sujeto a las reglas de autorización, idempotencia y auditoría existentes. Nunca registra pagos del condominio ni toca la contabilidad de residentes.',
    'MRR y ARR son run-rate SaaS derivados de términos comerciales autoritativos. Solo incluyen cuentas customer confirmadas en active o past_due. Demo, internal, trials, suspended y cancelled no inflan revenue.':
      'MRR y ARR son ingresos recurrentes proyectados a partir de los términos comerciales vigentes. Solo incluyen clientes confirmados activos o con pago vencido. Demo, interno, pruebas, suspendidas y canceladas no se suman.',
    'Aplica una oferta activa sin modificar el precio contractual base ni permitir stacking.':
      'Aplica una oferta activa sin modificar el precio contractual base ni acumular ofertas.',
    'Confirma acceso activo sin habilitar auto-billing ni fabricar un cobro.':
      'Confirma el acceso activo sin habilitar el cobro automático ni crear un cobro.',
    'Estado de suscripciones, preparación de billing y atención comercial usando solo datos SaaS autoritativos.':
      'Estado de suscripciones, preparación de cobro y atención comercial con datos verificados.',
    'Fuera de billing': 'Fuera de facturación',
    'Crea el trial comercial idempotente para un cliente todavía sin suscripción.':
      'Crea la prueba comercial de un cliente todavía sin suscripción, sin duplicarla.',
    '. Suscripciones, revenue y vencimientos están en':
      '. Suscripciones, ingresos y vencimientos están en',
    'Vista de solo lectura. No expone residentes, receivables, pagos, ledger ni tesorería. Las mutaciones comerciales continúan exclusivamente en':
      'Vista de solo lectura. No expone residentes, cuentas por cobrar, pagos, contabilidad ni tesorería. Los cambios comerciales se hacen exclusivamente en',
    'El período regalado se registra como ajuste comercial a $0. No crea payments, receivables ni movimientos del ledger.':
      'El período regalado se registra como ajuste comercial a $0. No crea pagos, cuentas por cobrar ni movimientos contables.',
    'monto después de ajuste vigente; trial activo vale 0.':
      'monto después del ajuste vigente; una prueba activa vale 0.',
    'Se muestran solo operaciones compatibles con el estado real del condominio y con los contratos endurecidos de HAB-424.':
      'Se muestran solo las operaciones compatibles con el estado real del condominio.',
    'Estado SaaS autoritativo del condominio seleccionado.':
      'Estado de suscripción del condominio seleccionado.',
    'Estado SaaS autoritativo por condominio.': 'Estado de suscripción por condominio.',
    'Clientes con bloqueo o riesgo autoritativo.': 'Clientes con bloqueo o riesgo verificado.',
    'Pago vencido, suspensión o readiness incompleto cuando corresponde.':
      'Pago vencido, suspensión o preparación de cobro incompleta cuando corresponde.',
    'Eventos, términos y ajustes comerciales registrados por los contratos autoritativos. No se infieren actores ni resultados.':
      'Eventos, términos y ajustes comerciales registrados. No se infieren actores ni resultados.',
    'Consulta el historial autoritativo de cambios, términos y ajustes del cliente seleccionado.':
      'Consulta el historial de cambios, términos y ajustes del cliente seleccionado.',
    'Sin alertas comerciales autoritativas.': 'Sin alertas comerciales.',
    'Tabla desplazable horizontalmente': 'Tabla',
    'Cambios auditables existentes; no es un feed inventado.':
      'Cambios auditados reales; nada simulado.',
  };

  const LEGACY_ES_PATTERNS = [
    [/^(.+): trial vence en 7 días o menos\.$/, '$1: la prueba vence en 7 días o menos.'],
    [/^(.+): billing incompleto\.$/, '$1: cobro incompleto.'],
    [/^Trial hasta (.+)$/, 'Prueba hasta $1'],
    [
      /^(\d+) evento\(s\) autoritativo\(s\) para el cliente seleccionado\.$/,
      '$1 evento(s) del cliente seleccionado.',
    ],
    [/^(.+) · Habitta Platform Admin$/, '$1 · Habitta Super Admin'],
  ];

  // Spanish (as normalised above) to English.
  const LEGACY_EN = {
    'Estado de suscripción, preparación de cobro y atención comercial por condominio, con datos verificados.':
      'Subscription status, billing readiness and commercial attention per condominium, with verified data.',
    'Cobro automático activo': 'Automatic billing on',
    'Confirma la suscripción como activa, pero NO registra un pago, NO configura método ni consentimiento y NO habilita el cobro automático.':
      'Confirms the subscription as active, but does NOT record a payment, does NOT set up a method or consent and does NOT enable automatic billing.',
    'Cuenta no facturable: las señales de ingresos no aplican.':
      'Non-billable account: revenue signals do not apply.',
    'Este es un alta guiada. El espacio de trabajo se crea primero y la activación comercial se completa explícitamente en Super Admin.':
      'This is a guided onboarding. The workspace is created first and commercial activation is completed explicitly in Super Admin.',
    'No se cobrará hoy. El cobro automático permanece apagado y la prueba solo puede usar planes públicos autorizados.':
      'Nothing is charged today. Automatic billing stays off and the trial can only use authorised public plans.',
    'Pruebas activas, vencimientos próximos y preparación necesaria para continuar al ciclo de cobro.':
      'Active trials, upcoming expirations and the readiness needed to continue to billing.',
    'Restaura el acceso activo y confirmado hoy mismo. El consentimiento, el método de pago y el cobro automático anteriores NO se restauran: hay que configurarlos de nuevo si aplica.':
      'Restores active, confirmed access today. Earlier consent, payment method and automatic billing are NOT restored: set them up again if needed.',
    'Habitta Super Admin': 'Habitta Super Admin',
    'Super Admin': 'Super Admin',
    Resumen: 'Overview',
    Configuración: 'Settings',
    Facturación: 'Billing',
    'Preparación de cobro': 'Billing readiness',
    'El cobro requiere atención': 'Billing needs attention',
    'Cobro: todos': 'Billing: all',
    'Cobro incompleto': 'Billing incomplete',
    'Atención de cobro': 'Billing attention',
    'Cobro automático': 'Automatic billing',
    Ingresos: 'Revenue',
    Pruebas: 'Trials',
    Prueba: 'Trial',
    'Pruebas activas': 'Active trials',
    'Pruebas por vencer': 'Trials ending soon',
    'Prueba por vencer': 'Trial ending soon',
    'Pruebas ≤ 7 días': 'Trials ≤ 7 days',
    'Prueba más próxima': 'Next trial ending',
    'Prueba / período': 'Trial / period',
    'Pruebas vigentes de clientes.': 'Current customer trials.',
    'Suscripciones actualmente en prueba.': 'Subscriptions currently in trial.',
    'Condominios de clientes con suscripción activa.':
      'Customer condominiums with an active subscription.',
    'Clientes confirmados activos o con pago vencido; pruebas y cuentas no facturables excluidas.':
      'Confirmed active or past-due customers; trials and non-billable accounts excluded.',
    'Solo clientes confirmados activos o con pago vencido.':
      'Only confirmed active or past-due customers.',
    'Organizaciones clasificadas como cliente.': 'Organizations classified as customers.',
    'Solo organizaciones cliente.': 'Customer organizations only.',
    'Alta de clientes': 'Customer onboarding',
    'Operación de Habitta': 'Habitta operations',
    'Operación de Habitta · fase comercial': 'Habitta operations · commercial phase',
    'ARR proyectado': 'Projected ARR',
    'MRR efectivo × 12; no son ingresos históricos reconocidos.':
      'Effective MRR × 12; not recognised historical revenue.',
    'Cómo se calculan los ingresos': 'How revenue is calculated',
    'Cargando suscripciones e ingresos…': 'Loading subscriptions and revenue…',
    Altas: 'Onboarding',
    'Altas de clientes': 'Customer onboarding',
    'Cargando altas…': 'Loading onboarding…',
    'Buscar en altas': 'Search onboarding',
    'Métricas de altas': 'Onboarding metrics',
    'Cola de altas': 'Onboarding queue',
    'Tabla de altas': 'Onboarding table',
    'Estado del alta': 'Onboarding status',
    Correo: 'Email',
    'Correo con incidencia': 'Email with issues',
    'Correo: todos': 'Email: all',
    'Falló el correo': 'Email failed',
    'Espacio de trabajo pendiente': 'Workspace pending',
    'Iniciar prueba': 'Start trial',
    '+ Nuevo cliente': '+ New customer',
    'Nuevo cliente': 'New customer',
    '14 días': '14 days',
    '15–30 días': '15–30 days',
    '30 días': '30 days',
    '7 días': '7 days',
    '8–14 días': '8–14 days',
    '≤ 7 días': '≤ 7 days',
    'Abrir Clientes': 'Open Customers',
    'Acceso interno': 'Internal access',
    Acciones: 'Actions',
    'Acciones comerciales': 'Commercial actions',
    'Acciones disponibles': 'Available actions',
    Acción: 'Action',
    'Acción comercial': 'Commercial action',
    Aceptada: 'Accepted',
    Aceptadas: 'Accepted',
    Activa: 'Active',
    'Activar manual': 'Activate manually',
    Actividad: 'Activity',
    'Actividad comercial': 'Commercial activity',
    'Actividad reciente': 'Recent activity',
    Actor: 'Actor',
    Actualizar: 'Refresh',
    Ajustes: 'Adjustments',
    'Ajustes comerciales': 'Commercial adjustments',
    Anterior: 'Previous',
    Anual: 'Annual',
    'Aplicar cupón': 'Apply coupon',
    Atención: 'Attention',
    'Atención comercial': 'Commercial attention',
    'Atención primero': 'Attention first',
    'Bloqueo / próximo paso': 'Blocker / next step',
    'Buscar actividad': 'Search activity',
    'Buscar cliente': 'Search customer',
    'Buscar cliente, condominio o plan': 'Search customer, condominium or plan',
    'Buscar cliente, condominio o plan…': 'Search customer, condominium or plan…',
    'Buscar clientes, condominios o planes…': 'Search customers, condominiums or plans…',
    'Buscar correo, referencia o plan': 'Search email, reference or plan',
    'Buscar correo, referencia o plan…': 'Search email, reference or plan…',
    'Buscar en el portafolio': 'Search the portfolio',
    'Buscar en suscripciones': 'Search subscriptions',
    'Buscar evento, actor o detalle': 'Search event, actor or detail',
    'Buscar invitación': 'Search invitation',
    'Buscar organizaciones o condominios': 'Search organizations or condominiums',
    'Buscar organizaciones, condominios o planes…': 'Search organizations, condominiums or plans…',
    'Buscar suscripciones': 'Search subscriptions',
    'Cada cambio se ejecuta con tu sesión de Super Admin y queda sujeto a las reglas de autorización, idempotencia y auditoría existentes. Nunca registra pagos del condominio ni toca la contabilidad de residentes.':
      'Every change runs with your Super Admin session and is subject to the existing authorization, idempotency and audit rules. It never records condominium payments or touches resident accounting.',
    'Cambiar plan': 'Change plan',
    'Cambios auditados reales; nada simulado.': 'Real audited changes; nothing simulated.',
    'Cancela la cancelación programada antes de que surta efecto. El estado nunca cambió, así que no hay nada más que revertir.':
      'Undoes the scheduled cancellation before it takes effect. The status never changed, so there is nothing else to revert.',
    Cancelada: 'Cancelled',
    Cancelar: 'Cancel',
    'Cargando Customer 360…': 'Loading Customer 360…',
    'Cargando estado comercial…': 'Loading commercial status…',
    'Cargando estado de plataforma...': 'Loading platform status...',
    'Cargando operación comercial…': 'Loading commercial operations…',
    'Cargando portafolio…': 'Loading portfolio…',
    Catálogo: 'Catalogue',
    'Catálogo comercial': 'Commercial catalogue',
    'Catálogo:': 'Catalogue:',
    Cerrar: 'Close',
    'Cerrar sesión': 'Sign out',
    'Cierra hoy el término vigente y abre uno nuevo al precio de catálogo del plan elegido. Nunca reescribe el término existente.':
      'Closes the current term today and opens a new one at the catalogue price of the chosen plan. It never rewrites the existing term.',
    Cliente: 'Customer',
    'Cliente / condominio': 'Customer / condominium',
    'Cliente A–Z': 'Customer A–Z',
    'Cliente seleccionado': 'Selected customer',
    Clientes: 'Customers',
    'Clientes con bloqueo o riesgo verificado.': 'Customers with a verified blocker or risk.',
    'Clientes sin suscripción': 'Customers without a subscription',
    'Clientes → Customer 360': 'Customers → Customer 360',
    'Clientes, demos e internas.': 'Customers, demos and internal.',
    Comercial: 'Commercial',
    'Comercial sin confirmar': 'Commercial not confirmed',
    Completada: 'Completed',
    Completadas: 'Completed',
    'Comunidades mejores': 'Better communities',
    Condominio: 'Condominium',
    Condominios: 'Condominiums',
    'Configuración incompleta': 'Incomplete setup',
    Confirmación: 'Confirmation',
    'Confirmación requerida': 'Confirmation required',
    'Confirmar acción': 'Confirm action',
    Consentimiento: 'Consent',
    'Consola separada del portal de condominios para operar demos, pilotos y clientes de Habitta.':
      'A console separate from the condominium portal to run Habitta demos, pilots and customers.',
    'Consulta el historial de cambios, términos y ajustes del cliente seleccionado.':
      'Review the history of changes, terms and adjustments of the selected customer.',
    'Conteo real, sin datos simulados.': 'Real count, no simulated data.',
    'Contexto actual': 'Current context',
    'Contexto comercial o seguimiento…': 'Commercial context or follow-up…',
    Contraseña: 'Password',
    Contratado: 'Contracted',
    'Contratado:': 'Contracted:',
    'Correo del cliente': 'Customer email',
    'Crea la prueba comercial de un cliente todavía sin suscripción, sin duplicarla.':
      'Creates the commercial trial for a customer without a subscription, without duplicating it.',
    Creada: 'Created',
    Creado: 'Created',
    'Crear oferta': 'Create offer',
    'Crear una invitación': 'Create an invitation',
    'Cuenta validada; puede faltar el condominio.':
      'Account validated; the condominium may still be missing.',
    'Cupones temporales disponibles para ventas y pilotos reales.':
      'Temporary coupons available for real sales and pilots.',
    'Cupones, descuentos o períodos obsequiados ya registrados.':
      'Coupons, discounts or gifted periods already recorded.',
    Código: 'Code',
    'Define un beneficio temporal; no cambia el precio contractual base.':
      'Defines a temporary benefit; it does not change the base contract price.',
    Demo: 'Demo',
    'Demo e Interno permanecen visibles, pero no reciben controles de mutación comercial.':
      'Demo and Internal stay visible but get no commercial change controls.',
    'Deshacer cancelación': 'Undo cancellation',
    Detalle: 'Detail',
    'Duración (meses)': 'Duration (months)',
    Efectivo: 'Effective',
    'Efectivo:': 'Effective:',
    'Ej. PILOTO-MARIA': 'e.g. PILOT-MARIA',
    'Ejecuta únicamente operaciones comerciales autorizadas y revisa su historial sin salir de Super Admin.':
      'Run only authorised commercial operations and review their history without leaving Super Admin.',
    'El cliente recibirá un enlace individual. El plan y período quedarán ligados al onboarding.':
      'The customer will receive an individual link. The plan and period stay tied to the onboarding.',
    'El enlace dejará de funcionar. El registro seguirá visible para auditoría.':
      'The link will stop working. The record stays visible for audit.',
    'El período regalado se registra como ajuste comercial a $0. No crea pagos, cuentas por cobrar ni movimientos contables.':
      'The gifted period is recorded as a $0 commercial adjustment. It creates no payments, receivables or accounting entries.',
    'En prueba': 'In trial',
    'Entrega de correo': 'Email delivery',
    Enviado: 'Sent',
    'Enviar invitación': 'Send invitation',
    'Espacios administrados en la plataforma.': 'Spaces managed on the platform.',
    Estado: 'Status',
    'Estado de suscripción del condominio seleccionado.':
      'Subscription status of the selected condominium.',
    'Estado de suscripción por condominio.': 'Subscription status by condominium.',
    'Estado comercial actual': 'Current commercial status',
    'Estado de suscripciones, preparación de cobro y atención comercial con datos verificados.':
      'Subscription status, billing readiness and commercial attention with verified data.',
    'Estado de suscripción': 'Subscription status',
    'Estado operativo y comercial de Habitta sin entrar en datos privados de residentes. Demo e interno permanecen explícitamente fuera de facturación.':
      'Habitta operating and commercial status without private resident data. Demo and internal stay explicitly out of billing.',
    Estructura: 'Structure',
    'Eventos, términos y ajustes comerciales registrados. No se infieren actores ni resultados.':
      'Recorded events, terms and commercial adjustments. No actors or outcomes are inferred.',
    Falló: 'Failed',
    'Fecha y hora': 'Date and time',
    'Filtrar por estado de suscripción': 'Filter by subscription status',
    'Filtrar por tipo de cuenta': 'Filter by account type',
    'Fuera de facturación': 'Out of billing',
    'Historial comercial': 'Commercial history',
    'Historial de actividad / auditoría': 'Activity / audit history',
    'Identidad y capacidad agregada.': 'Identity and aggregate capacity.',
    'Indicadores SaaS': 'SaaS indicators',
    'Iniciar sesión': 'Sign in',
    Interno: 'Internal',
    'Invita un cliente, conserva el plan vendido y sigue el alta hasta que su primer condominio aparezca en Customer 360.':
      'Invite a customer, keep the plan sold and follow the onboarding until their first condominium appears in Customer 360.',
    'Invitaciones todavía no aceptadas.': 'Invitations not accepted yet.',
    'Invitación creada pero entrega fallida.': 'Invitation created but delivery failed.',
    'Invitación reemplazada por el operador.': 'Invitation replaced by the operator.',
    Invitada: 'Invited',
    'La sesión actual no tiene autorización de Super Admin.':
      'The current session is not authorised for Super Admin.',
    Listo: 'Ready',
    'Listo para cobrar': 'Ready to bill',
    'MRR contratado': 'Contracted MRR',
    'MRR efectivo': 'Effective MRR',
    'MRR y ARR son ingresos recurrentes proyectados a partir de los términos comerciales vigentes. Solo incluyen clientes confirmados activos o con pago vencido. Demo, interno, pruebas, suspendidas y canceladas no se suman.':
      'MRR and ARR are recurring revenue projected from the current commercial terms. They only include confirmed active or past-due customers. Demo, internal, trials, suspended and cancelled are not added.',
    'Mayor MRR efectivo': 'Highest effective MRR',
    'Mayor precio': 'Highest price',
    Membresías: 'Memberships',
    Mensual: 'Monthly',
    'Monto fijo': 'Fixed amount',
    Motivo: 'Reason',
    'Más unidades': 'Most units',
    'Máximo de usos': 'Maximum uses',
    Método: 'Method',
    'Método de pago': 'Payment method',
    'Métricas de plataforma': 'Platform metrics',
    'Métricas del portafolio': 'Portfolio metrics',
    'Navegación principal': 'Main navigation',
    'No aplica': 'Not applicable',
    'No hay acciones comerciales aplicables al estado actual.':
      'No commercial actions apply to the current status.',
    'No hay un condominio seleccionado.': 'No condominium is selected.',
    'No se encontró un cliente que coincida con la búsqueda.': 'No customer matches the search.',
    'No se pudo cargar el portafolio de clientes.': 'The customer portfolio could not be loaded.',
    'No se pudo cargar el resumen.': 'The overview could not be loaded.',
    'No se pudo cargar esta vista.': 'This view could not be loaded.',
    'No se pudo crear la oferta.': 'The offer could not be created.',
    'No se pudo deshabilitar la oferta.': 'The offer could not be disabled.',
    'No se pudo iniciar sesión.': 'Sign-in failed.',
    'No se pudo revocar.': 'Could not revoke.',
    'Nombre A–Z': 'Name A–Z',
    Nota: 'Note',
    'Nota interna': 'Internal note',
    'Nueva oferta': 'New offer',
    'Oferta comercial creada correctamente.': 'Commercial offer created.',
    'Ofertas comerciales': 'Commercial offers',
    'Operaciones comerciales': 'Commercial operations',
    'Operación de plataforma': 'Platform operations',
    'Operación de suscripciones': 'Subscription operations',
    Ordenar: 'Sort',
    'Ordenar clientes': 'Sort customers',
    Organizaciones: 'Organizations',
    'Organizaciones y condominios': 'Organizations and condominiums',
    'Organización / condominio': 'Organization / condominium',
    'Pago vencido': 'Past due',
    'Pago vencido, suspensión o preparación de cobro incompleta cuando corresponde.':
      'Past due, suspension or incomplete billing readiness when applicable.',
    'Para buscar una organización y entrar a su contexto SaaS completo, usa':
      'To find an organization and open its full SaaS context, use',
    'Para dar de alta una organización nueva usa': 'To onboard a new organization use',
    Pendiente: 'Pending',
    Pendientes: 'Pending',
    'Personas · Comunidades · Un mejor mañana': 'People · Communities · A better tomorrow',
    Período: 'Period',
    Plan: 'Plan',
    Porcentaje: 'Percentage',
    'Portafolio comercial de Habitta para encontrar un cliente, entender su estado SaaS y entrar al Customer 360 sin consultar la base de datos manualmente.':
      'Habitta commercial portfolio to find a customer, understand its SaaS status and open Customer 360 without querying the database by hand.',
    'Portafolio de clientes': 'Customer portfolio',
    Precio: 'Price',
    'Precio contratado': 'Contracted price',
    'Precio efectivo': 'Effective price',
    'Preparar invitación': 'Prepare invitation',
    'Programa el fin de la relación comercial a una fecha futura. El estado y el acceso no cambian hasta que esa fecha llega.':
      'Schedules the end of the commercial relationship for a future date. Status and access do not change until that date.',
    'Programar cancelación': 'Schedule cancellation',
    'Pruebas que vencen en ≤ 7 días': 'Trials ending in ≤ 7 days',
    'Próximos 7 días.': 'Next 7 days.',
    'Próximos vencimientos': 'Upcoming expirations',
    'Próximos vencimientos accionables.': 'Actionable upcoming expirations.',
    'Recuperar contraseña': 'Recover password',
    Referencia: 'Reference',
    'Referencia interna': 'Internal reference',
    'Regalar meses': 'Gift months',
    'Registra acceso temporal a $0 como ajuste comercial auditable, nunca como pago.':
      'Records temporary $0 access as an audited commercial adjustment, never as a payment.',
    'Requiere atención': 'Needs attention',
    'Restaura acceso activo y confirmado con el plan elegido. Nunca asume el consentimiento o método de pago previos.':
      'Restores active, confirmed access with the chosen plan. It never assumes earlier consent or payment method.',
    'Resumen de plataforma': 'Platform overview',
    'Revisé el cliente, el condominio y el efecto comercial mostrado arriba.':
      'I reviewed the customer, the condominium and the commercial effect shown above.',
    Revocada: 'Revoked',
    Revocar: 'Revoke',
    'Revocar invitación': 'Revoke invitation',
    'Saltar al contenido principal': 'Skip to main content',
    'Se muestran solo las operaciones compatibles con el estado real del condominio.':
      'Only operations compatible with the condominium’s real status are shown.',
    Semántica: 'Meaning',
    Siguiente: 'Next',
    'Sin plan': 'No plan',
    'Sin suscripción': 'No subscription',
    'Solo agregados; sin PII de residentes.': 'Aggregates only; no resident personal data.',
    'Solo cuentas autorizadas de plataforma.': 'Authorised platform accounts only.',
    Suscripciones: 'Subscriptions',
    'Suscripciones activas': 'Active subscriptions',
    'Suscripciones e ingresos · Habitta Super Admin':
      'Subscriptions & revenue · Habitta Super Admin',
    Suscripción: 'Subscription',
    'Suscripción y términos': 'Subscription and terms',
    Suspendida: 'Suspended',
    'Tabla de clientes': 'Customer table',
    Tabla: 'Table',
    Tipo: 'Type',
    'Tipo de actividad': 'Activity type',
    'Tipo de cuenta': 'Account type',
    'Todos los estados': 'All statuses',
    'Todos los tipos': 'All types',
    'Tu cuenta inició sesión correctamente, pero no tiene el rol de administrador de plataforma.':
      'Your account signed in, but it does not have the platform administrator role.',
    'Tu sesión expiró. Inicia sesión de nuevo.': 'Your session expired. Sign in again.',
    Términos: 'Terms',
    'Unidades activas': 'Active units',
    'Uso seguro': 'Safe usage',
    Valor: 'Value',
    Vence: 'Expires',
    Vencida: 'Expired',
    'Ver Customer 360': 'View Customer 360',
    'Ver cliente →': 'View customer →',
    'Ver todo': 'View all',
    'Ver todos': 'View all',
    'Vigencia del enlace': 'Link validity',
    'Vista comercial': 'Commercial view',
    'Vista de solo lectura. No expone residentes, cuentas por cobrar, pagos, contabilidad ni tesorería. Los cambios comerciales se hacen exclusivamente en':
      'Read-only view. It exposes no residents, receivables, payments, accounting or treasury. Commercial changes are made only in',
    'Vista operativa': 'Operations view',
    'Vista operativa de solo lectura.': 'Read-only operations view.',
    'Válida hasta': 'Valid until',
    'Ya enlazadas a un Customer 360.': 'Already linked to a Customer 360.',
    'al año': 'per year',
    'al mes': 'per month',
    'monto después del ajuste vigente; una prueba activa vale 0.':
      'amount after the current adjustment; an active trial is worth 0.',
    'monto pactado del término vigente.': 'agreed amount of the current term.',
    'no cobra': 'no charge',
    'no facturables': 'non-billable',
    'origen registrado': 'recorded origin',
    'referencia pública del plan cuando existe.': 'public plan reference when available.',
    'todos los días': 'every day',
    'y no generan urgencia de revenue.': 'and create no revenue urgency.',
    'Últimos eventos auditables del cliente seleccionado.':
      'Latest audited events of the selected customer.',
    '← Volver a Clientes': '← Back to Customers',
    'Acceso promocional autorizado': 'Authorised promotional access',
    'Activación pendiente': 'Activation pending',
    Ajuste: 'Adjustment',
    'Cliente debe completar su condominio': 'Customer must complete their condominium',
    'Completar activación comercial': 'Complete commercial activation',
    'Demo · no facturable': 'Demo · non-billable',
    'Emitir una invitación nueva': 'Issue a new invitation',
    'Esperando cliente': 'Waiting for customer',
    'Esperar aceptación del cliente': 'Wait for customer acceptance',
    'Estado no verificado': 'Status not verified',
    'Interno · no facturable': 'Internal · non-billable',
    'Invitación revocada': 'Invitation revoked',
    'Invitación vencida': 'Invitation expired',
    'No facturable': 'Non-billable',
    Reactivar: 'Reactivate',
    'Reenviar invitación': 'Resend invitation',
    Reenviar: 'Resend',
    'Falta consentimiento': 'Consent missing',
    'Falta método': 'Method missing',
    'Falta método de pago': 'Payment method missing',
    Registrado: 'Recorded',
    'término mensual': 'monthly term',
    'término anual': 'annual term',

    'Sin acción pendiente': 'No pending action',
    'Sin alertas': 'No alerts',
    'Sin alertas comerciales.': 'No commercial alerts.',
    'Sin bloqueo': 'No blocker',
  };

  const LEGACY_EN_PATTERNS = [
    [/^(.+): la prueba vence en 7 días o menos\.$/, '$1: trial ends in 7 days or less.'],
    [/^(.+): cobro incompleto\.$/, '$1: billing incomplete.'],
    [/^(.+): cliente sin suscripción\.$/, '$1: customer without a subscription.'],
    [/^(.+): pago vencido\.$/, '$1: payment past due.'],
    [/^(.+): suscripción suspendida\.$/, '$1: subscription suspended.'],
    [/^Prueba hasta (.+)$/, 'Trial until $1'],
    [/^Período hasta (.+)$/, 'Period until $1'],
    [/^(\d+) evento\(s\) del cliente seleccionado\.$/, '$1 event(s) for the selected customer.'],
    [/^(\d+) de (\d+) invitaciones visibles\.$/, '$1 of $2 invitations shown.'],
    [
      /^(\d+) condominios? · Contexto comercial y operativo seguro$/,
      '$1 condominium(s) · Safe commercial and operating context',
    ],
    [/^(\d+) estados en la organización$/, '$1 statuses in the organization'],
    [/^(\d+) unidades activas · (\d+) membresías$/, '$1 active units · $2 memberships'],
    [/^Reenviando invitación a (.+)…$/, 'Resending invitation to $1…'],
    [/^Solicitud rechazada \((\d+)\)\.$/, 'Request refused ($1).'],
    [/^Siguiente: (.+)$/, (match, step) => `Next: ${translateLegacy(step)}`],
    [/^(.+)\/mes$/, '$1/mo'],
    [/^(.+)\/año$/, '$1/yr'],
    [/^Mostrando (\d+)–(\d+) de (\d+) registro\(s\)\.$/, 'Showing $1–$2 of $3 record(s).'],
    [/^Página (\d+) de (\d+)$/, 'Page $1 of $2'],
    [/^(\d+) día\(s\)$/, '$1 day(s)'],
    [/^(\d+) de (\d+) condominio\(s\)\.$/, '$1 of $2 condominium(s).'],
    [/^(.+) · vence (.+)$/, '$1 · ends $2'],
    [/^(\d+) unidades$/, '$1 units'],
    [/^(\d+) edificio\(s\) · (\d+) miembro\(s\)$/, '$1 building(s) · $2 member(s)'],
    [/^Período hasta (.+)$/, 'Period until $1'],
    [/^Hasta (.+)$/, 'Until $1'],
    [
      /^(.+) · Habitta Super Admin$/,
      (match, title) => `${translateLegacy(title)} · Habitta Super Admin`,
    ],
  ];

  function translateLegacy(text) {
    const normalized = text.replace(/\s+/g, ' ').trim();
    if (!normalized) return text;
    let result = LEGACY_ES[normalized] ?? normalized;
    if (result === normalized) {
      for (const [pattern, replacement] of LEGACY_ES_PATTERNS) {
        if (pattern.test(normalized)) {
          result = normalized.replace(pattern, replacement);
          break;
        }
      }
    }
    if (language === 'en') {
      const english = LEGACY_EN[result];
      if (english) result = english;
      else {
        for (const [pattern, replacement] of LEGACY_EN_PATTERNS) {
          if (pattern.test(result)) {
            result = result.replace(pattern, replacement);
            break;
          }
        }
      }
    }
    if (result === normalized) return text;
    const leading = text.match(/^\s*/)[0];
    const trailing = text.match(/\s*$/)[0];
    return `${leading}${result}${trailing}`;
  }

  const TRANSLATED_ATTRIBUTES = ['placeholder', 'aria-label', 'title'];

  function translateTree(root) {
    if (!root || root.closest?.('[data-i18n-skip]')) return;
    if (root.nodeType === Node.TEXT_NODE) {
      if (root.parentElement?.closest('[data-i18n],[data-i18n-skip],script,style')) return;
      const next = translateLegacy(root.nodeValue);
      if (next !== root.nodeValue) root.nodeValue = next;
      return;
    }
    if (root.nodeType !== Node.ELEMENT_NODE) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const texts = [];
    while (walker.nextNode()) texts.push(walker.currentNode);
    for (const node of texts) translateTree(node);
    const elements = [root, ...root.querySelectorAll('*')];
    for (const element of elements) {
      if (element.closest('[data-i18n-skip]')) continue;
      for (const attribute of TRANSLATED_ATTRIBUTES) {
        const value = element.getAttribute(attribute);
        if (!value) continue;
        const next = translateLegacy(value);
        if (next !== value) element.setAttribute(attribute, next);
      }
    }
  }

  /** Legacy tables stack on small screens; each cell carries its column header as a label. */
  function labelLegacyTables(root = document) {
    for (const table of root.querySelectorAll?.('.table-scroll table') ?? []) {
      const headers = [...table.querySelectorAll('thead th')].map((cell) =>
        cell.textContent.trim(),
      );
      for (const row of table.querySelectorAll('tbody tr')) {
        [...row.children].forEach((cell, index) => {
          if (headers[index] && cell.getAttribute('data-label') !== headers[index])
            cell.setAttribute('data-label', headers[index]);
        });
      }
    }
  }

  let observer = null;
  function startLegacyTranslation() {
    if (!document.body?.hasAttribute('data-legacy-page')) return;
    document.title = translateLegacy(document.title);
    translateTree(document.body);
    labelLegacyTables();
    observer = new MutationObserver((mutations) => {
      observer.disconnect();
      for (const mutation of mutations) {
        if (mutation.type === 'characterData') translateTree(mutation.target);
        else for (const node of mutation.addedNodes) translateTree(node);
        if (mutation.type === 'attributes') translateTree(mutation.target);
      }
      labelLegacyTables();
      observer.observe(document.body, observerOptions);
    });
    observer.observe(document.body, observerOptions);
  }
  const observerOptions = {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: TRANSLATED_ATTRIBUTES,
  };

  // ------------------------------------------------------------------------------ session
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

  // A fetch that never reached the server says so in the operator's language, naming the service.
  async function send(url, init, serviceKey) {
    try {
      return await fetch(url, init);
    } catch {
      throw new AdminRequestError(t('state.network', { service: t(serviceKey) }), 0, 'network');
    }
  }

  async function rpc(name, body = {}) {
    const session = requireSession();
    if (!session) throw new AdminRequestError(t('session.expired'), 401, null);
    return handle(
      await send(
        `${config.supabaseUrl}/rest/v1/rpc/${name}`,
        {
          method: 'POST',
          headers: {
            apikey: config.supabaseAnonKey,
            Authorization: `Bearer ${session.access_token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
        },
        'service.database',
      ),
    );
  }

  async function rest(path) {
    const session = requireSession();
    if (!session) throw new AdminRequestError(t('session.expired'), 401, null);
    return handle(
      await send(
        `${config.supabaseUrl}/rest/v1/${path}`,
        {
          headers: {
            apikey: config.supabaseAnonKey,
            Authorization: `Bearer ${session.access_token}`,
          },
        },
        'service.database',
      ),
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
      await send(
        `${apiBaseUrl()}${path}`,
        {
          method,
          headers: {
            Authorization: `Bearer ${session.access_token}`,
            'Content-Type': 'application/json',
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        },
        'service.worker',
      ),
    );
  }

  // ---------------------------------------------------------------------------- formatting
  function locale() {
    return language === 'en' ? 'en-US' : 'es-VE';
  }

  function formatDate(value, withTime = false) {
    if (!value) return '—';
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(value))
      ? new Date(`${value}T12:00:00`)
      : new Date(value);
    return date.toLocaleString(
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

  /** A billing period in few characters: "nov. 2026" for a calendar month, else "10 nov. – 9 dic. 2026". */
  function formatPeriod(start, end) {
    if (!start || !end) return '—';
    const from = new Date(`${String(start).slice(0, 10)}T12:00:00`);
    const to = new Date(`${String(end).slice(0, 10)}T12:00:00`);
    const lastDay = new Date(to.getFullYear(), to.getMonth() + 1, 0).getDate();
    if (
      from.getDate() === 1 &&
      to.getDate() === lastDay &&
      from.getMonth() === to.getMonth() &&
      from.getFullYear() === to.getFullYear()
    ) {
      return from.toLocaleDateString(locale(), { month: 'short', year: 'numeric' });
    }
    const sameYear = from.getFullYear() === to.getFullYear();
    const left = from.toLocaleDateString(
      locale(),
      sameYear
        ? { day: 'numeric', month: 'short' }
        : { day: 'numeric', month: 'short', year: 'numeric' },
    );
    const right = to.toLocaleDateString(locale(), {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
    return `${left} – ${right}`;
  }

  function formatNumber(value) {
    if (value === null || value === undefined || value === '') return '—';
    return new Intl.NumberFormat(locale()).format(Number(value));
  }

  function daysUntil(value) {
    if (!value) return null;
    return Math.ceil((new Date(value).getTime() - Date.now()) / 86400000);
  }

  // --------------------------------------------------------------------------------- DOM kit
  /** el('tag', { class, text, ...attributes }, children). Never uses innerHTML. */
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

  const ICONS = {
    overview: 'M3 3h7v9H3z M14 3h7v5h-7z M14 12h7v9h-7z M3 16h7v5H3z',
    billing:
      'M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z M8 7h8 M8 11h8 M8 15h5',
    plans:
      'M12.6 2.6A2 2 0 0 0 11.2 2H4a2 2 0 0 0-2 2v7.2a2 2 0 0 0 .6 1.4l8.7 8.7a2.4 2.4 0 0 0 3.4 0l6.6-6.6a2.4 2.4 0 0 0 0-3.4Z M7.5 7.5h.01',
    customers:
      'M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2 M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2 M10 6h4 M10 10h4 M10 14h4 M10 18h4',
    onboarding:
      'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M5 7a4 4 0 1 0 8 0a4 4 0 1 0-8 0 M19 8v6 M22 11h-6',
    subscriptions:
      'm17 2 4 4-4 4 M3 11v-1a4 4 0 0 1 4-4h14 m-14 16-4-4 4-4 M21 13v1a4 4 0 0 1-4 4H3',
    commercial: 'M16 20V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16 M2 6h20v14H2z',
    users:
      'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M5 7a4 4 0 1 0 8 0a4 4 0 1 0-8 0 M22 21v-2a4 4 0 0 0-3-3.87 M16 3.13a4 4 0 0 1 0 7.75',
    support:
      'M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0 M8 12a4 4 0 1 0 8 0a4 4 0 1 0-8 0 M4.93 4.93l4.24 4.24 M14.83 14.83l4.24 4.24 M14.83 9.17l4.24-4.24 M4.93 19.07l4.24-4.24',
    communications: 'm3 11 18-5v12L3 14v-3z M11.6 16.8a3 3 0 1 1-5.8-1.6',
    health: 'M22 12h-4l-3 9L9 3l-3 9H2',
    backups: 'M3 5a9 3 0 1 0 18 0a9 3 0 1 0-18 0 M3 5v14a9 3 0 0 0 18 0V5 M3 12a9 3 0 0 0 18 0',
    website:
      'M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0 M2 12h20 M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z',
    paymentIntegrations: 'M2 5h20v14H2z M2 10h20 M6 15h4',
    settings: 'M21 4h-7 M10 4H3 M21 12h-9 M8 12H3 M21 20h-5 M12 20H3 M14 2v4 M8 10v4 M16 18v4',
  };

  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', ICONS[name] ?? ICONS.overview);
    svg.append(path);
    return svg;
  }

  /** replaceChildren without the trap: null, undefined and false children are skipped instead of
   * being rendered as the text "null". */
  function fill(node, ...children) {
    node.replaceChildren(
      ...children
        .flat(Infinity)
        .filter((child) => child !== null && child !== undefined && child !== false),
    );
    return node;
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

  const state = {
    loading(lines = 4) {
      return el(
        'div',
        { class: 'skeleton', role: 'status', 'aria-label': t('state.loading') },
        Array.from({ length: lines }, () => el('span')),
      );
    },
    empty({ title, text, action } = {}) {
      return el('div', { class: 'state-block' }, [
        el('h3', { text: title || t('state.empty') }),
        text ? el('p', { text }) : null,
        action ? actionButton(action, 'secondary-button') : null,
      ]);
    },
    error(error, onRetry) {
      return el('div', { class: 'state-block state-block--error', role: 'alert' }, [
        el('h3', { text: t('state.error') }),
        el('p', { text: error?.message || t('state.error.hint') }),
        error?.message ? el('p', { text: t('state.error.hint') }) : null,
        onRetry
          ? el('button', {
              class: 'secondary-button',
              type: 'button',
              text: t('action.retry'),
              onclick: onRetry,
            })
          : null,
      ]);
    },
  };

  function actionButton(action, className = 'primary-button') {
    if (action.href)
      return el('a', {
        class: action.className || className,
        href: action.href,
        text: action.label,
      });
    return el('button', {
      class: action.className || className,
      type: 'button',
      text: action.label,
      onclick: action.onClick,
      disabled: action.disabled,
    });
  }

  /** Loads data into a container with loading, error (with retry) and render phases. */
  async function load(container, loader, render) {
    container.replaceChildren(state.loading());
    try {
      const data = await loader();
      container.replaceChildren();
      const rendered = render(data);
      if (rendered) fill(container, rendered);
      return data;
    } catch (error) {
      container.replaceChildren(state.error(error, () => load(container, loader, render)));
      return null;
    }
  }

  function section({ title, description, actions = [], body = [], id }) {
    const header =
      title || description || actions.length
        ? el('header', { class: 'section-header' }, [
            el('div', {}, [
              title ? el('h2', { text: title }) : null,
              description ? el('p', { text: description }) : null,
            ]),
            actions.length ? el('div', { class: 'form-actions' }, actions) : null,
          ])
        : null;
    return el('section', { class: 'page-section', id }, [header, ...[].concat(body)]);
  }

  function kpi({ label, value, note, href, tone }) {
    const className = `kpi${tone ? ` kpi--${tone}` : ''}`;
    const children = [
      el('p', { text: label }),
      el('strong', { text: value }),
      note ? el('small', { text: note }) : null,
    ];
    return href
      ? el('a', { class: className, href }, children)
      : el('article', { class: className }, children);
  }

  /**
   * table({ columns: [{ label, render(row), numeric }], rows, onRowClick, empty })
   * Stacks into labelled cards below 900px instead of scrolling sideways.
   */
  function table({ columns, rows, onRowClick, empty, caption }) {
    if (!rows.length) return state.empty(empty);
    const body = el(
      'tbody',
      {},
      rows.map((row) =>
        el(
          'tr',
          onRowClick
            ? {
                'data-selectable': true,
                tabindex: '0',
                onclick: () => onRowClick(row),
                onkeydown: (event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    onRowClick(row);
                  }
                },
              }
            : {},
          columns.map((column) => {
            const value = column.render(row);
            return el(
              'td',
              { class: column.numeric ? 'numeric' : null, 'data-label': column.label },
              [value === null || value === undefined || value === '' ? '—' : value],
            );
          }),
        ),
      ),
    );
    return el('div', { class: 'admin-table-wrap' }, [
      el('table', { class: 'admin-table admin-table--stack' }, [
        caption ? el('caption', { class: 'sr-only', text: caption }) : null,
        el('thead', {}, [
          el(
            'tr',
            {},
            columns.map((column) =>
              el('th', {
                scope: 'col',
                class: column.numeric ? 'numeric' : null,
                text: column.label,
              }),
            ),
          ),
        ]),
        body,
      ]),
    ]);
  }

  /** ARIA tabs with arrow-key navigation. Returns { element, select(id) }. */
  function tabs({ items, active, onChange, label }) {
    const bar = el('div', { class: 'tab-bar', role: 'tablist', 'aria-label': label });
    const buttons = items.map((item) =>
      el(
        'button',
        {
          type: 'button',
          role: 'tab',
          id: `tab-${item.id}`,
          'aria-selected': item.id === active ? 'true' : 'false',
          tabindex: item.id === active ? '0' : '-1',
          onclick: () => select(item.id),
        },
        [
          item.label,
          item.count !== undefined
            ? el('span', { class: 'tab-count', text: String(item.count) })
            : null,
        ],
      ),
    );
    bar.append(...buttons);
    bar.addEventListener('keydown', (event) => {
      const index = buttons.indexOf(document.activeElement);
      if (index < 0) return;
      const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
      if (!delta) return;
      event.preventDefault();
      const next = buttons[(index + delta + buttons.length) % buttons.length];
      next.focus();
      next.click();
    });
    function select(id) {
      buttons.forEach((button, index) => {
        const selected = items[index].id === id;
        button.setAttribute('aria-selected', selected ? 'true' : 'false');
        button.tabIndex = selected ? 0 : -1;
      });
      onChange(id);
    }
    return { element: bar, select };
  }

  /**
   * Central modal on a native <dialog> (showModal makes the page inert): the console's one pattern
   * for short and medium forms and record details. Sizes: sm (confirmations), md (forms, default),
   * lg (details with sub-forms, previews). Full screen below 600px. Focus moves to the first field
   * (or the close button), Escape closes, and focus returns to the control that opened it.
   * `wide: true` is kept as an alias of size 'lg' for the pages written against the drawer.
   */
  function modal({ title, subtitle, body, footer = [], wide = false, size, onClose }) {
    const returnFocus = document.activeElement;
    const titleId = `modal-title-${Math.random().toString(36).slice(2, 8)}`;
    const subtitleId = subtitle ? `${titleId}-desc` : null;
    const resolvedSize = size || (wide ? 'lg' : 'md');
    const dialog = el('dialog', {
      class: `modal modal--${resolvedSize}`,
      'aria-labelledby': titleId,
      'aria-describedby': subtitleId,
    });
    const close = () => dialog.close();
    const bodyElement = el('div', { class: 'modal-body' }, [].concat(body));
    dialog.append(
      el('header', { class: 'modal-header' }, [
        el('div', {}, [
          el('h2', { id: titleId, text: title }),
          subtitle ? el('p', { id: subtitleId, text: subtitle }) : null,
        ]),
        el('button', {
          class: 'modal-close',
          type: 'button',
          'aria-label': t('action.close'),
          text: '×',
          onclick: close,
        }),
      ]),
      bodyElement,
      ...(footer.length ? [el('footer', { class: 'modal-footer' }, footer)] : []),
    );
    dialog.addEventListener('close', () => {
      dialog.remove();
      onClose?.();
      if (returnFocus instanceof HTMLElement) requestAnimationFrame(() => returnFocus.focus());
    });
    document.body.append(dialog);
    dialog.showModal();
    const first = bodyElement.querySelector(
      'input:not([type=hidden]):not([disabled]), select, textarea',
    );
    (first || dialog.querySelector('.modal-close'))?.focus();
    return { dialog, close };
  }

  const drawer = modal;

  /** Confirmation with the action named on the button. Resolves true only when confirmed. */
  function confirmAction({ title, message, confirmLabel, tone = 'primary' }) {
    return new Promise((resolve) => {
      let confirmed = false;
      const { close } = modal({
        title,
        size: 'sm',
        body: el('p', { text: message }),
        footer: [
          el('button', {
            class: 'secondary-button',
            type: 'button',
            text: t('action.cancel'),
            onclick: () => close(),
          }),
          el('button', {
            class: tone === 'danger' ? 'danger-button' : 'primary-button',
            type: 'button',
            text: confirmLabel || t('action.confirm'),
            onclick: () => {
              confirmed = true;
              close();
            },
          }),
        ],
        onClose: () => resolve(confirmed),
      });
    });
  }

  function field({ label, control, hint, full }) {
    return el('label', { class: `field${full ? ' field--full' : ''}` }, [
      label,
      control,
      hint ? el('span', { class: 'field-hint', text: hint }) : null,
    ]);
  }

  function select(options, value, props = {}) {
    return el(
      'select',
      props,
      options.map(([optionValue, optionLabel]) =>
        el(
          'option',
          { value: optionValue, selected: String(optionValue) === String(value ?? '') },
          [optionLabel],
        ),
      ),
    );
  }

  function params() {
    return new URLSearchParams(window.location.search);
  }

  function setParams(updates) {
    const next = params();
    for (const [key, value] of Object.entries(updates)) {
      if (value === null || value === undefined || value === '') next.delete(key);
      else next.set(key, value);
    }
    const query = next.toString();
    window.history.replaceState({}, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
  }

  // ------------------------------------------------------------------- shared navigation
  const NAV = [
    {
      group: 'nav.group.business',
      items: [
        { key: 'overview', href: '/', icon: 'overview' },
        { key: 'billing', href: '/billing.html', icon: 'billing' },
        { key: 'plans', href: '/plans.html', icon: 'plans' },
        { key: 'website', href: '/website.html', icon: 'website' },
      ],
    },
    {
      group: 'nav.group.customers',
      items: [
        { key: 'customers', href: '/customers.html', icon: 'customers' },
        { key: 'onboarding', href: '/onboarding.html', icon: 'onboarding' },
        { key: 'subscriptions', href: '/subscriptions.html', icon: 'subscriptions' },
        { key: 'commercial', href: '/commercial.html', icon: 'commercial' },
        { key: 'users', href: '/users.html', icon: 'users' },
      ],
    },
    {
      group: 'nav.group.operations',
      items: [
        { key: 'support', href: '/support.html', icon: 'support' },
        { key: 'communications', href: '/communications.html', icon: 'communications' },
        { key: 'health', href: '/health.html', icon: 'health' },
        { key: 'backups', href: '/backups.html', icon: 'backups' },
        {
          key: 'paymentIntegrations',
          href: '/payment-integrations.html',
          icon: 'paymentIntegrations',
        },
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
    nav.setAttribute('aria-label', t('nav.main'));
    nav.setAttribute('data-i18n-skip', '');
    const active = currentKey();
    const fragment = document.createDocumentFragment();
    for (const group of NAV) {
      fragment.append(el('p', { class: 'platform-nav-group', text: t(group.group) }));
      for (const item of group.items) {
        fragment.append(
          el(
            'a',
            {
              href: item.href,
              'data-icon': item.icon,
              'aria-current': item.key === active ? 'page' : null,
            },
            [icon(item.icon), el('span', { text: t(`nav.${item.key}`) })],
          ),
        );
      }
    }
    nav.replaceChildren(fragment);
    // The app's own mark (apps/web/public/habitta-mark.svg), not the bare glyph.
    const brandImage = document.querySelector('.platform-brand img');
    if (brandImage) brandImage.setAttribute('src', '/habitta-mark.svg');
    const brandName = document.querySelector('.platform-brand strong');
    if (brandName) brandName.textContent = 'Habitta';
    const brandLabel = document.querySelector('.platform-brand span');
    if (brandLabel) brandLabel.textContent = 'Super Admin';
    const footer = document.querySelector('.sidebar-footer');
    if (footer && !footer.querySelector('[data-language-toggle]')) {
      footer.append(
        el('button', {
          class: 'ghost-button language-toggle',
          type: 'button',
          'data-language-toggle': true,
          'data-i18n-skip': true,
          lang: language === 'es' ? 'en' : 'es',
          onclick: () => setLanguage(language === 'es' ? 'en' : 'es'),
        }),
      );
    }
    const toggle = footer?.querySelector('[data-language-toggle]');
    if (toggle) {
      toggle.textContent = t('lang.switch');
      toggle.setAttribute('aria-label', `${t('lang.label')}: ${t('lang.switch')}`);
    }
  }

  /** Builds the page shell for the V2 pages (legacy pages keep their own markup). */
  function mountShell({ titleKey, subtitleKey, actions = [] }) {
    const body = document.body;
    const content = document.querySelector('#page-content');
    document.title = `${t(titleKey)} · ${t('title.suffix')}`;
    const layout = el('div', { class: 'platform-layout' }, [
      el('a', {
        class: 'skip-link',
        href: '#platform-main',
        text: language === 'en' ? 'Skip to main content' : 'Saltar al contenido principal',
      }),
      el('aside', { class: 'platform-sidebar', 'aria-label': 'Super Admin' }, [
        el('a', { class: 'platform-brand', href: '/' }, [
          el('img', { alt: '', src: '/habitta-mark.svg' }),
          el('div', {}, [el('strong', { text: 'Habitta' }), el('span', { text: 'Super Admin' })]),
        ]),
        el('nav', { class: 'platform-nav', 'aria-label': t('nav.main') }),
        el('div', { class: 'sidebar-footer' }),
      ]),
      el('div', { class: 'platform-stage' }, [
        el('header', { class: 'platform-topbar' }, [
          el('span', { class: 'topbar-context', text: t('title.suffix') }),
          el('div', { class: 'platform-user-actions' }, [
            el('button', {
              class: 'secondary-button',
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
        el('main', { class: 'platform-content', id: 'platform-main', tabindex: '-1' }, [
          el('div', { class: 'page-header-v2' }, [
            el('div', { class: 'page-header-v2__copy' }, [
              el('h1', { 'data-i18n': titleKey, text: t(titleKey) }),
              subtitleKey
                ? el('p', {
                    class: 'page-subtitle',
                    'data-i18n': subtitleKey,
                    text: t(subtitleKey),
                  })
                : null,
            ]),
            actions.length ? el('div', { class: 'page-header-v2__actions' }, actions) : null,
          ]),
          content,
        ]),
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
    translateLegacy,
    getSession,
    clearSession,
    requireSession,
    rpc,
    rest,
    worker,
    apiBaseUrl,
    formatDate,
    formatMoney,
    formatNumber,
    formatPeriod,
    daysUntil,
    el,
    fill,
    icon,
    badge,
    toast,
    state,
    load,
    section,
    kpi,
    table,
    tabs,
    drawer,
    modal,
    confirmAction,
    field,
    select,
    params,
    setParams,
    mountShell,
    renderNav,
    AdminRequestError,
  };

  // Legacy pages: unify their sidebar and language without touching their own scripts.
  document.addEventListener('DOMContentLoaded', () => {
    document.documentElement.lang = language;
    renderNav();
    startLegacyTranslation();
  });
})();
