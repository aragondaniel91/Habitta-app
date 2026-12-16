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

- Diccionario ES/EN propio de Configuración (`features/settings/i18n.ts`), con paridad de
  claves y de marcadores verificada por pruebas.
- El idioma guardado en Mi cuenta se aplica en el acto a todo el módulo.
- Los paneles reutilizados que aún están solo en español (perfil del condominio, usuarios,
  respaldo y plan) muestran un aviso en inglés. Traducirlos es una entrega posterior.

## 3. Decisiones

- **MFA no se ofrece.** El API (Worker) y las políticas RLS no exigen `aal2`. Un segundo factor
  añadido solo en la interfaz no protegería nada y aparentaría una garantía inexistente. La
  instrucción era no exponer controles de seguridad que no operan. Integrarlo de verdad exige
  que el Worker y las políticas comprueben `aal2`; queda como propuesta.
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
| Vitest web                                          | 231 archivos, 1266 pruebas, todas OK            |
| Vitest api                                          | 769/770; ver nota 1                             |
| `vite build`                                        | OK                                              |
| pgTAP `re_personal_account_profile.sql` (17) y registro SD | No ejecutado localmente; ver nota 2      |
| Playwright `settings-release-e.spec.ts`             | No ejecutado localmente; ver nota 3             |

Notas:

1. La prueba que falla es `notifications-infrastructure`, que lanza `pnpm`, y `pnpm` no está
   disponible en el entorno aislado. La prueba que invoca (`notification-worker.test.ts`) pasa
   en la misma ejecución.
2. No hay Postgres ni Docker en el entorno aislado; corresponde a CI.
3. Requiere el laboratorio aislado (`E2E_ADMIN_*`); corresponde a CI.

Una prueba omitida no es una prueba superada: pgTAP y E2E deben pasar en CI antes de la
aceptación.

Pruebas nuevas:

- `release-e-settings.test.ts`: validaciones de cuenta y contraseña, importes y mensajes del
  plan, familias de cobro, soporte, paridad ES/EN y ausencia de MFA y de credenciales.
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

## 6. Vista previa con datos sintéticos

El entorno aislado no puede publicar servidores. Para revisar localmente con el laboratorio
sintético:

```bash
pnpm --filter @habitta/web dev   # http://localhost:5173/app/settings
```

Las capturas de evidencia se generan con
`E2E_VISUAL_EVIDENCE_DIR=… npx playwright test tests/settings-release-e.spec.ts`.
