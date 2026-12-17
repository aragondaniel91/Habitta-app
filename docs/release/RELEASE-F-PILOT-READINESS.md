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
| F1 Alta de cliente (#483) | **Cerrado en el candidato** | Piloto gratuito desde Super Admin, sin cobros automáticos; ver §2 |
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
  como regalo (`subscription_adjustments`, sin solaparse con otra oferta), evento y auditoría
  `subscriptions.free_pilot_started`. No crea pagos ni facturas.
- El generador de facturas omite los meses regalados (`skipped_gifted`) y aplica cupones.
- La cola de Altas indica «Iniciar piloto» hasta que el piloto está activo; después, la ficha 360.
- Super Admin → Altas: selector de condición y meses, insignia «Piloto gratuito · N meses»,
  diálogo «Iniciar piloto» con los efectos y la nota, reenvío que conserva el piloto.
- Web App: la invitación y el asistente muestran «Piloto gratuito de N meses» en lugar de la
  prueba, y el registro no arranca la prueba de 30 días.

**Pruebas:** pgTAP `rf_pilot_onboarding.sql` 37/37; HAB-484 24/24, HAB-486 17/17, HAB-424 31/31,
Super Admin V2 27/27, registro de funciones `hab_sec_009` 19/19. API 9/9 en
`customer-invitation-routes.test.ts`. Web: `release-f-pilot-onboarding.dom.test.ts` (consola real
en jsdom) y `release-f-customer-invitation-handoff.test.ts`.

## 3. F2 — Recibos (#639)

- El recibo en pantalla es un documento con el monograma y nombre del condominio, número, estado,
  monto confirmado, unidad, pagador, fecha, método, referencia, emisión, **Registrado por** y
  **Aprobado por**, y el resumen de lo aplicado a cuotas y del saldo a favor.
- «Imprimir o guardar PDF» imprime solo el recibo, sin navegación ni controles, en **Carta o A4**
  (la elección se recuerda en el navegador). Funciona en escritorio y móvil.
- El PDF del Worker añade la razón social, la identificación fiscal y la dirección del condominio,
  quién registró y quién aprobó, y admite `paper=letter` (A4 sigue siendo el valor por defecto).
- **Sin cambios** en numeración, fotos del recibo, ledger, aprobación ni reglas HAB-629. Todo sale
  de la foto del recibo; nada se recalcula.

Nota: la identidad del condominio en el PDF es la **actual** (no forma parte de la foto histórica).
Si el condominio cambia su razón social, los PDF de recibos antiguos la mostrarán actualizada.

**Pruebas:** documentos del Worker 21/21 (identidad, actores, tamaño carta 612×792, A4 por
defecto); `release-f-payment-receipt.dom.test.tsx` 5/5; contratos HAB-317 y HAB-417.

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
| pgTAP local completo (PostgreSQL 17 embebido, 229 migraciones) | 146 archivos correctos; los mismos 10 que fallan en la base 6a5f9e57 por límites del entorno local (ninguno nuevo). CI es la referencia |
| Web (vitest) | 1335/1335 |
| API (vitest) | 774/775; la única falla es el smoke de notificaciones, que invoca `pnpm` y no existe en este entorno; la prueba que envuelve pasa |
| Sitio (vitest) | 14/14 |
| Scripts de release y rendimiento (`node --test`) | 47/47 |
| Typecheck web, API y E2E; lint (`src`) de web, API y paquetes; `prettier --check .`; `git diff --check`; build de la Web App | Correctos |
| E2E (Playwright, Financial E2E) | Se ejecutan en CI del PR |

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
   pasa a la ficha del cliente; la suscripción está activa sin cobro automático.
4. **Web App:** unidades, propietarios y residentes; método de pago manual; generar cuotas;
   registrar un pago con referencia; aprobarlo con otra cuenta administradora autorizada.
5. **Recibo:** abrir el recibo; ver Registrado por / Aprobado por; «Imprimir o guardar PDF» en
   Carta y en A4 (vista previa del navegador sin menús); descargar el PDF; repetir en móvil.
6. Gastos, Cartera y Tesorería: registrar un gasto, revisar la cartera, conciliar el período.
7. **Configuración → Usuarios y accesos:** autorizar a un administrador para aprobar pagos
   (diálogo), cambiar un rol (diálogo con de/a), revocar una invitación; cambiar a inglés.
8. Notificaciones y Soporte: enviar una solicitud y verla en Super Admin.
9. **Respaldo y exportación:** exportación completa del condominio y descarga.

## 10. Decisiones indispensables del fundador

1. **Fin del piloto:** al vencer los meses, el generador emitirá la factura mensual del plan, sin
   cobro automático. ¿Se convierte en cliente de pago, se extiende el piloto o se cierra? (Se puede
   extender con meses regalados desde Super Admin → Comercial, sin solaparlos). Las facturas solo
   se emiten cuando el operador ejecuta la facturación en Super Admin → Facturación; durante los
   meses del piloto ese proceso las omite.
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
9. Una semana antes del fin del piloto, aplicar la decisión 1.
