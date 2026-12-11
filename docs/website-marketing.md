# Website y marketing (mihabitta.com administrado desde Super Admin)

Rama `feat/website-marketing`, basada en el candidato validado `bf3189516c919571f623e2b54817aa521ecdb836`
(PR #653). Sin merge, deploy ni cambios en producción.

## Qué se reutilizó y qué es nuevo

| Necesidad | Fuente única | Estado |
| --- | --- | --- |
| Planes, precios mensual/anual, límites, visibilidad, funcionalidades | `public.plans` + Super Admin → Planes y precios | Existente, sin cambios |
| Duración de la prueba | `platform_business_settings.trial_days` (Planes y precios) | Existente; ahora el sitio y la app la muestran en vivo |
| Promociones y cupones | `commercial_offers` (HAB-424) canjeadas en el checkout del cliente (HAB-435) como `subscription_adjustments` | Extendido: planes y periodos elegibles, edición, activar/desactivar, visibilidad en el sitio |
| Prospectos | `support_requests` (solicitudes de demo del sitio) | Extendido: campaña de origen; se atienden en Soporte → Demostraciones |
| Contenido comercial | `website_content_versions` | Nuevo CMS versionado |

## Reglas que hace cumplir Postgres

- Solo un administrador de plataforma lee o escribe borradores, promociones y prospectos.
- El público (anon) solo puede leer la versión publicada vigente y el catálogo público.
- Un único borrador de trabajo con control de concurrencia (`updated_at` esperado).
- Publicación manual: ahora o programada (hasta un año). Una versión programada se vuelve pública
  sola al llegar su hora; se puede cancelar antes.
- Las versiones publicadas son inmutables y nunca se borran. Restaurar copia una versión al borrador.
- Enlaces solo `https://`, rutas relativas, anclas, `mailto:` o `tel:`; imágenes solo del sitio o del
  bucket `website-assets` (PNG/JPG/WebP, 2 MB, escritura solo de administradores de plataforma).
- Cada guardado, publicación, programación, cancelación, restauración y cambio de promoción queda en
  `platform_admin_audit_events` con su autor.
- Una promoción ya canjeada fija su código, descuento y duración. Crear, editar o desactivar una
  promoción nunca cambia contratos ni precios existentes (`subscription_terms` y los ajustes ya
  registrados no se tocan).

## Decisiones (agente, pendientes de validación del fundador)

1. **Moneda**: la contratación, el checkout y la facturación funcionan solo en USD. El sitio muestra
   USD y no ofrece monedas que no se puedan contratar. Habilitar otras monedas requiere cambiar la
   contratación, no solo el sitio.
2. **Planes de autoservicio**: siguen siendo Esencial y Comunidad, igual que la contratación. El
   catálogo lo informa y el sitio nunca amplía ese conjunto.
3. **Inglés**: el español es el idioma por defecto y el que indexan los buscadores. El inglés se
   activa publicando contenido en inglés y el visitante lo elige (pie de página o menú móvil); no se
   infiere del navegador. La cabecera de escritorio aprobada no cambia.
4. **Vista previa**: el borrador nunca viaja por una URL pública. Super Admin enmarca el sitio con
   `?preview=1` y le entrega el borrador por `postMessage`; el sitio solo acepta mensajes de los
   orígenes de Super Admin.
5. **Imágenes**: un archivo subido es público en el bucket desde que se sube (nombre aleatorio), pero
   no aparece en el sitio hasta que una versión que lo usa se publica.
6. **Caché**: `/public/v1/website` se revalida en cada visita para que una publicación, una versión
   programada, un cambio de precio o una promoción desactivada se vean de inmediato.
7. **SEO**: título y descripción se aplican en el navegador; el HTML estático conserva el texto
   original como respaldo indexable.

## Orden de despliegue (cuando el fundador lo autorice)

Desarrollo y producción comparten el mismo proyecto Supabase (PROJECT-DECISIONS): aplicar la
migración en cualquier entorno la aplica en producción, incluido el bucket público
`website-assets`. Es aditiva (sin borrados ni cambios de datos existentes), pero requiere la misma
autorización que un despliegue a producción.

1. Migración `20261212120000_wm_website_marketing.sql` (crea el bucket `website-assets`).
2. Worker (`/public/v1/website` y campaña en `/public/v1/demo-requests`).
3. Super Admin (`website.html`) y sitio (`site.js`, `site-i18n.js`, CSP).
4. Web app (código promocional desde el enlace del sitio y duración de prueba en vivo).

El sitio es compatible hacia atrás: sin el endpoint nuevo usa `/public/v1/plans` y su texto estático.

Los documentos legales definitivos y Stripe real siguen desactivados; este trabajo no los toca.
