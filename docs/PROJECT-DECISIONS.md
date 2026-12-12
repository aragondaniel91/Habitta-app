# Habitta — Decisiones aprobadas

**Última actualización:** 30 de octubre de 2026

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

## Infraestructura inicial

- Cloudflare para frontend, API, R2, Queues, seguridad y despliegue.
- Supabase Free para PostgreSQL y autenticación.
- ZeptoMail para correo transaccional.
- GitHub para código, migraciones, documentación y CI.

La infraestructura comenzará gratuita. Los planes se ampliarán cuando Habitta tenga clientes o uso real, sin cambiar arquitectura ni reescribir la aplicación.

## Aislamiento entre desarrollo y producción

Desarrollo y producción no deben compartir proyecto ni credenciales de Supabase. El guardarraíl de #615, implementado en `scripts/release/assert-development-isolation.mjs`, rechaza una entrega de desarrollo si `SUPABASE_PROJECT_REF`, `SUPABASE_URL`, `VITE_SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` o `SUPABASE_ACCESS_TOKEN` pueden pertenecer o acceder a producción; exige que las comprobaciones estáticas y en vivo prueben el aislamiento. `scripts/release/validate-development-release.mjs` también prohíbe que `env.dev.vars.SUPABASE_URL` quede fijada en `apps/api/wrangler.jsonc`: esa URL se entrega en tiempo de ejecución y debe pasar el guardarraíl.

El valor local predeterminado de la API es `SUPABASE_URL=http://127.0.0.1:54321` en `apps/api/wrangler.jsonc`; `supabase/config.toml` configura el servicio API local en el puerto `54321`. El flujo `.github/workflows/financial-e2e.yml` inicia Supabase local y usa esa misma URL. Esto confirma el uso local para la configuración base y las pruebas financieras, pero no documenta que exista actualmente un proyecto Supabase remoto de desarrollo.

La configuración **declarada en el repositorio** (`apps/api/wrangler.jsonc`) es la siguiente. Describe lo que el código pide desplegar; el estado realmente desplegado en Cloudflare, Supabase y ZeptoMail no se verifica en este documento y requiere una auditoría de solo lectura en esos servicios.

1. `env.dev.vars.NOTIFICATIONS_EMAIL_MODE` es `disabled` y `env.dev.vars.NOTIFICATIONS_EMAIL_PROVIDER` es `zeptomail`; `env.dev.triggers.crons` es una lista vacía.
2. `env.prod.vars.NOTIFICATIONS_EMAIL_MODE` es `live` y `env.prod.vars.NOTIFICATIONS_EMAIL_PROVIDER` es `zeptomail`; `env.prod.triggers.crons` declara `*/5 * * * *`.

Por tanto, la antigua afirmación de que producción debía permanecer con correo desactivado y sin cron no coincide con la configuración vigente. Existe una diferencia adicional que debe conservarse visible: `.github/workflows/development-release-apply.yml` entrega al Worker de desarrollo `NOTIFICATIONS_EMAIL_MODE=sandbox`; no debe confundirse esa sustitución de despliegue con el valor `disabled` declarado en `apps/api/wrangler.jsonc`.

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

## Stack

- Aplicación web: React + Vite + TypeScript
- API: Hono sobre Cloudflare Workers
- Website comercial: sitio estático servido con HTML/CSS/JS plano, sin framework ni paso de compilación de Astro, sin `package.json` propio y desplegado directamente en Cloudflare Pages. (Verificado contra el contenido de `apps/site` en `main`, commit `2d659747`.)
- Base de datos: PostgreSQL en Supabase
- Autenticación: Supabase Auth
- Documentos privados: Cloudflare R2
- Procesos asíncronos: Cloudflare Queues
- Correo: ZeptoMail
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
