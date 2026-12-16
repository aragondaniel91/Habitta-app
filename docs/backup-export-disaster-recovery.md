# Respaldo, exportación de datos y recuperación ante desastres

Este documento reúne la política de respaldos y continuidad operativa de Habitta. Indica qué está implementado, qué está verificado y qué depende de configuración o autorización externa. Lo complementan:

- [Runbook de recuperación ante desastres](runbooks/disaster-recovery.md): recuperación global, por condominio y de documentos.
- [Respaldo y restauración de la base de datos](runbooks/database-backup-restore.md): el respaldo lógico y el ensayo de restauración.
- [Qué restaura el ensayo y qué recrea la plataforma](disaster-recovery.md).
- [Guía de exportación para administradores](guides/exportacion-de-datos-administradores.md).
- [Guía de Super Admin: Respaldo y recuperación](guides/super-admin-respaldo-y-recuperacion.md).

## Tres cosas distintas

| | Para quién | Qué es | Qué **no** es |
| --- | --- | --- | --- |
| **Exportación de datos** | Administración del condominio | Una copia legible de la información del condominio: Excel, CSV, archivos originales, un manifiesto y una guía. | No es un respaldo técnico. No puede importarse de vuelta sobre la información financiera. |
| **Respaldo técnico** | Habitta | Copias cifradas de PostgreSQL (con Auth) y de los archivos de R2, verificadas y registradas como evidencia. | No es una copia por cliente. No sirve para restaurar en producción sin pasar antes por un entorno aislado. |
| **Recuperación ante desastres** | Habitta | El procedimiento para volver a poner Habitta, un condominio o un documento en su estado correcto, con autorización y evidencia. | No es un botón. La consola registra los pasos; la ejecución sigue el runbook. |

Un Excel nunca sustituye un respaldo técnico. Le falta Auth, el esquema, las reglas RLS, el historial completo y la integridad referencial.

## Estado

**Implementado:** está en el código de este candidato.
**Verificado:** probado con pruebas automatizadas sobre datos sintéticos (ver [Evidencias](#evidencias)).
**Requiere autorización:** hay que configurar algo fuera del repositorio, con costo o con acceso a producción.

| Capacidad | Implementado | Verificado | Requiere autorización o configuración |
| --- | --- | --- | --- |
| Exportación completa y personalizada (XLSX, CSV, ZIP con originales, manifiesto) | Sí | Pruebas del Worker y pgTAP en CI | Desplegar la migración y el Worker (release autorizado) |
| Historial, estado, programación semanal o mensual y descargas privadas que vencen | Sí | Pruebas de interfaz y pgTAP en CI | — |
| Respaldo diario cifrado de PostgreSQL y Auth (`database-backup.yml`) | Ya existía (HAB-153/417) | Ensayos previos documentados en Meta-Brain | — |
| Registro de cada respaldo, fallo y ensayo como evidencia | Sí | pgTAP en CI y contratos de los flujos | Se activa al desplegar la migración |
| Copia mensual (`monthly/`) conservada 12 meses | Sí | Contrato del flujo | Regla de ciclo de vida en R2 (`scripts/backup/configure-r2-lifecycle.sh`) |
| Comprobación de que R2 aplica la retención declarada | Sí | Pruebas del verificador | Que el token de Cloudflare pueda leer la configuración del bucket |
| Respaldo cifrado de los archivos de R2 y comparación con la base de datos (`object-storage-backup.yml`) | Sí | Pruebas del comparador y contratos del flujo | **Credenciales S3 de R2** (`R2_BACKUP_ACCESS_KEY_ID`, `R2_BACKUP_SECRET_ACCESS_KEY`) |
| Copia independiente fuera de Cloudflare, verificada al releerla | Sí | Contrato del flujo | **Cuenta y bucket externos con bloqueo de objetos**, más 5 secretos `OFFSITE_*` |
| Recuperación selectiva de un condominio (solo inserta lo que falta) | Sí | pgTAP en CI con un borrado sintético | Producción: solicitud autorizada en Super Admin |
| Recuperación de un documento desde el archivo cifrado | Sí | Contrato del script | Producción: solicitud autorizada |
| Super Admin: estado, historial, exportaciones, recuperación y política | Sí | Pruebas de interfaz | — |

**Aún no existe ninguna evidencia real** del respaldo de archivos, de la copia independiente ni de la retención. Super Admin lo muestra como «No verificable» hasta que los flujos lo registren en producción. Este documento no afirma que esas copias existan.

## Política operativa

Son objetivos iniciales, sujetos a verificación y aprobación definitiva. **No son garantías comerciales** hasta que pruebas reales las acrediten.

| Objetivo | Valor inicial | Qué lo aplica | Cómo se verifica |
| --- | --- | --- | --- |
| Respaldo de base de datos | Diario, 07:17 UTC | `database-backup.yml` | Fila `database` en Super Admin; alerta si supera el RPO + 2 h |
| Respaldo de archivos | Diario, 07:47 UTC | `object-storage-backup.yml` | Fila `objects` con la comparación contra la base de datos |
| Retención diaria | 30 días | Regla de ciclo de vida `daily/` en R2 | Comprobación de retención en cada respaldo |
| Retención mensual | 12 meses | Regla `monthly/` en R2 | Ídem |
| Copia independiente | Diaria, fuera de Cloudflare | Paso «independent storage» de ambos flujos | Releer la copia y comparar su SHA-256 |
| Exportaciones de clientes | Bajo demanda, o semanal o mensual configurable | Worker y base de datos | Historial del condominio y de Super Admin |
| Vigencia de las descargas | 7 días | Base de datos (`backup_settings.export_link_days`) | La descarga se niega al vencer y el Worker borra el archivo |
| Ensayo de recuperación | Trimestral (90 días) | `database-restore-drill.yml`, ejecutado por un operador | Alerta si el último ensayo supera el intervalo |
| RPO | 24 horas | Frecuencia del respaldo | RPO observado: edad del último respaldo y peor intervalo de 30 días |
| RTO | 4 horas | Runbook | RTO observado: duración del último ensayo aislado. No incluye la detección, la autorización ni el cambio de tráfico. |

Los valores se ven y se editan en **Super Admin > Respaldo y recuperación > Política**. Cada cambio queda en la auditoría de plataforma.

Cambiar la retención en Super Admin no cambia la regla de R2. La comprobación de retención compara ambas y alerta si difieren.

### PITR y cómo reducir el RPO

- **Hoy:** el RPO es de hasta 24 horas, porque el respaldo lógico es diario.
- **PITR de Supabase:** es un complemento de pago. Exige un plan y un tamaño de cómputo mínimos, y permite restaurar a cualquier segundo dentro de su ventana (RPO de minutos). Antes de contratarlo hay que confirmar el plan actual del proyecto y el precio vigente. **Requiere la autorización del fundador**; no se ha contratado nada.
- **Sin costo adicional:** se puede subir la frecuencia de `database-backup.yml` a cada 6 o 12 horas, lo que baja el RPO a 6 o 12 horas. El costo es más tiempo de ejecución de Actions y más almacenamiento en R2. Se cambia en una línea `cron`, pero hace falta decidir también la retención de esas copias.
- **Archivos:** el archivo diario de R2 deja hasta 24 horas de RPO para documentos y comprobantes. Una copia incremental, o replicación de eventos de R2, lo reduciría; queda como mejora posterior.

## Exportación de datos del condominio

**Dónde:** app.mihabitta.com > Configuración > **Respaldo y exportación de datos**. Está disponible en todos los planes, incluido el piloto gratuito.

**Permisos:**

- Pueden exportar la administración del condominio (`condominium_admin`) y el dueño de la organización.
- Contabilidad, junta, revisión de pagos y residentes no pueden.
- La base de datos decide el permiso en cada solicitud, cada descarga y cada ejecución programada. Si alguien pierde el rol, sus descargas dejan de funcionar al instante y sus exportaciones programadas se suspenden.

**Contenido:** 57 conjuntos de datos en 12 módulos. El catálogo está en `habitta_internal.data_export_datasets`.

- Estructura: condominio, edificios, unidades y ámbitos financieros.
- Personas, relaciones, propietarios, ocupantes, equipo y traspasos.
- Cuotas, emisiones, cobros recurrentes, libro de cuentas por cobrar, recargos, aplicación de saldos a favor y certificados de solvencia.
- Pagos, aplicaciones, recibos y comprobantes.
- Convenios de pago y sus cuotas.
- Gastos, categorías, proveedores y soportes.
- Tesorería: cuentas, movimientos, transferencias, conciliaciones y tasas de cambio.
- Presupuestos.
- Anuncios, solicitudes y sus adjuntos.
- Documentos y sus versiones.
- Votaciones y asambleas.
- Auditoría de pagos, gastos, tesorería y estructura.

**Formato:** un ZIP con:

- `LEEME.txt` (o `README.txt` en inglés): la guía de lectura en el idioma elegido.
- `<condominio>-datos.xlsx`: una hoja por conjunto, más «Resumen» y «Diccionario». Es la vista legible; ver «Estándar del Excel de la exportación» en `docs/motor-de-documentos.md`.
- `datos/*.csv`: UTF-8 con BOM, separados por comas.
- `archivos/<conjunto>/<id>/<nombre>`: los archivos originales.
- `manifest.json` y `SHA256SUMS.txt`.

**Manifiesto (`habitta-export/1`):**

- Fecha, alcance y periodo.
- Cantidad de registros esperada y obtenida por conjunto, con una advertencia si los datos cambiaron mientras se generaba.
- Columnas con su nombre técnico, su etiqueta y su tipo, la clave primaria y las relaciones entre conjuntos.
- Por cada archivo: verificado, con huella distinta, faltante o eliminado por la política de conservación.
- La huella de cada archivo del paquete.

**Garantías:**

- **Aislamiento.** El Worker nunca elige el condominio: lo toma de la tarea que reservó con su arrendamiento (`lease`). Cada consulta filtra por ese condominio en SQL.
- **Precisión.** Los importes viajan como texto decimal exacto y nunca pasan por coma flotante. Las monedas no se mezclan y las fechas conservan su tipo.
- **Borradores privados.** Un pago que un residente todavía prepara es privado (`payments_read`), y ni su comprobante ni sus eventos entran en la exportación hasta que lo envíe.
- **Nada interno.**
  - Las columnas de ubicación en almacenamiento, de idempotencia y las que parecen credenciales se excluyen en SQL, y la prueba pgTAP lo verifica en todos los conjuntos.
  - Única excepción: `request_id` se conserva en comentarios y adjuntos de solicitudes, donde es la relación con su solicitud (`kept_columns` del catálogo). En el resto de tablas sigue excluido.
  - Los identificadores (UUID) se conservan en los CSV y el manifiesto, porque son las relaciones entre conjuntos. El Excel muestra en su lugar el nombre del registro relacionado, resuelto en SQL solo dentro del condominio de la exportación.
- **Fórmulas.** Un texto que empieza por `=`, `+`, `-`, `@`, tabulador o retorno lleva un apóstrofo delante en el CSV; en el XLSX es una celda de texto con `quotePrefix`, que Excel mantiene como texto incluso al editarla. Los importes negativos siguen siendo números.
- **Rutas del ZIP.** Los nombres de archivo del cliente se reducen a un componente seguro: sin `..`, `/`, `\`, unidades ni caracteres de control.
- **Descargas privadas.** No hay URL pública ni firmada. La descarga pasa por el Worker con la sesión del usuario. La base de datos la autoriza y la audita, y verifica el condominio, el prefijo del objeto y el tamaño. La respuesta es `private, no-store`.
- **Generación asíncrona:**
  - La tarea cron del Worker reserva una exportación por ejecución y la escribe en R2 por partes, con el SHA-256 calculado al vuelo.
  - Solo puede haber una exportación en curso por condominio, y como máximo 5 manuales cada 24 horas.
  - Ambos rechazos son respuestas esperadas, no errores del servidor: la API responde **409** si ya hay una en curso y **429** (con `Retry-After`) al llegar al límite diario. El cuerpo conserva el código (`55P03`, `54000`) y la pista (`export_in_progress`, `export_daily_limit`) que la web traduce. Cancelar una exportación que ya empezó responde 409 (`export_not_queued`).
  - Cada conjunto admite hasta 100.000 registros. El Excel admite hasta 60.000 filas en total (60.000 cabe; 60.001 no). El Worker cuenta todos los conjuntos **antes** de escribir nada:
    - si cabe, entrega el Excel;
    - si no cabe y se pidió también CSV, entrega los CSV e informa que el Excel se omitió;
    - si no cabe, solo se pidió Excel y quien la pidió **aceptó** recibir CSV en ese caso (`csv_fallback`, en la solicitud o en la programación), entrega CSV;
    - si no hay alternativa aceptada, la exportación **falla** con `xlsx_too_large`, sin crear ningún objeto, y la web explica qué hacer.
  - Una exportación nunca termina con éxito sin sus datos tabulares. El formato entregado queda en el resumen (`summary.formats`, `summary.csv_fallback`), en el manifiesto (`delivered_formats`, `csv_fallback_accepted`, `csv_fallback_used`), en la guía y en el historial de la web.
- **Ciclo de vida de los archivos en R2.** Todo objeto queda referenciado en la base desde antes de existir hasta que se confirma su borrado:
  - la clave se registra **antes** de crear la subida (`pending_object_key`) y de nuevo con el identificador de la subida;
  - si falla la RPC que cierra la exportación (o su respuesta se pierde), el Worker **no** borra ni aborta el objeto completado: si el cierre se registró, el archivo es válido; si no, la RPC de fallo pasa la clave a la cola de huérfanos en la misma transacción;
  - si el Worker muere, la siguiente reserva pasa la clave abandonada a la cola;
  - la cola (`habitta_internal.data_export_orphan_objects`) es persistente: cada objeto se **arrienda** para borrarlo y la referencia solo se elimina cuando el Worker confirma el borrado (`service_settle_data_export_orphan_v1`); si R2 falla, queda con el error y se reintenta más tarde. Borrar una clave que ya no existe es correcto, así que repetir es inocuo;
  - una clave que pertenece a una exportación válida nunca se entrega para borrar ni se da por borrada;
  - una subida multiparte creada sin llegar a registrarse no deja objeto visible y R2 la aborta sola (regla de subidas incompletas);
  - si se borra el condominio, sus archivos de exportación pasan a la misma cola.

**Importación:** no existe ninguna ruta para importar una exportación sobre información financiera activa. Las importaciones que ya existen (personas, estructura y saldos iniciales) no cambian.

## Respaldos técnicos

- **Base de datos:**
  - `database-backup.yml` copia roles, esquema y datos de los esquemas propios, con Auth por separado.
  - Comprueba que no lleva esquemas gestionados por Supabase y cifra con AES-256-CBC/PBKDF2 antes de subir a `habitta-database-backups-prod`.
  - Ahora además:
    - guarda una copia mensual en `monthly/`;
    - copia a almacenamiento independiente y lo relee, si está configurado;
    - comprueba la retención de R2;
    - registra el resultado, éxito o fallo, en `platform_backup_runs`.
- **Archivos (nuevo):** `object-storage-backup.yml` hace lo siguiente:
  1. Copia todo `habitta-payment-proofs-prod`, menos `exports/`.
  2. Calcula el SHA-256 de cada objeto.
  3. Lo compara con las referencias de las siete tablas de adjuntos. Los comprobantes que borró la retención no cuentan como faltantes.
  4. Archiva y cifra, y sube a `objects/AAAA/MM/DD/`, más `monthly/objects/` el día 1 de cada mes.
  5. Registra solo cantidades: objetos, referencias, faltantes, huellas distintas y objetos sin referencia.
- **Evidencia:**
  - `platform_backup_runs` solo admite inserciones y únicamente la escribe el dueño de la base de datos desde los flujos. Ni siquiera el rol de servicio del Worker puede escribirla.
  - Si algo nunca se registró, Super Admin lo muestra como «No verificable», nunca como sano.
- **Configuración e infraestructura:**
  - El código, los flujos, `wrangler.jsonc` y las migraciones se recuperan del repositorio.
  - Los secretos viven en los entornos de GitHub y de Cloudflare, nunca en los respaldos.
  - La frase de cifrado debe guardarse también fuera de GitHub y de R2 (gestor de contraseñas del fundador). Sin ella, los respaldos no se pueden recuperar.
- **Protección contra borrado y pérdida del proveedor:** la copia independiente debe ir a un bucket con versionado y bloqueo de objetos (WORM). La credencial de escritura que usan los flujos no debe poder borrar. Ese diseño se configura en el proveedor externo y requiere autorización.

## Dependencias externas y autorizaciones pendientes

Nada de esto se ha contratado ni configurado.

1. **Credenciales S3 de R2** para el respaldo de archivos:
   - Un token de API de R2 con lectura de `habitta-payment-proofs-prod` y escritura en `habitta-database-backups-prod`.
   - Secretos `R2_BACKUP_ACCESS_KEY_ID` y `R2_BACKUP_SECRET_ACCESS_KEY` en el entorno `production-backup`.
   - Costo: almacenamiento de R2 por GB y mes. Con 30 copias diarias completas, el volumen es unas 30 veces el tamaño del bucket.
2. **Almacenamiento independiente** fuera de Cloudflare:
   - Un servicio compatible con S3 y con bloqueo de objetos, por ejemplo Backblaze B2 o AWS S3.
   - Secretos `OFFSITE_S3_ENDPOINT`, `OFFSITE_S3_BUCKET`, `OFFSITE_S3_REGION`, `OFFSITE_ACCESS_KEY_ID` y `OFFSITE_SECRET_ACCESS_KEY` en `production-backup`.
   - Costo: almacenamiento y operaciones del proveedor.
3. **Reglas de retención en R2:** `scripts/backup/configure-r2-lifecycle.sh` (por defecto en modo de prueba, sin cambios).
4. **Lectura de la configuración del bucket:** el `CLOUDFLARE_API_TOKEN` del entorno `production-backup` debe poder leerla para que la comprobación de retención pase.
5. **PITR de Supabase:** opcional y de pago (ver arriba).
6. **CPU del Worker:** una exportación grande puede superar el límite de CPU de la tarea cron. En ese caso falla con «Falló tres veces», sin cortar datos.
   - Subir `limits.cpu_ms` en `wrangler.jsonc` es un cambio de configuración con posible costo.
   - No se cambió.
7. **Despliegue:**
   - La migración `20261213120000_bdr_data_export_backup_recovery.sql` y el Worker se aplican en el release autorizado.
   - Desarrollo y producción comparten el proyecto Supabase, así que aplicar la migración exige la autorización de producción.

## Evidencias

**Pruebas automatizadas sobre datos sintéticos.** Nada toca producción.

- **`supabase/tests/bdr_data_export_backup_recovery.sql`** (pgTAP, 87 aserciones, ejecutado en CI):
  - Aislamiento: ni el nombre ni el identificador del condominio B aparecen en la exportación de A.
  - Columnas excluidas en todos los conjuntos.
  - Importes exactos.
  - Permisos y revocación.
  - Validación de solicitudes, una exportación en curso por condominio y límite diario.
  - Arrendamiento, reintentos y abandono tras 3 intentos.
  - Limpieza de subidas parciales tras una caída.
  - Descarga auditada y su vencimiento.
  - Programación y suspensión.
  - Evidencia inalterable, que no puede forjar ni el rol de servicio.
  - RPO y RTO observados.
  - Flujo de autorización de recuperación.
  - Recuperación selectiva sobre un borrado sintético: solo inserta lo que falta, conserva lo posterior, no toca el condominio B, las invariantes financieras se cumplen y los disparadores y las claves foráneas quedan restablecidos.
- **`apps/api/src/data-export/data-export.test.ts`:**
  - ZIP válido, con CRC verificado.
  - Importes exactos y fórmulas neutralizadas.
  - Rutas seguras ante `../../etc/passwd` y `C:\…`.
  - Archivos verificados y faltantes.
  - `SHA256SUMS` consistente.
  - El Worker no pide nunca un condominio.
  - Fallo con aborto de la subida.
  - SHA-256 incremental idéntico al de Node.
- **`apps/api/src/data-export-routes.test.ts`:**
  - La descarga usa la sesión del usuario.
  - Se niega a otro condominio, a un prefijo ajeno, a un objeto faltante o de tamaño distinto, y cuando la descarga venció.
- **`apps/api/test/bdr-backup-workflows.test.ts`:**
  - Comparador de objetos y verificador de retención.
  - `record-run.sh` sin inyección SQL.
  - Orden «cifrar antes de subir», copia independiente releída y exclusión de `exports/`.
  - Ningún secreto en los registros.
  - Scripts de recuperación seguros por defecto.
- **`apps/web/src/features/settings/DataExportPanel.dom.test.tsx` y `apps/web/src/bdr-backups-admin.dom.test.ts`:**
  - Interfaz del administrador y de Super Admin.
  - Sin evidencia, nada se muestra como sano.
  - Sin botón de descarga para Super Admin.
  - Pasos de recuperación en orden.
  - Inglés en Super Admin.

**Pendiente de evidencia real** (no se puede producir sin las autorizaciones de arriba):

- El primer respaldo de archivos.
- La primera copia independiente.
- La primera comprobación de retención aprobada.
- Un ensayo de restauración registrado con el flujo nuevo.
- Una exportación de un condominio real del piloto.

## Limitaciones

- La validación visual en Chromium se hace con la vista previa aislada (`scripts/preview`, VM1), no en el entorno del agente.
- El archivo de R2 es una copia completa diaria, no incremental.
- La recuperación selectiva toma un bloqueo exclusivo de las tablas mientras inserta: debe ejecutarse en una ventana de mantenimiento. Las filas que existen pero difieren del respaldo solo se informan, nunca se sobrescriben.
- El ensayo de restauración sigue siendo manual (entorno `production` con revisor). La política exige uno cada 90 días.
- Las exportaciones se generan desde la tarea cron del Worker (cada 5 minutos en producción). La espera máxima es de unos minutos.
