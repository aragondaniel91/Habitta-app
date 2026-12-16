# Cómo descargar una copia de los datos de tu condominio

Guía para la administración del condominio.

## Para qué sirve

Te deja guardar en tu propio archivo toda la información del condominio en Habitta:

- unidades y personas;
- cuotas, pagos y recibos;
- gastos, tesorería y presupuestos;
- comunicaciones, documentos y votaciones;
- los comprobantes y documentos originales.

Es una copia para consulta y respaldo propio. Habitta además hace sus propios respaldos técnicos de la plataforma. Esta copia no los reemplaza ni sirve para «cargar» los datos de nuevo en Habitta.

## Quién puede hacerlo

La administración del condominio y el dueño de la cuenta. Contabilidad, la junta y los residentes no ven esta sección.

## Pedir una copia

1. Entra a **app.mihabitta.com** y abre **Configuración**.
2. Elige la pestaña **Respaldo y exportación de datos**.
3. Elige **qué exportar**:
   - **Exportación completa:** toda la información y todo el historial. Es la recomendada.
   - **Exportación personalizada:** elige los módulos (por ejemplo, solo *Pagos, recibos y comprobantes*) y, si quieres, un periodo.
     - El periodo filtra los movimientos: pagos, cuotas, gastos y movimientos de tesorería.
     - Las unidades y las personas van siempre completas.
4. Elige el **formato**:
   - **Excel:** un libro con una hoja por tipo de información. Es lo más cómodo para leer.
   - **CSV:** para llevar los datos a otro sistema.
   - **Incluir comprobantes, soportes y documentos originales:** agrega los archivos tal como se subieron.
5. Pulsa **Preparar exportación**.

La copia aparece en el **Historial** como «En cola» y luego «Preparando». Cuando esté **Lista**, pulsa **Descargar**. Suele tardar unos minutos.

## Qué recibes

Un archivo ZIP con:

- **LEEME.txt** (o **README.txt** si elegiste inglés): cómo leer el resto y cuántos registros hay de cada cosa.
- **El libro de Excel**, en el idioma que elijas (español o inglés):
  - Cada hoja lleva título, condominio, fecha de generación, periodo y zona horaria; el encabezado queda fijo y con filtros.
  - Muestra nombres en lugar de identificadores: la unidad, la persona, el concepto, la cuenta, el documento o quién hizo cada cosa.
  - Los roles, estados y categorías aparecen en palabras; los importes con su moneda, las alícuotas en %, y las fechas y horas en la hora del condominio.
  - La hoja **Resumen** cuenta los registros.
  - La hoja **Diccionario** explica cada columna y dice qué columna técnica del CSV le corresponde.
- **datos/:** los archivos CSV.
- **archivos/:** los comprobantes y documentos originales, en una carpeta por tipo y por registro.
- **manifest.json y SHA256SUMS.txt:** un índice técnico y las huellas de cada archivo. Sirven para comprobar que la copia está completa y no cambió.

Consejos para leerlo:

- En el Excel lees nombres. Los **CSV** son la versión técnica para llevar los datos a otro sistema: conservan el identificador de cada registro y columnas como `unit_id` que señalan el registro relacionado, con los códigos tal como están guardados.
- Si una persona ya no tiene vínculo con el condominio, el Excel lo indica («Cuenta sin vínculo actual con el condominio») en lugar de mostrar su nombre.
- Los importes van con todos sus decimales y con su moneda. Nunca se suman monedas distintas.
- Si un texto empieza por `=`, `+`, `-` o `@`, en los CSV verás un apóstrofo delante; en Excel se guarda como texto. Es una protección para que la hoja de cálculo no lo ejecute como fórmula.

## Exportación programada

En la misma página puedes pedir que Habitta prepare la copia automáticamente:

- **Semanal:** elige el día.
- **Mensual:** elige un día del 1 al 28.

La copia queda en el historial para descargarla. Si quien la programó deja de administrar el condominio, la programación se suspende y hay que guardarla de nuevo.

## Cuidados

- **Datos personales.** La copia contiene datos personales de propietarios y residentes. Guárdala en un lugar seguro y compártela solo con quien deba verla.
- **Vencimiento.** La descarga vence a los **7 días**; después prepara una nueva. Solo funciona con la sesión de la administración: no hay enlaces públicos.
- **Tamaño del Excel.** Un Excel admite hasta 60.000 filas en total. Si pides solo Excel, puedes marcar «Si el Excel superara las 60.000 filas, entregar los datos en CSV». Sin esa opción, una exportación más grande no se genera y el historial te explica qué hacer. El historial siempre dice en qué formato se entregó.
- **Límite.** Puedes preparar hasta 5 copias al día por condominio, y solo una a la vez. Mientras una se prepara, el botón «Preparar exportación» queda desactivado y la verás en el historial.

## Si algo falla

- **«Hay demasiados registros»:** elige menos módulos o un periodo más corto.
- **«No se pudo preparar» o «Falló tres veces»:** escríbenos desde **Configuración > Perfil del condominio > Soporte de Habitta**.
- **Archivos no disponibles:** el índice dice cuáles y por qué. Por ejemplo, un comprobante eliminado por la política de conservación.
