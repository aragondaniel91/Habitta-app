# Release A — Control #569: funciones SECURITY DEFINER por firma y sobrecarga

**Candidato base:** `63da146d753d10d424f283a96d44f75694c1888e` (PR #645) + intervención consolidada #571.
**Estado:** catálogo candidato clasificado. El cotejo con producción queda **pendiente de evidencia** (inventario productivo de solo lectura). Este documento no certifica la configuración productiva.

## Qué cambió en el control

`supabase/tests/hab_sec_009_rls_bypass_class.sql` dejó de ser una heurística y pasó a ser un **registro revisado**:

| Defecto del guard anterior | Corrección |
|---|---|
| Buscaba tokens en `pg_get_functiondef()`, cuya cabecera incluye el nombre de la función: toda función `can_*` o `is_organization_owner*` se eximía sola. | El registro se compara por nombre de función, no por tokens. Donde se usa una señal textual, se lee solo `prosrc` (cuerpo). |
| Solo examinaba funciones con `row_security=off`. | Cubre toda función `SECURITY DEFINER` de `public`. La prueba 5 demuestra por qué: el propietario de esas funciones elude RLS en las tablas de `public` (`rolbypassrls`/superusuario o propietario de tablas sin `FORCE ROW LEVEL SECURITY`). |
| La presencia de `auth.uid()` o de un helper eximía la función. | La presencia no exime nada. Toda función alcanzable por `anon` o `authenticated` debe figurar en el registro con número de sobrecargas, si `anon` puede alcanzarla y la base revisada de su autorización. |

El registro fija tres cosas por nombre: que la función fue revisada, cuántas sobrecargas cliente tiene (una sobrecarga nueva falla) y si `anon` puede ejecutarla (un `GRANT` nuevo a `anon` falla). Las sondas negativas del mismo archivo reproducen cada falso negativo y cada falso positivo de «autorización por presencia»: nombre `can_*`, `auth.uid()` y helper sin efecto, función sin `row_security=off`, sobrecarga nueva, `GRANT` a `anon`, etiqueta `gate` sobre un cuerpo sin lógica del llamante y entrada huérfana. Las sondas positivas comprueban que no se reportan funciones internas, funciones `SECURITY INVOKER` ni una puerta real registrada, y que esa puerta rechaza efectivamente a un llamante no autorizado.

## Catálogo candidato (modelo estático de las 207 migraciones)

| Métrica | Valor |
|---|---|
| Firmas `SECURITY DEFINER` (esquemas de la app) | 403 |
| Alcanzables por `authenticated` (sin triggers) | 287 nombres, sin sobrecargas cliente |
| Alcanzables también por `anon` | 166 |
| Sin `search_path` fijado | 0 (prueba 4 lo exige) |

Referencia productiva aportada por Codex (`mem_I3I_K9qA4WN1`, solo agregados, sin cuerpos): 398 firmas (394 `public`, 4 internas); EXECUTE efectivo `anon` 190, `authenticated` 309, `service_role` 368; ACL `PUBLIC` 21. Las cifras no son comparables uno a uno: producción cuenta también funciones trigger y aún no tiene las 4 migraciones pendientes. El cotejo por firma es la evidencia pendiente.

### Clasificación del registro

| Categoría | Nombres | Base |
|---|---|---|
| `gate` | 189 | `IF … THEN RAISE` con predicado del llamante antes de actuar; revisión manual de los casos sin patrón. |
| `caller_scoped` | 71 | Filas y respuestas limitadas a `auth.uid()` o a predicados de permiso en `WHERE`. |
| `token` | 9 | Hash de token de invitación o id de verificación público. |
| `delegated` | 6 | Solo llaman a funciones `SECURITY DEFINER` que autorizan al llamante. |
| `self_service` | 4 | El llamante autenticado crea únicamente lo suyo. |
| `predicate` | 4 | Booleano sobre ids suministrados, sin datos de filas. |
| `purge_session` | 3 | Verdadero solo dentro de la transacción de purga autorizada de este backend. |
| `public_catalog` | 1 | Público por diseño. |

**Revisión manual: los 34 nombres sin patrón automático, las 40 funciones sin helper ni filtro de identidad detectable y las 11 funciones `gate` cuya única condición textual era la autenticación (los grupos se solapan).** Todas las `platform_*` dependen de `hab424_require_platform_admin()`, que lanza `42501` si `auth.uid()` es nulo o no es administrador de plataforma, y no es ejecutable por clientes. `can_*_budgets` delegan en `can_*_expenses`. `create_governance_proposal_v2` y `preview_payment_allocation` delegan en funciones que autorizan. `accept_*`, `get_*_invitation_preview*` y `verify_solvency_certificate` dependen de token o id de verificación. `create_admin_workspace*`, `create_organization_with_condominium` y `create_self_service_trial_workspace_v1` solo crean el espacio propio del llamante. `request_condominium_deletion` exige `organization_owner` mediante join con `auth.uid()`.

**Límite declarado.** La clasificación `gate`/`caller_scoped` se basa en patrones de control y revisión de excepciones. Un patrón correcto puede seguir aplicando el predicado al identificador equivocado; eso solo lo descartan pruebas de comportamiento como las de `hab_sec_record_payment_proof_acl.sql`, `hab_sec_capture_assembly_eligibility.sql` y las suites de cada módulo.

## Funciones señaladas

| Función | Resultado en el candidato | Evidencia |
|---|---|---|
| `capture_assembly_eligibility(uuid,uuid)` | No ejecutable por `anon` ni `authenticated`; solo `service_role` y la ruta interna `transition_assembly`. | Migración `20261030010000` (pendiente en producción); `hab_sec_capture_assembly_eligibility.sql`; prueba 7 de `hab_sec_009`. |
| `record_payment_proof(...)` | Sin EXECUTE para `anon` (ya lo exigía `hab_financial_rpc_anon_execute.sql`). Rechaza administrador de otro condominio (con ambos ids), miembro de junta, propietario de otra unidad, administrador del mismo condominio sobre un borrador privado de residente, llamante sin sujeto y clave de objeto ajena; no escribe nada en los rechazos. | `hab_sec_record_payment_proof_acl.sql` (12 aserciones). El rechazo sin sujeto falló en CI (PR #648, test 9: `23502` en lugar de `P0001`) y destapó el defecto de `can_manage_payment_draft`; corregido por la migración `20261204120000`, autorizada por el fundador. |
| `can_manage_payment_draft(uuid,uuid)` y sus llamadores | Sin sujeto devolvía NULL en lugar de `false`. Bajo `IF … NOT helper(…) THEN RAISE` el NULL omitía el rechazo en `update_payment_draft`, `submit_payment`, `save_payment_allocation_intent`, `record_payment_proof` y `get_payment_allocation_intent`. En `WHERE`/`EXISTS` (políticas vía `can_manage_payment_draft_by_id`, `can_upload_payment_proof`, `list_admin_audit_events`) fallaba cerrado. Ahora es estrictamente booleano; firma, propietario, ACL (solo `service_role`), `search_path` y `row_security` sin cambios. | Migración `20261204120000`; `hab_sec_payment_draft_null_subject.sql` (35 aserciones): sin sujeto, entre condominios, rutas legítimas de autor y personal, y ausencia de efectos (fila, eventos de auditoría, comprobantes e intención). |

**Corrección del dictamen `mem_UehnIFeiKe-1`.** El dictamen consideró probable que `anon` conservara EXECUTE sobre `record_payment_proof`. El catálogo candidato lo revoca y una prueba existente ya lo exigía; el hallazgo P3 queda **retirado** para el candidato. En producción depende del cotejo pendiente.

## Hallazgo residual de higiene (sin migración)

Las funciones con `search_path = public` no ponen `pg_temp` al final, así que una tabla temporal homónima del llamante se resolvería primero. No es explotable por la API: los clientes solo ejecutan RPC por PostgREST y no pueden crear tablas temporales en esa sesión. Severidad P3; corregirlo exige una migración amplia, fuera del alcance indispensable de Release A.

## Cotejo con producción (evidencia pendiente)

1. Catálogo candidato (Supabase local tras las 207 migraciones):
   `psql "$LOCAL_DB_URL" -X -q -At -v ON_ERROR_STOP=1 -f scripts/release/security-definer-inventory.sql > candidate.json`
2. Producción (operador autorizado, sesión de solo lectura; salida fuera del repositorio y de CI):
   `psql "$PROD_READONLY_URL" -X -q -At -v ON_ERROR_STOP=1 -f scripts/release/security-definer-inventory.sql > production.json`
3. Comparación, con los cambios esperados de las cuatro migraciones pendientes (`20261204120000` solo cambia el cuerpo de `can_manage_payment_draft`; el inventario no lee cuerpos, así que no añade nombres esperados):
   ```
   node scripts/release/compare-security-definer-inventory.mjs candidate.json production.json \
     --expected can_approve_payment,capture_assembly_eligibility,capture_payment_submitter_administrator,clear_payment_approval_designation_on_role_change,count_condominium_administrators,enforce_independent_payment_approval,get_payment_approval_policy,initialize_pending_payment_submitter_administrator,is_authorized_payment_approver,is_condominium_administrator,list_condominium_team_access,payment_approval_block_reason,payment_approval_requirement,payment_submitter_was_administrator_at,request_condominium_deletion,set_payment_approval_designation
   ```
   Sale con código 1 ante cualquier diferencia no esperada: firma presente solo en un lado, o cambio de `SECURITY DEFINER`, propietario, `search_path`, `row_security` o EXECUTE para `PUBLIC`, `anon`, `authenticated` o `service_role`. El informe incluye además `pg_default_acl` para funciones.

El control #569 se cierra cuando ese informe no tenga diferencias inesperadas, o cuando cada diferencia tenga resolución escrita, y `hab_sec_009` pase en CI.
