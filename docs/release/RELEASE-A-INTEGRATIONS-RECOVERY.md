# Release A — Recuperación de Integrations (colas, consumidor y DLQ)

**Alcance:** publicación de Release A desde `production-release.yml`. Este procedimiento **no elimina colas, consumidores ni mensajes**; cualquier retirada es una decisión del operador, fuera de la automatización.

## Qué cambia en Release A

- El Worker productivo actual no tiene consumidor en `habitta-integrations-prod` (preflight del operador del 4 de diciembre de 2026). La configuración del repositorio ya lo declaraba, con DLQ `habitta-integrations-dlq-prod`, máximo 5 reintentos y concurrencia 1. La publicación lo activa con `wrangler triggers deploy --env prod`.
- El consumidor reclama y completa filas del outbox mediante RPC con `service_role` (`claim_integration_outbox_event`, `complete_integration_outbox_event`). **No contacta a terceros.**
- `apps/api/src/worker-entry.ts` enruta por nombre de cola. El código de Integrations y de Notifications no cambió entre el Worker productivo (`9ae959d7`) y el candidato, así que la versión anterior procesa la cola de Integrations igual que la nueva.

## Controles automáticos del workflow

1. **Antes de las migraciones:** `Capture production queue consumers` lee, sin modificar nada, los consumidores de `habitta-notifications-prod` y `habitta-integrations-prod` y los guarda. Si no puede leerlos, detiene la publicación.
2. **Tras desplegar el Worker y aplicar los triggers:** `Verify production queue consumers` exige exactamente un consumidor `habitta-api-prod` por cola, con su DLQ correspondiente. Si no se cumple, falla y pasa al rollback.
3. **En el rollback:** compara los consumidores actuales con los capturados. Cualquier diferencia se declara `RECOVERY INCOMPLETE`, sin retirar nada. Si la publicación falla después de activar Integrations, el rollback **declarará siempre recuperación incompleta**, porque el consumidor seguirá activo y la captura previa no lo tenía. Es lo esperado: la decisión queda en manos del operador.

## Antes de la ventana (operador, solo lectura)

1. Lectura de métricas de `habitta-integrations-prod` (`GET /accounts/{account}/queues/{queue_id}/metrics`): guardar `backlog_count` y la antigüedad del mensaje más antiguo, con hora UTC. Con backlog positivo o indeterminado, **no publicar** hasta revisar.
2. Lectura equivalente de `habitta-integrations-dlq-prod`.
3. Recuento del outbox pendiente (solo lectura):
   ```sql
   select status, count(*), min(created_at), max(created_at)
   from public.integration_outbox group by status order by status;
   ```
   Si la tabla o sus columnas difieren en el catálogo, usar las de `claim_due_integration_outbox`.

## Después de publicar

1. Confirmar que el paso `Verify production queue consumers` pasó.
2. Pasados al menos dos ciclos del cron (`*/5 * * * *`): métricas de la cola y de la DLQ. El backlog debe volver a 0 y la DLQ no debe crecer.
3. Repetir el recuento del outbox y guardar la diferencia, que identifica los eventos procesados en la ventana.

## Si la publicación falla o hay que volver atrás

| Situación | Acción |
|---|---|
| Rollback automático con `RECOVERY INCOMPLETE` solo por el consumidor de Integrations | El Worker vuelve a la versión anterior, que procesa la cola con el mismo código. **Opción por defecto: dejar el consumidor activo** y vigilar backlog y DLQ. Retirarlo es una decisión del operador que no borra mensajes: quedan en la cola hasta que vuelva a haber consumidor o expiren por la retención configurada. |
| Mensajes en la DLQ | No purgar. Anotar recuento e identificadores, revisar la causa (RPC fallida, permisos) y reprocesar solo con autorización. |
| Eventos del outbox ya completados | No se revierten: son marcas internas de la base, sin efectos externos. Se concilian con la diferencia del recuento previo y posterior. |
| Consumidor de Notifications ausente tras el rollback | `RECOVERY INCOMPLETE`. Restaurarlo con `wrangler triggers deploy --env prod` desde la versión vigente y verificar con la API de consumidores. Sin él no se entregan notificaciones. |

## Evidencia a conservar

Métricas previas y posteriores (UTC), salida de los pasos de captura y verificación, recuentos del outbox, y cualquier decisión del operador sobre el consumidor con su hora y su motivo.
