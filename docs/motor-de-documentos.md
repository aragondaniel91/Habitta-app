# Motor unificado de documentos (PDF, Excel y CSV)

Todas las descargas de Habitta generadas a partir de datos pasan por un único motor en el Worker (`apps/api/src/documents/`). Los documentos originales que suben las personas (comprobantes, soportes, documentos de la comunidad) se descargan tal como se subieron, sin conversiones.

## Cómo funciona

1. **Datos autoritativos.** Cada módulo lee sus datos con la misma RPC o consulta que usa la pantalla, con el token de la persona. La autorización y el aislamiento por condominio los sigue decidiendo PostgreSQL: quien no puede ver un estado de cuenta tampoco puede descargarlo.
2. **Documento estructurado.** El módulo convierte esos datos en un `DocumentSpec` (`documents/model.ts`):
   - título, condominio y periodo;
   - bloques de campos;
   - tablas con columnas tipadas (texto, importe, número, fecha);
   - totales.
3. **Tres formatos de un mismo documento.** `renderDocument(spec, formato)` produce:
   - **PDF** (`pdf.ts`, `pdf-document.ts`):
     - A4 vertical u horizontal, con membrete (condominio, título, periodo y fecha de generación).
     - Tablas con encabezado repetido en cada página, filas alternas y totales por moneda.
     - Pie con «Página X de Y».
     - Texto real en Helvetica, que se puede seleccionar y buscar: nunca capturas de pantalla ni `window.print()`.
   - **Excel** (`xlsx.ts`):
     - Bloque de título y encabezado con estilo, fijo y con filtros.
     - Anchos de columna medidos sobre el contenido.
     - Fechas reales (`dd/mm/aaaa`) e importes numéricos con su moneda en el formato (`"USD "#,##0.00`).
     - Totales por moneda en negrita, una hoja por tabla más «Resumen».
     - Impresión ajustada al ancho con el encabezado repetido.
   - **CSV:**
     - UTF-8 con BOM, valores exactos legibles por máquina (decimales con punto, fechas ISO) y sin filas de totales.
     - Si el documento tiene varias tablas, se entrega un ZIP con un CSV por tabla.
4. **Respuesta común.** `documentResponse` envía:
   - `Content-Disposition` con el nombre en UTF-8, `Content-Length` (para el progreso) y `Cache-Control: no-store`;
   - el error `413` con un código que la web explica (por ejemplo, `pdf_too_large` sugiere Excel).

En la web, `components/DocumentExport.tsx` es el único control de descarga:

- un botón por formato;
- progreso mientras se genera y se descarga;
- un mensaje claro con **Reintentar** si falla;
- confirmación con el nombre del archivo guardado.

## Precisión financiera

- Los importes viajan como texto decimal desde PostgreSQL y se suman con enteros escalados (`documents/decimal.ts`), nunca con coma flotante.
- Los totales se calculan por moneda: nunca se suman monedas distintas.
- En Excel el valor exacto se escribe tal cual en la celda; el formato solo decide cómo se ve.
- Protección contra fórmulas:
  - CSV: un texto que empieza por `=`, `+`, `-` o `@` lleva un apóstrofo delante;
  - Excel: es una celda de texto con `quotePrefix`.

## Inventario de exportaciones

| Módulo                | Dónde                                              | Formatos                                  | Ruta                                                                                     |
| --------------------- | -------------------------------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------- |
| Estado de cuenta      | Cuentas por cobrar › Estado de cuenta de la unidad | PDF, Excel, CSV                           | `GET /v1/condominiums/:id/units/:unitId/account-statement/export?format=&from=&to=`      |
| Estado de cuenta      | Cuentas por cobrar › Estado de cuenta (cajón)      | PDF, Excel, CSV                           | `GET /v1/condominiums/:id/units/:unitId/statement/export?format=`                        |
| Recibo de pago        | Pagos › Recibo                                     | PDF                                       | `GET /v1/condominiums/:id/payments/:paymentId/receipt/export?format=pdf`                 |
| Libro auxiliar        | Tesorería › Libro auxiliar                         | PDF, Excel, CSV                           | `GET /v1/condominiums/:id/treasury/accounts/:accountId/ledger/export?format=&from=&to=`  |
| Reporte financiero    | Reportes                                           | PDF, Excel, CSV (ZIP)                     | `GET /v1/condominiums/:id/reports/financial/export?format=&months=`                      |
| Exportación contable  | API (sin pantalla todavía)                         | PDF, Excel, CSV (ZIP)                     | `GET /v1/condominiums/:id/reports/accounting-export/export?format=&from=&to=`            |
| Exportación de datos  | Configuración › Respaldo y exportación de datos    | ZIP con Excel, CSV, originales y manifiesto | Tarea programada del Worker (`data-export/worker.ts`)                                  |

Se mantienen por compatibilidad `ledger.csv`, `ledger.xlsx`, `reports/financial.xlsx` y `reports/accounting-export.xlsx`; ahora usan el mismo motor.

**Pendiente de migrar:** las descargas CSV por sección de la página de Reportes («Descargar detalle», mensual, antigüedad y estados) se siguen calculando en el navegador a partir de los datos ya cargados.

## Librerías evaluadas

| Opción                       | Workers                         | Motivo                                                                                                                                                       |
| ---------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Propio (elegido)**         | Sí, sin dependencias            | Sigue el criterio del XLSX y el ZIP que el proyecto ya generaba sin dependencias. Escribe en streaming comprimido (poca memoria) y solo usa `CompressionStream`, nativo en Workers. |
| pdf-lib                      | Sí                              | Sin mantenimiento desde 2021. Con las fuentes estándar tiene la misma limitación WinAnsi. No reduce el trabajo de paginación y tablas, que es lo que importa. |
| jsPDF / pdfmake              | Parcial                         | Pensadas para el navegador. pdfmake añade varios MB de código y fuentes al Worker.                                                                                  |
| ExcelJS / SheetJS            | ExcelJS no; SheetJS sí          | ExcelJS depende de APIs de Node. SheetJS construye el libro completo en memoria y su versión de npm está desactualizada.                                     |
| Navegador headless, Python u otro servicio | No            | Nueva infraestructura sin una necesidad demostrada.                                                                                                          |

**Límites conocidos del PDF:**

- Usa las fuentes estándar Helvetica con codificación WinAnsi. Cubre todo el español y Europa occidental; un carácter fuera de ese juego se sustituye por su letra base o por `?`.
- Un PDF admite hasta 6.000 filas. Por encima, la web propone Excel o CSV.

## Rendimiento medido

Datos sintéticos generados en VM1 con Node 24 y `--expose-gc`. «Pico» es el aumento de memoria durante la generación.

| Documento                                          | Tiempo | Tamaño | Pico    |
| -------------------------------------------------- | ------ | ------ | ------- |
| Estado de cuenta, 1.200 movimientos, PDF (37 págs.) | 0,09 s | 78 KB  | +11 MB  |
| Libro auxiliar, 3.000 filas, PDF (104 págs.)        | 0,14 s | 202 KB | +21 MB  |
| Reporte, 5.000 filas, PDF (167 págs.)               | 0,53 s | 343 KB | +36 MB  |
| Reporte, 20.000 filas, Excel                        | 0,31 s | 1,3 MB | +32 MB  |
| Exportación de datos, 12 conjuntos y 60.000 filas   | 1,8 s  | 7,6 MB | +44 MB  |
| La misma exportación antes del motor (`9335881f`)   | 2,4 s  | 47 MB  | +181 MB |

La exportación de datos anterior superaba los 128 MB de memoria de un Worker en volúmenes así. Ahora:

- los CSV y las hojas de Excel se comprimen mientras se escriben;
- la suma SHA-256 de cada CSV se calcula sobre la marcha.

## Exportación que quedaba «En cola»

Hubo dos causas, ambas corregidas:

1. **Producción.** La tarea programada del Worker agrupaba sus cuatro trabajos con `Promise.all`:
   - si uno fallaba (por ejemplo, la publicación de anuncios), el runtime daba la tarea por terminada y cortaba la exportación antes de reclamarla;
   - ahora se usa `Promise.allSettled` (`scheduled-jobs.ts`) y cada fallo queda registrado como `scheduled_job_failed`.
2. **Vista previa.** `scripts/preview/preview.sh` llamaba a `/__scheduled`:
   - con wrangler 4 esa ruta responde 404, y el bucle ocultaba el error;
   - ahora usa `/cdn-cgi/handler/scheduled`, se detiene si la primera llamada falla y registra cada llamada en `logs/scheduler.log`.
