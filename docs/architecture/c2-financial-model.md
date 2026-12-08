# Release C2: modelo financiero y preparación para contabilidad (Epic #515, puntos 13, 25 y 30)

Estado: implementado en la rama `feat/release-c2-515`. El módulo contable (partida doble) **no** se construye en C2. Este documento fija las decisiones de C2 que permiten incorporarlo después sin rehacer el sistema financiero.

## 1. Tres subsistemas separados (T3)

| Subsistema | Registro de origen | Qué representa | Qué no hace |
|---|---|---|---|
| **Cuentas por cobrar (CxC)** | `receivable_items` + `receivable_ledger_entries` (inmutable) | Lo que cada unidad debe y lo que ya se aplicó, por moneda | No es un libro de bancos ni un mayor |
| **Tesorería** | `treasury_movements` (inmutable), `treasury_reconciliations` | El dinero que entra o sale de cada cuenta bancaria o caja, en la moneda de esa cuenta | No reconoce deuda ni ingresos |
| **Contabilidad (futura)** | Todavía no existe | Diario, mayor, balances | — |

Los pagos aprobados conectan CxC y Tesorería: la aplicación del pago se refleja en CxC y la cuenta receptora en Tesorería. Ninguno de los dos subsistemas lleva saldos mezclados de varias monedas (T4).

## 2. Saldo a favor y su aplicación (punto 13)

- **Saldo disponible de una unidad:** son los asientos de CxC sin cargo asociado (`receivable_item_id is null`): remanentes de pagos, saldos iniciales acreedores y sus reversos. Es la misma fuente que ya usaba HAB-519; no se creó un segundo saldo.
- **Aplicar un saldo** es una **reclasificación dentro de CxC**, no un ingreso:
  - un asiento `credit_application` **débito** sobre el saldo de la unidad (en la moneda del saldo);
  - un asiento `credit_application` **crédito** sobre el cargo (en la moneda del cargo);
  - los dos apuntan a la aplicación (`credit_application_id`).

  No se crea un pago, ni un recibo, ni un movimiento de Tesorería.
- **Flujo controlado (C1, C4):**
  - administración o contabilidad propone (`propose_credit_application`);
  - otra persona autorizada aprueba con las reglas de pagos de HAB-629 (`payment_approval_block_reason`);
  - además, nadie aprueba una aplicación sobre una unidad de la que es propietario u ocupante;
  - el residente propietario puede solicitarla (`request_credit_application`).
- **Sin doble consumo (C3):**
  - la aprobación bloquea la fila de la unidad y vuelve a comprobar en ese momento el saldo y lo pendiente de cada cargo;
  - las propuestas pendientes cuentan como comprometidas al proponer;
  - las claves de idempotencia evitan duplicados.
- **Correcciones:** solo mediante reversos compensatorios de los dos asientos.
  - Reversar un pago cuyo saldo ya se aplicó se rechaza (`payment_credit_already_applied`).
  - Reversar un cargo que recibió saldo se rechaza (`receivable_has_active_credit_application`).
  - En ambos casos hay que reversar antes la aplicación.
- **Monedas (M1–M3):**
  - Aplicar un saldo a un cargo en otra moneda solo es posible si el condominio activó tasas aprobadas y existe una tasa aprobada vigente.
  - La vigencia se resuelve en este orden:
    1. regla propia del condominio por moneda;
    2. vigencia por defecto de la fuente oficial (catálogo `exchange_rate_sources`, por ejemplo BCV para VES con 1 día);
    3. límite general de la política.
  - Esa misma vigencia rige ahora para los pagos en otra moneda.
  - Los importes se redondean al céntimo y el remanente queda en la moneda de origen.
  - Las ganancias y pérdidas cambiarias quedan fuera de C2.

## 3. Cuentas por cobrar (punto 30)

| Concepto | Definición |
|---|---|
| Deuda bruta | Suma del importe original de los cargos no reversados |
| Aplicaciones | Lo que pagos, saldos y ajustes ya cubrieron de esa deuda |
| Deuda pendiente | Deuda bruta − aplicaciones |
| Créditos disponibles | Saldo de la unidad sin aplicar |
| Posición neta | Deuda pendiente − créditos disponibles |

- **Antigüedad:** se calcula con la regla común de HAB-365 y los tramos existentes; los recargos mantienen sus reglas.
- **Quién ve qué (X1):** el detalle por unidad y por persona lo ven administración, contabilidad y revisión de pagos (`can_read_receivables`). La junta recibe solo los agregados (`get_receivables_overview`).
- **Recordatorios (X3):** usan el canal de notificaciones existente, con un envío por cargo y por día.
- **Resumen existente:** en `get_receivables_summary`, los dos asientos de una aplicación en la misma moneda no inflan los débitos ni los créditos acumulados.

## 4. Tesorería (punto 25)

- **Conciliaciones cerradas (T1):** no se pueden modificar (trigger `treasury_closed_reconciliation_guard`).
- **Cierre de períodos:** un movimiento manual no puede fecharse dentro de un período cerrado; la corrección se registra en un período posterior.
- **Asientos tardíos:** los movimientos de origen sistema (pagos, gastos, reversos) conservan sus reglas de fecha. Si alguno cae en un período ya cerrado, el libro auxiliar lo marca como «registrado tras el cierre».
- **Libro auxiliar (T2, `get_treasury_account_ledger`):** muestra, por cuenta:
  - saldo inicial, movimientos con saldo acumulado y saldo final;
  - el documento de origen de cada movimiento y si está conciliado.

  Se exporta a CSV, con protección contra fórmulas, y a XLSX.
- **Exportación contable (`/reports/accounting-export.xlsx`):** contiene tres hojas independientes:
  - auxiliar de CxC;
  - bancos;
  - saldos aplicados.

  Cada fila lleva el identificador de su documento de origen. No es un mayor contable.

## 5. Preparación para el módulo contable (sin implementarlo)

El módulo futuro (plan de cuentas configurable, diario, mayor, auxiliares, balance de comprobación, balance general, estado de resultados, cierres de período e integraciones) podrá **contabilizar desde los documentos de origen** sin reinterpretar la historia:

1. **Cada hecho financiero tiene un documento de origen inmutable con identificador estable:**
   - cargo (`receivable_items`);
   - pago aprobado (`payments` + `payment_receipts`);
   - aplicación de pago (`payment_allocations`);
   - aplicación de saldo (`credit_applications`);
   - movimiento bancario (`treasury_movements`);
   - gasto (`expenses`).
2. **Los asientos de los subledgers no se modifican.** Las correcciones son documentos nuevos (reversos), así que el diario podrá contabilizarlas como asientos inversos con referencia al original (`reversal_of_entry_id`, `reversal_of`).
3. **Cada tipo de asiento de CxC tiene un significado contable inequívoco**, por lo que la correspondencia con cuentas se configura sin inferencias:

   | Tipo de asiento | Significado contable |
   |---|---|
   | `charge` | Ingreso devengado contra CxC |
   | `payment_credit` con cargo | Cobro aplicado |
   | `payment_credit` sin cargo | Anticipo de cliente |
   | `credit_application` | Anticipo de cliente → CxC |
   | `late_fee_charge` | Ingreso por recargos |
   | `reversal` | Reverso del asiento original |

4. **La aplicación de saldo no toca Tesorería.** El diario la tratará como reclasificación, sin efecto en caja y sin ingreso.
5. **Moneda y tasa** quedan guardadas en cada documento: la tasa aprobada que se usó (`exchange_rate_id`, `receivable_per_credit_rate`) y la moneda de cada asiento. La valoración en moneda funcional y la diferencia cambiaria podrán calcularse después sin ambigüedad.
6. **Idempotencia para la contabilización futura:** un motor de contabilización puede registrar `(source_type, source_id)` como clave única de cada asiento de diario. Volver a procesar no duplica, porque los documentos de origen no cambian.
7. **Cierre contable:** el cierre de conciliaciones de Tesorería (T1) ya fija los períodos bancarios. El cierre contable futuro será un control adicional sobre el diario y no altera estos subledgers.

Lo que **no** existe en C2, a propósito:
- plan de cuentas;
- diario;
- mayor;
- estados financieros;
- devoluciones externas de saldos;
- transferencia de saldos entre unidades (C5).
