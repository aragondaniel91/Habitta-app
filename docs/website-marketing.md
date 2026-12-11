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
- Un único cálculo monetario: `habitta_internal.commercial_offer_period_amount` aplica el descuento
  (porcentual con redondeo decimal a centavos, o fijo sin bajar de cero). Lo usan el checkout, y por
  tanto el consentimiento, y el catálogo público, que publica el precio promocional de cada plan y
  periodo elegible. El sitio muestra ese importe y nunca lo calcula.
- Si la promoción cambia entre lo mostrado y la confirmación, el consentimiento con la huella
  anterior se rechaza y la app vuelve a mostrar el importe actualizado antes de pedir otra vez la
  aceptación (mecanismo HAB-435, sin cambios).
- El contenido sin `locales.es` como objeto (ausente, nulo o de otro tipo) se rechaza al guardar,
  publicar, programar y restaurar. El inglés sigue siendo opcional.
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

1. Migraciones `20261212120000_wm_website_marketing.sql` (crea el bucket `website-assets`) y
   `20261212130000_wm_monetary_cms_integrity.sql` (cálculo monetario único e integridad del CMS).
2. Worker (`/public/v1/website` y campaña en `/public/v1/demo-requests`).
3. Super Admin (`website.html`) y sitio (`site.js`, `site-i18n.js`, CSP).
4. Web app (código promocional desde el enlace del sitio y duración de prueba en vivo).

El sitio es compatible hacia atrás: sin el endpoint nuevo usa `/public/v1/plans` y su texto estático.

## Correctivo tras la revisión de Codex (`mem_MfMjyFYFtCoT`, sobre `5606c0ab`)

1. **Consistencia monetaria.** Con USD 4.52 y 12.5 % el sitio anunciaba 3.95 (redondeo en coma
   flotante) y el checkout registraba 3.96 (redondeo decimal). Ahora ambos salen de la misma función
   SQL. La fórmula del checkout no cambia, así que ningún importe, huella de términos ni contrato
   existente se altera. Reproducido sobre `5606c0ab` con
   `apps/web/src/wm-site-promotional-price.dom.test.ts` (muestra 3.95) y corregido en este candidato.
2. **Integridad del CMS.** El validador comparaba `jsonb_typeof(...) <> 'object'`, que es NULL cuando
   falta `locales` o `locales.es`, y omitía la comprobación. Ahora usa `is distinct from`.

La migración correctiva es nueva; `20261212120000` no se modifica. Pruebas:
`supabase/tests/wm_monetary_cms_integrity.sql` (redondeo, descuentos decimales y fijos, importe cero,
igualdad exacta sitio/checkout, cambio de condiciones antes del consentimiento y estructuras de
contenido incompletas o de tipo incorrecto en los cuatro caminos de escritura).

## Estado de aceptación

- Aceptación visual: comunicada por el fundador tras revisar la vista previa aislada de `df027d6f`.
- CI sobre `5606c0ab`: cuatro workflows y seis jobs en verde (reportado por el fundador).
- Este correctivo requiere CI nuevo y la revalidación focalizada de Codex.

## Limitaciones operativas

- La vista previa aislada (`scripts/preview`) solo acepta imágenes subidas con `PREVIEW_HOST=localhost`
  (túnel SSH): la base rechaza direcciones `http://` que no sean locales.
- La contratación de la vista previa usa el proveedor de cobro simulado; Stripe está apagado.
- El ajuste manual de ofertas desde Super Admin (`platform_apply_commercial_offer`, HAB-424) conserva
  su propia fórmula, idéntica a la compartida; no forma parte del sitio ni del checkout.

Los documentos legales definitivos y Stripe real siguen desactivados; este trabajo no los toca.
