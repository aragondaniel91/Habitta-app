# Super Admin: Respaldo y recuperación

Guía operativa para el fundador. Página: **admin.mihabitta.com > Operación > Respaldo y recuperación**.

## Qué muestra y de dónde sale

Todo lo que ves viene de la evidencia que registran los flujos de GitHub Actions al terminar:

| Flujo | Registra |
| --- | --- |
| Production Database Backup (diario) | El respaldo de base de datos, la copia independiente y la comprobación de retención |
| Production Object Storage Backup (diario) | El respaldo de archivos y la copia independiente |
| Database Restore Drill (manual) | El ensayo de restauración y, si se pidió, el snapshot de un condominio |

**Regla de lectura:** si algo nunca se registró, aparece como **No verificable** o **Sin evidencia**, nunca como sano. Un «Exitoso» siempre enlaza a la ejecución de GitHub que lo produjo (**Ver ejecución**).

## Indicadores

- **Último respaldo de base de datos:** fecha y tamaño del último exitoso.
- **Última verificación:** el último ensayo de restauración aislada exitoso. Es lo que demuestra que un respaldo sirve.
- **RPO observado:** cuánto se perdería si fallara ahora (la edad del último respaldo) y el peor intervalo de los últimos 30 días.
- **RTO observado:** cuánto duró el último ensayo aislado. No incluye detectar el incidente, autorizar ni cambiar el tráfico; el RTO real de un incidente es mayor.
- **Copia independiente:** «Verificada» solo si una copia fuera de Cloudflare se releyó y su huella coincidió.
- **Alertas:** la cantidad de problemas abiertos. Las críticas van en rojo.

## Pestañas

- **Estado:**
  - Las alertas, con su explicación.
  - Una fila por componente (base de datos, archivos, copia independiente, ensayo, retención) con el último resultado, el último éxito, el último fallo y la evidencia: objeto, tamaño, huella y cantidades.
- **Historial:** todas las ejecuciones, filtrables por tipo.
- **Exportaciones de clientes:**
  - Estado, tamaño y error de las exportaciones de todos los condominios.
  - Cuántas hay en cada estado en los últimos 30 días y cuántas programaciones activas.
  - Aquí no se pueden descargar: solo la administración de cada condominio puede.
- **Recuperación:** las solicitudes y sus pasos (ver abajo).
- **Política:**
  - Los objetivos de retención, vigencia de descargas, RPO, RTO e intervalo de ensayos.
  - Quién aplica cada uno y si está comprobado.
  - **Editar política** los cambia y deja auditoría. La retención real la aplica la regla de R2: cambiarla aquí no cambia R2.

## Qué hacer ante cada alerta

| Alerta | Qué hacer |
| --- | --- |
| No hay respaldo de base de datos / supera el RPO / falló | Abre la última ejecución de *Production Database Backup* en GitHub. Si falta un secreto o un permiso, corrígelo y lánzalo a mano. |
| Archivos sin evidencia | Crea las credenciales S3 de R2 (ver la política). Hasta entonces, los archivos solo existen en el bucket de producción. |
| Archivos faltantes o con huella distinta | Un documento que la base de datos espera no está en R2 o cambió. Abre una solicitud de recuperación de documentos. |
| Copia independiente sin evidencia / falló | Requiere el proveedor externo y sus secretos. Si estaba configurada y falló, revisa la ejecución. |
| Nunca hubo ensayo / ensayo vencido | Lanza *Database Restore Drill* con el último respaldo diario. |
| Retención no comprobada | Ejecuta `scripts/backup/configure-r2-lifecycle.sh` (primero sin aplicar) y da al token permiso de lectura del bucket. |
| Exportaciones de clientes fallidas | Revisa el detalle en la pestaña Exportaciones. Si es por tamaño, el cliente puede pedir menos módulos. |

## Solicitudes de recuperación

**La consola no restaura nada.** Deja constancia de que cada paso del [runbook](../runbooks/disaster-recovery.md) se hizo, con su evidencia.

1. **Nueva solicitud:** alcance (toda la plataforma, un condominio o sus documentos), condominio, hora del incidente y motivo.
2. **Restauración en entorno aislado:** elige un ensayo de restauración exitoso.
3. **Evaluación de impacto:** qué se restaura, qué no y a quién afecta (mínimo 20 caracteres).
4. **Respaldo previo:** elige un respaldo exitoso **posterior** a la solicitud.
5. **Autorización expresa:**
   - Solo aparece cuando los tres pasos anteriores tienen evidencia.
   - Escribe dónde y cuándo se dio la autorización y confirma.
6. **Ejecución:** después de ejecutar el runbook, registra el resultado («Ejecutada y verificada» o «Fallida»), el enlace o la referencia de la evidencia y las notas.

**Cerrar sin ejecutar:** usa **Cancelar solicitud** o **Rechazar**. Todo queda en la auditoría de plataforma.

## Rutina sugerida

- **Cada semana:** revisa que no haya alertas críticas.
- **Cada mes:** confirma que existe la copia mensual (pestaña Historial, objeto `monthly/…`).
- **Cada trimestre:** lanza un ensayo de restauración.
- **Antes de cada release con migraciones:** confirma que el respaldo de ese día fue exitoso.
