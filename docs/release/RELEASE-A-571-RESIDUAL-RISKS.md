# Release A — #571: correcciones, riesgos residuales y evidencias pendientes

**Base:** `63da146d753d10d424f283a96d44f75694c1888e` (PR #645) más la intervención consolidada autorizada por el fundador (`mem_WE822A4sBtsM`).
**Estado de Release A:** NO-GO hasta la validación final.

Origen de los hallazgos: dictámenes técnicos `mem_UehnIFeiKe-1` (Claude) y `mem_AY4rHgeAKnuP` (Codex). Ambos declararon conflicto de independencia, así que son evidencia técnica, no auditorías independientes.

Este documento distingue tres cosas: **corregido**, **riesgo residual** (verificado, con mitigación y justificación de aplazamiento) y **evidencia pendiente** (no verificable desde el código; no es un riesgo aceptado).

## 1. Corregido en esta intervención

| Hallazgo | Corrección | Prueba |
|---|---|---|
| Los secretos de producción estaban expuestos a `pnpm install`, `test` y `build` (P2). | `production-release.yml` se divide en dos jobs. `build` no tiene environment ni secretos: instala, valida, construye y escribe el manifiesto. `release` no declara secretos a nivel de job; cada paso recibe solo los suyos. | `production-release-workflow.test.ts`: mapa exacto paso→secretos; `build` sin `secrets.` ni environment. |
| Acciones fijadas a tags mutables (P2). | Las 9 referencias del workflow de producción se fijan a SHA de 40 caracteres (`actions/checkout`, `pnpm/action-setup` y `actions/setup-node` v4.4.0, `supabase/setup-cli` v2.1.2, `actions/upload-artifact` v4.6.2, `actions/download-artifact` v4.3.0), resueltas con `git ls-remote` el 4 de diciembre de 2026. `permissions: {}` global, `contents: read` por job y `persist-credentials: false`. | Prueba de fijación a SHA y de permisos. |
| Artefactos de publicación no vinculados al SHA. | `scripts/release/release-artifact-manifest.mjs`: manifiesto sha256 por archivo, más resumen del árbol y commit. `release` verifica commit, integridad y archivos faltantes o sobrantes, reconstruye el Worker y exige código ejecutable idéntico antes de capturar estados, respaldar o migrar. El bundle web promovido es el que se publica. | `release-artifact-manifest.test.mjs` (8). Ensayo local aislado y ensayo en CI (`release-artifact-build` → `release-artifact-promote`) sin credenciales. |
| Pages admitía un destino de rollback vacío (Codex). | La captura exige un `canonical_deployment` con `environment == production`. Si no lo hay, o no se puede leer, se niega antes de las migraciones. | Seis casos negativos y uno positivo. |
| No se volvía a leer Pages tras el rollback (Codex). | Se lee el despliegue canónico. Si difiere o no se puede leer: `RECOVERY INCOMPLETE`. Publicación de Pages sin destino capturado: `RECOVERY INCOMPLETE`. | Pruebas de relectura. |
| El cron solo se validaba por presencia (Codex). | Igualdad exacta con `env.prod.triggers.crons` (`scripts/release/expected-production-crons.mjs`). | Caso con un schedule de más. |
| Consumidor de Integrations sin verificación (P2). | Captura previa de solo lectura, verificación posterior (consumidor `habitta-api-prod` y su DLQ) y comparación en el rollback, sin borrar nada. Runbook `RELEASE-A-INTEGRATIONS-RECOVERY.md`. | Pruebas de captura, verificación y comparación; aserción de que no hay `DELETE` ni purga. |
| Falsos negativos de `hab_sec_009` (P2). | Registro revisado por nombre, sobrecargas y exposición a `anon`. Cubre todas las funciones `SECURITY DEFINER`. Sin autoexención por nombre. Exige `search_path`. | 19 aserciones, entre ellas 7 sondas negativas y 4 positivas. Ver `RELEASE-A-569-SECURITY-DEFINER.md`. |
| `record_payment_proof` sin migración: el fundador lo condiciona a que se demuestre el rechazo. | Prueba de comportamiento. | `hab_sec_record_payment_proof_acl.sql` (12). |
| `can_manage_payment_draft` devolvía NULL sin sujeto autenticado; cinco RPC con `IF … NOT helper(…)` omitían el rechazo (CI de PR #648, test 9 de `hab_sec_record_payment_proof_acl`). | Migración `20261204120000` (autorizada por el fundador): helper estrictamente booleano, solo cambia el cuerpo. | `hab_sec_payment_draft_null_subject.sql` (35); expectativa del test 9 intacta. |

## 2. Riesgos residuales verificados

| ID | Sev. | Riesgo | Evidencia | Mitigación actual | Por qué se aplaza |
|---|---|---|---|---|---|
| R1 | P3 | El limitador de peticiones deja pasar todo si falta el binding o falla Cloudflare. | `apps/api/src/http-security.ts` (`withinRateLimit`). | Bindings declarados para `prod` en `wrangler.jsonc`. La autorización real está en RLS y RPC; el limitador solo frena el abuso. | Fallar en cerrado convertiría una caída del limitador en una caída total de la API. Decisión de diseño documentada en el código. |
| R2 | P3 | La subida a R2 ocurre antes de la autorización del RPC; si falla, se borra. | `private-document-routes-base.ts:212-225`. | La clave la genera el servidor (UUID), el límite es de 20 MB y solo se aceptan cuatro tipos MIME. Los documentos solo se descargan tras una fila visible por RLS. | Autorizar antes exige un RPC nuevo, es decir, una migración. No es explotable para leer ni escribir datos ajenos. |
| R3 | P3 | Las subidas de `requests`, `governance` y `announcements` no tienen límite de peticiones. | `request-rate-limit.ts:3-14`. | Requieren usuario autenticado y autorización por RPC; el objeto se borra si se rechaza. | Endurecimiento, no un defecto confirmado indispensable. |
| R4 | P3 | `search_path = public` sin `pg_temp` al final en funciones `SECURITY DEFINER`. | Catálogo candidato (`RELEASE-A-569-SECURITY-DEFINER.md`). | Los clientes no pueden crear tablas temporales por PostgREST. | Exige una migración amplia. |
| R5 | P3 | `hono 4.13.5` (en el Worker) tiene avisos: RegExpRouter puede omitir middleware comodín (GHSA-h7mg-cq63-vhpq), `mount()` (GHSA-4m76-xfj5-7975) y otros. | Consulta de avisos masivos de npm del 4 de diciembre de 2026, contra el lockfile del candidato. | Habitta no usa `mount()`, patrones explícitos de parámetro ni rutas `'/x*'`. El caso de terminador de línea codificado acaba en 404 sin handler. Además, sin token los handlers reciben 401 de PostgREST. | No es explotable en el enrutado actual. Actualizar a `hono >= 4.13.16` después de Release A, con su propia regresión. |
| R6 | P3 | `zod 3.25.76` (en el Worker): agotamiento de memoria con arrays grandes sin límite (GHSA-mrhx-c7xc-m3w5, rango `< 4.6.6`). | Misma consulta. | Solo alcanzable tras autenticarse en `/v1`. El impacto se limita al isolate de la petición. Hay límite de escrituras financieras. | Migrar de zod 3 a 4 es un cambio mayor. |
| R7 | P3 | Herramientas de build y CI con avisos (`vite`, `undici` vía `wrangler`, `tinypool`, `cross-spawn`, `brace-expansion`, `minimatch`, `js-yaml`, `sharp`, `ws`, `nanoid`, `source-map-js`). | Misma consulta. No forman parte del bundle del Worker (sourcemap: solo `hono` y `zod`). | Tras esta intervención, todas salvo `wrangler` corren en el job `build`, sin credenciales. `wrangler` corre con el token de Cloudflare en `release`. | Actualizar tras Release A. No hubo correcciones automáticas, por instrucción del fundador. |
| R8 | P3 | El job `release` ejecuta `wrangler` y `supabase` del lockfile o de la acción fijada con credenciales. | Inherente a publicar. | Lockfile congelado, `allowBuilds` limitado a `esbuild` y `workerd`, acciones fijadas a SHA, reproducibilidad del bundle verificada. | No hay alternativa sin cambiar de herramienta. |
| R9 | P3 | La primera ejecución real del workflow reestructurado será en la ventana de publicación. | No puede ejecutarse sin producción. | Las pruebas ejecutan los pasos del workflow con dobles de Cloudflare y Wrangler. Los controles nuevos fallan en cerrado antes de las migraciones. El ensayo de promoción entre jobs corre en CI. | Lo determina el propio entorno. |
| R10 | P3 | El dictamen describía `PROJECT-DECISIONS.md` como obsoleto: correo de producción `disabled` y `prod` sin cron mientras la base sea compartida, frente a `live` y `*/5` en la configuración. | `docs/PROJECT-DECISIONS.md`, `apps/api/wrangler.jsonc`, commit `4b9abbc2` ("park remote development away from production Supabase"). | El guardarraíl condicional (`validate-notifications-config.mjs`) compara las URL de Supabase de `dev` y `prod`. | **No se edita** un documento de decisiones del fundador sin que este confirme si los entornos ya están separados (ver E7). |

Secretos: el escaneo de patrones de alta confianza (Stripe, Supabase `sb_secret_`, AWS, claves privadas, ZeptoMail, Resend y JWT, con decodificación del rol) sobre **todo el historial git** no encontró coincidencias reales; en el árbol solo hay fixtures de prueba. No existe escaneo continuo en CI (ver E6).

## 3. Evidencias pendientes (no verificadas; no son riesgos aceptados)

| ID | Control | Qué falta | Quién |
|---|---|---|---|
| E1 | Variables públicas del build | Crear las variables de repositorio `PRODUCTION_PUBLIC_SUPABASE_URL` y `PRODUCTION_PUBLIC_SUPABASE_ANON_KEY` (valores públicos del cliente; nunca `service_role`). El job `release` comprueba que el bundle contiene la URL y la clave anon de su environment. | Fundador u operador |
| E2 | Environment `production` en GitHub | Revisores obligatorios, ramas permitidas y protección de `main`. | Operador |
| E3 | Supabase Auth en producción | Expiración del JWT, revocación de sesiones, MFA, recuperación de cuenta, política de contraseñas y límites de Auth. El Worker valida cada `/v1/*` contra `/auth/v1/user`, pero PostgREST directo acepta un JWT hasta que expira. | Operador |
| E4 | R2 | Acceso público (`r2.dev` y dominios) desactivado en `habitta-payment-proofs-prod` y `habitta-database-backups-prod`. | Operador |
| E5 | Token de Cloudflare | El workflow ya lista y crea colas con este token, así que tiene permiso sobre Queues. Falta confirmar que puede leer `GET /queues/{id}/consumers` (captura y verificación); si no puede, la publicación se detiene antes de las migraciones. | Operador |
| E6 | Escaneo continuo de secretos y dependencias | Activar en GitHub *secret scanning* y *push protection*, y Dependabot o un análisis de dependencias equivalente. | Fundador |
| E7 | Separación de entornos | Confirmación del fundador antes de actualizar `PROJECT-DECISIONS.md` (R10). | Fundador |
| E8 | #569 en producción | Inventario productivo de solo lectura y comparación por firma (`RELEASE-A-569-SECURITY-DEFINER.md`). | Operador |
| E9 | #612 | Cotejar `supabase_migrations.schema_migrations.statements` de `20261029134919` con el archivo del repositorio, más la aceptación formal del fundador sobre la atribución histórica. | Operador y fundador |
| E10 | Ejecución de pgTAP y E2E | `supabase test db` (incluye `hab_sec_009`, `hab_sec_record_payment_proof_acl` y `hab_sec_payment_draft_null_subject`), Financial E2E y Playwright sobre el SHA resultante. El entorno del agente no dispone de Docker ni de Postgres. | CI tras un push autorizado, u operador |
| E11 | Integrations | Métricas de cola y DLQ antes y después de la ventana (`RELEASE-A-INTEGRATIONS-RECOVERY.md`). | Operador |
| E12 | Dictámenes independientes | Dos revisiones independientes válidas sobre el SHA final y aceptación del fundador. | Fundador |
