// Website y marketing (Super Admin). A deliberately small commercial CMS for mihabitta.com:
// forms per section in Spanish and English, preview inside the console, manual publication (now or
// scheduled), history with restore, website promotions on top of the existing commercial offers,
// and the prospects the website brought in. Plans and prices stay in Planes y precios; every rule
// (authorization, validation, immutability, audit) is enforced in Postgres.
(function () {
  const A = window.HabittaAdmin;
  const { el, t } = A;

  A.addStrings({
    es: {
      'nav.website': 'Website y marketing',
      'web.title': 'Website y marketing',
      'web.subtitle':
        'Contenido comercial de mihabitta.com, promociones y publicación, sin cambios de código.',
      'web.kpi.live': 'En el sitio',
      'web.kpi.live.none': 'Original',
      'web.kpi.live.none.note': 'Aún no se ha publicado ninguna versión.',
      'web.kpi.live.note': 'Publicada el {date}',
      'web.kpi.draft': 'Borrador',
      'web.kpi.draft.none': 'Sin borrador',
      'web.kpi.draft.note': 'Guardado el {date}',
      'web.kpi.scheduled': 'Programadas',
      'web.kpi.scheduled.note': 'Próxima: {date}',
      'web.kpi.scheduled.none': 'Ninguna pendiente',
      'web.kpi.catalog': 'Catálogo publicado',
      'web.kpi.catalog.value': '{count} planes',
      'web.kpi.catalog.note': '{days} días de prueba · se edita en Planes y precios',
      'web.tab.content': 'Contenido',
      'web.tab.promotions': 'Promociones',
      'web.tab.publishing': 'Publicación',
      'web.tab.prospects': 'Prospectos',
      'web.lang.es': 'Español',
      'web.lang.en': 'Inglés',
      'web.lang.label': 'Idioma del contenido',
      'web.lang.enable': 'Publicar también la versión en inglés',
      'web.lang.enable.hint':
        'Si está activo, el sitio ofrece “English” a los visitantes. Los campos vacíos usan el texto original.',
      'web.empty.hint':
        'Un campo vacío conserva el texto original del sitio. Puedes usar {trial_days} para mostrar la duración vigente de la prueba.',
      'web.section.seo': 'SEO y vista en buscadores',
      'web.section.banner': 'Banner de anuncio',
      'web.section.hero': 'Portada',
      'web.section.benefits': 'Beneficios',
      'web.section.pricing': 'Planes en el sitio',
      'web.section.faq': 'Preguntas frecuentes',
      'web.section.cta': 'Llamada final a la acción',
      'web.section.contact': 'Contacto',
      'web.f.seo.title': 'Título de la página',
      'web.f.seo.description': 'Descripción para buscadores',
      'web.f.banner.enabled': 'Mostrar banner en la parte superior',
      'web.f.banner.text': 'Texto del banner',
      'web.f.banner.link_label': 'Texto del enlace',
      'web.f.banner.link_href': 'Destino del enlace',
      'web.f.eyebrow': 'Antetítulo',
      'web.f.title': 'Título',
      'web.f.title_emphasis': 'Título destacado',
      'web.f.lead': 'Texto principal',
      'web.f.note': 'Nota',
      'web.f.primary_cta': 'Botón principal',
      'web.f.secondary_cta': 'Botón secundario',
      'web.f.cta.label': 'Texto',
      'web.f.cta.href': 'Destino',
      'web.f.image': 'Imagen de portada',
      'web.f.image.hint':
        'PNG, JPG o WebP de hasta 2 MB. Sin imagen se muestra la ilustración original.',
      'web.f.image.alt': 'Descripción de la imagen',
      'web.f.image.upload': 'Subir imagen',
      'web.f.image.remove': 'Quitar imagen',
      'web.f.image.uploading': 'Subiendo imagen…',
      'web.f.image.uploaded': 'Imagen subida. Guarda el borrador para conservarla.',
      'web.f.image.too_big': 'La imagen supera 2 MB.',
      'web.f.image.type': 'Usa una imagen PNG, JPG o WebP.',
      'web.f.items': 'Elementos',
      'web.f.item.title': 'Título',
      'web.f.item.text': 'Texto',
      'web.f.item.question': 'Pregunta',
      'web.f.item.answer': 'Respuesta',
      'web.f.item.add': 'Añadir',
      'web.f.item.up': 'Subir',
      'web.f.item.down': 'Bajar',
      'web.f.item.remove': 'Quitar',
      'web.f.pricing.note': 'Nota bajo los planes',
      'web.f.pricing.featured': 'Plan destacado',
      'web.f.plan.tagline': 'Frase del plan',
      'web.f.plan.badge': 'Etiqueta',
      'web.f.plan.features': 'Características mostradas (una por línea)',
      'web.f.plan.features.hint': 'Vacío: se muestran las funcionalidades incluidas del catálogo.',
      'web.f.pricing.hint':
        'Precios, límites, visibilidad y prueba gratuita vienen del catálogo (Planes y precios); aquí solo se edita cómo se presentan.',
      'web.f.contact.sales_email': 'Correo de ventas',
      'web.f.contact.support_text': 'Texto de soporte',
      'web.f.contact.phone': 'Teléfono',
      'web.action.save': 'Guardar borrador',
      'web.action.preview': 'Vista previa',
      'web.action.publish': 'Publicar…',
      'web.action.discard': 'Descartar borrador',
      'web.state.dirty': 'Cambios sin guardar',
      'web.state.saved': 'Borrador guardado · {date}',
      'web.state.fromLive': 'Editando a partir de la versión publicada',
      'web.state.fromDefault': 'Editando a partir del contenido original del sitio',
      'web.saved': 'Borrador guardado.',
      'web.conflict': 'Otra persona cambió el borrador. Recarga la página para ver su versión.',
      'web.leave': 'Hay cambios sin guardar.',
      'web.discard.title': 'Descartar el borrador',
      'web.discard.text':
        'El borrador se marcará como descartado y quedará en el historial. El sitio no cambia.',
      'web.discarded': 'Borrador descartado.',
      'web.preview.title': 'Vista previa del sitio',
      'web.preview.subtitle':
        'Muestra el borrador tal como lo verán los visitantes, con el catálogo y las promociones vigentes. No se publica nada.',
      'web.preview.desktop': 'Escritorio',
      'web.preview.mobile': 'Móvil',
      'web.preview.frame': 'Vista previa de mihabitta.com',
      'web.preview.unavailable':
        'No se pudo cargar el sitio para la vista previa. Revisa la conexión.',
      'web.publish.title': 'Publicar en mihabitta.com',
      'web.publish.subtitle':
        'La versión pasa a ser pública en el momento elegido y queda registrada en el historial a tu nombre.',
      'web.publish.when': 'Cuándo',
      'web.publish.now': 'Ahora',
      'web.publish.schedule': 'Programar',
      'web.publish.at': 'Fecha y hora de publicación',
      'web.publish.note': 'Nota de la versión',
      'web.publish.confirm': 'Revisé la vista previa en español{en}.',
      'web.publish.confirm.en': ' e inglés',
      'web.publish.action': 'Publicar',
      'web.publish.action.schedule': 'Programar publicación',
      'web.publish.ok': 'Versión {version} publicada.',
      'web.publish.scheduled': 'Versión {version} programada para el {date}.',
      'web.publish.past': 'Elige una fecha futura.',
      'web.publish.pending':
        'Hay publicaciones programadas ({list}). Cuando llegue su hora reemplazarán a esta versión; cancélalas en Publicación si ya no deben salir.',
      'web.history.live': 'Versión en el sitio',
      'web.history.scheduled': 'Publicaciones programadas',
      'web.history.title': 'Historial de versiones',
      'web.history.hint':
        'Las versiones publicadas no se modifican. Restaurar copia una versión en el borrador para revisarla y publicarla de nuevo.',
      'web.col.version': 'Versión',
      'web.col.status': 'Estado',
      'web.col.when': 'Fecha',
      'web.col.by': 'Por',
      'web.col.note': 'Nota',
      'web.col.actions': 'Acciones',
      'web.status.live': 'En el sitio',
      'web.status.scheduled': 'Programada',
      'web.status.superseded': 'Reemplazada',
      'web.status.cancelled': 'Cancelada',
      'web.status.discarded': 'Descartada',
      'web.status.draft': 'Borrador',
      'web.view': 'Ver',
      'web.restore': 'Restaurar',
      'web.restore.title': 'Restaurar la versión {version}',
      'web.restore.text':
        'Su contenido reemplazará el borrador actual. Después podrás revisarlo y publicarlo. El sitio no cambia todavía.',
      'web.restored': 'Versión {version} copiada al borrador.',
      'web.cancel': 'Cancelar programación',
      'web.cancel.text': 'La versión {version} no se publicará. Quedará en el historial.',
      'web.cancelled': 'Programación cancelada.',
      'web.none': 'Sin versiones publicadas todavía.',
      'promo.title': 'Promociones',
      'promo.hint':
        'Son las mismas ofertas comerciales que se aplican en Acciones comerciales. Los clientes las canjean al confirmar su suscripción; nunca cambian contratos ni precios existentes.',
      'promo.new': 'Nueva promoción',
      'promo.edit': 'Editar promoción',
      'promo.col.code': 'Código',
      'promo.col.discount': 'Descuento',
      'promo.col.window': 'Vigencia',
      'promo.col.eligibility': 'Aplica a',
      'promo.col.uses': 'Usos',
      'promo.col.website': 'Sitio web',
      'promo.col.status': 'Estado',
      'promo.status.active': 'Activa',
      'promo.status.scheduled': 'Programada',
      'promo.status.expired': 'Vencida',
      'promo.status.exhausted': 'Agotada',
      'promo.status.disabled': 'Desactivada',
      'promo.website.shown': 'Visible',
      'promo.website.hidden': 'Oculta',
      'promo.all': 'Todos los planes',
      'promo.periods.all': 'mensual y anual',
      'promo.period.monthly': 'mensual',
      'promo.period.annual': 'anual',
      'promo.months': '{count} mes(es)',
      'promo.from': 'Desde {date}',
      'promo.until': 'hasta {date}',
      'promo.open': 'sin fecha de fin',
      'promo.activate': 'Activar',
      'promo.deactivate': 'Desactivar',
      'promo.activated': 'Promoción {code} activada.',
      'promo.deactivated': 'Promoción {code} desactivada.',
      'promo.saved': 'Promoción {code} guardada.',
      'promo.locked':
        'Ya se canjeó: el código, el descuento y la duración quedan fijos. Puedes cambiar vigencia, límites, elegibilidad y su presentación.',
      'promo.f.code': 'Código',
      'promo.f.code.hint': 'Mayúsculas, números, guion o guion bajo (3 a 32).',
      'promo.f.kind': 'Tipo de descuento',
      'promo.f.kind.percentage': 'Porcentaje',
      'promo.f.kind.fixed': 'Importe fijo (USD)',
      'promo.f.value': 'Valor',
      'promo.f.duration': 'Duración (meses)',
      'promo.f.from': 'Inicio',
      'promo.f.until': 'Fin (opcional)',
      'promo.f.max': 'Máximo de usos (opcional)',
      'promo.f.plans': 'Planes elegibles',
      'promo.f.plans.hint': 'Sin selección: todos los planes.',
      'promo.f.periods': 'Periodos elegibles',
      'promo.f.website': 'Mostrar en mihabitta.com',
      'promo.f.website.hint':
        'El sitio muestra la etiqueta, el código y el precio con descuento en los planes elegibles mientras esté vigente.',
      'promo.f.label_es': 'Etiqueta en el sitio (español)',
      'promo.f.label_en': 'Etiqueta en el sitio (inglés)',
      'promo.f.note': 'Nota interna',
      'prospects.title': 'Prospectos del sitio',
      'prospects.hint':
        'Solicitudes de demostración recibidas desde mihabitta.com, con la campaña que las originó. Se atienden en Soporte → Demostraciones.',
      'prospects.open': 'Abrir en Soporte',
      'prospects.col.date': 'Fecha',
      'prospects.col.contact': 'Contacto',
      'prospects.col.company': 'Comunidad',
      'prospects.col.units': 'Unidades',
      'prospects.col.campaign': 'Campaña',
      'prospects.empty': 'Todavía no hay solicitudes desde el sitio.',
    },
    en: {
      'nav.website': 'Website & marketing',
      'web.title': 'Website & marketing',
      'web.subtitle':
        'Commercial content of mihabitta.com, promotions and publishing, without code changes.',
      'web.kpi.live': 'On the website',
      'web.kpi.live.none': 'Original',
      'web.kpi.live.none.note': 'No version has been published yet.',
      'web.kpi.live.note': 'Published {date}',
      'web.kpi.draft': 'Draft',
      'web.kpi.draft.none': 'No draft',
      'web.kpi.draft.note': 'Saved {date}',
      'web.kpi.scheduled': 'Scheduled',
      'web.kpi.scheduled.note': 'Next: {date}',
      'web.kpi.scheduled.none': 'None pending',
      'web.kpi.catalog': 'Published catalogue',
      'web.kpi.catalog.value': '{count} plans',
      'web.kpi.catalog.note': '{days}-day trial · edited in Plans & pricing',
      'web.tab.content': 'Content',
      'web.tab.promotions': 'Promotions',
      'web.tab.publishing': 'Publishing',
      'web.tab.prospects': 'Prospects',
      'web.lang.es': 'Spanish',
      'web.lang.en': 'English',
      'web.lang.label': 'Content language',
      'web.lang.enable': 'Also publish the English version',
      'web.lang.enable.hint':
        'When on, the website offers “English” to visitors. Empty fields use the original text.',
      'web.empty.hint':
        'An empty field keeps the website’s original text. Use {trial_days} to show the current trial length.',
      'web.section.seo': 'SEO and search preview',
      'web.section.banner': 'Announcement banner',
      'web.section.hero': 'Hero',
      'web.section.benefits': 'Benefits',
      'web.section.pricing': 'Plans on the website',
      'web.section.faq': 'FAQ',
      'web.section.cta': 'Final call to action',
      'web.section.contact': 'Contact',
      'web.f.seo.title': 'Page title',
      'web.f.seo.description': 'Search description',
      'web.f.banner.enabled': 'Show a banner at the top',
      'web.f.banner.text': 'Banner text',
      'web.f.banner.link_label': 'Link text',
      'web.f.banner.link_href': 'Link target',
      'web.f.eyebrow': 'Eyebrow',
      'web.f.title': 'Title',
      'web.f.title_emphasis': 'Highlighted title',
      'web.f.lead': 'Main text',
      'web.f.note': 'Note',
      'web.f.primary_cta': 'Primary button',
      'web.f.secondary_cta': 'Secondary button',
      'web.f.cta.label': 'Label',
      'web.f.cta.href': 'Target',
      'web.f.image': 'Hero image',
      'web.f.image.hint':
        'PNG, JPG or WebP up to 2 MB. Without an image the original illustration shows.',
      'web.f.image.alt': 'Image description',
      'web.f.image.upload': 'Upload image',
      'web.f.image.remove': 'Remove image',
      'web.f.image.uploading': 'Uploading image…',
      'web.f.image.uploaded': 'Image uploaded. Save the draft to keep it.',
      'web.f.image.too_big': 'The image is larger than 2 MB.',
      'web.f.image.type': 'Use a PNG, JPG or WebP image.',
      'web.f.items': 'Items',
      'web.f.item.title': 'Title',
      'web.f.item.text': 'Text',
      'web.f.item.question': 'Question',
      'web.f.item.answer': 'Answer',
      'web.f.item.add': 'Add',
      'web.f.item.up': 'Move up',
      'web.f.item.down': 'Move down',
      'web.f.item.remove': 'Remove',
      'web.f.pricing.note': 'Note under the plans',
      'web.f.pricing.featured': 'Featured plan',
      'web.f.plan.tagline': 'Plan tagline',
      'web.f.plan.badge': 'Badge',
      'web.f.plan.features': 'Features shown (one per line)',
      'web.f.plan.features.hint': 'Empty: the catalogue’s included features are shown.',
      'web.f.pricing.hint':
        'Prices, limits, visibility and the free trial come from the catalogue (Plans & pricing); here you only edit how they are presented.',
      'web.f.contact.sales_email': 'Sales email',
      'web.f.contact.support_text': 'Support text',
      'web.f.contact.phone': 'Phone',
      'web.action.save': 'Save draft',
      'web.action.preview': 'Preview',
      'web.action.publish': 'Publish…',
      'web.action.discard': 'Discard draft',
      'web.state.dirty': 'Unsaved changes',
      'web.state.saved': 'Draft saved · {date}',
      'web.state.fromLive': 'Editing from the published version',
      'web.state.fromDefault': 'Editing from the website’s original content',
      'web.saved': 'Draft saved.',
      'web.conflict': 'Someone else changed the draft. Reload the page to see their version.',
      'web.leave': 'There are unsaved changes.',
      'web.discard.title': 'Discard the draft',
      'web.discard.text':
        'The draft is marked as discarded and stays in the history. The website does not change.',
      'web.discarded': 'Draft discarded.',
      'web.preview.title': 'Website preview',
      'web.preview.subtitle':
        'Shows the draft as visitors will see it, with the current catalogue and promotions. Nothing is published.',
      'web.preview.desktop': 'Desktop',
      'web.preview.mobile': 'Mobile',
      'web.preview.frame': 'Preview of mihabitta.com',
      'web.preview.unavailable':
        'The website could not be loaded for the preview. Check the connection.',
      'web.publish.title': 'Publish to mihabitta.com',
      'web.publish.subtitle':
        'The version becomes public at the chosen time and is recorded in the history under your name.',
      'web.publish.when': 'When',
      'web.publish.now': 'Now',
      'web.publish.schedule': 'Schedule',
      'web.publish.at': 'Publication date and time',
      'web.publish.note': 'Version note',
      'web.publish.confirm': 'I reviewed the preview in Spanish{en}.',
      'web.publish.confirm.en': ' and English',
      'web.publish.action': 'Publish',
      'web.publish.action.schedule': 'Schedule publication',
      'web.publish.ok': 'Version {version} published.',
      'web.publish.scheduled': 'Version {version} scheduled for {date}.',
      'web.publish.past': 'Choose a future date.',
      'web.publish.pending':
        'There are scheduled publications ({list}). When their time comes they will replace this version; cancel them in Publishing if they should no longer go out.',
      'web.history.live': 'Version on the website',
      'web.history.scheduled': 'Scheduled publications',
      'web.history.title': 'Version history',
      'web.history.hint':
        'Published versions never change. Restoring copies a version into the draft to review and publish it again.',
      'web.col.version': 'Version',
      'web.col.status': 'Status',
      'web.col.when': 'Date',
      'web.col.by': 'By',
      'web.col.note': 'Note',
      'web.col.actions': 'Actions',
      'web.status.live': 'On the website',
      'web.status.scheduled': 'Scheduled',
      'web.status.superseded': 'Superseded',
      'web.status.cancelled': 'Cancelled',
      'web.status.discarded': 'Discarded',
      'web.status.draft': 'Draft',
      'web.view': 'View',
      'web.restore': 'Restore',
      'web.restore.title': 'Restore version {version}',
      'web.restore.text':
        'Its content will replace the current draft. You can then review and publish it. The website does not change yet.',
      'web.restored': 'Version {version} copied to the draft.',
      'web.cancel': 'Cancel schedule',
      'web.cancel.text': 'Version {version} will not be published. It stays in the history.',
      'web.cancelled': 'Schedule cancelled.',
      'web.none': 'No published versions yet.',
      'promo.title': 'Promotions',
      'promo.hint':
        'These are the same commercial offers used in Commercial actions. Customers redeem them when they confirm their subscription; they never change existing contracts or prices.',
      'promo.new': 'New promotion',
      'promo.edit': 'Edit promotion',
      'promo.col.code': 'Code',
      'promo.col.discount': 'Discount',
      'promo.col.window': 'Validity',
      'promo.col.eligibility': 'Applies to',
      'promo.col.uses': 'Uses',
      'promo.col.website': 'Website',
      'promo.col.status': 'Status',
      'promo.status.active': 'Active',
      'promo.status.scheduled': 'Scheduled',
      'promo.status.expired': 'Expired',
      'promo.status.exhausted': 'Used up',
      'promo.status.disabled': 'Disabled',
      'promo.website.shown': 'Shown',
      'promo.website.hidden': 'Hidden',
      'promo.all': 'All plans',
      'promo.periods.all': 'monthly and annual',
      'promo.period.monthly': 'monthly',
      'promo.period.annual': 'annual',
      'promo.months': '{count} month(s)',
      'promo.from': 'From {date}',
      'promo.until': 'until {date}',
      'promo.open': 'no end date',
      'promo.activate': 'Activate',
      'promo.deactivate': 'Deactivate',
      'promo.activated': 'Promotion {code} activated.',
      'promo.deactivated': 'Promotion {code} deactivated.',
      'promo.saved': 'Promotion {code} saved.',
      'promo.locked':
        'Already redeemed: code, discount and duration are fixed. You can change validity, limits, eligibility and presentation.',
      'promo.f.code': 'Code',
      'promo.f.code.hint': 'Capitals, numbers, dash or underscore (3 to 32).',
      'promo.f.kind': 'Discount type',
      'promo.f.kind.percentage': 'Percentage',
      'promo.f.kind.fixed': 'Fixed amount (USD)',
      'promo.f.value': 'Value',
      'promo.f.duration': 'Duration (months)',
      'promo.f.from': 'Start',
      'promo.f.until': 'End (optional)',
      'promo.f.max': 'Maximum uses (optional)',
      'promo.f.plans': 'Eligible plans',
      'promo.f.plans.hint': 'No selection: every plan.',
      'promo.f.periods': 'Eligible billing periods',
      'promo.f.website': 'Show on mihabitta.com',
      'promo.f.website.hint':
        'The website shows the label, the code and the discounted price on eligible plans while it is valid.',
      'promo.f.label_es': 'Website label (Spanish)',
      'promo.f.label_en': 'Website label (English)',
      'promo.f.note': 'Internal note',
      'prospects.title': 'Website prospects',
      'prospects.hint':
        'Demo requests received from mihabitta.com, with the campaign that brought them. They are handled in Support → Demos.',
      'prospects.open': 'Open in Support',
      'prospects.col.date': 'Date',
      'prospects.col.contact': 'Contact',
      'prospects.col.company': 'Community',
      'prospects.col.units': 'Units',
      'prospects.col.campaign': 'Campaign',
      'prospects.empty': 'No requests from the website yet.',
    },
  });

  // ------------------------------------------------------------------- original site content
  // The text mihabitta.com shows today, so the first draft starts from what visitors already see.
  const DEFAULT_CONTENT = {
    schema: 1,
    locales: {
      es: {
        seo: {
          title: 'Habitta — Software de administración de condominios',
          description:
            'Habitta es el software de administración de condominios que reúne finanzas, operación y comunidad en una sola plataforma.',
        },
        banner: { enabled: false, text: '', link_label: '', link_href: '' },
        hero: {
          eyebrow: 'Software para comunidades residenciales',
          title: 'Tu comunidad,',
          title_emphasis: 'mejor administrada.',
          lead: 'Habitta reúne cuotas, pagos, residentes, comunicaciones, documentos y solicitudes para que la administración del condominio avance con claridad.',
          primary_cta: { label: 'Solicitar demo', href: '#demo' },
          secondary_cta: { label: 'Entrar a Habitta', href: 'https://app.mihabitta.com' },
          note: 'Una experiencia para administración y residentes.',
          image: { src: '', alt: '' },
        },
        benefits: {
          eyebrow: 'Confianza desde el diseño',
          title: 'El control que tu comunidad necesita.',
          lead: 'La operación cotidiana exige claridad sobre quién puede ver, hacer y dar seguimiento a cada cosa.',
          items: [
            {
              title: 'Accesos por rol',
              text: 'Las experiencias se adaptan al tipo de participación de cada persona.',
            },
            {
              title: 'Información separada',
              text: 'Cada comunidad opera con su propia información y contexto.',
            },
            {
              title: 'Historial consultable',
              text: 'Las gestiones importantes conservan trazabilidad para su seguimiento.',
            },
            {
              title: 'Permisos controlados',
              text: 'La administración decide qué acciones corresponden a cada rol.',
            },
          ],
        },
        pricing: {
          eyebrow: 'Planes para cada etapa',
          title: 'Una propuesta que acompaña',
          title_emphasis: 'el tamaño de tu comunidad.',
          lead: 'Los planes se configuran según las necesidades de cada condominio. Conversemos para encontrar el ajuste adecuado.',
          note: '',
          featured_plan: 'comunidad',
          plans: {},
        },
        faq: {
          eyebrow: 'Preguntas frecuentes',
          title: 'Lo que suelen preguntarnos.',
          items: [
            {
              question: '¿Habitta recibe o guarda el dinero de mi condominio?',
              answer:
                'No. Los residentes pagan a las cuentas del condominio. Cuando el condominio acepta tarjetas, el cobro llega directamente a su propia cuenta del proveedor de pagos; Habitta no custodia esos fondos.',
            },
            {
              question: '¿Quién aprueba los pagos de los residentes?',
              answer:
                'La administración del condominio. Cada pago registrado o cobrado con tarjeta queda pendiente hasta que una persona autorizada lo revisa y lo aprueba; después se emite el recibo.',
            },
            {
              question: '¿Puedo probar Habitta antes de contratar?',
              answer:
                'Sí. Los planes Esencial y Comunidad incluyen una prueba gratuita de {trial_days} días desde que creas tu primer condominio. Para los demás planes te acompañamos en una puesta en marcha guiada.',
            },
            {
              question: '¿En qué monedas funciona?',
              answer:
                'Habitta maneja varias monedas y mantiene separados los saldos de cada una. El catálogo de planes se publica en dólares estadounidenses.',
            },
            {
              question: '¿Los residentes ven la información de otros vecinos?',
              answer:
                'No. Cada persona ve solo lo que corresponde a su rol y a su unidad, y cada condominio está aislado de los demás.',
            },
            {
              question: '¿Cómo pido ayuda si ya uso Habitta?',
              answer:
                'Desde la aplicación, en Configuración, puedes escribir a soporte y seguir la respuesta. También puedes escribirnos a hola@mihabitta.com.',
            },
          ],
        },
        cta: {
          eyebrow: 'Haz que la operación avance',
          title: 'Administra con más claridad',
          title_emphasis: 'desde el primer día.',
          lead: 'Conoce cómo Habitta puede ayudar a organizar la vida diaria de tu comunidad.',
          primary: { label: 'Solicitar demo', href: '#demo' },
          secondary: { label: 'Entrar a Habitta', href: 'https://app.mihabitta.com' },
        },
        contact: {
          eyebrow: 'Contacto y soporte',
          title: 'Estamos para ayudarte.',
          sales_email: 'hola@mihabitta.com',
          support_text: '',
          phone: '',
        },
      },
      en: {
        seo: {
          title: 'Habitta — Condominium management software',
          description:
            'Habitta is condominium management software that brings finance, operations and community together in one platform.',
        },
        banner: { enabled: false, text: '', link_label: '', link_href: '' },
        hero: {
          eyebrow: 'Software for residential communities',
          title: 'Your community,',
          title_emphasis: 'better managed.',
          lead: 'Habitta brings together dues, payments, residents, communications, documents and requests so condominium management moves forward with clarity.',
          primary_cta: { label: 'Request a demo', href: '#demo' },
          secondary_cta: { label: 'Sign in to Habitta', href: 'https://app.mihabitta.com' },
          note: 'One experience for management and residents.',
          image: { src: '', alt: '' },
        },
        benefits: {
          eyebrow: 'Trust by design',
          title: 'The control your community needs.',
          lead: 'Daily operations require clarity about who can see, do and follow up on each thing.',
          items: [
            {
              title: 'Role-based access',
              text: 'Experiences adapt to how each person takes part.',
            },
            {
              title: 'Separated information',
              text: 'Each community operates with its own information and context.',
            },
            { title: 'Searchable history', text: 'Important actions keep a trail for follow-up.' },
            {
              title: 'Controlled permissions',
              text: 'Management decides which actions belong to each role.',
            },
          ],
        },
        pricing: {
          eyebrow: 'Plans for every stage',
          title: 'An offer that grows with',
          title_emphasis: 'the size of your community.',
          lead: 'Plans are set up around each condominium’s needs. Let’s talk to find the right fit.',
          note: '',
          featured_plan: 'comunidad',
          plans: {},
        },
        faq: {
          eyebrow: 'Frequently asked questions',
          title: 'What people usually ask us.',
          items: [
            {
              question: 'Does Habitta receive or hold my condominium’s money?',
              answer:
                'No. Residents pay into the condominium’s accounts. When the condominium accepts cards, the charge goes straight to its own payment-provider account; Habitta never holds those funds.',
            },
            {
              question: 'Who approves residents’ payments?',
              answer:
                'The condominium’s management. Every payment recorded or charged by card stays pending until an authorized person reviews and approves it; then the receipt is issued.',
            },
            {
              question: 'Can I try Habitta before subscribing?',
              answer:
                'Yes. The Esencial and Comunidad plans include a {trial_days}-day free trial from the moment you create your first condominium. For the other plans we guide you through a hands-on setup.',
            },
            {
              question: 'Which currencies does it support?',
              answer:
                'Habitta handles several currencies and keeps each balance separate. The plan catalogue is published in US dollars.',
            },
            {
              question: 'Can residents see their neighbours’ information?',
              answer:
                'No. Each person sees only what belongs to their role and unit, and every condominium is isolated from the others.',
            },
            {
              question: 'How do I get help if I already use Habitta?',
              answer:
                'From the app, in Settings, you can write to support and follow the answer. You can also write to hola@mihabitta.com.',
            },
          ],
        },
        cta: {
          eyebrow: 'Keep operations moving',
          title: 'Manage with more clarity',
          title_emphasis: 'from day one.',
          lead: 'See how Habitta can help organize your community’s daily life.',
          primary: { label: 'Request a demo', href: '#demo' },
          secondary: { label: 'Sign in to Habitta', href: 'https://app.mihabitta.com' },
        },
        contact: {
          eyebrow: 'Contact and support',
          title: 'We are here to help.',
          sales_email: 'hola@mihabitta.com',
          support_text: '',
          phone: '',
        },
      },
    },
  };

  const clone = (value) => JSON.parse(JSON.stringify(value));

  // ------------------------------------------------------------------------------ state
  const state = {
    overview: null,
    catalog: null,
    plans: [],
    promotions: [],
    working: null, // the document being edited
    englishEnabled: false,
    expectedUpdatedAt: null,
    origin: 'default', // draft | live | default
    dirty: false,
    lang: 'es',
    tab: ['content', 'promotions', 'publishing', 'prospects'].includes(A.params().get('tab'))
      ? A.params().get('tab')
      : 'content',
  };

  const kpis = el('div');
  const tabArea = el('div');
  const panel = el('div', { role: 'tabpanel' });

  window.addEventListener('beforeunload', (event) => {
    if (!state.dirty) return;
    event.preventDefault();
    event.returnValue = t('web.leave');
  });

  // ---------------------------------------------------------------------- site & storage
  const config = window.HABITTA_ADMIN_CONFIG || {};
  function siteUrl() {
    if (config.siteUrl) return String(config.siteUrl).replace(/\/$/, '');
    return 'https://mihabitta.com';
  }
  const siteOrigin = () => new URL(siteUrl()).origin;

  function previewUrl() {
    const url = new URL(`${siteUrl()}/`);
    url.searchParams.set('preview', '1');
    // A local site preview reads the local Worker; production always reads production.
    if (['localhost', '127.0.0.1'].includes(url.hostname))
      url.searchParams.set('api', A.apiBaseUrl());
    return url.toString();
  }

  const IMAGE_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

  async function uploadImage(file) {
    if (!IMAGE_TYPES[file.type]) throw new Error(t('web.f.image.type'));
    if (file.size > 2 * 1024 * 1024) throw new Error(t('web.f.image.too_big'));
    const session = A.requireSession();
    const name = `hero/${crypto.randomUUID()}.${IMAGE_TYPES[file.type]}`;
    let response;
    try {
      response = await fetch(`${config.supabaseUrl}/storage/v1/object/website-assets/${name}`, {
        method: 'POST',
        headers: {
          apikey: config.supabaseAnonKey,
          Authorization: `Bearer ${session.access_token}`,
          'Content-Type': file.type,
          'x-upsert': 'false',
        },
        body: file,
      });
    } catch {
      throw new Error(t('state.network', { service: t('service.database') }));
    }
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      throw new Error(payload?.message || payload?.error || t('state.error'));
    }
    return `${config.supabaseUrl}/storage/v1/object/public/website-assets/${name}`;
  }

  // ------------------------------------------------------------------------ path helpers
  const localeRoot = () => {
    state.working.locales[state.lang] ??= clone(DEFAULT_CONTENT.locales[state.lang]);
    return state.working.locales[state.lang];
  };

  function getPath(path) {
    return path
      .split('.')
      .reduce((node, key) => (node == null ? undefined : node[key]), localeRoot());
  }

  function setPath(path, value) {
    const keys = path.split('.');
    let node = localeRoot();
    for (const key of keys.slice(0, -1)) {
      if (node[key] == null || typeof node[key] !== 'object') node[key] = {};
      node = node[key];
    }
    node[keys.at(-1)] = value;
    markDirty();
  }

  const statusLine = el('p', { class: 'cms-status', role: 'status', 'aria-live': 'polite' });
  function markDirty() {
    state.dirty = true;
    renderStatusLine();
  }

  function renderStatusLine() {
    let message;
    if (state.dirty) message = t('web.state.dirty');
    else if (state.origin === 'draft')
      message = t('web.state.saved', {
        date: A.formatDate(state.overview?.draft?.updated_at, true),
      });
    else if (state.origin === 'live') message = t('web.state.fromLive');
    else message = t('web.state.fromDefault');
    statusLine.textContent = message;
    statusLine.classList.toggle('cms-status--dirty', state.dirty);
  }

  // --------------------------------------------------------------------------- inputs
  function textInput(
    path,
    { multiline = false, maxlength = 400, type = 'text', placeholder } = {},
  ) {
    const value = getPath(path);
    const control = multiline
      ? el('textarea', { rows: '3', maxlength: String(maxlength) })
      : el('input', { type, maxlength: String(maxlength), placeholder });
    control.value = typeof value === 'string' ? value : '';
    control.addEventListener('input', () => setPath(path, control.value));
    return control;
  }

  function textField(labelKey, path, options = {}) {
    return A.field({
      label: t(labelKey),
      full: options.full ?? Boolean(options.multiline),
      hint: options.hint,
      control: textInput(path, options),
    });
  }

  function linkFields(labelKey, path) {
    return el('fieldset', { class: 'cms-fieldset full' }, [
      el('legend', { text: t(labelKey) }),
      el('div', { class: 'admin-form cms-inline-form' }, [
        textField('web.f.cta.label', `${path}.label`, { maxlength: 60 }),
        textField('web.f.cta.href', `${path}.href`, {
          maxlength: 300,
          placeholder: 'https://… · #demo · mailto:…',
        }),
      ]),
    ]);
  }

  /** Ordered list of small records (benefits, FAQ) with add / move / remove. */
  function listEditor(path, fields, maxItems) {
    const container = el('div', { class: 'cms-list full' });
    const render = () => {
      const items = Array.isArray(getPath(path)) ? getPath(path) : [];
      const rows = items.map((item, index) =>
        el('div', { class: 'cms-list-row' }, [
          el('div', { class: 'admin-form cms-inline-form' }, [
            ...fields.map(([key, labelKey, multiline, maxlength]) => {
              const control = multiline
                ? el('textarea', { rows: '3', maxlength: String(maxlength) })
                : el('input', { maxlength: String(maxlength) });
              control.value = typeof item[key] === 'string' ? item[key] : '';
              control.addEventListener('input', () => {
                item[key] = control.value;
                markDirty();
              });
              return A.field({ label: t(labelKey), control, full: multiline });
            }),
          ]),
          el('div', { class: 'inline-actions cms-list-actions' }, [
            el('button', {
              class: 'ghost-button button-sm',
              type: 'button',
              text: '↑',
              'aria-label': `${t('web.f.item.up')} ${index + 1}`,
              disabled: index === 0,
              onclick: () => {
                [items[index - 1], items[index]] = [items[index], items[index - 1]];
                markDirty();
                render();
              },
            }),
            el('button', {
              class: 'ghost-button button-sm',
              type: 'button',
              text: '↓',
              'aria-label': `${t('web.f.item.down')} ${index + 1}`,
              disabled: index === items.length - 1,
              onclick: () => {
                [items[index + 1], items[index]] = [items[index], items[index + 1]];
                markDirty();
                render();
              },
            }),
            el('button', {
              class: 'ghost-button button-sm',
              type: 'button',
              text: t('web.f.item.remove'),
              'aria-label': `${t('web.f.item.remove')} ${index + 1}`,
              onclick: () => {
                items.splice(index, 1);
                markDirty();
                render();
              },
            }),
          ]),
        ]),
      );
      A.fill(
        container,
        ...rows,
        items.length < maxItems
          ? el('button', {
              class: 'secondary-button button-sm',
              type: 'button',
              text: `+ ${t('web.f.item.add')}`,
              onclick: () => {
                if (!Array.isArray(getPath(path))) setPath(path, []);
                getPath(path).push(Object.fromEntries(fields.map(([key]) => [key, ''])));
                markDirty();
                render();
              },
            })
          : null,
      );
    };
    render();
    return container;
  }

  function imageEditor() {
    const preview = el('div', { class: 'cms-image-preview' });
    const feedback = el('p', { class: 'field-hint', role: 'status', 'aria-live': 'polite' });
    const fileInput = el('input', {
      type: 'file',
      accept: 'image/png,image/jpeg,image/webp',
      class: 'sr-only',
      id: `hero-image-${state.lang}`,
    });
    const renderPreview = () => {
      const src = getPath('hero.image.src');
      A.fill(
        preview,
        src
          ? el('img', { src, alt: getPath('hero.image.alt') || '', loading: 'lazy' })
          : el('span', { class: 'cell-sub', text: '—' }),
      );
    };
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      feedback.textContent = t('web.f.image.uploading');
      try {
        setPath('hero.image.src', await uploadImage(file));
        feedback.textContent = t('web.f.image.uploaded');
        renderPreview();
      } catch (error) {
        feedback.textContent = error.message;
      } finally {
        fileInput.value = '';
      }
    });
    renderPreview();
    return el('fieldset', { class: 'cms-fieldset full' }, [
      el('legend', { text: t('web.f.image') }),
      el('div', { class: 'cms-image' }, [
        preview,
        el('div', {}, [
          el('div', { class: 'inline-actions' }, [
            el(
              'label',
              {
                class: 'secondary-button button-sm',
                for: fileInput.id,
                tabindex: '0',
                onkeydown: (event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    fileInput.click();
                  }
                },
              },
              [t('web.f.image.upload')],
            ),
            fileInput,
            el('button', {
              class: 'ghost-button button-sm',
              type: 'button',
              text: t('web.f.image.remove'),
              onclick: () => {
                setPath('hero.image.src', '');
                renderPreview();
              },
            }),
          ]),
          el('p', { class: 'field-hint', text: t('web.f.image.hint') }),
          feedback,
        ]),
      ]),
      el('div', { class: 'admin-form' }, [
        textField('web.f.image.alt', 'hero.image.alt', { maxlength: 160, full: true }),
      ]),
    ]);
  }

  function pricingEditor() {
    const publicPlans = state.catalog?.plans ?? [];
    const planBlocks = publicPlans.map((plan) => {
      const featuresPath = `pricing.plans.${plan.code}.features`;
      const features = el('textarea', { rows: '4', maxlength: '800' });
      const current = getPath(featuresPath);
      features.value = Array.isArray(current) ? current.join('\n') : '';
      features.addEventListener('input', () =>
        setPath(
          featuresPath,
          features.value
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean)
            .slice(0, 8),
        ),
      );
      return el('fieldset', { class: 'cms-fieldset full' }, [
        el('legend', {
          text: `${plan.name} · ${A.formatMoney(plan.catalog_monthly_usd, 'USD')}/${A.language === 'en' ? 'mo' : 'mes'}`,
        }),
        el('div', { class: 'admin-form cms-inline-form' }, [
          textField('web.f.plan.tagline', `pricing.plans.${plan.code}.tagline`, { maxlength: 140 }),
          textField('web.f.plan.badge', `pricing.plans.${plan.code}.badge`, { maxlength: 40 }),
          A.field({
            label: t('web.f.plan.features'),
            full: true,
            hint: t('web.f.plan.features.hint'),
            control: features,
          }),
        ]),
      ]);
    });
    const featured = A.select(
      publicPlans.map((plan) => [plan.code, plan.name]),
      getPath('pricing.featured_plan') || 'comunidad',
    );
    featured.addEventListener('change', () => setPath('pricing.featured_plan', featured.value));
    return [
      el('p', { class: 'notice full', text: t('web.f.pricing.hint') }),
      textField('web.f.eyebrow', 'pricing.eyebrow', { maxlength: 80 }),
      textField('web.f.title', 'pricing.title', { maxlength: 120 }),
      textField('web.f.title_emphasis', 'pricing.title_emphasis', { maxlength: 120 }),
      A.field({ label: t('web.f.pricing.featured'), control: featured }),
      textField('web.f.lead', 'pricing.lead', { multiline: true, maxlength: 400 }),
      textField('web.f.pricing.note', 'pricing.note', { multiline: true, maxlength: 300 }),
      ...planBlocks,
    ];
  }

  function sectionBlock(titleKey, children, open = false) {
    return el('details', { class: 'cms-section', open }, [
      el('summary', { text: t(titleKey) }),
      el('div', { class: 'admin-form' }, children),
    ]);
  }

  // ------------------------------------------------------------------------- content tab
  function renderContent() {
    const enabled = el('input', { type: 'checkbox', checked: state.englishEnabled });
    enabled.addEventListener('change', () => {
      state.englishEnabled = enabled.checked;
      if (state.englishEnabled) state.working.locales.en ??= clone(DEFAULT_CONTENT.locales.en);
      if (!state.englishEnabled && state.lang === 'en') state.lang = 'es';
      markDirty();
      renderPanel();
    });

    const langTabs = A.tabs({
      label: t('web.lang.label'),
      active: state.lang,
      items: [
        { id: 'es', label: t('web.lang.es') },
        ...(state.englishEnabled ? [{ id: 'en', label: t('web.lang.en') }] : []),
      ],
      onChange: (id) => {
        state.lang = id;
        renderPanel();
      },
    });
    langTabs.element.classList.add('cms-lang-tabs');
    // The panel's own tabs already use tab-* ids; keep these distinct.
    langTabs.element.querySelectorAll('[role=tab]').forEach((tab) => {
      tab.id = `cms-${tab.id}`;
    });

    const bannerEnabled = el('input', {
      type: 'checkbox',
      checked: getPath('banner.enabled') === true,
    });
    bannerEnabled.addEventListener('change', () =>
      setPath('banner.enabled', bannerEnabled.checked),
    );

    const sections = el('div', { class: 'cms-sections', lang: state.lang }, [
      sectionBlock(
        'web.section.hero',
        [
          textField('web.f.eyebrow', 'hero.eyebrow', { maxlength: 80 }),
          textField('web.f.note', 'hero.note', { maxlength: 160 }),
          textField('web.f.title', 'hero.title', { maxlength: 120 }),
          textField('web.f.title_emphasis', 'hero.title_emphasis', { maxlength: 120 }),
          textField('web.f.lead', 'hero.lead', { multiline: true, maxlength: 400 }),
          linkFields('web.f.primary_cta', 'hero.primary_cta'),
          linkFields('web.f.secondary_cta', 'hero.secondary_cta'),
          imageEditor(),
        ],
        true,
      ),
      sectionBlock('web.section.banner', [
        el('label', { class: 'check full' }, [bannerEnabled, t('web.f.banner.enabled')]),
        textField('web.f.banner.text', 'banner.text', { full: true, maxlength: 200 }),
        textField('web.f.banner.link_label', 'banner.link_label', { maxlength: 60 }),
        textField('web.f.banner.link_href', 'banner.link_href', {
          maxlength: 300,
          placeholder: 'https://… · #precios',
        }),
      ]),
      sectionBlock('web.section.benefits', [
        textField('web.f.eyebrow', 'benefits.eyebrow', { maxlength: 80 }),
        textField('web.f.title', 'benefits.title', { maxlength: 120 }),
        textField('web.f.lead', 'benefits.lead', { multiline: true, maxlength: 400 }),
        listEditor(
          'benefits.items',
          [
            ['title', 'web.f.item.title', false, 80],
            ['text', 'web.f.item.text', true, 300],
          ],
          8,
        ),
      ]),
      sectionBlock('web.section.pricing', pricingEditor()),
      sectionBlock('web.section.faq', [
        textField('web.f.eyebrow', 'faq.eyebrow', { maxlength: 80 }),
        textField('web.f.title', 'faq.title', { maxlength: 120 }),
        listEditor(
          'faq.items',
          [
            ['question', 'web.f.item.question', false, 200],
            ['answer', 'web.f.item.answer', true, 1200],
          ],
          20,
        ),
      ]),
      sectionBlock('web.section.cta', [
        textField('web.f.eyebrow', 'cta.eyebrow', { maxlength: 80 }),
        textField('web.f.title', 'cta.title', { maxlength: 120 }),
        textField('web.f.title_emphasis', 'cta.title_emphasis', { maxlength: 120 }),
        textField('web.f.lead', 'cta.lead', { multiline: true, maxlength: 300 }),
        linkFields('web.f.primary_cta', 'cta.primary'),
        linkFields('web.f.secondary_cta', 'cta.secondary'),
      ]),
      sectionBlock('web.section.contact', [
        textField('web.f.eyebrow', 'contact.eyebrow', { maxlength: 80 }),
        textField('web.f.title', 'contact.title', { maxlength: 120 }),
        textField('web.f.contact.sales_email', 'contact.sales_email', {
          type: 'email',
          maxlength: 160,
        }),
        textField('web.f.contact.phone', 'contact.phone', { type: 'tel', maxlength: 30 }),
        textField('web.f.contact.support_text', 'contact.support_text', {
          multiline: true,
          maxlength: 300,
        }),
      ]),
      sectionBlock('web.section.seo', [
        textField('web.f.seo.title', 'seo.title', { full: true, maxlength: 70 }),
        textField('web.f.seo.description', 'seo.description', { multiline: true, maxlength: 160 }),
      ]),
    ]);

    const toolbar = el('div', { class: 'cms-toolbar' }, [
      statusLine,
      el('div', { class: 'inline-actions' }, [
        state.overview?.draft
          ? el('button', {
              class: 'ghost-button',
              type: 'button',
              text: t('web.action.discard'),
              onclick: discardDraft,
            })
          : null,
        el('button', {
          class: 'secondary-button',
          type: 'button',
          text: t('web.action.preview'),
          onclick: () => openPreview(state.working, state.lang),
        }),
        el('button', {
          class: 'secondary-button',
          type: 'button',
          text: t('web.action.save'),
          onclick: () => saveDraft(),
        }),
        el('button', {
          class: 'primary-button',
          type: 'button',
          text: t('web.action.publish'),
          onclick: openPublish,
        }),
      ]),
    ]);
    renderStatusLine();

    return [
      el('div', { class: 'cms-head' }, [
        langTabs.element,
        el('label', { class: 'check cms-english-toggle' }, [enabled, t('web.lang.enable')]),
      ]),
      el('p', {
        class: 'section-note',
        text: `${t('web.lang.enable.hint')} ${t('web.empty.hint')}`,
      }),
      sections,
      toolbar,
    ];
  }

  function documentToSave() {
    const content = clone(state.working);
    content.schema = 1;
    if (!state.englishEnabled) delete content.locales.en;
    return content;
  }

  async function saveDraft({ quiet = false } = {}) {
    try {
      const saved = await A.rpc('platform_save_website_draft_v1', {
        p_content: documentToSave(),
        p_expected_updated_at: state.expectedUpdatedAt,
      });
      state.expectedUpdatedAt = saved.updated_at;
      state.dirty = false;
      state.origin = 'draft';
      if (!quiet) A.toast(t('web.saved'));
      await refreshOverview({ keepWorking: true });
      return true;
    } catch (error) {
      A.toast(error.code === '40001' ? t('web.conflict') : error.message, 'error');
      return false;
    }
  }

  async function discardDraft() {
    const confirmed = await A.confirmAction({
      title: t('web.discard.title'),
      message: t('web.discard.text'),
      confirmLabel: t('web.action.discard'),
      tone: 'danger',
    });
    if (!confirmed) return;
    try {
      await A.rpc('platform_discard_website_draft_v1', {
        p_expected_updated_at: state.overview.draft.updated_at,
      });
      state.dirty = false;
      A.toast(t('web.discarded'));
      await refreshOverview();
    } catch (error) {
      A.toast(error.code === '40001' ? t('web.conflict') : error.message, 'error');
    }
  }

  // ----------------------------------------------------------------------------- preview
  function openPreview(content, lang = 'es', title = t('web.preview.title')) {
    const hasEnglish =
      Boolean(content?.locales?.en) && (content === state.working ? state.englishEnabled : true);
    let previewLang = hasEnglish ? lang : 'es';
    let device = 'desktop';
    const frame = el('iframe', {
      class: 'cms-preview-frame',
      title: t('web.preview.frame'),
      src: previewUrl(),
      referrerpolicy: 'origin',
      sandbox: 'allow-scripts allow-same-origin',
    });
    const feedback = el('p', { class: 'field-hint', role: 'status' });
    const send = () =>
      frame.contentWindow?.postMessage(
        {
          type: 'habitta:website-preview',
          content: content === state.working ? documentToSave() : content,
          lang: previewLang,
        },
        siteOrigin(),
      );
    let ready = false;
    const onMessage = (event) => {
      if (event.origin !== siteOrigin() || event.source !== frame.contentWindow) return;
      if (event.data?.type === 'habitta:website-preview-ready') {
        ready = true;
        feedback.textContent = '';
        send();
      }
    };
    window.addEventListener('message', onMessage);
    // The site answers within a moment; silence means it could not load or could not be framed.
    const timer = window.setTimeout(() => {
      if (!ready) feedback.textContent = t('web.preview.unavailable');
    }, 10000);

    const deviceTabs = A.tabs({
      label: t('web.preview.title'),
      active: device,
      items: [
        { id: 'desktop', label: t('web.preview.desktop') },
        { id: 'mobile', label: t('web.preview.mobile') },
      ],
      onChange: (id) => {
        device = id;
        stage.classList.toggle('cms-preview-stage--mobile', id === 'mobile');
        fit();
      },
    });
    deviceTabs.element.querySelectorAll('[role=tab]').forEach((tab) => {
      tab.id = `preview-${tab.id}`;
    });
    const langTabs = hasEnglish
      ? A.tabs({
          label: t('web.lang.label'),
          active: previewLang,
          items: [
            { id: 'es', label: t('web.lang.es') },
            { id: 'en', label: t('web.lang.en') },
          ],
          onChange: (id) => {
            previewLang = id;
            send();
          },
        })
      : null;
    langTabs?.element.querySelectorAll('[role=tab]').forEach((tab) => {
      tab.id = `preview-lang-${tab.id}`;
    });
    const stage = el('div', { class: 'cms-preview-stage' }, [frame]);
    // Desktop is rendered at a real 1280 px width and scaled down to the modal, so the founder sees
    // the desktop layout rather than the tablet one; mobile is shown at 390 px, unscaled.
    const DESKTOP_WIDTH = 1280;
    function fit() {
      const visibleHeight = Math.min(window.innerHeight * 0.68, 820);
      if (device === 'mobile' || !stage.clientWidth) {
        Object.assign(frame.style, { width: '', height: '', transform: '' });
        stage.style.height = '';
        return;
      }
      const scale = Math.min(1, (stage.clientWidth - 24) / DESKTOP_WIDTH);
      Object.assign(frame.style, {
        width: `${DESKTOP_WIDTH}px`,
        height: `${Math.round(visibleHeight / scale)}px`,
        transform: `scale(${scale})`,
        transformOrigin: 'top left',
      });
      stage.style.height = `${Math.round(visibleHeight) + 24}px`;
    }
    const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(fit) : null;
    resizeObserver?.observe(stage);
    A.modal({
      title,
      subtitle: t('web.preview.subtitle'),
      size: 'lg',
      body: [
        el('div', { class: 'cms-preview-controls' }, [deviceTabs.element, langTabs?.element]),
        feedback,
        stage,
      ],
      onClose: () => {
        window.removeEventListener('message', onMessage);
        window.clearTimeout(timer);
        resizeObserver?.disconnect();
      },
    });
  }

  // ----------------------------------------------------------------------------- publish
  async function openPublish() {
    if (state.dirty || !state.overview?.draft) {
      const saved = await saveDraft({ quiet: true });
      if (!saved) return;
    }
    const nowRadio = el('input', { type: 'radio', name: 'when', value: 'now', checked: true });
    const laterRadio = el('input', { type: 'radio', name: 'when', value: 'later' });
    const at = el('input', { type: 'datetime-local', name: 'at', disabled: true });
    const note = el('input', { name: 'note', maxlength: '300' });
    const confirm = el('input', { type: 'checkbox', name: 'confirm', required: true });
    const toggleAt = () => {
      at.disabled = !laterRadio.checked;
      at.required = laterRadio.checked;
      submit.textContent = laterRadio.checked
        ? t('web.publish.action.schedule')
        : t('web.publish.action');
    };
    nowRadio.addEventListener('change', toggleAt);
    laterRadio.addEventListener('change', toggleAt);
    const form = el('form', { class: 'admin-form', id: 'publish-form' }, [
      el('fieldset', { class: 'cms-fieldset full' }, [
        el('legend', { text: t('web.publish.when') }),
        el('label', { class: 'check' }, [nowRadio, t('web.publish.now')]),
        el('label', { class: 'check' }, [laterRadio, t('web.publish.schedule')]),
      ]),
      A.field({ label: t('web.publish.at'), control: at }),
      A.field({ label: t('web.publish.note'), control: note }),
      el('label', { class: 'check full' }, [
        confirm,
        t('web.publish.confirm', { en: state.englishEnabled ? t('web.publish.confirm.en') : '' }),
      ]),
    ]);
    const submit = el('button', {
      class: 'primary-button',
      type: 'submit',
      form: 'publish-form',
      text: t('web.publish.action'),
    });
    const { close } = A.modal({
      title: t('web.publish.title'),
      subtitle: t('web.publish.subtitle'),
      body: [
        state.overview?.scheduled?.length
          ? el('p', {
              class: 'notice notice--warning',
              style: 'margin-bottom:1rem',
              text: t('web.publish.pending', {
                list: state.overview.scheduled
                  .map((row) => `v${row.version_number} · ${A.formatDate(row.published_at, true)}`)
                  .join(', '),
              }),
            })
          : null,
        el('div', { class: 'inline-actions', style: 'margin-bottom:1rem' }, [
          el('button', {
            class: 'secondary-button button-sm',
            type: 'button',
            text: t('web.action.preview'),
            onclick: () => openPreview(state.working, 'es'),
          }),
        ]),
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
      let publishAt = null;
      if (laterRadio.checked) {
        const when = new Date(at.value);
        if (!at.value || Number.isNaN(when.getTime()) || when.getTime() <= Date.now()) {
          A.toast(t('web.publish.past'), 'error');
          return;
        }
        publishAt = when.toISOString();
      }
      submit.disabled = true;
      try {
        const result = await A.rpc('platform_publish_website_draft_v1', {
          p_expected_updated_at: state.expectedUpdatedAt,
          p_publish_at: publishAt,
          p_note: note.value || null,
        });
        A.toast(
          result.status === 'scheduled'
            ? t('web.publish.scheduled', {
                version: `v${result.version_number}`,
                date: A.formatDate(result.published_at, true),
              })
            : t('web.publish.ok', { version: `v${result.version_number}` }),
        );
        close();
        state.dirty = false;
        await refreshOverview();
      } catch (error) {
        A.toast(error.code === '40001' ? t('web.conflict') : error.message, 'error');
        submit.disabled = false;
      }
    });
  }

  // -------------------------------------------------------------------------- publishing
  const statusTone = {
    live: 'success',
    scheduled: 'info',
    superseded: 'neutral',
    cancelled: 'warning',
    discarded: 'neutral',
    draft: 'warning',
  };
  const statusBadge = (status) =>
    A.badge(t(`web.status.${status}`, status), statusTone[status] || 'neutral');

  async function viewVersion(row) {
    try {
      const version = await A.rpc('platform_get_website_version_v1', { p_version_id: row.id });
      openPreview(version.content, 'es', `${t('web.preview.title')} · v${version.version_number}`);
    } catch (error) {
      A.toast(error.message, 'error');
    }
  }

  async function restoreVersion(row) {
    if (state.dirty) {
      const proceed = await A.confirmAction({
        title: t('web.restore.title', { version: `v${row.version_number}` }),
        message: t('web.leave'),
        confirmLabel: t('web.restore'),
      });
      if (!proceed) return;
    }
    const confirmed = await A.confirmAction({
      title: t('web.restore.title', { version: `v${row.version_number}` }),
      message: t('web.restore.text'),
      confirmLabel: t('web.restore'),
    });
    if (!confirmed) return;
    try {
      await A.rpc('platform_restore_website_version_v1', {
        p_version_id: row.id,
        p_expected_updated_at: state.overview?.draft?.updated_at ?? null,
      });
      state.dirty = false;
      A.toast(t('web.restored', { version: `v${row.version_number}` }));
      state.tab = 'content';
      A.setParams({ tab: null });
      await refreshOverview();
    } catch (error) {
      A.toast(error.code === '40001' ? t('web.conflict') : error.message, 'error');
    }
  }

  async function cancelSchedule(row) {
    const confirmed = await A.confirmAction({
      title: t('web.cancel'),
      message: t('web.cancel.text', { version: `v${row.version_number}` }),
      confirmLabel: t('web.cancel'),
      tone: 'danger',
    });
    if (!confirmed) return;
    try {
      await A.rpc('platform_cancel_website_schedule_v1', { p_version_id: row.id });
      A.toast(t('web.cancelled'));
      await refreshOverview({ keepWorking: true });
    } catch (error) {
      A.toast(error.message, 'error');
    }
  }

  function renderPublishing() {
    const overview = state.overview || {};
    const columns = [
      {
        label: t('web.col.version'),
        render: (row) => el('span', { class: 'cell-title', text: `v${row.version_number}` }),
      },
      { label: t('web.col.status'), render: (row) => statusBadge(row.status) },
      {
        label: t('web.col.when'),
        render: (row) => A.formatDate(row.published_at || row.updated_at || row.created_at, true),
      },
      {
        label: t('web.col.by'),
        render: (row) =>
          row.published_by_email || row.updated_by_email || row.created_by_email || '—',
      },
      {
        label: t('web.col.note'),
        render: (row) =>
          [
            row.note,
            row.restored_from_version_number ? `↺ v${row.restored_from_version_number}` : null,
          ]
            .filter(Boolean)
            .join(' · ') || '—',
      },
      {
        label: t('web.col.actions'),
        render: (row) =>
          el('div', { class: 'inline-actions' }, [
            el('button', {
              class: 'secondary-button button-sm',
              type: 'button',
              text: t('web.view'),
              onclick: () => viewVersion(row),
            }),
            row.status !== 'discarded'
              ? el('button', {
                  class: 'ghost-button button-sm',
                  type: 'button',
                  text: t('web.restore'),
                  onclick: () => restoreVersion(row),
                })
              : null,
            row.status === 'scheduled'
              ? el('button', {
                  class: 'ghost-button button-sm',
                  type: 'button',
                  text: t('web.cancel'),
                  onclick: () => cancelSchedule(row),
                })
              : null,
          ]),
      },
    ];
    return [
      A.section({
        title: t('web.history.live'),
        body: overview.live
          ? A.table({ columns, rows: [overview.live], caption: t('web.history.live') })
          : A.state.empty({ title: t('web.kpi.live.none'), text: t('web.kpi.live.none.note') }),
      }),
      overview.scheduled?.length
        ? A.section({
            title: t('web.history.scheduled'),
            body: A.table({
              columns,
              rows: overview.scheduled,
              caption: t('web.history.scheduled'),
            }),
          })
        : null,
      A.section({
        title: t('web.history.title'),
        description: t('web.history.hint'),
        body: A.table({
          columns,
          rows: overview.history ?? [],
          caption: t('web.history.title'),
          empty: { title: t('web.none') },
        }),
      }),
    ];
  }

  // -------------------------------------------------------------------------- promotions
  const promoTone = {
    active: 'success',
    scheduled: 'info',
    expired: 'neutral',
    exhausted: 'warning',
    disabled: 'neutral',
  };

  const discountText = (promo) =>
    promo.kind === 'percentage'
      ? `${Number(promo.percentage_off)}% · ${t('promo.months', { count: promo.duration_months })}`
      : `${A.formatMoney(promo.fixed_amount, promo.currency || 'USD')} · ${t('promo.months', { count: promo.duration_months })}`;

  const eligibilityText = (promo) => {
    const names = promo.eligible_plan_codes
      ? promo.eligible_plan_codes
          .map((code) => state.plans.find((plan) => plan.code === code)?.name || code)
          .join(', ')
      : t('promo.all');
    const periods = promo.eligible_billing_periods
      ? promo.eligible_billing_periods.map((period) => t(`promo.period.${period}`)).join(', ')
      : t('promo.periods.all');
    return `${names} · ${periods}`;
  };

  function renderPromotions() {
    const columns = [
      {
        label: t('promo.col.code'),
        render: (row) => el('span', { class: 'cell-title', text: row.code }),
      },
      { label: t('promo.col.discount'), render: (row) => discountText(row) },
      {
        label: t('promo.col.window'),
        render: (row) =>
          `${t('promo.from', { date: A.formatDate(row.valid_from) })} · ${row.valid_until ? t('promo.until', { date: A.formatDate(row.valid_until) }) : t('promo.open')}`,
      },
      { label: t('promo.col.eligibility'), render: (row) => eligibilityText(row) },
      {
        label: t('promo.col.uses'),
        numeric: true,
        render: (row) =>
          `${row.redemption_count}${row.max_redemptions ? ` / ${row.max_redemptions}` : ''}`,
      },
      {
        label: t('promo.col.website'),
        render: (row) =>
          A.badge(
            row.website_visible ? t('promo.website.shown') : t('promo.website.hidden'),
            row.website_visible ? 'success' : 'neutral',
          ),
      },
      {
        label: t('promo.col.status'),
        render: (row) =>
          A.badge(t(`promo.status.${row.status}`, row.status), promoTone[row.status] || 'neutral'),
      },
      {
        label: t('web.col.actions'),
        render: (row) =>
          el('div', { class: 'inline-actions' }, [
            el('button', {
              class: 'secondary-button button-sm',
              type: 'button',
              text: t('promo.edit'),
              onclick: () => openPromotion(row),
            }),
            el('button', {
              class: 'ghost-button button-sm',
              type: 'button',
              text: row.active ? t('promo.deactivate') : t('promo.activate'),
              onclick: () => togglePromotion(row),
            }),
          ]),
      },
    ];
    return [
      A.section({
        title: t('promo.title'),
        description: t('promo.hint'),
        actions: [
          el('button', {
            class: 'primary-button',
            type: 'button',
            text: t('promo.new'),
            onclick: () => openPromotion(null),
          }),
        ],
        body: A.table({ columns, rows: state.promotions, caption: t('promo.title') }),
      }),
    ];
  }

  async function togglePromotion(row) {
    try {
      await A.rpc('platform_set_promotion_active_v1', {
        p_promotion_id: row.id,
        p_active: !row.active,
      });
      A.toast(t(row.active ? 'promo.deactivated' : 'promo.activated', { code: row.code }));
      await refreshPromotions();
    } catch (error) {
      A.toast(error.message, 'error');
    }
  }

  function openPromotion(row) {
    const locked = Boolean(row && Number(row.redemption_count) > 0);
    const input = (name, props = {}) => el('input', { name, ...props });
    const code = input('code', {
      required: true,
      maxlength: '32',
      pattern: '[A-Za-z0-9][A-Za-z0-9_\\-]{2,31}',
      value: row?.code ?? '',
      disabled: locked,
      autocapitalize: 'characters',
    });
    const kind = A.select(
      [
        ['percentage', t('promo.f.kind.percentage')],
        ['fixed', t('promo.f.kind.fixed')],
      ],
      row?.kind ?? 'percentage',
      { name: 'kind', disabled: locked },
    );
    const value = input('value', {
      type: 'number',
      min: '0.01',
      step: '0.01',
      required: true,
      value: row ? (row.percentage_off ?? row.fixed_amount) : '',
      disabled: locked,
    });
    const duration = input('duration', {
      type: 'number',
      min: '1',
      max: '24',
      step: '1',
      required: true,
      value: row?.duration_months ?? 1,
      disabled: locked,
    });
    const from = input('from', {
      type: 'date',
      required: true,
      value: row?.valid_from ?? new Date().toISOString().slice(0, 10),
    });
    const until = input('until', { type: 'date', value: row?.valid_until ?? '' });
    const max = input('max', {
      type: 'number',
      min: '1',
      step: '1',
      value: row?.max_redemptions ?? '',
    });
    const visible = input('visible', { type: 'checkbox', checked: Boolean(row?.website_visible) });
    const labelEs = input('label_es', { maxlength: '120', value: row?.website_label_es ?? '' });
    const labelEn = input('label_en', { maxlength: '120', value: row?.website_label_en ?? '' });
    const note = input('note', { maxlength: '300', value: row?.note ?? '' });
    const syncLabel = () => {
      labelEs.required = visible.checked;
    };
    visible.addEventListener('change', syncLabel);
    syncLabel();
    const planChecks = state.plans.map((plan) =>
      el('label', { class: 'check' }, [
        el('input', {
          type: 'checkbox',
          name: 'plan',
          value: plan.code,
          checked: Boolean(row?.eligible_plan_codes?.includes(plan.code)),
        }),
        plan.name,
      ]),
    );
    const periodChecks = ['monthly', 'annual'].map((period) =>
      el('label', { class: 'check' }, [
        el('input', {
          type: 'checkbox',
          name: 'period',
          value: period,
          checked: Boolean(row?.eligible_billing_periods?.includes(period)),
        }),
        t(`promo.period.${period}`),
      ]),
    );
    const form = el('form', { class: 'admin-form', id: 'promotion-form' }, [
      locked ? el('p', { class: 'notice notice--warning full', text: t('promo.locked') }) : null,
      A.field({ label: t('promo.f.code'), control: code, hint: t('promo.f.code.hint') }),
      A.field({ label: t('promo.f.kind'), control: kind }),
      A.field({ label: t('promo.f.value'), control: value }),
      A.field({ label: t('promo.f.duration'), control: duration }),
      A.field({ label: t('promo.f.from'), control: from }),
      A.field({ label: t('promo.f.until'), control: until }),
      A.field({ label: t('promo.f.max'), control: max }),
      el('fieldset', { class: 'cms-fieldset full' }, [
        el('legend', { text: t('promo.f.plans') }),
        el('div', { class: 'cms-check-grid' }, planChecks),
        el('p', { class: 'field-hint', text: t('promo.f.plans.hint') }),
      ]),
      el('fieldset', { class: 'cms-fieldset full' }, [
        el('legend', { text: t('promo.f.periods') }),
        el('div', { class: 'cms-check-grid' }, periodChecks),
      ]),
      el('label', { class: 'check full' }, [visible, t('promo.f.website')]),
      el('p', { class: 'field-hint full', text: t('promo.f.website.hint') }),
      A.field({ label: t('promo.f.label_es'), control: labelEs }),
      A.field({ label: t('promo.f.label_en'), control: labelEn }),
      A.field({ label: t('promo.f.note'), control: note, full: true }),
    ]);
    const submit = el('button', {
      class: 'primary-button',
      type: 'submit',
      form: 'promotion-form',
      text: t('action.save'),
    });
    const { close } = A.modal({
      title: row ? `${t('promo.edit')} · ${row.code}` : t('promo.new'),
      subtitle: t('promo.hint'),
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
      const data = new FormData(form);
      submit.disabled = true;
      try {
        const saved = await A.rpc('platform_save_promotion_v1', {
          p_promotion: {
            id: row?.id ?? null,
            code: (row && locked ? row.code : code.value).trim().toUpperCase(),
            kind: locked ? row.kind : kind.value,
            value: Number(locked ? (row.percentage_off ?? row.fixed_amount) : value.value),
            currency: row?.kind === 'fixed' && row.currency ? row.currency : 'USD',
            duration_months: Number(locked ? row.duration_months : duration.value),
            valid_from: from.value,
            valid_until: until.value || null,
            max_redemptions: max.value ? Number(max.value) : null,
            eligible_plan_codes: data.getAll('plan'),
            eligible_billing_periods: data.getAll('period'),
            website_visible: visible.checked,
            website_label_es: labelEs.value,
            website_label_en: labelEn.value,
            note: note.value,
          },
        });
        A.toast(t('promo.saved', { code: saved.code }));
        close();
        await refreshPromotions();
      } catch (error) {
        A.toast(error.message, 'error');
        submit.disabled = false;
      }
    });
  }

  // --------------------------------------------------------------------------- prospects
  function renderProspects(rows) {
    const columns = [
      { label: t('prospects.col.date'), render: (row) => A.formatDate(row.created_at, true) },
      {
        label: t('prospects.col.contact'),
        render: (row) =>
          el('div', {}, [
            el('span', { class: 'cell-title', text: row.contact_name || '—' }),
            el('span', { class: 'cell-sub', text: row.contact_email || '' }),
          ]),
      },
      { label: t('prospects.col.company'), render: (row) => row.company_name || '—' },
      {
        label: t('prospects.col.units'),
        numeric: true,
        render: (row) => (row.unit_count_estimate ? A.formatNumber(row.unit_count_estimate) : '—'),
      },
      {
        label: t('prospects.col.campaign'),
        render: (row) => (row.campaign ? A.badge(row.campaign, 'info') : '—'),
      },
      { label: t('web.col.status'), render: (row) => row.status },
    ];
    return [
      A.section({
        title: t('prospects.title'),
        description: t('prospects.hint'),
        actions: [
          el('a', {
            class: 'secondary-button',
            href: '/support.html?view=demo',
            text: t('prospects.open'),
          }),
        ],
        body: A.table({
          columns,
          rows,
          caption: t('prospects.title'),
          empty: { title: t('prospects.empty') },
        }),
      }),
    ];
  }

  // ------------------------------------------------------------------------------ layout
  function renderKpis() {
    const overview = state.overview || {};
    const nextScheduled = overview.scheduled?.[0];
    A.fill(
      kpis,
      el('div', { class: 'kpi-grid' }, [
        A.kpi({
          label: t('web.kpi.live'),
          value: overview.live ? `v${overview.live.version_number}` : t('web.kpi.live.none'),
          note: overview.live
            ? t('web.kpi.live.note', { date: A.formatDate(overview.live.published_at, true) })
            : t('web.kpi.live.none.note'),
        }),
        A.kpi({
          label: t('web.kpi.draft'),
          value: overview.draft ? `v${overview.draft.version_number}` : t('web.kpi.draft.none'),
          note: overview.draft
            ? t('web.kpi.draft.note', { date: A.formatDate(overview.draft.updated_at, true) })
            : '',
          tone: overview.draft ? 'attention' : undefined,
        }),
        A.kpi({
          label: t('web.kpi.scheduled'),
          value: String(overview.scheduled?.length ?? 0),
          note: nextScheduled
            ? t('web.kpi.scheduled.note', { date: A.formatDate(nextScheduled.published_at, true) })
            : t('web.kpi.scheduled.none'),
        }),
        A.kpi({
          label: t('web.kpi.catalog'),
          value: state.catalog
            ? t('web.kpi.catalog.value', { count: state.catalog.plans.length })
            : '—',
          note: t('web.kpi.catalog.note', { days: state.catalog?.trial_days ?? '—' }),
          href: '/plans.html',
        }),
      ]),
    );
  }

  function renderTabs() {
    const bar = A.tabs({
      label: t('web.title'),
      active: state.tab,
      items: [
        { id: 'content', label: t('web.tab.content') },
        {
          id: 'promotions',
          label: t('web.tab.promotions'),
          count: state.promotions.filter((p) => p.status === 'active').length,
        },
        {
          id: 'publishing',
          label: t('web.tab.publishing'),
          count: state.overview?.scheduled?.length || undefined,
        },
        { id: 'prospects', label: t('web.tab.prospects') },
      ],
      onChange: (id) => {
        state.tab = id;
        A.setParams({ tab: id === 'content' ? null : id });
        renderPanel();
      },
    });
    A.fill(tabArea, bar.element);
  }

  function renderPanel() {
    panel.setAttribute('aria-labelledby', `tab-${state.tab}`);
    if (state.tab === 'prospects') {
      A.load(
        panel,
        () => A.rpc('platform_list_website_prospects_v1', { p_limit: 100 }),
        renderProspects,
      );
      return;
    }
    const views = {
      content: renderContent,
      promotions: renderPromotions,
      publishing: renderPublishing,
    };
    A.fill(panel, ...views[state.tab]());
  }

  function adoptWorking() {
    const overview = state.overview;
    const source = overview.draft?.content || overview.live?.content || null;
    state.origin = overview.draft ? 'draft' : overview.live ? 'live' : 'default';
    state.working = source ? clone(source) : clone(DEFAULT_CONTENT);
    state.working.locales ??= {};
    state.working.locales.es ??= clone(DEFAULT_CONTENT.locales.es);
    state.englishEnabled = Boolean(source ? source.locales?.en : false);
    if (!state.englishEnabled && state.lang === 'en') state.lang = 'es';
    state.expectedUpdatedAt = overview.draft?.updated_at ?? null;
    state.dirty = false;
  }

  async function refreshOverview({ keepWorking = false } = {}) {
    state.overview = await A.rpc('platform_get_website_overview_v1');
    if (!keepWorking) adoptWorking();
    else state.expectedUpdatedAt = state.overview.draft?.updated_at ?? state.expectedUpdatedAt;
    renderKpis();
    renderTabs();
    renderPanel();
  }

  async function refreshPromotions() {
    const [promotions, catalog] = await Promise.all([
      A.rpc('platform_list_promotions_v1'),
      A.rpc('get_public_commercial_catalog_v1'),
    ]);
    state.promotions = promotions;
    state.catalog = catalog;
    renderKpis();
    renderTabs();
    renderPanel();
  }

  async function start() {
    await A.load(
      panel,
      () =>
        Promise.all([
          A.rpc('platform_get_website_overview_v1'),
          A.rpc('get_public_commercial_catalog_v1'),
          A.rpc('platform_list_promotions_v1'),
          A.rpc('platform_list_plans'),
        ]),
      ([overview, catalog, promotions, plans]) => {
        state.overview = overview;
        state.catalog = catalog;
        state.promotions = promotions;
        state.plans = plans;
        adoptWorking();
        renderKpis();
        renderTabs();
        renderPanel();
        return null;
      },
    );
  }

  A.mountShell({ titleKey: 'web.title', subtitleKey: 'web.subtitle' });
  document.querySelector('#page-content').append(kpis, A.section({ body: [tabArea, panel] }));
  start();
})();
