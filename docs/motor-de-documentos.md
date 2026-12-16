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

Revisión completa de la Web App y de Super Admin (diciembre de 2026). Toda exportación de información estructurada pasa por el motor y se ofrece en PDF, Excel y CSV mediante el componente común `DocumentExport`.

| Pantalla                                              | Documento                                       | Ruta                                                                                         |
| ----------------------------------------------------- | ----------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Cuentas por cobrar › Estado de cuenta de la unidad    | Estado de cuenta (periodo en pantalla)          | `GET /v1/condominiums/:id/units/:unitId/account-statement/export?format=&from=&to=`          |
| Cuentas por cobrar › Estado de cuenta (cajón)         | Estado de cuenta                                | `GET /v1/condominiums/:id/units/:unitId/statement/export?format=`                            |
| Pagos › Recibo                                        | Recibo de pago (marca los reversados)           | `GET /v1/condominiums/:id/payments/:paymentId/receipt/export?format=`                        |
| Tesorería › Libro auxiliar                            | Libro auxiliar (cuenta y periodo en pantalla)   | `GET /v1/condominiums/:id/treasury/accounts/:accountId/ledger/export?format=&from=&to=`      |
| Reportes › Reporte financiero                         | Reporte financiero (todas las monedas)          | `GET /v1/condominiums/:id/reports/financial/export?format=&months=`                          |
| Reportes › Cargos vs cobros                           | Cargos y cobros por mes                         | `GET /v1/condominiums/:id/reports/panels/export?panel=monthly&format=&currency=&months=`     |
| Reportes › Antigüedad de saldos                       | Antigüedad de saldos                            | `GET /v1/condominiums/:id/reports/panels/export?panel=aging&format=&currency=&months=`       |
| Reportes › Estados del período                        | Estados de pago                                 | `GET /v1/condominiums/:id/reports/panels/export?panel=statuses&format=&currency=&months=`    |
| Reportes › Desempeño de cobranza                      | Cobranza por unidad                             | `GET /v1/condominiums/:id/reports/panels/export?panel=units&format=&currency=&months=`       |
| Reportes › Exportación contable (administración y contabilidad) | Auxiliar de CxC, bancos y saldos aplicados | `GET /v1/condominiums/:id/reports/accounting-export/export?format=&from=&to=`            |

Se mantienen por compatibilidad `ledger.csv`, `ledger.xlsx`, `reports/financial.xlsx` y `reports/accounting-export.xlsx`; usan el mismo motor.

**Paneles de Reportes.** El servidor lee las mismas fuentes que la pantalla con el token de la persona:

- unidades, saldos de cuotas y todos los pagos, con el mismo tope de 50.000 filas;
- la RPC de antigüedad.

Después aplica las mismas reglas que `apps/web/src/lib/reports.ts`, con la moneda y el período elegidos y con decimales exactos. Las pruebas de `report-panels.test.ts` usan los mismos datos que las de la pantalla. Ya no queda ningún CSV generado en el navegador.

**Totales.**

- Estados de cuenta, recibo, libro auxiliar, reporte financiero y paneles: con totales por moneda.
- Exportación contable: sin totales por tabla. Mezcla débitos y créditos de varias monedas por asiento, y una suma sin separar dirección y moneda no tendría sentido contable.

### Excepciones justificadas

| Descarga                                                                 | Por qué no pasa por PDF, Excel y CSV                                                                                                                                                             |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Exportación de datos (Configuración › Respaldo y exportación de datos)  | Es un paquete para conservar o migrar toda la información. Usa ZIP con un Excel (generado por el motor), un CSV por conjunto, los archivos originales, el manifiesto y las sumas SHA-256. Un PDF de hasta 100.000 filas por conjunto no sería legible, y el ZIP es necesario para incluir los originales. Se prepara en segundo plano con progreso, reintentos y vencimiento. |
| Documentos, comprobantes, soportes y adjuntos (Documentos, Pagos, Gastos, Solicitudes, Anuncios, Gobernanza, Mantenimiento) | Son archivos originales subidos por las personas. Se entregan tal como se subieron, sin conversiones. Convertirlos alteraría la evidencia y su huella. |
| Plantillas del importador CSV (Comunidad › Importar personas)                 | No exportan información: son el formato de entrada que el importador espera. Un PDF o un Excel no se pueden volver a importar sin pasos intermedios.                                              |
| Super Admin                                                              | No tiene ninguna exportación de información: no hay descargas, CSV ni impresión. La pestaña «Exportaciones de clientes» solo muestra el estado y el tamaño, nunca el contenido, por diseño. |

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

## Exportación que fallaba tras tres intentos

En la vista previa de VM1 (PostgREST 14.7) cada intento terminaba en `export_generation_failed` sin ningún error en PostgreSQL:

- `service_record_data_export_upload_v1` y `service_mark_data_export_expired_v1` devuelven `void`, y PostgREST 12 o superior las responde con **204 sin cuerpo**;
- `serviceRpc` leía siempre la respuesta como JSON (`SyntaxError: Unexpected end of JSON input`), justo después de registrar la subida, y el trabajo se reintentaba hasta fallar;
- las pruebas no lo detectaban porque su PostgREST simulado respondía `null` con 200.

Ahora `serviceRpc` acepta respuestas vacías, la prueba de regresión simula el 204 real y el log `data_export_failed` incluye la causa original (tipo de error, o la RPC con su estado HTTP y su código), nunca datos de las filas.

## Estándar del Excel de la exportación de datos

La exportación integral (Configuración › Respaldo y exportación de datos) sigue un mismo estándar en sus 57 conjuntos de los 12 módulos. El libro se escribe con el mismo `XlsxWorkbook` del motor y su vista está en `apps/api/src/data-export/presentation.ts`.

**Idioma.** Se elige al pedir la exportación o en la programación (español o inglés; `language` en la tarea y en la programación). Cambian los encabezados, los valores, los títulos, las hojas «Resumen»/«Summary» y «Diccionario»/«Dictionary», y la guía (`LEEME.txt`/`README.txt`). Los CSV y el manifiesto no cambian.

**Cada hoja:**

- título del conjunto, descripción, condominio, fecha y hora de generación, periodo y zona horaria;
- encabezado con estilo, fijo y con filtro; anchos medidos sobre el contenido; impresión ajustada al ancho.

**Cada columna:**

| Contenido | En el Excel | En el CSV |
| --- | --- | --- |
| Referencia a otro registro (`unit_id`, `person_id`, `concept_id`, `account_id`…) | Nombre o descripción del registro: código de la unidad, nombre de la persona, concepto, cuenta, documento | Identificador |
| Cuenta de Habitta (`created_by`, `approved_by`, `user_id`…) | Nombre de la persona | Identificador |
| Rol, estado, categoría, tipo, evento | En palabras, en el idioma elegido | Código |
| Importe | Número exacto con su moneda en el formato | Texto decimal exacto |
| Alícuota, quórum, tasa de recargo | Número exacto con `%` (no se divide entre 100) | Texto decimal exacto |
| Fecha / fecha y hora | Fecha real; las horas en la zona horaria del condominio (o UTC, rotulado, si no tiene) | ISO 8601 en UTC |
| Sí/No, JSON | «Sí»/«No»; detalle legible «Clave: valor» | `true`/`false`; JSON |
| Identificador propio, condominio, huella, versión del registro | No se muestran (la hoja «Diccionario» indica que están solo en el CSV) | Sí |

**Nombres resueltos de forma segura.** El Worker indica qué columnas son referencias (`p_refs` de `service_data_export_page_v1`) y PostgreSQL devuelve las etiquetas de cada fila (`habitta_internal.data_export_label`):

- cada búsqueda filtra por el condominio de la tarea; un registro de otro condominio no se resuelve nunca;
- solo devuelve nombres, códigos, títulos, fechas e importes, nunca correos ni teléfonos;
- una cuenta se nombra solo si es una persona del condominio o un miembro actual del condominio o de su organización; si no, el Excel dice «Cuenta sin vínculo actual con el condominio»;
- una columna excluida de la exportación no se resuelve, porque solo se leen columnas presentes en la fila;
- los pagos en borrador siguen sin aparecer.

Las pruebas `presentation.test.ts` recorren los 57 conjuntos tal como los listó una exportación real (`presentation.fixture.ts`): toda columna tiene encabezado en los dos idiomas y ninguna referencia llega al Excel como identificador.

**Relación de las solicitudes.** `request_id` sigue en la lista global de columnas excluidas, porque en otras tablas es una clave de idempotencia (versiones de presupuesto, aplicaciones de saldo a favor). El catálogo admite una excepción por conjunto (`kept_columns`, limitada por restricción a `request_id`), usada solo en `solicitudes_comentarios` y `solicitudes_adjuntos`, donde `request_id` es la clave foránea `(request_id, condominium_id)` hacia la solicitud:

- en el CSV se conserva el identificador de la solicitud;
- en el Excel aparece la columna «Solicitud» con su número y asunto (`SR-2026-000123 · Filtración en el lobby`), resuelta dentro del condominio;
- pgTAP comprueba que se conserva donde es una relación, que sigue excluida donde es una clave de idempotencia y que una solicitud de otro condominio no se resuelve.
