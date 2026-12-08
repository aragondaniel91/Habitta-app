# Release C2: migraciones y estrategia de reversión

## Migraciones (en orden)

| Versión | Contenido | Riesgo |
|---|---|---|
| `20261208120000` | Añade el valor `credit_application` a `ledger_entry_type` | Va en un archivo propio porque un valor de enum no puede usarse en la misma transacción que lo crea. No se puede retirar después, pero sin uso no tiene efecto |
| `20261208120100` | Aplicación de saldos a favor (punto 13): tablas `credit_application_requests`, `credit_applications` y `credit_application_events`; columna `receivable_ledger_entries.credit_application_id`; catálogo `exchange_rate_sources` (BCV/VES, 1 día); vigencia de tasas por moneda; funciones RPC; y guardas en `reverse_payment` y `reverse_receivable_item` | Sustituye 3 funciones existentes (`reverse_payment`, `reverse_receivable_item`, `enforce_approved_payment_exchange_rate`), conservando el mismo cuerpo más las nuevas guardas |
| `20261208120200` | CxC (punto 30): cartera, vista por persona, agregados y recordatorios. Tesorería (punto 25): conciliaciones cerradas inmutables, bloqueo de períodos cerrados para movimientos manuales y libro auxiliar | Sustituye `get_receivables_summary`: el mismo cálculo, excluyendo los dos asientos de una aplicación en la misma moneda |

- **Datos existentes:** ninguna migración modifica ni borra filas. Todas añaden objetos o redefinen funciones.
- **Despliegue:** el workflow Production Release hace antes un respaldo cifrado y se detiene si el respaldo falla.

## Validación

- **pgTAP:**
  - `supabase/tests/hab515_c2_credit_receivables_treasury.sql` (66 aserciones): aplicación de saldo, idempotencia, aprobación independiente, prohibición de autoaprobación con beneficio propio, doble consumo, invariantes medidos contra el estado previo (banco, pagos, recibos, deuda, saldo y asientos compensatorios), multimoneda revalidada al aprobar (política, monedas, vigencia, redondeo y reversos en ambas monedas), CxC por rol, recordatorios, conciliaciones cerradas y libro auxiliar.
  - `hab_sec_009_rls_bypass_class.sql`: registra las 14 funciones nuevas con su base de autorización.
- **Concurrencia con dos sesiones reales** (`supabase/tests/hab515_c2_concurrency.sh`, job Supabase DB Tests): propuestas sobre el mismo saldo, misma clave en la misma unidad y en dos unidades distintas del condominio, aprobaciones simultáneas, reverso de pago contra aplicación y los dos órdenes de cierre de Tesorería.
- **Reversión de emergencia** (`supabase/tests/hab515_c2_rollback_rehearsal.sh`): éxito sin aplicaciones (y reaplicación de C2 sin perder firmas ni columnas de C1) y rechazo con aplicaciones contabilizadas.
- **Compatibilidad operativa de C1** (`e2e/scripts/run-base-financial-suite.sh`, job Financial E2E): el Worker, la web, el fixture y las pruebas financieras de la rama base se ejecutan sobre el esquema de C2.
- **E2E de escritura** (`financial-release-c2-credit-application.spec.ts`): propuesta por el Worker, aprobación independiente y reverso, con invariantes leídos de la base de datos.
- **API y web:** pruebas de rutas y recorridos (`receivables-c2-routes.test.ts` y `release-c2-journeys.dom.test.tsx`).

## Reversión

1. **Preferente: corrección compensatoria, sin tocar el esquema.**
   - Una aplicación aprobada por error se corrige con «Reversar» (`reverse_credit_application`).
   - Una propuesta pendiente se descarta.
   - Es lo que corresponde siempre que ya haya actividad financiera.
2. **Edge (Worker y Pages):** el rollback automático del workflow (#589) vuelve a la versión anterior.
   - El esquema C2 es compatible hacia atrás con el código de C1: las tablas y funciones nuevas quedan sin usar.
   - Las funciones sustituidas mantienen su firma y su comportamiento previo, más las guardas.
3. **Esquema (solo emergencia y con autorización del fundador):** `scripts/release/release-c2-rollback.sql`.
   - Restaura los cuerpos exactos anteriores de las 5 funciones sustituidas (incluido el cierre de conciliación).
   - Elimina triggers, funciones, tablas y la columna de C2.
   - Marca las 3 versiones como no aplicadas.
   - Se niega a ejecutarse si existe algún asiento de aplicación de saldo, porque eso ya es historia financiera.
   - Ejecutarlo después de verificar el respaldo previo a la migración.
