# Runbook: recuperación ante desastres

Cómo recuperar Habitta entera, un condominio o un documento.

**Reglas que no cambian:**

1. **Toda restauración empieza en un entorno aislado.** Producción solo se toca después.
2. **Restaurar en producción exige, en este orden:**
   - una solicitud de recuperación en Super Admin;
   - una restauración aislada verificada;
   - una evaluación de impacto;
   - un respaldo tomado después de la solicitud;
   - la autorización expresa del fundador.

   Todo queda registrado y auditado.
3. **La consola no restaura nada.** Registra la evidencia de cada paso; la ejecución sigue este documento.
4. **Nunca se importa un Excel o un CSV sobre información financiera activa.** Las exportaciones de clientes no son una fuente de restauración.
5. **Si un paso no se puede ejecutar con seguridad, se detiene.** Se documenta en la solicitud y no se improvisa.

## 0. Declarar el incidente

1. Anota la hora del incidente y qué se perdió: toda la plataforma, un condominio o documentos.
2. Si hay riesgo de que siga la pérdida, detén las escrituras. Para la plataforma, pon la Web App en mantenimiento o retira el Worker de la ruta. Para un condominio, pide a su administración que no registre nada.
3. En **Super Admin > Respaldo y recuperación > Recuperación**, crea una **Nueva solicitud** con el alcance, el condominio, la hora y el motivo. Queda con referencia `REC-XXXXXXXX`.
4. Elige el respaldo: el último exitoso **anterior** al incidente, en la pestaña **Historial**. Su objeto es `daily/AAAA/MM/DD/…tar.gz.enc` o `monthly/AAAA/MM/…`.

## 1. Restauración aislada (siempre)

1. En GitHub Actions, lanza **Database Restore Drill** con:
   - `backup_object_key`: el objeto elegido.
   - `recovery_condominium_id`: solo para recuperar un condominio, su UUID.
2. El flujo hace lo siguiente:
   - Descifra y comprueba las dos huellas.
   - Restaura Auth, esquema y datos en un Supabase local desechable.
   - Compara las cantidades con las del origen.
   - Verifica las invariantes financieras y las garantías estructurales.
   - Si se pidió, extrae el condominio como un snapshot cifrado (artefacto `condominium-snapshot-encrypted`, 3 días).
3. Al terminar registra el resultado en producción (`restore_drill`). Es su única escritura en producción: una fila de evidencia.
4. En la solicitud, registra el paso **1. Restauración en entorno aislado** eligiendo ese ensayo.

Si el ensayo falla, **no se sigue**. Prueba con un respaldo anterior y deja constancia en la solicitud.

## 2. Evaluación de impacto

Escribe en la solicitud qué se restaurará, qué no y a quién afecta. Como mínimo:

- **Global:** cuánto se pierde entre el respaldo y el incidente (RPO real), qué registros posteriores habrá que volver a capturar, y qué correos o notificaciones no deben reenviarse.
- **Condominio:** qué tablas tienen filas faltantes o distintas según el plan del paso 4.B, y confirmar que ningún otro condominio aparece.
- **Documento:** qué claves se recuperan y de qué archivo de objetos.

## 3. Respaldo previo

Lanza **Production Database Backup** (o espera al diario). Cuando termine, registra en la solicitud el paso **3. Respaldo previo a la restauración** con ese respaldo, que debe ser posterior a la solicitud.

## 4. Autorización y ejecución

El fundador da la autorización expresa por un medio que deje rastro. Regístrala en el paso **4. Autorización expresa** indicando dónde y cuándo se dio. Solo entonces se ejecuta una de las opciones siguientes.

### 4.A Recuperación integral de Habitta

1. **Crea o designa el proyecto Supabase de recuperación.** Un proyecto nuevo es lo más seguro y evita escribir sobre el dañado.
2. **Restaura sobre ese proyecto** con el mismo procedimiento que el ensayo:
   - roles y esquema de `schema.sql`;
   - datos de Auth de `auth-data.sql` sobre el Auth del destino;
   - datos de `data.sql`.

   No apliques el DDL de Auth del origen (ver [disaster-recovery.md](../disaster-recovery.md)).
3. **Repite las comprobaciones del ensayo** contra el destino: cantidades, invariantes y RLS.
4. **Restaura los archivos.** Descifra el último archivo de objetos (`objects/…tar.gz.enc`) y súbelo al bucket de destino. Comprueba que `references.tsv` no tenga faltantes.
5. **Despliega el Worker y las páginas** desde el commit de `main` con el flujo de release, apuntando al proyecto nuevo.
6. **Verifica antes de abrir:**
   - inicio de sesión por rol;
   - aislamiento entre condominios;
   - pagos, tesorería y recibos;
   - una exportación de un condominio de prueba.
7. **Cambia el tráfico** y registra en el paso **5** el resultado, la evidencia y el RPO y RTO reales.

### 4.B Recuperación de un condominio

Solo inserta las filas que faltan. Nunca sobrescribe una fila que existe y nunca toca otro condominio. Los registros posteriores al respaldo se conservan.

**Preparación:**

```bash
export BACKUP_ENCRYPTION_PASSPHRASE=…      # gestor de contraseñas, nunca en un archivo
export CONDOMINIUM_ID=<uuid>
export BATCH_ID=$(uuidgen)                 # uno por recuperación
export SNAPSHOT=condominium-snapshot.jsonl.enc   # artefacto del paso 1
export DB_URL=<url del destino sin contraseña>; export PGPASSWORD=…
```

**Pasos:**

1. **Ensayo sobre una copia aislada.** Antes de producción, haz el ensayo sobre una copia restaurada de producción actual y marca esa base como destino aislado:

   ```sql
   insert into habitta_internal.recovery_isolated_target (note) values ('ensayo REC-…');
   ```

   Esa marca **nunca** se pone en producción.
2. **Cargar:** `scripts/recovery/condominium-recovery.sh load`
3. **Plan:** `scripts/recovery/condominium-recovery.sh plan`
   - Muestra, por tabla, las filas faltantes, distintas y de otro condominio.
   - **Si alguna fila es de otro condominio, se detiene.**
   - Anota la huella (`fingerprint`).
4. **Aplicar** en una ventana de mantenimiento:

   ```bash
   EXPECTED_FINGERPRINT=<huella> RECOVERY_REQUEST_ID=<uuid de la solicitud> \
   CONFIRM=RECOVER-CONDOMINIUM scripts/recovery/condominium-recovery.sh apply
   ```

   Todo ocurre en una sola transacción. Si algo falla, no queda nada aplicado:
   - Suspende los disparadores de negocio de esas tablas, porque lo restaurado es historia, no una operación nueva.
   - Difiere y luego comprueba todas las claves foráneas.
   - Exige que las 7 invariantes financieras del condominio den cero.
   - Rechaza el plan si cambió desde que se revisó.
5. **Verificar:** estado de cuenta de algunas unidades, saldos de tesorería y una exportación del condominio.
6. **Registrar** en el paso 5 de la solicitud.

Las filas que existen pero difieren del respaldo no se tocan. Si alguna debe corregirse, se hace con las operaciones normales de la aplicación (reversos, correcciones), que dejan su propia auditoría.

### 4.C Recuperación de documentos eliminados o dañados

1. **Identificar.** En la base de datos, busca la clave (`storage_key` u `object_key`) y el `sha256` del documento en su tabla de adjuntos.
2. **Descargar el archivo.** Baja el archivo de objetos anterior al daño (`objects/AAAA/MM/DD/…tar.gz.enc`) del bucket de respaldos o de la copia independiente.
3. **Paso aislado.** Extrae el objeto y lo verifica contra la huella registrada, sin escribir en R2:

   ```bash
   ARCHIVE=… OBJECT_KEY=… EXPECTED_SHA256=… scripts/recovery/restore-object.sh
   ```

4. **Paso en producción**, con una solicitud de **documentos** autorizada y una sesión de Super Admin:

   ```bash
   … APPLY=true RECOVERY_REQUEST=REC-XXXXXXXX CONFIRM=RESTORE-OBJECT \
     API_URL=https://api.mihabitta.com SUPER_ADMIN_TOKEN=… scripts/recovery/restore-object.sh
   ```

   El script ya no escribe en R2 con Wrangler: envía el archivo verificado al Worker (`POST /v1/platform/recovery/objects/restore`). La referencia `REC-…` no autoriza nada por sí sola; la base de datos comprueba para esa sesión (`platform_authorize_object_restore_v1`):
   - que la solicitud existe, es de documentos, está **autorizada** y se autorizó hace **menos de 7 días**;
   - que la clave es de un documento conservado del condominio de la solicitud (no de otro, ni uno eliminado por la política de conservación);
   - y devuelve la huella registrada: solo se escriben bytes que coinciden con ella.

   La escritura es una **creación condicional** en R2 (`If-None-Match: *`, atómica): si ya existe un objeto en la clave no se reemplaza nunca, ni siquiera con dos restauraciones a la vez. Respuestas:
   - `201`: restaurado; `200`: el mismo documento ya estaba (no se escribe de nuevo);
   - `409`: existe otro objeto (si está dañado, muévelo aparte primero, porque es evidencia), la huella no coincide o la solicitud no autoriza esa clave;
   - `503`: el almacenamiento no confirmó el resultado. No se reintenta una escritura: el Worker mira la clave y dice si es seguro repetir.

   Cada autorización y cada resultado quedan en la auditoría de Super Admin.
5. **Registrar** en el paso 5 de la solicitud.

## 5. Después de cualquier recuperación

- **Integridad financiera:** las invariantes del ensayo, o `habitta_internal.condominium_financial_invariants(<id>)` por condominio, deben dar cero.
- **Archivos y referencias:** el siguiente respaldo de archivos no debe mostrar faltantes ni huellas distintas.
- **Registrar el cierre.** Cierra la solicitud con el resultado («Ejecutada y verificada» o «Fallida»), el enlace a la evidencia y las notas: RPO y RTO reales, y qué se tuvo que volver a capturar.
- **Revisar la política.** Si el RTO real superó el objetivo, revisa la política y el runbook.

## Ensayos trimestrales

Cada 90 días como mínimo, lanza **Database Restore Drill** con el último respaldo diario. Super Admin alerta si el último ensayo es más antiguo. Una vez al año, ensaya también:

- **Un documento (4.C)** con un archivo de objetos real, solo el paso aislado.
- **Un condominio (4.B)** sobre una copia aislada, hasta `plan`.
