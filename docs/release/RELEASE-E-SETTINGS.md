# Release E — Reorganización integral de Configuración

Base: `main` 634d6af4 (Release D publicado). Rama: `feat/settings-reorganization`.
Estado: listo para revisión independiente (PR en borrador). **No** autoriza merge, despliegue,
migraciones remotas ni activación de proveedores.

## 1. Estructura

Navegación agrupada (`SettingsNav`): columna lateral en escritorio y menú plegable «Cambiar de
sección» bajo 930 px. No hay filas de pestañas ni desplazamiento horizontal. Teclado: flechas,
Inicio y Fin para moverse, y Escape para cerrar el menú móvil. La sección activa se marca con
`aria-current="page"`.

| Grupo                        | Sección (`?tab=`)                          | Quién la ve                     |
| ---------------------------- | ------------------------------------------ | ------------------------------- |
| Cuenta personal              | Mi cuenta (`cuenta`, predeterminada)       | Todos                           |
|                              | Seguridad (`seguridad`)                    | Todos                           |
|                              | Notificaciones (`notificaciones`)          | Todos                           |
| Administración del condominio | Perfil del condominio (`condominio`)      | `condominium_admin`             |
|                              | Usuarios y accesos (`usuarios`)            | `condominium_admin`             |
|                              | Métodos de cobro (`cobros`)                | `condominium_admin`, `accountant` |
|                              | Respaldo y exportación (`respaldo`)        | `condominium_admin`             |
| Servicios de Habitta         | Plan y facturación (`plan`)                | `condominium_admin`             |
|                              | Ayuda y soporte (`soporte`)                | Personal del condominio         |

Una sección que el rol no incluye cae en «Mi cuenta», aunque se abra por URL. El servidor
mantiene su propia autorización en cada endpoint y RPC: la interfaz solo esconde lo que de
todas formas sería rechazado.

### Compatibilidad de enlaces

- `?tab=facturacion` → `plan`.
- `?tab=facturacion&providerReturn=1|providerRefresh=1` → `cobros`. El Worker ahora devuelve
  `tab=cobros` directamente.
- `?tab=condominio#soporte` → `soporte`. El enlace de ayuda de la barra superior apunta a
  `?tab=soporte`.
- `/app/team`: para `condominium_admin` redirige a `/app/settings?tab=usuarios`, y el menú
  lateral ya no lo repite. El propietario de la organización sin rol en el condominio (HAB-629)
  conserva `/app/team`, el único módulo que su titularidad le abre.

## 2. Inventario de funciones terminadas

**Mi cuenta**

- Nombre, teléfono e idioma editables, con validación en cliente y en Postgres.
- Barra «Guardar cambios» solo cuando hay cambios, con «Descartar», confirmación y aviso de
  guardado parcial.
- Avatar con iniciales: no existe almacenamiento de avatares, así que no se inventa una carga.
- Cambio de correo con el flujo verificado de Auth (`double_confirm_changes = true`) y estado
  «pendiente de confirmación».
- Roles del condominio sin duplicados. Desde aquí no se amplían permisos.

**Seguridad**

- Cambio de contraseña que primero comprueba la actual. Verifica que la identidad sea la misma,
  aplica la política de contraseñas existente y cierra las demás sesiones.
- Recuperación por correo.
- Datos de la sesión: último ingreso, método, verificación del correo y cierre por inactividad
  a los 10 minutos.
- «Cerrar las demás sesiones» y «Cerrar sesión en todos los dispositivos», con confirmación.

**Notificaciones**

- Las preferencias personales por evento y canal van primero.
- Los recordatorios del condominio solo aparecen para quien puede administrarlos
  (Administrable / Solo lectura).
- Se conserva la lógica de guardado parcial y de solicitudes vigentes (HAB-306).

**Perfil del condominio**

- Solo datos institucionales.
- Incluye la zona de eliminación, que antes estaba en la pestaña «Seguridad».
- Se retiró de aquí el formulario de soporte.

**Usuarios y accesos**

- Es el mismo `TeamAccessPage` (invitar, asignar, suspender, revocar y aprobadores
  designados), en modo integrado.
- Ninguna lógica ni autorización cambió.

**Métodos de cobro**

- Métodos reales del condominio agrupados en transferencias, pagos manuales y proveedores
  electrónicos.
- Muestra las cuentas de Tesorería sin duplicar su gestión: «Administrar métodos en Pagos»
  abre `Pagos → Métodos`.
- Estado real de Stripe Connect: «No disponible» mientras no esté configurado; si lo está, se
  muestra el panel existente.
- Las preparaciones registradas antes solo pueden desactivarse.
- No se piden credenciales ni se activa ningún proveedor.

**Respaldo y exportación**

- Sin cambios (`DataExportPanel` de Release D).

**Plan y facturación**

- Solo la suscripción SaaS.
- Cada importe aparece una sola vez (`commercialPriceRows`).
- La fecha y la nota coinciden con el estado real (`commercialDateRow`,
  `commercialStatusNote`): sin mensajes de prueba con la suscripción activa, sin «no se cobra
  hoy» con la prueba vencida, y con la duración de prueba otorgada en vez de 30 días fijos.

**Ayuda y soporte**

- Nueva solicitud (categoría, asunto y descripción) con las mismas RPC de CR-C.
- Historial del condominio abierto, con estado, hilo y respuestas.
- Guías del módulo filtradas por las rutas del rol.

**Super Admin → Integraciones de pago** (`payment-integrations.html`)

- Catálogo técnico de solo lectura: proveedores, matriz por país, capacidades, fecha de
  revisión y fuente.
- Muestra el estado de Stripe Connect que informa el Worker; las claves nunca se exponen.
- Indica que activar un proveedor exige un adaptador aprobado y la autorización expresa del
  fundador.

**Bilingüe**

- Todas las secciones de Configuración funcionan íntegramente en español y en inglés:
  formularios, botones, validaciones, estados, diálogos y mensajes de error. No queda ningún
  aviso de «solo en español».
- Diccionarios con paridad de claves y de marcadores verificada por pruebas:
  - `features/settings/i18n.ts`: cuenta, seguridad, notificaciones, cobros y soporte.
  - `features/settings/panels-i18n.ts`: los paneles reutilizados (Perfil del condominio y zona
    de peligro, Usuarios y accesos, Respaldo y exportación, Plan y facturación) y el panel de
    pagos con tarjeta (Stripe) de Métodos de cobro.
  - `features/settings/guides-en.ts`: las guías de Ayuda y soporte. Los demás módulos de la
    aplicación siguen rotulados en español, así que la guía inglesa cita cada botón entre
    comillas tal como aparece en pantalla (por ejemplo, Press “Registrar pago”).
  - `features/settings/export-dataset-labels.ts`: nombres ingleses de los conjuntos de datos
    exportables, tomados de `label_en` del catálogo de Release D. Una prueba los mantiene
    sincronizados con la migración.
- Componentes compartidos: `Dialog`, `ConfirmDialog` y `Drawer` toman sus textos fijos (cerrar,
  cancelar, «Confirmación requerida», «Esta acción no se puede deshacer») de
  `components/ui-language.ts`. El valor por defecto es español, así que el resto de la aplicación
  no cambia; Configuración aporta el idioma de la persona.
- Las librerías que redactan textos aceptan el idioma, con español por defecto y sin cambiar
  ninguna regla: `paymentApprovalPolicyCopy`, roles administrativos, errores de equipo (ahora con
  código, `TeamAccessError`), estado y notas de la suscripción, errores de promociones, y la
  descripción, el progreso y los errores de las exportaciones.
- Mensajes del servidor: el API redacta sus `publicMessage` en español. En inglés, la pantalla
  explica el fallo según su estado (sesión, permiso, servidor) o con su propio texto; los
  rechazos de equipo conservan su significado exacto gracias al código.
- Se mantienen en español a propósito, porque son datos o los comprueba el servidor:
  - La frase de confirmación `ELIMINAR <nombre>` de la zona de peligro.
  - El nombre «Tarjeta (USD)» que se guarda como método de pago.
  - El nombre del archivo `LEEME.txt` dentro del ZIP.
- El idioma guardado en Mi cuenta se aplica en el acto a todo el módulo.

## 3. Decisiones

- **MFA no se ofrece.** El API (Worker) y las políticas RLS no exigen `aal2`. Un segundo factor
  añadido solo en la interfaz no protegería nada y aparentaría una garantía inexistente. La
  instrucción era no exponer controles de seguridad que no operan. Integrarlo de verdad exige
  que el Worker y las políticas comprueben `aal2`. El fundador aceptó posponer MFA hasta que
  exista una implementación real y segura.
- **Una migración aditiva**, `20261217120000_re_personal_account_profile.sql`.
  - `profiles` no tenía ninguna ruta de escritura para su dueño, y el nombre que muestran pagos
    y exportaciones sale de `profiles.full_name`.
  - Añade `phone` y `preferred_language` (anulables y con restricciones) y el par
    `get_my_profile_v1` / `update_my_profile_v1`. Ambas son `SECURITY DEFINER`,
    `search_path ''`, solo para `authenticated`, y solo tocan la fila de quien llama.
  - Ambas están registradas en `hab_sec_009_rls_bypass_class.sql`.
  - **No se aplicó en ningún entorno remoto.**
- **El catálogo de conectores sale de Configuración.** `CollectionConnectorPanel` y
  `SupportRequestsPanel` se retiraron porque su función pasó a Super Admin y a Ayuda y soporte.

### Reversión de la migración (solo si se aplicó y se decide revertir)

```sql
drop function if exists public.update_my_profile_v1(text, text, text);
drop function if exists public.get_my_profile_v1();
alter table public.profiles drop constraint if exists profiles_preferred_language;
alter table public.profiles drop constraint if exists profiles_phone_shape;
alter table public.profiles drop column if exists preferred_language;
alter table public.profiles drop column if exists phone;
```

Se pierden los teléfonos y las preferencias de idioma guardados. El nombre que se copió en los
metadatos de Auth se conserva.

## 4. Lo que no cambió

- Reglas financieras, conciliaciones, saldos, ledger, recibos, aprobaciones de pago y cálculos.
- RLS existente, aislamiento entre condominios y auditoría.
- El motor de documentos y las capacidades de Release D.
- Los endpoints del API, salvo la URL de retorno del onboarding de proveedores (`tab=cobros`).

## 5. Verificación

| Verificación                                        | Resultado                                       |
| --------------------------------------------------- | ----------------------------------------------- |
| `tsc -b` (web)                                      | OK                                              |
| `tsc --noEmit` (api)                                | OK                                              |
| `tsc --noEmit` (e2e)                                | OK                                              |
| ESLint web y api                                    | OK                                              |
| Prettier en los archivos cambiados                  | OK                                              |
| Vitest web                                          | 233 archivos, 1291 pruebas, todas OK            |
| Vitest api                                          | 769/770; ver nota 1 (el API no cambió en el ajuste bilingüe) |
| `vite build`                                        | OK                                              |
| `node --test check-release-e-settings.test.mjs`     | 3/3 OK                                          |
| `playwright test --list --project=release-e-settings` | 4 pruebas asignadas al proyecto               |
| pgTAP `re_personal_account_profile.sql` (17) y registro SD | No ejecutado localmente; ver nota 2      |
| Playwright `settings-release-e.spec.ts`             | No ejecutado localmente; ver nota 3             |

Notas:

1. La prueba que falla es `notifications-infrastructure`, que lanza `pnpm`, y `pnpm` no está
   disponible en el entorno aislado. La prueba que invoca (`notification-worker.test.ts`) pasa
   en la misma ejecución.
2. No hay Postgres ni Docker en el entorno aislado; corresponde a CI.
3. Necesita la pila local de Supabase y el Worker; corresponde a CI.

Una prueba omitida no es una prueba superada: pgTAP y E2E deben pasar en CI antes de la
aceptación.

### Cómo las ejecuta CI

- **pgTAP** (`supabase-tests.yml`). La PR toca `supabase/`, así que el job ejecuta
  `supabase test db` sobre todos los archivos de `supabase/tests/`, incluido
  `re_personal_account_profile.sql` (`plan(17)`). La anotación «pgTAP» muestra ahora también la
  línea de ese archivo.
- **E2E** (`financial-e2e.yml`). Antes la spec no correspondía a ningún proyecto de Playwright y
  no se habría ejecutado nunca. Ahora:
  - Tiene su propio proyecto, `release-e-settings` (`npm --prefix e2e run test:release-e`).
  - Se ejecuta después de las pruebas de Release A, sobre los mismos datos sintéticos locales y
    con el administrador `habitta-e2e-admin@example.invalid`.
  - El paso «Require every Release E settings test to have passed»
    (`scripts/check-release-e-settings.mjs`) exige que las 4 pruebas se hayan ejecutado y
    aprobado a la primera. Una omitida, ausente, renombrada o con reintento falla el job.
  - Cada prueba y cada reintento empiezan con el idioma español guardado y comprobado tras
    recargar. La prueba en inglés lo restaura al terminar, también si falla.
  - Mi cuenta comprueba la respuesta de `update_my_profile_v1`, la confirmación y el valor tras
    recargar, y siempre hace un cambio real aunque un intento anterior dejara el número de prueba.
  - Financial E2E no publica artefactos: lo impide el control «Prevent financial E2E diagnostic
    artifact exposure» de Quality CI, que se mantiene intacto. La evidencia visual se genera en
    local con datos sintéticos (ver sección 6).
  - El filtro de relevancia del workflow incluye ahora Configuración (`features/settings/`,
    `SettingsPage`, `TeamAccessPage` y los componentes compartidos de diálogo).

Pruebas nuevas:

- `release-e-settings.test.ts`: validaciones de cuenta y contraseña, importes y mensajes del
  plan, familias de cobro, soporte, paridad ES/EN y ausencia de MFA y de credenciales.
- `release-e-panels-i18n.test.ts`: paridad ES/EN de los diccionarios, ausencia de texto
  español en los diccionarios ingleses, catálogo de exportación sincronizado con la migración,
  guías con los mismos pasos que la ayuda española, y textos de equipo, suscripción,
  promociones, exportaciones y errores en ambos idiomas.
- `release-e-panels-i18n.dom.test.tsx`: la página real en inglés para Perfil del condominio
  (con formulario y error del servidor), Usuarios y accesos (con diálogo y rechazo del
  servidor), Respaldo y exportación (con validación), Plan y facturación, guías de soporte y
  pagos con tarjeta. Busca cualquier texto español visible, incluidos `aria-label`,
  `placeholder` y `title`, y comprueba que en español todo sigue igual.
- `release-e-settings.dom.test.tsx`:
  - Guardado de Mi cuenta y cambio de idioma.
  - Aviso de cambios sin guardar.
  - Cambio de contraseña (correcto, contraseña actual errónea, confirmación distinta).
  - Soporte limitado al condominio abierto y no ofrecido a residentes.
- `release-c1-journeys.dom.test.tsx`: navegación por rol, bloqueo por URL, teclado y enlaces
  anteriores.
- `cr-super-admin-console.dom.test.ts`: Integraciones de pago de solo lectura y caso con el
  Worker caído.
- `settings-release-e.spec.ts` (E2E):
  - Escritorio y móvil sin desbordamiento.
  - Redirección desde `/app/team` y enlaces anteriores.
  - Guardado y restauración del teléfono propio.
  - Recorrido en inglés por Perfil del condominio, Usuarios y accesos, Respaldo, Plan y
    Soporte, con capturas. Restaura el idioma español al terminar.

## 6. Vista previa con datos sintéticos

El entorno aislado no puede publicar servidores. Para revisar localmente con el laboratorio
sintético:

```bash
pnpm --filter @habitta/web dev   # http://localhost:5173/app/settings
```

Las capturas de la aceptación visual se generan en local, nunca en CI, con la pila local de
Supabase y el fixture sintético (`habitta-e2e-admin@example.invalid`):

```bash
supabase start
npm --prefix e2e run fixture:provision
E2E_ADMIN_EMAIL=habitta-e2e-admin@example.invalid E2E_ADMIN_PASSWORD=<contraseña del fixture> \
  E2E_VISUAL_EVIDENCE_DIR=./release-e-evidence npm --prefix e2e run test:release-e
```

### Ensayo de compatibilidad con el código base (run 49960973108, job 153995868066)

El paso «Run the base branch financial suite on this branch's schema» ejecuta el Worker, la web,
el fixture y las specs de `main` 634d6af4 sobre el esquema de esta PR. Resultado: 55 pruebas, 28
aprobadas, 3 fallidas, 20 omitidas y 4 sin ejecutar.

- HAB-629 (`financial-multi-admin-designated-approval`) no encuentra «Aprobación por
  administradores autorizados».
- workerd registra `Broken pipe` y `wrangler dev` sale con código 1.
- Las dos pruebas siguientes que llaman al Worker (`financial-release-a-tenant-isolation` y
  `financial-sole-admin-self-approval`) reciben `ECONNREFUSED 127.0.0.1:8787` en el primer
  intento y en los dos reintentos.
- La advertencia de Release A sobre «raw units endpoint» es una consecuencia: esa prueba depende
  de la anterior, en serie, y quedó sin ejecutar.

**Conclusión: fallo del laboratorio, no incompatibilidad con la migración.** Evidencia:

1. El proceso del Worker terminó. Playwright no reinicia el `webServer`, así que cada llamada
   posterior fue rechazada (`ECONNREFUSED`, sin respuesta HTTP). Es un fallo de proceso, no una
   respuesta errónea de la base de datos.
2. La pantalla Equipo, donde aparece el texto de HAB-629, solo se monta después de que la
   aplicación cargue el espacio de trabajo por el Worker (`/v1/organizations`,
   `/v1/condominiums`, `/v1/memberships`). Con el Worker caído se ve el aviso de error del
   espacio de trabajo, no la pantalla. El inicio de sesión y la URL `/app/team` sí se cumplieron:
   usan Supabase Auth directamente.
3. La migración `20261217120000` es puramente aditiva: dos columnas anulables en `profiles` y dos
   funciones nuevas. Es el único archivo de migración que añade la PR. No modifica ninguna función,
   política, vista ni RPC existente, y ninguna función existente lee la fila completa de
   `profiles`. El código de 634d6af4 no hace referencia a `phone`, `preferred_language`,
   `get_my_profile_v1` ni `update_my_profile_v1` de `profiles`.
4. En el mismo job, sobre la misma base de datos con la migración aplicada, la suite financiera
   de esta PR aprobó HAB-629 y las otras dos pruebas (63 pruebas: 43 aprobadas, 0 fallidas).
   También aprobaron Release A (16/16) y tres de las cuatro pruebas de Release E.
5. El mismo ensayo aprobó con la base anterior, 1ee4b949, que ya contenía la spec de HAB-629: PR
   #655, run 49856838905, 35 aprobadas y 0 fallidas. La ejecución de `main` en 634d6af4 (run
   49866807168) también aprobó HAB-629.
6. Supabase Database Tests (pgTAP, todas las pruebas sobre el esquema completo) aprobó.

No se desactivó ni se debilitó nada: el ensayo, sus aserciones y el control de omisiones de
Release A siguen iguales. El log completo del job exige permisos de administrador del
repositorio, así que la causa exacta del `Broken pipe` de workerd no se pudo leer desde el entorno
aislado. Si la repetición del job vuelve a fallar del mismo modo, hay que revisar ese log antes de
aceptar.

### Defecto corregido durante la integración

Guardar Mi cuenta copia nombre e idioma en los metadatos de Auth. Supabase responde con
`USER_UPDATED` y un objeto de sesión nuevo para la misma persona, y la aplicación recargaba todo el
espacio de trabajo: la pantalla de carga sustituía Configuración y la confirmación de guardado
desaparecía, aunque el dato sí se guardaba. Lo mismo ocurría con cada `TOKEN_REFRESHED`. Ahora
el espacio de trabajo solo se recarga cuando cambia la persona
(`app-session-refresh.dom.test.tsx`).
