# Release C3: migraciones y estrategia de reversión

Epic #515, puntos P15, P16, P19, P20, P21, P22 y P23 (roles, permisos y delegaciones), con las decisiones del fundador D1–D6 del 8 de diciembre de 2026 (ver `docs/PROJECT-DECISIONS.md`).

## Migraciones (en orden)

| Versión | Contenido | Riesgo |
|---|---|---|
| `20261209120000` | Valores de enum `single_home` (topología) y `household_responsible` (relación) | Archivo propio: un valor de enum no puede usarse en la misma transacción que lo crea. No se puede retirar después; sin uso no tiene efecto |
| `20261209120100` | D1/P23: `revoked_at` y `revoked_by` en propiedades, ocupaciones y relaciones con la comunidad; trigger que los registra al cerrar un vínculo con fecha de hoy o anterior; 21 funciones de acceso que además exigen `revoked_at is null` | Las 21 funciones se generaron desde sus definiciones vigentes y solo cambia ese predicado. No se tocan reglas financieras: `is_unit_financial_beneficiary` (bloqueo de beneficio propio de C2), la cartera de CxC y la selección del obligado en convenios quedan igual |
| `20261209120200` | P15/P16/D6: topología `single_home` (una casa, sin torres, creada con el condominio) y cuentas de cobro por edificio en el alta. D5/P21: Junta con alta solo por administración, periodos registrados cuando ocurren, rol `board_member` sincronizado con el asiento y representantes por edificio sin acceso financiero. P19: propietario ocupante solo si es propietario vigente. D6: designación auditada del responsable principal. D3: estado de participación | Sustituye las 3 guardas de topología, `guard_unit_owner_history` y las 2 funciones de alta (solo se añade la rama `single_home`) |
| `20261209120300` | D4/P22: catálogo cerrado `person_capability_catalog` (5 capacidades), concesiones `person_capability_grants` (solo anexar), concesión y revocación validadas en el servidor; se honran en la cuenta de la unidad, el registro de pagos, anuncios, solicitudes y reportes agregados | Ninguna capacidad aprueba, revisa ni reversa operaciones financieras, ni gestiona personas, accesos, estructura o capacidades |
| `20261209120400` | D2 (#597): el voto pertenece a la unidad; `governance_votes.represented_user_id` | Sustituye `cast_governance_vote`, `capture_governance_eligibility` y `get_governance_eligibility`. El padrón y el denominador del quórum siguen congelados |

- **Datos existentes:** ninguna migración modifica ni borra filas. Los vínculos cerrados antes de C3 conservan su significado: un cierre con fecha de hoy registrado antes de C3 sigue vigente hasta el final del día.
- **Despliegue:** el workflow Production Release hace antes un respaldo cifrado y se detiene si el respaldo falla.

## Reglas implementadas

- **D1 (revocación inmediata):** cerrar un vínculo con fecha de hoy o anterior termina su acceso en ese instante y registra quién y cuándo. Un vínculo creado con un periodo que termina hoy es un periodo, no un cierre. Un fin futuro es un fin programado. Los permisos de los demás vínculos vigentes se conservan. La autorización se evalúa siempre al acceder, sin tareas programadas.
- **D2 (voto por unidad):** por unidad, vota quien sea propietario vigente de una unidad del padrón, una sola vez. Por propietario, el elector conserva su voto mientras siga siendo propietario. Si vendió todo antes de votar, su voto pasa al propietario actual de una unidad que tenía en el padrón, que no sea elector él mismo. Los votos emitidos no se tocan.
- **D3 (participación):** el tope de 100% ya existente se mantiene. Una participación desconocida o incompleta solo muestra una advertencia en Unidades.
- **D4 (capacidades):**
  - Las otorga y revoca solo la administración del condominio (`condominium_admin` o el propietario de la organización).
  - Nadie se las otorga a sí mismo.
  - Una capacidad de unidad exige un vínculo vigente con esa unidad y termina cuando ese vínculo se cierra.
- **D5 (Junta):**
  - Hay una Junta por condominio.
  - Solo la administración designa a sus miembros; un asistente no puede autodesignarse.
  - El periodo se registra cuando ocurre; el fin previsto es solo informativo.
  - El rol `board_member` aparece con el asiento y desaparece al cerrarlo.
  - Los representantes de edificio no tienen acceso financiero.
  - Los modelos autónomo, híbrido y centralizado siguen diferidos; el prototipo continúa apagado.
- **D6 (casa individual):**
  - No tiene Junta ni torres.
  - La crea y administra su propietario.
  - Con copropiedad, se designa un responsable principal (auditado).
  - Puede haber responsables del hogar, a quienes se delegan capacidades limitadas.

## Validación

- **pgTAP local real (PostgreSQL 17, todas las migraciones):** 145 archivos, 2980 aserciones, 0 fallos (confirmado en CI).
  - `supabase/tests/hab515_c3_roles_permissions.sql` (72 aserciones): D1–D6, P15/P16/P19 y la purga del inquilino por la vía del producto con datos de C3.
  - `hab200_governance_eligibility_snapshot.sql`: actualizado a D2. Antes fijaba la regla anterior: el vendedor conservaba el voto y el comprador quedaba fuera.
  - `hab_sec_009_rls_bypass_class.sql`: registra las 6 funciones nuevas accesibles desde el cliente, con su base de autorización.
- **Reversión de emergencia** (`supabase/tests/hab515_c3_rollback_rehearsal.sh`, job Supabase DB Tests): éxito sin datos de C3 y reaplicación de C3 sin perder firmas ni columnas de C2, y rechazo cuando existen datos de C3.
  - Ensayada en local: tras el rollback, el esquema es idéntico al de main; tras reaplicar, idéntico al de C3; el rechazo no cambia nada.
  - El ensayo de C2 revierte primero C3, porque las versiones se revierten de la más nueva a la más antigua.
- **Compatibilidad operativa de C2** (`e2e/scripts/run-base-financial-suite.sh`, job Financial E2E): el código, el Worker, el fixture y las pruebas de la rama base sobre el esquema de C3.
- **E2E de escritura** (`financial-release-c3-roles.spec.ts`), contra el Worker y la base de datos reales:
  - Capacidades: concesión, rechazo a quien no administra, rechazo fuera del catálogo y por duplicado, y revocación inmediata.
  - Cierre del vínculo con revocación inmediata.
  - Asiento y cierre de Junta.
  - Casa individual: alta, rechazo de Junta y responsable del hogar.
- **API y web:** `c3-roles-routes.test.ts`, `roles-model.test.ts` y `PersonCapabilitiesSection.dom.test.tsx`.

## Reversión

1. **Preferente: corrección hacia adelante, sin tocar el esquema.**
   - Una capacidad otorgada por error se revoca.
   - Un vínculo se cierra o se registra uno nuevo.
   - Un responsable principal se corrige designando a otro.
2. **Edge (Worker y Pages):** el rollback automático del workflow (#589) vuelve a la versión anterior. El esquema C3 es compatible hacia atrás con el código de C2: las firmas y columnas de C2 siguen iguales.
3. **Esquema (solo emergencia y con autorización del fundador):** `scripts/release/release-c3-rollback.sql`, generado de la diferencia exacta entre ambos esquemas.
   - Restaura los cuerpos exactos anteriores de las 32 funciones sustituidas.
   - Elimina 19 funciones, 9 triggers, 2 tablas, 9 columnas y 3 restricciones.
   - Restaura la restricción de recuentos por topología.
   - Marca las 5 versiones como no aplicadas.
   - Se niega a ejecutarse si existen datos de C3: casas individuales, responsables del hogar, representantes por edificio, periodos previstos, vínculos cerrados con revocación inmediata, capacidades o votos por asiento transferido.
   - Ejecutarlo después de verificar el respaldo previo a la migración.
