# Habitta — Decisiones aprobadas

**Última actualización:** 10 de diciembre de 2026 (Commercial Readiness)

## Producto

Habitta será una plataforma SaaS multi-condominio para administradoras, condominios, propietarios e inquilinos. La primera entrega será una aplicación web responsiva para PC, tablet y teléfono. Las aplicaciones Android y iPhone se construirán en una segunda etapa usando la misma API y base de datos.

## Principios

- No construir un prototipo desechable.
- Mantener desde el inicio arquitectura multi-condominio.
- Reducir el error humano mediante validaciones y cálculos automáticos.
- Mantener trazabilidad financiera y auditoría.
- Cada condominio configura sus propias cuentas nacionales e internacionales.
- Habitta no custodiará fondos en la primera etapa.
- Las notificaciones por correo e in-app forman parte del primer release.
- La IA asistirá, pero no aprobará pagos ni modificará saldos por sí sola.

## Infraestructura

Decisión original (julio de 2026): Cloudflare para frontend, API, R2, Queues, seguridad y despliegue; Supabase para PostgreSQL y autenticación; GitHub para código, migraciones, documentación y CI. La infraestructura comienza gratuita y se amplía con clientes reales, sin cambiar de arquitectura.

Estado comprobado en el código el 10 de diciembre de 2026 (`apps/api/wrangler.jsonc`, workflows):

- **Correo:** producción envía con **ZeptoMail** (`NOTIFICATIONS_EMAIL_PROVIDER=zeptomail`, `NOTIFICATIONS_EMAIL_MODE=live`). El código conserva soporte de Resend, pero no es el proveedor configurado.
- **Cron:** el Worker de producción declara `*/5 * * * *`; el de desarrollo no declara cron.
- **Cobro de suscripciones:** producción declara `BILLING_PROVIDER=stripe`; desarrollo y local usan `mock`.
- **Planes contratados** (Supabase, Cloudflare, ZeptoMail, Stripe): no verificables desde el repositorio; pendientes de confirmar por el fundador.

## Separación de entornos

La base compartida entre desarrollo y producción fue una decisión temporal de costo y **está cerrada** (`docs/runbooks/supabase-environment-separation.md`, estado verificado el 29 de octubre de 2026):

- Producción es el proyecto `kgsfaahixbcwcmykmhat`.
- Ningún workflow de desarrollo puede alcanzar credenciales ni base de producción (`assert-development-isolation.mjs`, PR #615).
- El desarrollo diario y el CI usan Supabase local.
- Por eso las restricciones anteriores (correo de producción apagado y `prod` sin cron) ya no aplican: producción tiene correo en `live` y cron cada 5 minutos.

No verificado y pendiente: si ya existe un proyecto Supabase de desarrollo en la nube, y si el Worker antiguo `habitta-api-dev`, que el 29 de octubre conservaba la clave de servicio de producción, fue eliminado y la clave rotada.

> Nota para quien edite `apps/api/wrangler.jsonc`: pese a la extensión `.jsonc`, el archivo **no admite comentarios**. Los dos validadores que lo leen (`validate-notifications-config.mjs` y `validate-development-release.mjs`) solo eliminan comas finales antes de `JSON.parse`, así que un comentario `//` rompe CI.

## Aprobación de pagos registrados por administradores

Decisión del fundador del 30 de noviembre de 2026 (HAB-629). Amplía la regla del 31 de octubre de 2026 registrada en el issue #629.

1. Un administrador sin revisor de pagos puede aprobar su propio registro.
2. Un administrador con revisor de pagos requiere la aprobación del revisor.
3. Varios administradores sin revisor de pagos requieren la aprobación de otro administrador autorizado, designado por el administrador principal.
4. Varios administradores con revisor de pagos requieren la aprobación del revisor.
5. Los revisores de otros condominios no intervienen.

Precisiones confirmadas por el fundador para la regla 3:

- El administrador principal es el propietario de la organización. Tiene autoridad para designar administradores autorizados en los condominios de su organización.
- Para contar los administradores de un condominio solo cuentan quienes ejercen ese rol en él (`condominium_admin`). El propietario de la organización cuenta únicamente si también es administrador de ese condominio, nunca automáticamente por ser propietario (precisión del fundador, 30 de noviembre de 2026).
- Pueden aprobar los administradores que el principal designó, nunca el autor del pago.
- Un administrador no designado no puede aprobar el pago de otro administrador.
- La regla aplica solo a pagos registrados por un administrador; los pagos de residentes siguen como antes.

Correcciones del fundador tras la auditoría de Codex del PR #638 (30 de noviembre de 2026), que sustituyen a las precisiones anteriores donde difieren:

- El propietario de la organización puede gestionar las designaciones aunque no tenga rol en el condominio, pero no adquiere permisos automáticos de aprobación. Aprueba solo si es administrador de ese condominio y está designado, igual que cualquier otro administrador.
- La condición del autor (si era administrador) se fija al registrar el pago y se conserva aunque después cambie de rol.
  - Pagos ya pendientes de aprobación al introducir esta regla: la condición se inicializa con la evidencia registrada: el historial auditado de cambios de rol, suspensiones y retiros del equipo y las fechas de incorporación (primera incorporación al equipo, creación de la membresía e invitaciones aceptadas, que no dejan evento de equipo); si no hay nada registrado después del registro del pago, se usa el rol vigente al migrar (alternativa documentada). Los pagos finalizados, los recibos y el ledger no se modifican. Si faltara la condición, la regla falla en cerrado y nunca usa el rol actual.
- Reglas 2 y 4: si existe un revisor de pagos elegible (distinto del autor), el pago registrado por un administrador debe aprobarlo un revisor distinto del autor, no otro administrador. Para los pagos de residentes y de otros roles se mantiene que, con un revisor, solo queda bloqueado el autor.

## Roles, permisos y delegaciones (Release C3)

Decisiones del fundador del 8 de diciembre de 2026 (Epic #515, puntos 15, 16, 19 a 23; #597):

- **D1:** cerrar un vínculo revoca su acceso de inmediato y registra la fecha y la hora. Se conservan los permisos que correspondan a otros vínculos vigentes.
- **D2:** el voto está asociado a la unidad, respetando la ponderación y la elegibilidad. Se preservan los votos emitidos, los traspasos no duplican votos y se mantienen el quórum y el historial.
- **D3:** la participación es como máximo del 100%. Los porcentajes desconocidos o incompletos se permiten con advertencia, sin bloquear.
- **D4:** roles fijos y un catálogo cerrado de capacidades adicionales por persona, periodo y alcance, validado en el servidor. Se prohíbe el escalamiento de privilegios y se preserva la aprobación financiera independiente.
- **D5:** una Junta por condominio y representantes por edificio cuando corresponda, sin acceso financiero implícito. Los modelos autónomo, híbrido y centralizado quedan diferidos.
- **D6:** la casa individual no tiene Junta ni torres. El propietario la administra, se designa un responsable principal cuando hay copropiedad y se pueden delegar capacidades limitadas a responsables del hogar.

Detalle de implementación y reversión: `docs/release/RELEASE-C3-MIGRATIONS-AND-ROLLBACK.md`.

## Commercial Readiness (9 de diciembre de 2026)

Decisiones del fundador:

- **Balance del Epic #515:** 24 completados, 3 parciales (P6, P22 y P25), 1 pendiente (P8) y 2 diferidos (P18 y P28). P21 se considera completado. P8 sigue pendiente hasta reproducirlo en la aceptación funcional. Las limitaciones aceptadas de P22 quedan en el backlog. Publicado no equivale a terminado.
- **CR-D01 Entidad legal:** la empresa no está constituida. No se identifica a Aratech como entidad registrada ni se inventan datos empresariales o fiscales. Los documentos legales son borradores no vinculantes, pendientes de formalización y revisión legal. La formalización no bloquea el desarrollo técnico.
- **CR-D02 Epic #515:** se mantiene el balance oficial y los pendientes aceptados.
- **CR-D03 Evidencia de aceptación legal:** solo identificador del usuario, documento y versión, huella de integridad, fecha y hora UTC, contexto y, cuando se justifique, información mínima del navegador. Sin fingerprinting.
- **CR-D04 Conservación de evidencia:** puede conservarse evidencia mínima tras borrar una cuenta cuando exista justificación legal, por un período configurable pendiente de revisión legal; nunca indefinidamente.
- **CR-D05 Cobro de suscripciones:** cobro manual (transferencia u otros métodos autorizados) y automático (Stripe u otros). Stripe no es obligatorio para comercializar Habitta.
- **CR-D06 Super Admin:** completar y mejorar la administración central del negocio.
- **CR-D07 Documentación:** actualizar con hechos verificados; no documentar como confirmado lo no comprobado.
- **CR-D08 Proveedores de pago por condominio:** configurables por condominio, sobre el Payment Connector Hub. El país del condominio no determina el país de registro de su cuenta financiera.

Stripe (STR-01 a STR-06):

- **STR-01:** una cuenta Stripe por condominio, nunca compartida; sustituir una conexión conserva el historial; se admiten cuentas extranjeras legítimamente habilitadas por Stripe, sin suponer que una cuenta bancaria extranjera garantiza elegibilidad.
- **STR-02:** se mantiene la aprobación humana. Un cobro confirmado por Stripe entra al ciclo de revisión existente; se distinguen iniciado, en proceso, confirmado por Stripe, pendiente de aprobación, aprobado, liquidado, reembolso, disputa y reverso.
- **STR-03:** comisión de procesamiento configurable por condominio y proveedor (la paga el residente, el condominio o se comparte). Preferencia: la paga el residente cuando esté permitido; si no está permitido o no está confirmado, esa modalidad queda deshabilitada. El recargo no genera saldo a favor ni aumenta la cuota; sin tarifas fijas en el código.
- **STR-04:** Habitta cobra solo la suscripción. La comisión propia por pago existe desactivada y su activación requiere autorización expresa.
- **STR-05:** Habitta Billing (suscripciones), Habitta Connect (condominios) y las cuentas conectadas se mantienen separadas: fondos, webhooks, credenciales y conciliaciones.
- **STR-06:** preferir Accounts v2 cuando sea compatible; v1 cuando sea necesario; versiones de API fijadas y diferencias encapsuladas en el adaptador.

Implementación: `docs/release/COMMERCIAL-READINESS.md`.

## Stack

- Aplicación web: React + Vite + TypeScript
- API: Hono sobre Cloudflare Workers
- Website comercial: HTML, CSS y JavaScript estáticos en `apps/site` (la decisión inicial preveía Astro; no se adoptó)
- Base de datos: PostgreSQL en Supabase
- Autenticación: Supabase Auth
- Documentos privados: Cloudflare R2
- Procesos asíncronos: Cloudflare Queues
- Correo: ZeptoMail en producción (el código conserva soporte de Resend)
- Aplicación móvil futura: React Native + Expo

## Módulos prioritarios

1. Empresas administradoras y condominios
2. Torres, unidades, propietarios e inquilinos
3. Roles y permisos granulares
4. Importación desde Excel
5. Cuotas y cuentas por cobrar
6. Pagos multimoneda y comprobantes
7. Aprobación, rechazo, ajustes y recibos
8. Gastos y cuentas por pagar
9. Bancos, caja y conciliación
10. Reportes y transparencia
11. Notificaciones in-app y correo
12. Solicitudes y anuncios
13. Encuestas, votaciones y propuestas de presupuesto
14. Auditoría

## Branding

- Nombre: Habitta
- Dirección visual: estilo de Vecora
- Paleta y concepto de logo: inspirados en la alternativa CondoGest aprobada
