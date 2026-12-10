# Commercial Readiness — implementación integral

**Rama:** `feat/commercial-readiness`, sobre `424f8973` (árbol idéntico al de producción `6867bfb5`).
**Estado:** candidato para validación independiente de Codex. **No integrar, no publicar.**
**Autorización usada:** implementación en local y QA, migraciones solo en bases aisladas, Stripe solo en modo prueba (instrucción del fundador del 9 de diciembre de 2026). Nada de esto toca producción.

Decisiones aplicadas: CR-D01 a CR-D08 y STR-01 a STR-06, registradas en `docs/PROJECT-DECISIONS.md`.

## 1. Qué se reutilizó sin reconstruir

| Componente existente | Cómo se usa ahora |
| --- | --- |
| Payment Connector Hub (catálogo, conexiones, asignaciones, eventos) | Se amplía con el ciclo de vida de Stripe Connect; las filas de la fase 1 siguen limitadas a `pending`/`disabled` |
| País del conector independiente del condominio | El país lo informa Stripe al sincronizar la cuenta (`account_country_code`) |
| Ciclo de pagos: `create_payment_draft`, `submit_payment`, `approve_payment`, `reverse_payment` | Sin cambios. Un cobro confirmado por Stripe pasa el borrador a «enviado» llamando a `submit_payment` con el residente como actor |
| Idempotencia de pagos y un solo crédito por asignación en el ledger | Sin cambios; el recargo nunca entra en `payments` ni en el ledger |
| Catálogo de planes (`plans`, `plan_capabilities`) y `/public/v1/plans` | Ahora se administra desde Super Admin; el sitio ya lo leía |
| Suscripciones, pruebas, ofertas y acciones comerciales (HAB-424) | Intactas; el cobro automático sigue siendo `auto_bill_enabled` con consentimiento |
| Adaptador Stripe de suscripciones y su webhook | Intactos; Connect tiene adaptador, secreto y webhook propios (STR-05) |
| Consola admin: Resumen, Clientes, Altas, Suscripciones, Comercial | Intactas; reciben el menú unificado y el panel de acciones requeridas |
| Verificación de firmas Stripe | Reutilizada (`verifyStripeSignature`, ahora exportada) |

## 2. Qué se implementó

### Base de datos (9 migraciones)

Las siete de Commercial Readiness más dos correctivos de Stripe Connect:

- Seis del bloque inicial, `20261210120000` a `20261210120500` (tabla siguiente).
- `20261211120000_cr_super_admin_v2` (sección 9).
- `20261211120100_cr_connect_reconciliation_recovery`, correctivo del NO-GO de Codex sobre `09116695` (sección 10).
- `20261211120200_cr_connect_balance_contract`, correctivo del NO-GO de Codex sobre `326d7f50` (sección 11).

| Migración | Contenido |
| --- | --- |
| `cr_platform_admin_audit` | Auditoría append-only de acciones del Super Admin |
| `cr_legal_documents` | Documentos legales versionados con huella sha256; estados borrador, programado, vigente, sustituido y retirado; aceptación que **la base rechaza** para borradores y mientras el modo no sea `enforced` (sale en `off`); evidencia mínima; retención configurable tras borrar la cuenta |
| `cr_saas_commercial_admin` | Gestión de planes; configuración del negocio sin datos legales inventados; cuentas de cobro de Habitta; facturas y cobros manuales de suscripciones con anulación y reverso, nunca edición; resumen de ingresos con dinero registrado |
| `cr_support_communications_health` | Soporte con conversación y notas internas; solicitudes de demo del sitio; anuncios a administradores con plantillas, destinatarios y lecturas; salud con señales reales; usuarios con organización y roles |
| `cr_payment_provider_enum_values` | Método de pago `card_processor` |
| `cr_payment_provider_connect` | Stripe Connect con Direct Charges: una conexión activa por condominio y una cuenta nunca compartida; sustitución con historial; elegibilidad; política de comisión por condominio, conexión y moneda; cálculo del recargo por moneda; cobros con principal, recargo, bruto, comisión real, neto y diferencia; eventos idempotentes; alertas; bloqueo de aprobación ante reembolso, disputa o cobro no confirmado |

También: el barrido final del reset HAB-418 cuenta solo filas que siguen apuntando a un condominio (las solicitudes de soporte o facturas sin condominio no son datos de inquilinos).

### Worker (`apps/api`)

- `stripe-connect-adapter.ts`: Direct Charges con `Stripe-Account`, `Idempotency-Key` y versión de API fijada (`2025-03-31.basil`, configurable). Rechaza claves live fuera de producción y claves test en producción. Creación de cuentas con propiedades `controller`, a la espera de validar Accounts v2 (STR-06).
- `payment-provider-routes.ts`: alta de la cuenta del condominio, sincronización, desactivación, política de comisión, activación del método, vista previa y checkout del residente, conciliación y alertas. Mensajes de error en español claro.
- `connect-webhook-routes.ts` (`/connect/webhooks/stripe`): firma con secreto propio; ignora eventos del otro modo; aplica eventos de forma idempotente; registra comisión y neto reales; sigue las liquidaciones. No confirma la recepción de un cobro hasta registrar su comisión real, y un reintento de Stripe reanuda esa conciliación (sección 10). Valida los datos de la transacción de saldo de Stripe antes de convertirlos (sección 11).
- `legal-routes.ts`: textos vigentes públicos y aceptación. Hay dos interruptores: `LEGAL_ACCEPTANCE_MODE` en el Worker (ausente = `off`) y el ajuste en la base.
- `public-commercial-routes.ts`: formulario de demo con límite por IP y trampa anti-bots.
- `platform-user-routes.ts`: recuperación de contraseña, suspensión y reactivación, auditadas antes de actuar.
- Tarea programada: purga de evidencia legal vencida.
- CORS ampliado solo por ruta.

### Super Admin (`apps/platform-admin`)

- `admin-core.js`: sesión, RPC, Worker, i18n español e inglés y menú lateral único, también en las páginas existentes.
- Páginas nuevas: Facturación, Planes y precios, Usuarios, Soporte, Comunicaciones, Salud y Configuración (negocio, cuentas de cobro, documentos legales y su modo, proveedores, historial).
- Resumen: panel de acciones requeridas con datos reales.

### Web App (`apps/web`)

- Las 4 pantallas de alta enlazan Términos y Privacidad. La aceptación se recuerda y se registra al primer inicio de sesión, solo si el modo está activo. Si hay una versión nueva que la requiere, se pide otra vez.
- Avisos de Habitta para administradores. Los residentes nunca los reciben.
- Soporte de Habitta en Configuración → Condominio.
- Configuración → Plan y cobros → **Pagos con tarjeta**: conectar la cuenta, ver su estado, país y monedas, decidir quién paga la comisión (con ejemplo en vivo), activar la tarjeta por moneda, alertas y conciliación.
- Asistente de pago del residente: con el método de tarjeta, «Pagar con tarjeta» muestra cuotas, comisión, total, moneda y método antes de ir a Stripe.

### Sitio (`apps/site`)

- `/terminos` y `/privacidad` muestran solo la versión vigente publicada. Sin publicación dicen «en preparación».
- Preguntas frecuentes, formulario de demo, contacto y soporte, enlaces legales en el pie.
- `robots.txt` y `sitemap.xml`.
- Planes y precios: ya salían del catálogo y ahora se administran desde Super Admin.

## 3. Evidencias de pruebas (locales, 10 de diciembre de 2026)

| Suite | Resultado | Notas |
| --- | --- | --- |
| pgTAP, PostgreSQL 17 embebido con las 221 migraciones | 148/148 archivos | 4 nuevos: `cr_legal_documents` (30), `cr_payment_provider_connect` (52), `cr_super_admin` (42) y el registro `hab_sec_009` actualizado (19) |
| API (vitest) | 591/592 | El fallo es `notifications-infrastructure` (smoke de notificaciones), que **también falla sin estos cambios** por el sandbox local |
| Web (vitest) | 1187/1187 | Incluye `cr-super-admin-console.dom.test.ts`, que carga la consola en jsdom |
| Sitio (vitest) | 14/14 | |
| Typecheck API y Web | Sin errores | |
| ESLint API y Web | Sin errores | |
| Prettier (archivos cambiados) | Sin diferencias | |

El harness local no es Supabase real: roles y esquema `auth` mínimos. La validación autoritativa es el CI del PR (pgTAP sobre Supabase local, Financial E2E, Playwright y el ensayo del reset HAB-418).

**Corrección de CI (pgTAP, ensayos de rollback C2/C3).** El primer CI del PR, sobre el candidato `b378821c`, falló solo en el job pgTAP.
- **Causa real:** al reaplicar después del rollback, `supabase migration up --local` se niega a aplicar migraciones más antiguas que la última registrada. Las de C2/C3 (20261208…/20261209…) quedaban por detrás de las de Commercial Readiness (20261210…), que siguen aplicadas. Por eso C3 y C2 no se reaplicaban.
- **Errores en cascada:** `unit_available_credit` inexistente, `credit_application_id` inexistente y «C3 is not applied».
- **Corrección:** los dos ensayos reaplican con `--include-all`, que aplica solo las versiones revertidas. Además, ahora exigen que el catálogo de migraciones y el esquema queden exactamente como estaban antes del rollback.
- **Sin cambios en:** migraciones, scripts de rollback, pruebas de rechazo ni pruebas de concurrencia.
- **Evidencia local:** el mismo ensayo con catálogo de migraciones (`rehearse.mjs`) reproduce el rechazo (5 versiones fuera de orden en C3, 8 en C2). Reaplicando en orden, el esquema completo vuelve a ser idéntico: 5230 entradas, entre definiciones de funciones, columnas, restricciones, índices, triggers, políticas, vistas, permisos, enums y catálogo.

**No verificado contra servicios externos:** no hay cuenta ni claves de prueba de Stripe Connect en este entorno. El adaptador y el webhook están probados con `fetch` simulado y firmas generadas en la prueba. Validar con Stripe en modo prueba es un pendiente externo (sección 7).

## 4. Vista previa en QA

No existe un entorno QA desplegable hoy. Los workflows de desarrollo fallan cerrados hasta que exista un proyecto Supabase de desarrollo (`supabase-environment-separation.md`), y no se autorizó desplegar. Lo que sí queda listo:

- **CI del PR:** aplica las migraciones en una base efímera y corre todas las suites.
- **Local, para Codex o el fundador:** `supabase start`, `supabase db reset` y `wrangler dev`, con `.dev.vars`:
  - `STRIPE_CONNECT_SECRET_KEY=sk_test_…`
  - `STRIPE_CONNECT_WEBHOOK_SECRET=whsec_…` (de `stripe listen --forward-connect-to localhost:8787/connect/webhooks/stripe`)
  - `LEGAL_ACCEPTANCE_MODE=enforced`, solo para probar la aceptación.

## 5. Recorridos de aceptación (CR-E)

Usa direcciones de correo propias. En QA o local, la tarjeta de prueba de Stripe es `4242 4242 4242 4242`. Marca cada paso y anota lo que falle con una captura. El recorrido por rol de la Web App de la sección 4 del documento de Commercial Readiness sigue vigente; aquí se añade lo nuevo.

**admin.mihabitta.com (Super Admin)**

1. El menú lateral es igual en todas las páginas y el botón de idioma cambia todo el menú.
2. Resumen: el panel «Acciones requeridas» aparece bajo las métricas.
3. Planes y precios: cambia el precio de un plan de prueba y comprueba que el sitio lo muestra. Luego déjalo como estaba.
4. Configuración → Cuentas de cobro: crea una cuenta de transferencia.
5. Facturación: emite una factura a un cliente de prueba y registra un cobro parcial y luego el resto. La factura pasa a «Pagada» y el indicador «Cobrado este mes» suma lo cobrado.
6. Facturación: reversa un cobro y comprueba que el saldo vuelve a estar pendiente.
7. Soporte: abre la solicitud de demo enviada desde el sitio, respóndela y añade una nota interna.
8. Comunicaciones: publica un aviso de mantenimiento para todos los clientes.
9. Usuarios: busca una cuenta y envía una recuperación de contraseña.
10. Salud: comprueba que muestra el commit del Worker y lo que no puede observar.
11. Configuración → Documentos legales: crea un borrador. **No lo publiques en producción.**

**app.mihabitta.com (Web App)**

1. En las 4 pantallas de alta la casilla enlaza a Términos y Privacidad.
2. Como administrador ves el aviso de Habitta y lo marcas como «Entendido». Como residente no lo ves.
3. Configuración → Condominio → Soporte de Habitta: envía una solicitud y luego lee la respuesta de Habitta.
4. Configuración → Plan y cobros → Pagos con tarjeta (solo QA o local):
   1. Conecta la cuenta de prueba y completa el alta en Stripe.
   2. Al volver, la cuenta aparece como «Lista para cobrar».
   3. Define que la comisión la paga el residente, con 2,9 % + 0,30: el ejemplo muestra USD 51,80 para una cuota de USD 50.
   4. Activa la tarjeta en USD.
5. Como residente, paga una cuota con tarjeta. El diálogo muestra cuotas, comisión, total, moneda y método. Tras pagar en Stripe, el pago aparece «Pendiente de aprobación», no aprobado.
6. Como revisor, aprueba ese pago. El recibo y el estado de cuenta reflejan USD 50 (sin recargo) y la conciliación muestra la comisión y el neto reales.
7. Con un reembolso de prueba en Stripe sobre otro pago pendiente, la aprobación queda bloqueada y aparece una alerta.

**mihabitta.com (sitio)**

1. Preguntas, Contacto y el formulario de demo funcionan en el teléfono y en el ordenador.
2. Enviar la demo devuelve una referencia `SR-…`.
3. `/terminos` y `/privacidad` dicen «en preparación» mientras no haya publicación.
4. `/robots.txt` y `/sitemap.xml` responden.

## 6. Operaciones de producción (CR-A, CR-F)

Solo verificación; no se cambió ninguna configuración.

- [ ] R2: los 3 buckets privados (procedimiento en el documento de Commercial Readiness, sección 3).
- [ ] Credenciales: confirmar que `habitta-api-dev` no conserva acceso ni la clave de servicio de producción. Si la conserva, preparar su eliminación y la rotación de la clave, con tu autorización. La consola admin solo lo usa desde `admin-preview` y la CSP lo permite por eso.
- [ ] GitHub: protección de `main`, revisores del environment `production`, restricciones de despliegue, secret scanning y push protection.
- [ ] Supabase: separación de entornos, configuración de Auth y de correo.
- [ ] `www.mihabitta.com`: no tiene DNS. La corrección es un registro DNS proxied y una regla de redirección 301 a `https://mihabitta.com`. Es un cambio de producción y requiere autorización.
- [ ] Limpieza HAB-418: después de la aceptación, antes del primer cliente, con respaldo verificado y alcance confirmado. **No se ejecutó.**

Para publicar este candidato hará falta, con autorización expresa:

- Merge.
- Release, que aplica las 9 migraciones (las siete de Commercial Readiness y los correctivos `20261211120100` y `20261211120200`).
- Secretos `STRIPE_CONNECT_*` solo cuando se active F5.
- Dejar `LEGAL_ACCEPTANCE_MODE` ausente o en `off` en producción hasta tener textos aprobados.

## 7. Pendientes externos y legales

| Pendiente | Bloquea | Quién |
| --- | --- | --- |
| Constitución de la empresa y revisión legal de Términos y Privacidad | Publicar textos y activar la aceptación | Fundador y asesor |
| Período de retención de la evidencia legal (CR-D04) | Fijar `evidence_retention_days` | Asesor legal |
| Cuenta de plataforma Stripe y Connect en modo prueba | Validar F2 a F4 contra Stripe | Fundador |
| Validar Accounts v2 frente a v1 (STR-06) | Migrar `createAccount` a v2 | Agente con claves de prueba |
| Confirmar con Stripe la elegibilidad por país, la legalidad del recargo y la plataforma según el país de constitución | F5 y la modalidad «paga el residente» | Fundador |
| F5, activación real de Stripe | Cobros reales | Fundador |

## 8. Backlog consolidado

| Prioridad | Elemento |
| --- | --- |
| Urgente | Verificaciones de la sección 6; aceptación integral de las tres plataformas; limpieza HAB-418 antes del primer cliente |
| Importante | Validación de Codex y CI de este PR; Stripe Connect en modo prueba; revisión legal; `www`; envío por correo de los anuncios del Super Admin |
| Necesario | Duración de la prueba configurable (hoy fija en 30 días); catálogo de planes en varias monedas; aplicar la suspensión de suscripciones en la app; integrar las liquidaciones de Stripe como movimientos de Tesorería tras decidir cómo se contabiliza la comisión; i18n completa de las páginas antiguas de la consola; P6 (medición posterior), P22 (limitaciones aceptadas) y P25 (parcial) |
| Deseable | Notas internas en la ficha del cliente; tendencias en el dashboard ejecutivo; más proveedores en el Hub; P18/P28 (asistente IA) y P8 cuando se reproduzca |

## 9. Super Admin UX/UI V2

Mejora integral de admin.mihabitta.com sobre la misma arquitectura, APIs y reglas. No cambian precios, contratos, reglas financieras ni permisos.

**Errores de la vista previa:** «Failed to fetch» en Altas y «Worker/API no responde en 127.0.0.1:54321» en Salud.

- **Causa:** el kit de vista previa leía la salida de `supabase status -o env`, que define `API_URL` (la dirección de Supabase), y eso sobrescribía la URL del Worker. La consola y la Web App llamaban a la base de datos como si fuera el Worker. Era un defecto del entorno, no del producto.
- **Corrección:** el kit vive ahora en `scripts/preview/` y usa nombres propios (`PV_*`). Se detiene si la consola o la Web App no apuntan al Worker, o si el Worker rechaza el origen de la consola.

**Sistema de diseño**

- **Tokens:** `admin-pages.css` toma los valores de app.mihabitta.com. Una prueba de contrato comprueba que coinciden valor por valor.
- **Tipografía:** Inter y Poppins se sirven desde la propia consola, con licencia OFL, porque la CSP no admite fuentes externas.
- **Páginas antiguas:** se reajustan reasignando sus tokens, sin tocar sus scripts.
- **Componentes compartidos** en `admin-core.js`:
  - Cajón lateral (drawer).
  - Pestañas ARIA con navegación por flechas.
  - Tablas que pasan a tarjetas por debajo de 900 px, sin desplazamiento lateral.
  - Indicadores (KPI).
  - Estados de carga, vacío con instrucción, y error con reintento.
  - Confirmación que nombra la acción.

**Idiomas**

- **Páginas nuevas:** español e inglés completos.
- **Páginas antiguas** (Resumen, Clientes, Altas, Suscripciones, Acciones comerciales): una capa de traducción corrige la mezcla de inglés y español y traduce al inglés. Su texto fuente, que fijan las pruebas de contrato, no cambia.

**Módulos**

- **Panel ejecutivo:** MRR confirmado, clientes, suscripciones, cobrado, pendiente, vencido, soporte y altas. Incluye acciones requeridas con enlace a cada registro, cobros por mes y pruebas por vencer, todo desde `platform_dashboard_summary`.
- **Facturación:**
  - Indicadores y filtros en la URL.
  - Ficha de cada documento con pagos, reversos y anulación.
  - Emisión en un cajón.
  - Cobros del mes generados desde las suscripciones (`platform_generate_subscription_invoices`), con vista previa antes de emitir. No duplica documentos y nunca cobra pruebas, cuentas demo o internas, cobro automático del proveedor ni montos en cero.
  - Aviso explícito de que no son facturas fiscales.
- **Planes y precios:** comparación por categoría, edición en un cajón y duración de la prueba configurable (`platform_set_trial_days`, entre 7 y 90 días, 30 por defecto). Solo afecta a las pruebas nuevas.
- **Customer 360:** pestañas Resumen, Organización y condominios, Suscripción, Facturación, Usuarios, Soporte e Historial (`platform_get_customer_workspace`).
  - Los residentes se cuentan, nunca se listan.
  - Las operaciones comerciales enlazan a Acciones comerciales con el cliente preseleccionado, sin duplicarlas.
- **Usuarios:** directorio con filtros por tipo, estado y organización, y ficha individual con accesos y acciones auditadas. Por defecto muestra los equipos de los clientes.
- **Soporte:**
  - En app.mihabitta.com hay un botón «Soporte» en la barra superior para los equipos de los clientes.
  - En la consola, solicitudes de clientes y demostraciones del sitio van en pestañas separadas.
  - Cada solicitud tiene conversación, notas internas, clasificación, prioridad, asignación y resolución.
- **Comunicaciones:** pestañas Publicados, Borradores, Plantillas e Historial, con destinatarios, vigencia, vista previa y lecturas. Solo existe el canal de aviso dentro de la app; el correo no se ofrece.
- **Salud:** centro de operaciones con la fuente de cada dato.
  - Worker con latencia medida, Supabase Auth, base de datos, R2, colas, correo, cron (observado indirectamente), Stripe Billing, Stripe Connect, respaldos e incidencias.
  - Lo que la consola no puede ver figura como «No observable aquí».
  - El nuevo `GET /v1/platform/integrations` solo devuelve indicadores (configurado o no, modo de la clave), nunca secretos.
- **Configuración:** Empresa, Comercial, Facturación, Cuentas de cobro, Integraciones, Documentos legales, Preferencias, y Seguridad e historial.

**Migración:** `20261211120000_cr_super_admin_v2.sql`.

- Las dos funciones que inician pruebas se recrean idénticas salvo la duración.
- Los ensayos de rollback de C2 y C3 no tocan estos objetos.

**Vista previa:** `bash scripts/preview/preview.sh up` (ver `scripts/preview/LEEME.md`). Incluye datos sintéticos representativos de suscripciones, documentos y pagos, soporte, demostraciones y comunicaciones.

## 10. Correctivo del NO-GO de Codex: recuperación de la conciliación de Stripe Connect

**Dictamen:** NO-GO técnico sobre `09116695` (`mem_9aVzmUxDrVzo`), bloqueante único STR-02/05 F4.

**Causa.**
- El webhook registraba la confirmación del cobro (`payment.succeeded`) y después, como evento propio `<id>:balance`, la comisión real, el neto y la transacción de saldo de Stripe.
- Si ese segundo paso fallaba, respondía 500 y Stripe reenviaba el evento.
- En el reenvío, `service_apply_provider_event` devolvía `duplicate` en cuanto el evento existía, y el Worker solo concilia con `processed`: respondía 200 y la conciliación quedaba pendiente para siempre.
- Dos defectos del mismo flujo:
  - Si Stripe aún no devolvía la transacción de saldo, el Worker respondía 200 sin registrarla.
  - Un `charge.balance` con datos incompletos quedaba registrado como procesado y bloqueaba su propio reintento.

**Corrección** (migración `20261211120100_cr_connect_reconciliation_recovery` y `connect-webhook-routes.ts`):
- **Base de datos:**
  - Un reenvío de una confirmación procesada cuyo cargo confirmado aún no tiene transacción de saldo devuelve `reconciliation_pending`, no `duplicate`. Solo si llega del mismo ambiente y la misma cuenta conectada.
  - No se vuelve a aplicar nada de la confirmación: ni pago, ni envío a revisión, ni evento, ni aplicaciones, ni asientos.
  - Las entregas del mismo evento se serializan con un bloqueo transaccional (`pg_advisory_xact_lock`), así que los reintentos concurrentes ven lo que registró el primero.
  - `charge.balance` sin transacción, comisión o neto falla sin quedar registrado, y nunca sobrescribe la transacción de saldo ya registrada (`out_of_order`).
  - El reenvío de un `charge.balance` rechazado sigue devolviendo `rejected`, nunca `duplicate`, que el Worker toma como registrado.
  - Misma firma y permisos (solo `service_role`).
- **Worker:**
  - Concilia con `processed` y con `reconciliation_pending`.
  - Responde 500, para que Stripe reintente, si falta el `payment_intent`, si Stripe falla o aún no tiene la transacción de saldo, o si la base no registró el saldo.
  - Un reenvío que completa la conciliación responde `reconciliation_recovered`.
- **Sin cambios en:**
  - La validación de firmas, el modo y el ambiente.
  - La aprobación humana y las reglas financieras.
  - La política de comisiones parametrizables.

**Pruebas nuevas.** Cada una falla con el código auditado y pasa con la corrección:

| Prueba | Qué cubre | En `09116695` | Con el correctivo |
| --- | --- | --- | --- |
| `supabase/tests/cr_connect_reconciliation_recovery.sql` (pgTAP) | Confirmación y fallo de la comisión; reenvío pendiente; fallo persistente; datos incompletos; aislamiento por cuenta y ambiente; recuperación con comisión, neto, referencia y diferencia; reenvíos tras completar; sin duplicaciones; aprobación humana intacta | 14 de 37 fallan | 37/37 |
| `supabase/tests/cr_connect_reconciliation_concurrency.sh` (dos sesiones reales; nuevo paso del workflow de Supabase) | La misma confirmación y el mismo saldo entregados a la vez | La segunda entrega falla con clave duplicada | 6/6 casos |
| `apps/api/src/connect-webhook-reconciliation.test.ts` (Stripe y base simulados) | Los seis escenarios del dictamen en el Worker | 4 de 5 fallan | 5/5 |

**Prueba existente ajustada.** En `cr_payment_provider_connect.sql` se ajustó una aserción y se añadió otra (52 → 53):
- La aserción que esperaba `duplicate` justo después de la confirmación, sin comisión registrada, codificaba el defecto. Ahora espera `reconciliation_pending`.
- La nueva exige `duplicate` una vez registrada la comisión.

**Vista previa.** `preview.sh down`, `destroy` y `stop-worker` devuelven un código distinto de cero si queda un puerto ocupado, un proceso de la vista previa sin detener, o si Supabase no se detuvo o deja contenedores en marcha. Siguen sin detener procesos ajenos. `destroy` solo borra los marcadores de datos si Supabase se detuvo.

## 11. Correctivo del NO-GO de Codex: contrato de datos de la transacción de saldo

**Dictamen:** NO-GO técnico sobre `326d7f50` (`mem_nbK9DxreHzvx`). Codex confirmó la recuperación, la concurrencia, la idempotencia, el aislamiento y los movimientos del correctivo anterior; esos mecanismos no se tocan.

**Causa.**
- `retrieveChargeBalance` convertía la comisión y el neto de Stripe sin validarlos antes: `null` pasaba a `"0.00"` y un campo ausente a `"NaN"`.
- `service_apply_provider_event` solo rechazaba nulos de SQL, así que guardaba `'NaN'`, `'Infinity'` o importes incoherentes como conciliación definitiva.
- Un reenvío posterior con datos correctos recibía `duplicate` y ya no corregía nada.
- Comprobado de extremo a extremo con PostgreSQL real sobre `326d7f50`:
  - Una comisión `null` de Stripe quedó guardada como `0.00` y el webhook respondió 200.
  - El reenvío con la comisión real (2.10) recibió `duplicate`.

**Contrato de datos** (el de Stripe para la transacción de saldo de un cobro, sin restricciones propias):
- Identificador `txn_…`.
- Tipo `charge` o `payment`.
- Importes en unidades mínimas enteras y seguras, con un bruto positivo igual al del cargo.
- Comisión cero o positiva; la comisión cero es legítima.
- `net = amount - fee`. El neto puede ser negativo si la comisión supera el bruto.
- Moneda igual a la del cobro: la conciliación compara en esa moneda, así que una liquidación en otra moneda no se puede conciliar aquí.
- Nada desconocido se sustituye por cero.

**Corrección.**
- **Adaptador (`stripe-connect-adapter.ts`):**
  - `parseChargeBalance` valida los valores originales de Stripe antes de cualquier conversión. Devuelve `null` mientras Stripe no tenga la transacción y lanza `StripeConnectDataError` si los datos existen pero no cumplen el contrato.
  - `fromMinorUnits` solo acepta enteros seguros (nunca `"0.00"` ni `"NaN"` inventados) y calcula con los dígitos, sin división en coma flotante.
- **Worker:** envía también el bruto y la moneda. Ante datos incompletos o inválidos responde 500 y no registra nada, así que la conciliación sigue pendiente y Stripe reintenta.
- **Base de datos** (migración `20261211120200_cr_connect_balance_contract`): el RPC aplica el mismo contrato por su cuenta.
  - Solo admite cadenas decimales simples: ni `NaN`, ni `Infinity`, ni exponentes, ni vacíos, booleanos o `null` de JSON.
  - Los importes deben caber en `numeric(18, 2)` y no ser más finos que la moneda.
  - Comprueba la moneda y el bruto del cargo, la comisión cero o positiva y la coherencia del neto.
  - Si algo no cumple, lanza un error sin registrar el evento.
  - La migración es necesaria: la prueba nueva demuestra que el RPC anterior guardaba `'NaN'` como conciliación definitiva.
- **Sin cambios en:** firmas, recuperación, bloqueo por evento, aislamiento, aprobación humana, reglas financieras y política de comisiones. La conciliación ya registrada sigue protegida frente a sobrescrituras (`out_of_order`).

**Pruebas.**

| Prueba | Qué cubre | En `326d7f50` | Con el correctivo |
| --- | --- | --- | --- |
| `apps/api/src/connect-balance-contract.test.ts`: adaptador real con respuestas HTTP de Stripe simuladas | Nulos, ausentes, tipos, `NaN` e infinitos (incluido `1e400` en el JSON), fuera de rango, identificadores, monedas, precisión, comisión cero, neto negativo coherente; webhook con respuesta incompleta y rechazo, reenvío completo, conciliación una sola vez | La regresión del webhook falla en 8 de 10 casos (los 2 que pasan son de control) | 49/49 |
| `supabase/tests/cr_connect_balance_contract.sql` (pgTAP) | Defensa del RPC con 20 entradas inválidas; nada persistido; conciliación pendiente; comisión cero legítima; una sola conciliación; sin sobrescritura; sin duplicación de pagos ni movimientos; aprobación humana | El primer dato inválido (`NaN`) se guarda como definitivo (30 de 40 fallan) | 40/40 |

**Pruebas existentes ajustadas.** Los datos simulados de Stripe y las llamadas `charge.balance` de `cr_payment_provider_connect`, `cr_connect_reconciliation_recovery`, `cr_connect_reconciliation_concurrency.sh` y `connect-webhook-reconciliation.test.ts` usan ahora el formato completo que envían Stripe y el Worker: bruto, moneda, tipo, e importes en cadena decimal. Se mantienen los mismos valores y las mismas aserciones.

**Evidencia adicional (local, no versionada).** Ruta real del Worker y adaptador real, con Stripe simulado por HTTP, contra el RPC real en PostgreSQL con las 224 migraciones:
- Comisión `null`: 500, nada persistido, el pago en revisión y nada en el ledger.
- Reenvío completo: 200 `reconciliation_recovered`, con 2.10 / 49.70 / `txn_bal_1` registrados una sola vez.
- Nuevo reenvío: 200 `duplicate`, sin cambios.

**Vista previa.** Si falla `docker ps` o `ss`, `down`, `destroy` y `stop-worker` lo tratan como «no verificable» y terminan con error, nunca como «sin contenedores» o «puerto libre». Siguen sin detener procesos ajenos.

