# Release F — Habitta Pilot Readiness

Base: `main` 6a5f9e57 (Release E). Rama: `feat/pilot-readiness-release-f`.

Objetivo: que el primer condominio real (piloto gratuito en Venezuela) pueda incorporarse y operar
sin operaciones manuales en Supabase. Se reutiliza lo existente (Epic #515, Releases A–E,
Commercial Readiness y Respaldo/Recuperación de Release D). No se reabren releases anteriores.

Sin merge, despliegue, migraciones remotas, cobros, Stripe, nuevos proveedores ni cambios en
producción. La limpieza HAB-418 no se ejecutó. El cliente real no se incorporó.

## 1. Matriz de cierre

| Punto | Estado | Qué cambió o por qué queda pendiente |
| --- | --- | --- |
| F1 Alta de cliente (#483) | **Cerrado en el candidato** | Piloto gratuito desde Super Admin como condición comercial persistente; NO-GO de Codex corregido; ver §2 y §2.1 |
| F2 Recibos (#639) | **Cerrado en el candidato** | Recibo profesional, carta o A4, PDF limpio; ver §3 |
| F3 Equipo y accesos (#640) | **Cerrado en el candidato** | Orden, aprobadores visibles, confirmaciones; ver §4 |
| F4 P6 rendimiento | Pendiente justificado | La medición posterior necesita la API desplegada; ver §5.1 |
| F4 P25 Tesorería | Parcial aceptado | Lo necesario para el piloto existe; libro auxiliar y cierre integral no; ver §5.2 |
| F4 P22 personas, junta y roles | Parcial aceptado | Las membresías de equipo no vencen solas; ver §5.3 |
| F4 P8 / #521 | No reproducido | Hipótesis y datos que faltan; sin cambios de permisos; ver §5.4 |
| F5 Legal, soporte y ciclo de vida | Revisado; sin brechas técnicas para el piloto | Decisiones y documentos del fundador en §6 y §10 |
| F6 Respaldo y recuperación | Verificado en parte | Respaldo diario de base de datos sí; archivos y copia independiente no; ver §7 |
| P18 / P28 (IA) | Aplazado por decisión | No se inició |

## 2. F1 — Alta de cliente con piloto gratuito (#483)

**Brechas reales encontradas** (todas sobre el código de `main`):

1. No existía la condición «piloto gratuito»: solo prueba de 30 días o activación con cobro.
2. Un cliente invitado que se registraba por la Web App iniciaba igualmente la prueba de 30 días.
3. El generador de facturas recurrentes (`platform_generate_subscription_invoices`) ignoraba los
   meses regalados y los cupones: habría facturado durante un piloto gratuito.
4. La cola de Altas nunca marcaba ni limpiaba «Activación pendiente» en el uso real.

**Qué se implementó** (migración `20261218120000_rf_pilot_onboarding.sql`, aditiva):

- `customer_invitations.commercial_condition` (`standard` | `free_pilot`) y `pilot_months` (1–12,
  solo facturación mensual).
- `create_customer_invitation_v3`: v2 más la condición comercial. El Worker la usa; v2 se conserva.
- `platform_start_free_pilot(condominio, meses, plan, nota)`: solo administradores de plataforma.
  Deja la suscripción activa y confirmada con **cobro automático desactivado**, registra los meses
  como regalo (`subscription_adjustments`, sin solaparse con otra oferta) y la condición de piloto
  (`subscription_pilots`, ver §2.1), evento y auditoría `subscriptions.free_pilot_started`. No crea
  pagos ni facturas.
- El generador de facturas omite los pilotos (`skipped_free_pilot`), los meses regalados
  (`skipped_gifted`) y aplica cupones.
- La cola de Altas indica «Iniciar piloto» hasta que el piloto está activo; después, la ficha 360;
  al vencer, «Decisión comercial pendiente».
- Super Admin → Altas: selector de condición y meses, insignia «Piloto gratuito · N meses»,
  diálogo «Iniciar piloto» con los efectos y la nota, reenvío que conserva el piloto.
- Web App: la invitación y el asistente muestran «Piloto gratuito de N meses» en lugar de la
  prueba, y el registro no arranca la prueba de 30 días.

**Pruebas:** ver §2.1 y §8.

### 2.1 Corrección del NO-GO técnico de Codex (candidato 465128c9, dictamen mem_PupMVZBod3gg)

**Hallazgos.**

1. Tras activar el piloto, la suscripción quedaba activa y confirmada. La corrida colectiva emitía
   la factura manual del plan al terminar el regalo sin ninguna conversión, y la prueba RF esperaba
   `would_issue`.
2. No se limitaban los meses futuros, y un término anterior podía facturarse en un mes parcialmente
   regalado.
3. La emisión individual (`platform_issue_saas_invoice`) no consultaba el regalo.
4. En un rollback solo de la Web App, la app base convertía una invitación de piloto
   (esencial o comunidad) en una intención de prueba de 30 días.

**Ciclo comercial del piloto (servidor y PostgreSQL, no solo la interfaz).**

- `public.subscription_pilots` guarda una fila por condominio, ligada a su invitación, con estado
  `active` → `converted` | `closed`. Tiene fin exclusivo (`ends_on`), meses iniciales y extendidos,
  y quién y cuándo decidió. Una restricción obliga a la forma de cada decisión: la conversión exige
  fecha efectiva `billable_from ≥ ends_on`, aceptación comercial, referencia y nota; el cierre exige
  fecha y motivo. El cliente no puede leerla: solo `service_role` y las RPC de plataforma.
- **Bloqueo de facturación en PostgreSQL.** `habitta_internal.free_pilot_blocks_billing` y tres
  disparadores lo aplican a toda escritura:
  - `saas_invoices`: rechaza cualquier factura individual, colectiva o directa del condominio
    mientras el piloto está activo o cerrado, o, si se convirtió, para períodos que empiezan antes
    de la fecha efectiva. Una factura de organización sin condominio se rechaza con la misma
    regla (`free_pilot_blocks_billing`) si cualquier piloto de la organización bloquea ese período
    (activo, cerrado o convertido antes de su fecha efectiva), sin escribir nada; los demás
    condominios elegibles de una organización mixta se facturan uno a uno.
  - `saas_billing_attempts`: rechaza los intentos de cobro automático de esos períodos.
  - `subscriptions`: impide activar el cobro automático y pasar a `trialing` un condominio de
    piloto.
  - El generador colectivo devuelve `skipped_free_pilot` antes de cualquier otra regla. Así quedan
    cubiertos el período en curso, los futuros, los parcialmente regalados y los posteriores al fin
    sin decisión.
- **Vencimiento.** Nada ocurre solo: no se factura, no se suspende, no se cancela y no se borra.
  La cola de Altas muestra «Decisión comercial pendiente» (`pilot_decision_pending`,
  `decide_free_pilot`).
- **Decisiones de Super Admin** (auditadas, con evento en la suscripción; cada una recibe la fecha
  de fin que vio el operador y se rechaza si el piloto cambió entre tanto):
  - `platform_extend_free_pilot`: suma meses regalados desde la fecha más tardía entre el fin y hoy.
  - `platform_convert_free_pilot`: decisión individual con fecha efectiva (no anterior a hoy ni
    dentro de los meses gratuitos), fecha y hora de la aceptación comercial (no futura), referencia
    y nota. Solo se facturan los períodos que empiezan en la fecha efectiva o después, sin
    facturación retroactiva, y el cobro automático sigue apagado.
  - `platform_close_free_pilot`: con fecha (no pasada) y motivo. Programa el fin de la suscripción
    por el proceso habitual de cancelación; hasta entonces mantiene el acceso y no borra datos.
    Nunca factura.
  - Tras una decisión no se puede tomar otra.
- **Consistencia de la activación.** PostgreSQL bloquea (`FOR UPDATE`) la invitación aceptada del
  condominio y valida:
  - que autorizó un piloto (`23514`);
  - que los meses coinciden (`22023`);
  - que el plan coincide (`22023`).

  Repetir la misma activación devuelve el piloto existente (`already_started`) sin escribir nada.
  Dos solicitudes simultáneas se serializan en ese bloqueo. La auditoría
  `subscriptions.free_pilot_started` se conserva y aparece una sola vez.
- **Suscripciones comerciales existentes.** Siguen igual: la regla solo actúa sobre condominios con
  una fila en `subscription_pilots`.

**Compatibilidad de rollback (solo Web App revertida, esquema nuevo).**

- La app anterior a Release F escribe la intención de prueba si
  `get_my_customer_onboarding_invitation` devuelve plan y período. Para un piloto, el período vuelve
  nulo: la app anterior toma el camino guiado (`create_admin_workspace_v2`) y completa el
  onboarding correctamente. La invitación queda ligada y la cola pide «Iniciar piloto».
- Protección en PostgreSQL: `create_self_service_trial_workspace_v1` es ahora un envoltorio con la
  misma firma.
  - Si quien llama tiene una invitación de piloto pendiente o aceptada, rechaza con `23514`
    (`free pilot: selected plan requires guided onboarding, not a trial`) antes de escribir nada.
  - La app anterior muestra entonces su mensaje existente: «Este plan requiere acompañamiento de
    Habitta…». La invitación sigue aceptada y sin consumir.
  - La función original pasó a `habitta_internal`, sin permisos para clientes, y el envoltorio
    delega en ella para todos los demás.
  - La Web App actual, si recibe ese rechazo, continúa por el camino guiado.
- Se conservan HAB-484 (el enlace de un solo uso nunca se devuelve a Super Admin) y el onboarding
  normal, incluida la prueba de 30 días de los demás clientes.

**Interfaz.**

- Super Admin → Altas muestra el estado del piloto: «Gratis hasta el…», «Decisión comercial
  pendiente», «Cliente de pago desde el…» o «Piloto cerrado».
- Ofrece «Extender», «Convertir» y «Cerrar piloto», con diálogos que explican el efecto y
  traducen cada rechazo del servidor.

**Pruebas de la corrección.**

| Prueba | Cubre | Resultado |
| --- | --- | --- |
| pgTAP `rf_pilot_onboarding.sql` | Reglas de la invitación; onboarding real con identidades sintéticas; activación con autorización, meses y plan, idempotencia y auditoría única; bloqueo del generador (mes en curso, +1, +9), de la factura individual y de la de organización, de la inserción directa, del intento de cobro y del cobro automático; vencimiento sin decisión (sin suspensión ni borrado, «Decisión comercial pendiente»); extensión con vista desactualizada; conversión (validaciones, sin retroactividad, mes parcialmente regalado omitido, primera factura desde la fecha efectiva); cierre; rollback (prueba rechazada con invitación pendiente y aceptada, nada escrito, camino guiado, `trialing` directo rechazado); aislamiento y suscripciones ordinarias (prueba de 30 días, factura individual y de organización, cupón) | 101/101 |
| `rf_pilot_concurrency.sh` (CI, dos sesiones PostgreSQL reales) | Dos activaciones simultáneas: una inicia y la otra espera el bloqueo y recibe el mismo piloto (1 piloto, 1 suscripción, 1 regalo, 1 auditoría). Dos conversiones simultáneas: una decide y la otra se rechaza | Ensayado localmente con dos conexiones: correcto. Se ejecuta en `supabase-tests` |
| E2E `financial-release-f-pilot.spec.ts` (Financial E2E, sin mocks) | Invitación real; aceptación y asistente en la Web App sin llamar a la prueba; activación (meses erróneos rechazados, dos solicitudes simultáneas idempotentes); generador y facturas individual y de organización bloqueados; el cliente no lee ni decide; extensión con vista desactualizada rechazada; conversión explícita; primera factura solo desde la fecha efectiva; auditoría; una prueba ordinaria intacta | En CI; el workflow exige 2/2 aprobadas (una omitida falla) |
| E2E de rollback `e2e/rollback/release-f-pilot-base-web.spec.ts` | Web App y Worker **base** sobre el esquema nuevo, con una invitación de piloto pendiente: la app anterior completa el onboarding guiado sin prueba y el piloto se inicia. Con una intención de prueba residual se detiene sin escribir nada y se recupera | En CI, dentro de `run-base-financial-suite.sh`, después de la suite base; exige que todas pasen |
| Web (vitest) | Altas: estado, «Decisión comercial pendiente», los tres diálogos con `p_expected_ends_on`, error de vista desactualizada. Web App: el camino guiado cuando PostgreSQL rechaza la prueba de un piloto | 9/9 y 3/3 |

**CI roja en d14853b7 y su corrección.** Tres causas, todas en la prueba o en el traspaso de la app; la lógica de negocio no cambia:

1. **Concurrencia (`supabase-tests`).** El marcador `rf_call_` estaba en la sentencia posterior al bloque `DO` que llama a la RPC. Mientras B esperaba el bloqueo, `pg_stat_activity` mostraba el `DO` sin marcador, y el detector fallaba aunque B había esperado y recibido el mismo piloto (`already_started: true`, según el log). El marcador va ahora dentro del `DO`. Reproducido localmente con el script anterior (mismo fallo) y corregido (7/7). Se mantienen las dos sesiones reales y todas las aserciones.
2. **E2E del piloto.** Al dejar de entregar el período de facturación de un piloto (para la app anterior), `main.tsx` de la app actual también dejó de escribir el traspaso, porque exigía plan y período, y el asistente no mostraba el piloto. La regla ahora es `hasInvitationHandoff`: plan con período, o piloto. Tiene pruebas unitarias y un contrato de fuente.
3. **E2E de rollback.** Los botones de tipo de propiedad están dentro del `<label>` «Tipo de propiedad», que da su nombre accesible al primer botón. Se seleccionan por su título visible.

**CI de 31ffe23b: rechazo desactualizado con timeout.**

- El rechazo de una decisión construida sobre una vista desactualizada usaba SQLSTATE `40001` (serialization_failure).
- PostgREST v14.7 (la que fija Supabase CLI 2.84.2) reintenta sin fin toda transacción que termina con `40001` (PostgREST #3673, corregido en #4222 después de esa versión). Como el rechazo es determinista, cada reintento volvía a fallar hasta que Kong cortaba con «The upstream server is timing out». pgTAP no lo veía porque llama directo a PostgreSQL.
- El rechazo usa ahora `PT409`: HTTP 409 Conflict, sin reintentos. El mensaje, el bloqueo y la comprobación de la fecha no cambian.
- pgTAP comprueba que ninguna RPC del piloto use `40001`, y el E2E exige HTTP 409.

**Bloqueante residual de Codex en 778a5e69.**

- **Defecto:** la factura de organización sin condominio solo comprobaba pilotos activos. Un piloto cerrado, o convertido antes de su fecha efectiva, podía facturarse a nivel de organización.
- **Corrección:** el guard reutiliza `free_pilot_blocks_billing` para cada piloto de la organización.
- **pgTAP:** cubre una organización mixta con piloto cerrado (rechazo), un piloto convertido antes de su fecha (rechazo), la ausencia de escrituras (factura, numeración y auditoría), la factura del condominio comercial de la organización mixta y la factura de organización desde la fecha efectiva. Las tres pruebas de rechazo fallan con el guard anterior.
- **E2E HTTP:** el recorrido existente añade el rechazo antes de la fecha efectiva sin escrituras, el condominio comercial de una organización mixta y la factura de organización desde la fecha efectiva.

## 3. F2 — Recibos (#639)

- El recibo en pantalla es un documento con el monograma y nombre del condominio, número, estado,
  monto confirmado, unidad, pagador, fecha, método, referencia, emisión, **Registrado por** y
  **Aprobado por**, y el resumen de lo aplicado a cuotas y del saldo a favor.
- **«Guardar PDF»** descarga el PDF del recibo generado por el Worker, en tamaño **Carta**, con el
  mecanismo de descarga existente. Es la única copia en papel que ofrece el recibo; no hay
  impresión directa del navegador ni selector de papel (ver la decisión más abajo).
- El PDF del Worker añade la razón social, la identificación fiscal y la dirección del condominio,
  quién registró y quién aprobó, y admite `paper=letter` (A4 sigue siendo el valor por defecto).
- **Sin cambios** en numeración, fotos del recibo, ledger, aprobación ni reglas HAB-629. Todo sale
  de la foto del recibo; nada se recalcula.

Nota: la identidad del condominio en el PDF es la **actual** (no forma parte de la foto histórica).
Si el condominio cambia su razón social, los PDF de recibos antiguos la mostrarán actualizada.

**Pruebas:** documentos del Worker 21/21 (identidad, actores, tamaño carta 612×792, A4 por
defecto); `release-f-payment-receipt.dom.test.tsx` 5/5; contratos HAB-317 y HAB-417.

**Retirada de la impresión directa (aceptación visual).**

- **Motivo:** en la aceptación visual, «Imprimir o guardar PDF» cortaba el recibo, mientras que el PDF descargado salía completo. Por indicación del fundador, se retira la impresión directa.
- **Recibo:** queda un único botón, «Guardar PDF», que descarga el PDF del Worker con `paper=letter`, el tamaño que el recibo ofrecía por defecto. Se retiran del recibo:
  - el selector de papel y la preferencia guardada en el navegador;
  - la función de impresión y los estilos de impresión exclusivos del recibo;
  - los botones Excel y CSV del recibo, aunque el Worker sigue sirviéndolos sin cambios.
- **`DocumentExport`:** admite una etiqueta opcional para un único botón (`buttonLabel`). Sin ella, el resto de las exportaciones no cambia.
- **Sin cambios:**
  - el diseño del recibo en pantalla;
  - el PDF y sus datos;
  - la numeración;
  - los permisos;
  - el ledger;
  - las exportaciones de otros módulos.
- **Pruebas:**
  - `release-f-payment-receipt.dom.test.tsx` comprueba que no hay selector de papel y que hay un solo botón «Guardar PDF». Ese botón descarga `…/receipt/export?format=pdf&paper=letter` con la sesión y nunca llama a `window.print`.
  - E2E `financial-sole-admin-self-approval.spec.ts` descarga el PDF real del recibo aprobado, que tiene tamaño Carta (612×792), y comprueba que no hay botón de impresión ni selector.

## 4. F3 — Equipo y accesos (#640)

- Cada miembro se lee en orden: identidad, estado, rol, aprobación de pagos, acciones de riesgo.
- Los administradores autorizados para aprobar pagos se distinguen (marca, insignia, contador
  «aprobadores autorizados»). Los demás dicen que no aprueban pagos de otros administradores.
- La política de aprobación muestra título y aviso, y pliega la explicación en «Cómo funciona».
- Se confirman con su efecto: cambio de rol (de/a), autorizar y retirar la aprobación de pagos,
  revocar una invitación, suspender y quitar acceso. Español e inglés.
- **Sin cambios de autorización:** las mismas RPC deciden, HAB-629 incluido.

**Pruebas:** `release-f-team-access.dom.test.tsx` 5/5; HAB-629 (`TeamAccessPage.payment-approvers`)
y Release E en inglés pasan por el nuevo diálogo; la E2E de aprobación designada confirma la
autorización en el diálogo.

## 5. F4 — Conciliación de puntos parciales

### 5.1 P6 — Rendimiento de Pagos, Cuotas y Gastos

- **Hecho:** C1 (#650) acotó la carga y añadió `Server-Timing` y el registro `api_latency`. La
  referencia previa a C1 está registrada (Meta-Brain `mem_q1l3wLgpaA9i`, producción 69300afd).
- **Falta:** la medición posterior con el mismo script y las mismas condiciones. Necesita la API
  desplegada y una sesión del condominio DEMO; no se puede hacer sin tocar producción.
- **Cómo cerrarlo** (solo GET, sin escrituras):
  `HABITTA_API_URL=… HABITTA_ACCESS_TOKEN=… HABITTA_CONDOMINIUM_ID=… node scripts/performance/finance-endpoint-latency.mjs --iterations 20 --json after.json`
  y `--compare before.json after.json`.

### 5.2 P25 — Tesorería y conciliaciones

- **Existe (C2):** cuentas, movimientos, conciliación por período con cierre y diferencia
  informativa, aplicación de saldos a favor con aprobación independiente.
- **No existe:** libro auxiliar por cuenta y cierre contable integral del período.
- **Para el piloto:** suficiente; registrar pagos, aprobar, conciliar el período y exportar.
  Ampliarlo es una funcionalidad financiera sensible: requiere decisión del fundador.

### 5.3 P22 — Personas, junta y roles

- **Existe (C3):** capacidades por persona con vigencia, junta con título y periodo, revocación
  inmediata al cerrar un vínculo.
- **Limitación aceptada:** las membresías del equipo administrativo no vencen solas; se suspenden o
  retiran a mano (ahora con confirmación, F3). Las invitaciones sí vencen.

### 5.4 P8 / #521 — Contenido «Informacional» que el administrador no ve

No se reprodujo. La descripción original no identifica módulo, registro ni pantalla.

**Hipótesis comprobadas en el código** (no se cambió ningún permiso):

1. **Auditoría → Severidad «Informativa».** Desde HAB-PILOT-001-R4 (migración `20261018121000`),
   los eventos de un pago en **borrador** solo los ve quien puede ver ese borrador. Un borrador de
   otro usuario no aparece en la auditoría del administrador. Es intencional (privacidad de
   borradores); si este es el caso, no es un defecto.
2. **Anuncios de plataforma de tipo `informational`** (Commercial Readiness): se muestran dentro
   de la app según su audiencia; no se envían por correo (pendiente conocido).

**Información que falta para reproducirlo:** pantalla y ruta exacta; rol del usuario; condominio;
el texto o tipo de registro esperado; fecha aproximada; si el registro era de un borrador de otra
persona; captura si es posible.

## 6. F5 — Legal, soporte, comunicaciones y ciclo de vida

| Área | Estado técnico | Qué falta y de quién |
| --- | --- | --- |
| Términos y privacidad versionados | Implementado (`cr_legal_documents`); aceptación con evidencia y retención (CR-D03/D04) | Textos aprobados por asesor; entidad legal (CR-D01). `LEGAL_ACCEPTANCE_MODE` sigue ausente/`off`: **no se activó la aceptación de borradores** |
| Soporte | Solicitudes desde la app y bandeja en Super Admin | Nada técnico para el piloto |
| Comunicaciones | Anuncios de plataforma dentro de la app; correo transaccional de invitaciones | El correo de anuncios sigue pendiente (no bloquea el piloto) |
| Ciclo de vida | Invitación → registro → piloto → (fin del piloto) → factura mensual manual | Qué pasa al terminar el piloto: decisión del fundador (§10). La suspensión por impago no se aplica dentro de la app; durante el piloto no aplica |

No se inventaron entidades jurídicas ni se publicaron documentos.

## 7. F6 — Respaldo y recuperación (Release D reutilizado)

Verificado en el historial público de GitHub Actions el 17 de diciembre de 2026 (solo lectura):

| Elemento | Estado real | Evidencia |
| --- | --- | --- |
| Respaldo cifrado diario de PostgreSQL y Auth en R2 | **Funciona** | `database-backup.yml`, 142 ejecuciones; última correcta 2026-12-17 (run 50074073834) |
| Copia independiente fuera de Cloudflare | **No configurada** | Aviso del mismo run: «Not configured; the backup exists only in Cloudflare R2» |
| Respaldo de archivos de R2 | **No configurado** | `object-storage-backup.yml` run 50078346972: falta `R2_BACKUP_ACCESS_KEY_ID`; no copió nada |
| Ensayo de restauración aislada | Último correcto 2026-12-04 (run 47245396058) | `database-restore-drill.yml` |
| Exportación por condominio | Implementada (Release D) | Pruebas del Worker y pgTAP |
| Recuperación selectiva de un condominio | Implementada; probada en pgTAP con borrado sintético | `runbooks/disaster-recovery.md` §4.B |

El run del respaldo diario registra además un paso con salida 1 tolerada (`continue-on-error`);
conviene revisar en su log cuál fue (probablemente la comprobación de retención de R2).

**No es una garantía:** hoy la base de datos solo tiene copia en Cloudflare R2 y los comprobantes
de pago (archivos) no tienen respaldo propio. Propuesta única en §10.

## 8. Validación integral

| Comprobación | Resultado |
| --- | --- |
| pgTAP local completo (PostgreSQL 17 embebido, 229 migraciones) | 146 archivos correctos (3319 aserciones); los mismos 10 que fallan en la base 6a5f9e57 por límites del entorno local (ninguno nuevo). CI es la referencia |
| Web (vitest) | 1346/1346 |
| API (vitest) | 774/775; la única falla es el smoke de notificaciones, que invoca `pnpm` y no existe en este entorno; la prueba que envuelve pasa |
| Sitio (vitest) | 14/14 |
| Scripts de E2E y de release (`node --test`) | 63/63 |
| Typecheck web, API y E2E; lint (`src`) de web, API y paquetes; `prettier --check .`; `git diff --check`; build de la Web App | Correctos |
| E2E (Playwright, Financial E2E, incluido el piloto y el ensayo de rollback con la app base) | Se ejecutan en CI del PR; Docker no está disponible en este entorno |

El recorrido completo (alta → registro → configuración → unidades y personas → métodos de pago →
cuotas → pagos y aprobación → recibos → gastos → cartera y tesorería → equipo, notificaciones y
soporte → exportación) se acepta en la vista previa con la guía de §9. Las E2E financieras de CI
cubren pagos, aprobación designada, recibos, reverso y aislamiento entre organizaciones.

## 9. Guía breve de aceptación (vista previa aislada)

Levantar: `bash scripts/preview/preview.sh up` en VM1 (ver `scripts/preview/LEEME.md`). Datos
sintéticos; correo capturado por Mailpit; sin Stripe.

1. **Super Admin → Altas:** nueva invitación con plan «comunidad», condición «Piloto gratuito»,
   3 meses. Ver que el período queda mensual y la insignia «Piloto gratuito · 3 meses».
2. La vista previa no envía correo y la consola nunca ve el enlace de un solo uso (HAB-484). Usar
   la invitación de piloto que deja la carga: su enlace está en `run/pilot-invitation-link` del
   kit. Abrirlo en una ventana privada y registrarse con `piloto-administradora@example.invalid`.
   El asistente dice «Piloto gratuito de 3 meses» y no menciona prueba de 30 días. Completar el
   condominio.
3. **Altas:** la fila muestra «Iniciar piloto». Iniciarlo; leer los efectos; confirmar. La fila
   muestra «Gratis hasta el…» y las acciones «Extender», «Convertir» y «Cerrar piloto»; la
   suscripción está activa sin cobro automático. Abrir «Convertir»: la fecha efectiva no admite
   días dentro de los meses gratuitos (cancelar sin confirmar).
4. **Web App:** unidades, propietarios y residentes; método de pago manual; generar cuotas;
   registrar un pago con referencia; aprobarlo con otra cuenta administradora autorizada.
5. **Recibo:** abrir el recibo; ver Registrado por / Aprobado por; «Guardar PDF» descarga el PDF
   completo en Carta (sin botón de impresión ni selector de papel); repetir en móvil.
6. Gastos, Cartera y Tesorería: registrar un gasto, revisar la cartera, conciliar el período.
7. **Configuración → Usuarios y accesos:** autorizar a un administrador para aprobar pagos
   (diálogo), cambiar un rol (diálogo con de/a), revocar una invitación; cambiar a inglés.
8. Notificaciones y Soporte: enviar una solicitud y verla en Super Admin.
9. **Respaldo y exportación:** exportación completa del condominio y descarga.

## 10. Decisiones indispensables del fundador

1. **Fin del piloto:** al vencer los meses no se emite ninguna factura ni se suspende nada. Altas
   muestra «Decisión comercial pendiente» hasta que Super Admin extiende, convierte (con fecha
   efectiva y la aceptación comercial del cliente) o cierra el piloto. Falta decidir qué se hará con
   el primer cliente y con qué aceptación.
2. **Duración y plan del piloto** para el primer condominio (sugerido: «comunidad», 3 meses).
3. **Acuerdo con el cliente piloto:** sin entidad legal (CR-D01) los Términos son borradores; la
   aceptación sigue desactivada. Decidir si se firma un acuerdo simple de piloto fuera de la app.
4. **Respaldo (propuesta única):** antes de cargar datos reales, configurar (a) las credenciales
   S3 de R2 para el respaldo de comprobantes y (b) un bucket externo con bloqueo de objetos para
   la copia independiente (5 secretos `OFFSITE_*`). Requiere elegir proveedor y crear credenciales
   en producción; ambos flujos ya están implementados y se verificarán solos al configurarlos.
5. **HAB-418:** autorizar la limpieza, con respaldo verificado, antes de incorporar al cliente.
6. **Despliegue:** merge y release de la migración `20261218120000` y del Worker.
7. **Canal alternativo para la invitación:** hoy el enlace de alta del cliente solo llega por
   correo; por diseño (HAB-484) nunca se devuelve a Super Admin. Si el correo puede fallar en
   Venezuela, decidir si se permite mostrar el enlace una sola vez al operador que lo emite (como
   ya hace Equipo y accesos con el «enlace seguro de respaldo»). Es un cambio de una regla de
   seguridad vigente: no se hizo sin tu decisión.

## 11. Procedimiento de incorporación del primer cliente

Solo después del merge, el despliegue autorizado, la limpieza HAB-418 y las decisiones 1–4.

1. Super Admin → Altas → Nueva invitación: correo de la administradora, plan acordado,
   «Piloto gratuito», meses acordados, referencia interna y nota. Enviar.
2. Comprobar en la columna Email de la fila que el correo se entregó. Si falló, «Reenviar».
   Super Admin no puede ver ni copiar el enlace (HAB-484); ver la decisión 7.
3. La administradora abre el enlace, crea su cuenta y completa el asistente del condominio.
4. En Altas, «Iniciar piloto» → confirmar. Verificar en la ficha 360: activa, sin cobro
   automático, piloto con fecha de fin.
5. Acompañar la configuración: perfil e identidad fiscal del condominio (aparece en los recibos),
   unidades, propietarios, métodos de pago manuales, primera cuota.
6. Explicar Equipo y accesos: quién aprueba pagos (HAB-629) y cómo invitar al equipo.
7. Programar la exportación mensual y confirmar que aparece en el historial.
8. Acordar con la administradora el canal de soporte: las solicitudes desde la app llegan a
   Super Admin → Soporte.
9. Una semana antes del fin del piloto, aplicar la decisión 1 desde Altas: «Extender»,
   «Convertir» (fecha efectiva, fecha de la aceptación y su referencia) o «Cerrar piloto».
