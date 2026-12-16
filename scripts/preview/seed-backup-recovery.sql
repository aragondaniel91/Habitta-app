-- Vista previa (BDR): evidencia SINTÉTICA de respaldos para revisar Super Admin > Respaldo y
-- recuperación con todos sus estados. Solo se carga en el Supabase LOCAL de la vista previa; cada
-- fila lleva details.synthetic = true y ninguna enlaza a una ejecución real.
--   Base de datos: dos respaldos exitosos y un fallo anterior.
--   Archivos (R2): uno exitoso con la comparación contra la base de datos.
--   Ensayo de restauración: uno exitoso hace 10 días (RTO observado 18 min).
--   Retención: una comprobación fallida (regla mensual ausente).
--   Copia independiente: ninguna (se ve como no verificable, que es el estado real hoy).
select habitta_internal.record_backup_run('database', 'failed', now() - interval '3 days 10 minutes',
  now() - interval '3 days', null, null, null, null, null, null,
  '{"synthetic": true}', 'Vista previa: fallo sintético de ejemplo');
select habitta_internal.record_backup_run('database', 'succeeded', now() - interval '1 day 12 minutes',
  now() - interval '1 day', null, null, 'daily/preview/sintetico-1.tar.gz.enc', 5242880, repeat('a', 64),
  now() - interval '1 day 12 minutes', '{"synthetic": true, "auth_users": 9, "payments": 14}', null);
select habitta_internal.record_backup_run('database', 'succeeded', now() - interval '2 hours 11 minutes',
  now() - interval '2 hours', null, null, 'daily/preview/sintetico-2.tar.gz.enc', 5301248, repeat('b', 64),
  now() - interval '2 hours 11 minutes', '{"synthetic": true, "auth_users": 9, "payments": 15}', null);
select habitta_internal.record_backup_run('objects', 'succeeded', now() - interval '90 minutes',
  now() - interval '80 minutes', null, null, 'objects/preview/sintetico.tar.gz.enc', 1048576, repeat('c', 64),
  now() - interval '90 minutes',
  '{"synthetic": true, "objects": 12, "references": 12, "verified_checksums": 12, "missing_objects": 0, "checksum_mismatches": 0, "unreferenced_objects": 0}', null);
select habitta_internal.record_backup_run('restore_drill', 'succeeded', now() - interval '10 days 18 minutes',
  now() - interval '10 days', null, null, 'daily/preview/sintetico-0.tar.gz.enc', null, null,
  now() - interval '10 days 30 minutes', '{"synthetic": true, "invariants": "checked"}', null);
select habitta_internal.record_backup_run('retention_check', 'failed', now() - interval '2 hours 5 minutes',
  now() - interval '2 hours 4 minutes', null, null, null, null, null, null,
  '{"synthetic": true, "ok": false, "reason": "monthly_rule_missing", "daily_days": 30}', 'monthly_rule_missing');
