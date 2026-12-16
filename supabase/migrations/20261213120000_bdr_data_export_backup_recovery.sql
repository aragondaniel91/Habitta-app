-- Backup, Data Export & Disaster Recovery (BDR).
--
-- Three different things, kept apart on purpose:
--   1. Customer data export: a condominium administrator downloads a usable copy of the
--      condominium's own information (XLSX + CSV + original files, with a manifest). It is a copy
--      for the customer, not a backup, and nothing can import it back over live financial data.
--   2. Technical backups: the encrypted database dump (database-backup.yml) and the object archive
--      (object-storage-backup.yml). The workflows record each run here so Super Admin shows evidence
--      instead of assumptions; a run that was never recorded is "not verifiable", never "healthy".
--   3. Recovery: restore always starts in an isolated environment. Production restores go through
--      a recovery request with an isolated restore, an impact assessment, a fresh pre-restore
--      backup and an explicit authorization before anyone may record an execution. The selective
--      condominium recovery inserts only rows that are missing, so later records and other
--      condominiums are never touched.
--
-- Every rule is enforced here. The Worker only moves bytes between Postgres and private R2.

create schema if not exists habitta_internal;

-- ================================================================================ permissions
-- Exports carry every person and every amount of the condominium, so only its administration
-- (condominium_admin) and the organization owner may request or download them. The user is a
-- parameter because scheduled exports are re-authorized without a session at run time.
create function habitta_internal.user_can_export_condominium_data(p_user uuid, p_condominium uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user is not null and p_condominium is not null and (
    exists (
      select 1 from public.condominium_memberships cm
      where cm.condominium_id = p_condominium and cm.user_id = p_user
        and cm.role = 'condominium_admin')
    or exists (
      select 1
      from public.condominiums c
      join public.organization_memberships om on om.organization_id = c.organization_id
      where c.id = p_condominium and om.user_id = p_user and om.role = 'organization_owner')
  );
$$;
revoke all on function habitta_internal.user_can_export_condominium_data(uuid, uuid)
  from public, anon, authenticated, service_role;

create function public.can_export_condominium_data(target uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select habitta_internal.user_can_export_condominium_data(auth.uid(), target);
$$;
revoke all on function public.can_export_condominium_data(uuid) from public, anon;
revoke all on function public.can_export_condominium_data(uuid) from service_role;
grant execute on function public.can_export_condominium_data(uuid) to authenticated;

-- ============================================================================ export catalogue
-- What an export contains. Owned by migrations only: the scope and key expressions below are
-- interpolated into SQL, so no role but the migration owner can write this table.
create table habitta_internal.data_export_datasets (
  dataset text primary key check (dataset ~ '^[a-z][a-z0-9_]{1,40}$'),
  module text not null check (module in ('estructura', 'personas', 'cuentas_por_cobrar', 'pagos',
    'convenios', 'gastos', 'tesoreria', 'presupuestos', 'comunicaciones', 'documentos',
    'gobernanza', 'auditoria')),
  sort_order integer not null unique,
  source_table text not null,
  scope_sql text not null,
  key_sql text not null default 't.id::text',
  period_column text,
  file_key_column text,
  file_name_column text,
  file_sha_column text,
  -- Optional expression for the storage key; null means "the file was removed on purpose".
  file_key_sql text,
  label_es text not null,
  label_en text not null,
  description_es text not null,
  -- A globally withheld column that is, in this dataset only, an administrative relation of the
  -- same condominium (a request comment's request). Nothing else can be kept this way.
  kept_columns text[] not null default '{}' check (kept_columns <@ array['request_id']::text[])
);
revoke all on habitta_internal.data_export_datasets from public, anon, authenticated, service_role;

-- Payment drafts are private to whoever is preparing them (HAB-PILOT-001-R2: payments_read and
-- proofs_read). Staff cannot read a resident's draft, so neither can its export: drafts, their proofs
-- and their events are left out until the payment is submitted.
insert into habitta_internal.data_export_datasets
  (dataset, module, sort_order, source_table, scope_sql, key_sql, period_column,
   file_key_column, file_name_column, file_sha_column, label_es, label_en, description_es)
values
  ('condominio', 'estructura', 10, 'condominiums', 't.id = $1', 't.id::text', null, null, null, null,
   'Condominio', 'Condominium', 'Datos generales y fiscales del condominio.'),
  ('edificios', 'estructura', 20, 'buildings', 't.condominium_id = $1', 't.id::text', null, null, null, null,
   'Edificios', 'Buildings', 'Edificios o torres del condominio.'),
  ('unidades', 'estructura', 30, 'units', 't.condominium_id = $1', 't.id::text', null, null, null, null,
   'Unidades', 'Units', 'Apartamentos, casas, locales y demás unidades con su alícuota.'),
  ('ambitos_financieros', 'estructura', 40, 'financial_scopes', 't.condominium_id = $1', 't.id::text', null, null, null, null,
   'Ámbitos financieros', 'Financial scopes', 'Agrupaciones de unidades para cobros.'),
  ('ambitos_unidades', 'estructura', 50, 'financial_scope_units', 't.condominium_id = $1',
   't.scope_id::text || '':'' || t.unit_id::text', null, null, null, null,
   'Unidades por ámbito', 'Units per scope', 'Qué unidades pertenecen a cada ámbito financiero.'),
  ('personas', 'personas', 110, 'people', 't.condominium_id = $1', 't.id::text', null, null, null, null,
   'Personas', 'People', 'Propietarios, residentes, inquilinos y contactos registrados.'),
  ('relaciones_personas', 'personas', 120, 'condominium_person_relationships', 't.condominium_id = $1', 't.id::text', null, null, null, null,
   'Relaciones con el condominio', 'Condominium relationships', 'Cargos y relaciones de cada persona con el condominio.'),
  ('propietarios_unidades', 'personas', 130, 'unit_owners',
   'exists (select 1 from public.units u where u.id = t.unit_id and u.condominium_id = $1)', 't.id::text', null, null, null, null,
   'Propietarios por unidad', 'Unit owners', 'Propiedad de cada unidad, con porcentaje y vigencia.'),
  ('ocupantes_unidades', 'personas', 140, 'unit_occupancies',
   'exists (select 1 from public.units u where u.id = t.unit_id and u.condominium_id = $1)', 't.id::text', null, null, null, null,
   'Ocupantes por unidad', 'Unit occupants', 'Residentes e inquilinos de cada unidad, con vigencia.'),
  ('equipo_accesos', 'personas', 150, 'condominium_memberships', 't.condominium_id = $1', 't.id::text', null, null, null, null,
   'Equipo y accesos', 'Team and access', 'Roles de acceso al condominio en Habitta.'),
  ('traspasos_propiedad', 'personas', 160, 'ownership_transfers', 't.condominium_id = $1', 't.id::text', 'effective_date', null, null, null,
   'Traspasos de propiedad', 'Ownership transfers', 'Cambios de propietarios registrados.'),
  ('conceptos_cobro', 'cuentas_por_cobrar', 210, 'charge_concepts', 't.condominium_id = $1', 't.id::text', null, null, null, null,
   'Conceptos de cobro', 'Charge concepts', 'Conceptos usados en cuotas y cargos.'),
  ('lotes_cobro', 'cuentas_por_cobrar', 220, 'charge_batches', 't.condominium_id = $1', 't.id::text', 'issue_date', null, null, null,
   'Emisiones de cuotas', 'Charge batches', 'Cada emisión de cuotas y su resultado.'),
  ('cobros_recurrentes', 'cuentas_por_cobrar', 230, 'recurring_charge_plans', 't.condominium_id = $1', 't.id::text', null, null, null, null,
   'Cobros recurrentes', 'Recurring charges', 'Planes de cuotas periódicas.'),
  ('cuotas_obligaciones', 'cuentas_por_cobrar', 240, 'receivable_items', 't.condominium_id = $1', 't.id::text', 'issue_date', null, null, null,
   'Cuotas y obligaciones', 'Receivables', 'Cada cuota, cargo u obligación emitida por unidad.'),
  ('libro_cuentas_por_cobrar', 'cuentas_por_cobrar', 250, 'receivable_ledger_entries', 't.condominium_id = $1', 't.id::text', 'effective_date', null, null, null,
   'Libro de cuentas por cobrar', 'Receivables ledger', 'Movimientos de débito y crédito que forman los estados de cuenta.'),
  ('recargos_mora', 'cuentas_por_cobrar', 260, 'late_fee_charges', 't.condominium_id = $1', 't.id::text', 'created_at', null, null, null,
   'Recargos por mora', 'Late fees', 'Recargos calculados sobre saldos vencidos.'),
  ('aplicaciones_credito', 'cuentas_por_cobrar', 270, 'credit_applications', 't.condominium_id = $1', 't.id::text', 'proposed_at', null, null, null,
   'Aplicación de saldos a favor', 'Credit applications', 'Créditos aplicados a cuotas pendientes.'),
  ('certificados_solvencia', 'cuentas_por_cobrar', 280, 'solvency_certificates', 't.condominium_id = $1', 't.id::text', 'issued_at', null, null, null,
   'Certificados de solvencia', 'Solvency certificates', 'Certificados emitidos y su estado.'),
  ('pagos', 'pagos', 310, 'payments', 't.condominium_id = $1 and t.status <> ''draft''', 't.id::text', 'payment_date', null, null, null,
   'Pagos', 'Payments', 'Pagos registrados o reportados, con su estado de revisión.'),
  ('aplicaciones_pago', 'pagos', 320, 'payment_allocations', 't.condominium_id = $1', 't.id::text', 'created_at', null, null, null,
   'Aplicaciones de pagos', 'Payment allocations', 'Qué cuotas cubrió cada pago, con tasa de cambio cuando aplica.'),
  ('recibos', 'pagos', 330, 'payment_receipts', 't.condominium_id = $1', 't.id::text', 'issued_at', null, null, null,
   'Recibos', 'Receipts', 'Recibos emitidos por pagos aprobados.'),
  ('comprobantes_pago', 'pagos', 340, 'payment_proofs',
   't.condominium_id = $1 and exists (select 1 from public.payments p where p.id = t.payment_id and p.condominium_id = $1 and p.status <> ''draft'')', 't.id::text', 'created_at',
   'object_key', 'original_filename', 'sha256',
   'Comprobantes de pago', 'Payment proofs', 'Comprobantes adjuntos a los pagos (los archivos van en la carpeta archivos).'),
  ('convenios_pago', 'convenios', 410, 'payment_agreements', 't.condominium_id = $1', 't.id::text', 'created_at', null, null, null,
   'Convenios de pago', 'Payment agreements', 'Convenios acordados con propietarios y su calendario.'),
  ('convenios_cuotas', 'convenios', 420, 'payment_agreement_receivables',
   'exists (select 1 from public.payment_agreements a where a.id = t.agreement_id and a.condominium_id = $1)',
   't.agreement_id::text || '':'' || t.receivable_item_id::text', null, null, null, null,
   'Cuotas incluidas en convenios', 'Agreement receivables', 'Qué cuotas cubre cada convenio.'),
  ('categorias_gasto', 'gastos', 510, 'expense_categories', 't.condominium_id = $1', 't.id::text', null, null, null, null,
   'Categorías de gasto', 'Expense categories', 'Categorías usadas para clasificar gastos.'),
  ('proveedores', 'gastos', 520, 'vendors', 't.condominium_id = $1', 't.id::text', null, null, null, null,
   'Proveedores', 'Vendors', 'Proveedores registrados.'),
  ('gastos', 'gastos', 530, 'expenses', 't.condominium_id = $1', 't.id::text', 'expense_date', null, null, null,
   'Gastos', 'Expenses', 'Gastos con su estado, proveedor y forma de pago.'),
  ('soportes_gasto', 'gastos', 540, 'expense_attachments', 't.condominium_id = $1', 't.id::text', 'created_at',
   'storage_key', 'original_filename', 'sha256',
   'Soportes de gastos', 'Expense attachments', 'Facturas y soportes adjuntos a los gastos.'),
  ('cuentas_tesoreria', 'tesoreria', 610, 'treasury_accounts', 't.condominium_id = $1', 't.id::text', null, null, null, null,
   'Cuentas de tesorería', 'Treasury accounts', 'Cuentas bancarias y cajas del condominio.'),
  ('movimientos_tesoreria', 'tesoreria', 620, 'treasury_movements', 't.condominium_id = $1', 't.id::text', 'occurred_on', null, null, null,
   'Movimientos de tesorería', 'Treasury movements', 'Entradas y salidas de cada cuenta.'),
  ('transferencias_tesoreria', 'tesoreria', 630, 'treasury_transfers', 't.condominium_id = $1', 't.id::text', 'occurred_on', null, null, null,
   'Transferencias entre cuentas', 'Treasury transfers', 'Traslados de fondos entre cuentas propias.'),
  ('conciliaciones', 'tesoreria', 640, 'treasury_reconciliations', 't.condominium_id = $1', 't.id::text', 'period_end', null, null, null,
   'Conciliaciones bancarias', 'Reconciliations', 'Conciliaciones por cuenta y periodo.'),
  ('conciliaciones_partidas', 'tesoreria', 650, 'treasury_reconciliation_items', 't.condominium_id = $1',
   't.reconciliation_id::text || '':'' || t.movement_id::text', null, null, null, null,
   'Partidas conciliadas', 'Reconciled items', 'Movimientos incluidos en cada conciliación.'),
  ('tasas_cambio', 'tesoreria', 660, 'condominium_exchange_rates', 't.condominium_id = $1', 't.id::text', 'effective_on', null, null, null,
   'Tasas de cambio', 'Exchange rates', 'Tasas usadas por el condominio.'),
  ('presupuestos', 'presupuestos', 710, 'budget_periods', 't.condominium_id = $1', 't.id::text', null, null, null, null,
   'Presupuestos', 'Budgets', 'Periodos presupuestarios.'),
  ('presupuestos_versiones', 'presupuestos', 720, 'budget_versions', 't.condominium_id = $1', 't.id::text', null, null, null, null,
   'Versiones de presupuesto', 'Budget versions', 'Versiones, aprobaciones y rechazos.'),
  ('presupuestos_partidas', 'presupuestos', 730, 'budget_lines', 't.condominium_id = $1', 't.id::text', null, null, null, null,
   'Partidas de presupuesto', 'Budget lines', 'Importes presupuestados por categoría.'),
  ('anuncios', 'comunicaciones', 810, 'announcements', 't.condominium_id = $1', 't.id::text', 'created_at', null, null, null,
   'Anuncios', 'Announcements', 'Comunicados publicados o programados.'),
  ('anuncios_adjuntos', 'comunicaciones', 820, 'announcement_attachments', 't.condominium_id = $1', 't.id::text', 'created_at',
   'storage_key', 'original_filename', 'sha256',
   'Adjuntos de anuncios', 'Announcement attachments', 'Archivos adjuntos a los anuncios.'),
  ('solicitudes', 'comunicaciones', 830, 'service_requests', 't.condominium_id = $1', 't.id::text', 'created_at', null, null, null,
   'Solicitudes', 'Service requests', 'Solicitudes de residentes y su atención.'),
  ('solicitudes_comentarios', 'comunicaciones', 840, 'service_request_comments', 't.condominium_id = $1', 't.id::text', 'created_at', null, null, null,
   'Comentarios de solicitudes', 'Request comments', 'Conversación de cada solicitud.'),
  ('solicitudes_adjuntos', 'comunicaciones', 850, 'service_request_attachments', 't.condominium_id = $1', 't.id::text', 'created_at',
   'storage_key', 'original_filename', 'sha256',
   'Adjuntos de solicitudes', 'Request attachments', 'Archivos adjuntos a las solicitudes.'),
  ('documentos_categorias', 'documentos', 910, 'community_document_categories', 't.condominium_id = $1', 't.id::text', null, null, null, null,
   'Categorías de documentos', 'Document categories', 'Categorías del archivo documental.'),
  ('documentos_carpetas', 'documentos', 920, 'community_document_folders', 't.condominium_id = $1', 't.id::text', null, null, null, null,
   'Carpetas de documentos', 'Document folders', 'Estructura de carpetas.'),
  ('documentos', 'documentos', 930, 'community_documents', 't.condominium_id = $1', 't.id::text', null, null, null, null,
   'Documentos', 'Documents', 'Documentos de la comunidad y su audiencia.'),
  ('documentos_versiones', 'documentos', 940, 'community_document_versions', 't.condominium_id = $1', 't.id::text', null,
   'storage_key', 'original_filename', 'sha256',
   'Versiones de documentos', 'Document versions', 'Cada versión subida de cada documento.'),
  ('mantenimiento_adjuntos', 'documentos', 950, 'maintenance_attachments', 't.condominium_id = $1', 't.id::text', 'created_at',
   'storage_key', 'original_filename', 'sha256',
   'Adjuntos de mantenimiento', 'Maintenance attachments', 'Cotizaciones, informes y fotos de mantenimiento.'),
  ('gobernanza_propuestas', 'gobernanza', 1010, 'governance_proposals', 't.condominium_id = $1', 't.id::text', null, null, null, null,
   'Propuestas y votaciones', 'Proposals', 'Propuestas sometidas a votación.'),
  ('gobernanza_opciones', 'gobernanza', 1020, 'governance_options', 't.condominium_id = $1', 't.id::text', null, null, null, null,
   'Opciones de votación', 'Voting options', 'Opciones de cada propuesta.'),
  ('gobernanza_votos', 'gobernanza', 1030, 'governance_votes', 't.condominium_id = $1', 't.id::text', null, null, null, null,
   'Votos', 'Votes', 'Votos emitidos por unidad.'),
  ('gobernanza_adjuntos', 'gobernanza', 1040, 'governance_attachments', 't.condominium_id = $1', 't.id::text', null,
   'storage_key', 'file_name', 'sha256',
   'Adjuntos de propuestas', 'Proposal attachments', 'Documentos adjuntos a las propuestas.'),
  ('asambleas', 'gobernanza', 1050, 'assemblies', 't.condominium_id = $1', 't.id::text', null, null, null, null,
   'Asambleas', 'Assemblies', 'Asambleas convocadas y celebradas.'),
  ('auditoria_pagos', 'auditoria', 1110, 'payment_events',
   't.condominium_id = $1 and exists (select 1 from public.payments p where p.id = t.payment_id and p.condominium_id = $1 and p.status <> ''draft'')', 't.id::text', 'occurred_at', null, null, null,
   'Auditoría de pagos', 'Payment audit', 'Quién registró, revisó, aprobó o revirtió cada pago.'),
  ('auditoria_gastos', 'auditoria', 1120, 'expense_events', 't.condominium_id = $1', 't.id::text', 'occurred_at', null, null, null,
   'Auditoría de gastos', 'Expense audit', 'Historial de cambios de los gastos.'),
  ('auditoria_tesoreria', 'auditoria', 1130, 'treasury_events', 't.condominium_id = $1', 't.id::text', 'occurred_at', null, null, null,
   'Auditoría de tesorería', 'Treasury audit', 'Historial de cuentas, movimientos y conciliaciones.'),
  ('auditoria_estructura', 'auditoria', 1140, 'structure_events', 't.condominium_id = $1', 't.id::text', 'occurred_at', null, null, null,
   'Auditoría de estructura', 'Structure audit', 'Cambios en edificios y unidades.');

-- Payment proofs removed by the retention policy (HAB-461) are reported as such, not as missing.
update habitta_internal.data_export_datasets set file_key_sql =
  'case when exists (select 1 from habitta_internal.payment_proof_storage_lifecycle l
                     where l.proof_id = t.id and l.deleted_at is not null) then null else t.object_key end'
where dataset = 'comprobantes_pago';

-- The comments and attachments of a service request name their request in request_id, a
-- foreign key (request_id, condominium_id) to service_requests: the relation is exported there.
-- Everywhere else request_id stays withheld (idempotency keys of budget versions and credit
-- applications, for instance).
update habitta_internal.data_export_datasets set kept_columns = array['request_id']
where dataset in ('solicitudes_comentarios', 'solicitudes_adjuntos');

-- Columns that never leave Habitta in an export: storage locations, idempotency material,
-- anything that looks like a credential. Relation identifiers (UUIDs) stay, because they are what
-- ties the sheets together; the manifest explains them.
create function habitta_internal.data_export_column_denied(p_column text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_column in ('idempotency_key', 'storage_key', 'object_key', 'url', 'support_url',
                      'deduplication_key', 'request_id')
    or p_column ~* '(token|secret|password|credential|api_key|private_key|signature|_hash$)';
$$;

-- Numbers travel as their exact decimal text: a JSON number would become a binary float in the
-- Worker, and an export must not change a cent.
create function habitta_internal.data_export_clean(p_row jsonb, p_keep text[] default '{}')
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(
    e.key,
    case when jsonb_typeof(e.value) = 'number' then to_jsonb(e.value #>> '{}') else e.value end),
    '{}'::jsonb)
  from jsonb_each(p_row) e
  where not habitta_internal.data_export_column_denied(e.key) or e.key = any(p_keep);
$$;

create function habitta_internal.data_export_columns(p_dataset text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'name', a.attname,
      'type', format_type(a.atttypid, a.atttypmod)) order by a.attnum), '[]'::jsonb)
  from habitta_internal.data_export_datasets d
  join pg_catalog.pg_attribute a
    on a.attrelid = to_regclass('public.' || quote_ident(d.source_table))
  where d.dataset = p_dataset
    and a.attnum > 0 and not a.attisdropped
    and (not habitta_internal.data_export_column_denied(a.attname::text)
         or a.attname::text = any(d.kept_columns));
$$;

create function habitta_internal.data_export_period_predicate(d habitta_internal.data_export_datasets)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when d.period_column is null then '' else format(
    ' and ($2::date is null or t.%1$I >= $2::date) and ($3::date is null or t.%1$I < ($3::date + 1))',
    d.period_column) end;
$$;

create function habitta_internal.data_export_rows(
  p_condominium uuid, p_dataset text, p_from date, p_to date, p_after text, p_limit integer)
returns table (row_key text, row_data jsonb, file_key text, file_name text, file_sha256 text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  d habitta_internal.data_export_datasets;
begin
  select * into d from habitta_internal.data_export_datasets x where x.dataset = p_dataset;
  if not found then
    raise exception 'unknown export dataset' using errcode = '22023';
  end if;
  return query execute format(
    'select (%1$s)::text collate "C", habitta_internal.data_export_clean(to_jsonb(t), $6), %2$s, %3$s, %4$s
       from public.%5$I t
      where (%6$s)%7$s and ($4::text is null or (%1$s)::text collate "C" > $4::text collate "C")
      order by 1
      limit $5',
    d.key_sql,
    case when d.file_key_column is null then 'null::text'
         else coalesce('(' || d.file_key_sql || ')::text', format('t.%I::text', d.file_key_column)) end,
    case when d.file_name_column is null then 'null::text' else format('t.%I::text', d.file_name_column) end,
    case when d.file_sha_column is null then 'null::text' else format('t.%I::text', d.file_sha_column) end,
    d.source_table,
    d.scope_sql,
    habitta_internal.data_export_period_predicate(d))
  using p_condominium, p_from, p_to, p_after, p_limit, d.kept_columns;
end;
$$;

create function habitta_internal.data_export_count(
  p_condominium uuid, p_dataset text, p_from date, p_to date)
returns bigint
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  d habitta_internal.data_export_datasets;
  result bigint;
begin
  select * into d from habitta_internal.data_export_datasets x where x.dataset = p_dataset;
  if not found then
    raise exception 'unknown export dataset' using errcode = '22023';
  end if;
  execute format('select count(*) from public.%I t where (%s)%s',
    d.source_table, d.scope_sql, habitta_internal.data_export_period_predicate(d))
  into result using p_condominium, p_from, p_to;
  return result;
end;
$$;

revoke all on function habitta_internal.data_export_column_denied(text) from public, anon, authenticated, service_role;
revoke all on function habitta_internal.data_export_clean(jsonb, text[]) from public, anon, authenticated, service_role;
revoke all on function habitta_internal.data_export_columns(text) from public, anon, authenticated, service_role;
revoke all on function habitta_internal.data_export_period_predicate(habitta_internal.data_export_datasets) from public, anon, authenticated, service_role;
revoke all on function habitta_internal.data_export_rows(uuid, text, date, date, text, integer) from public, anon, authenticated, service_role;
revoke all on function habitta_internal.data_export_count(uuid, text, date, date) from public, anon, authenticated, service_role;

-- ======================================================================= reference labels
-- The workbook shows names instead of identifiers: the unit's code, the person's name, the
-- concept, the account. Every lookup is bound to the export's condominium, so a label can only
-- come from that condominium; anything else (another condominium's record, a user with no link
-- to it) resolves to null and the Worker says so. Only names, codes, titles, dates and amounts
-- are returned: never contact data. The CSV keeps the identifiers.
create function habitta_internal.data_export_uuid(p_value text)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select case when p_value ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              then p_value::uuid end;
$$;

create function habitta_internal.data_export_label(p_condominium uuid, p_kind text, p_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  label text;
begin
  if p_condominium is null or p_id is null then
    return null;
  end if;
  case p_kind
    when 'organization' then
      select o.name into label from public.organizations o
      join public.condominiums c on c.organization_id = o.id
      where c.id = p_condominium and o.id = p_id;
    when 'condominium' then
      select c.name into label from public.condominiums c where c.id = p_condominium and c.id = p_id;
    when 'building' then
      select b.name into label from public.buildings b where b.id = p_id and b.condominium_id = p_condominium;
    when 'unit' then
      select u.code into label from public.units u where u.id = p_id and u.condominium_id = p_condominium;
    when 'scope' then
      select f.name into label from public.financial_scopes f where f.id = p_id and f.condominium_id = p_condominium;
    when 'person' then
      select trim(p.first_name || ' ' || p.last_name) into label from public.people p
      where p.id = p_id and p.condominium_id = p_condominium;
    when 'user' then
      -- A person of this condominium linked to the account, else the profile name of a current
      -- member of the condominium or its organization. Former or unrelated accounts stay unnamed.
      select coalesce(
        (select trim(p.first_name || ' ' || p.last_name) from public.people p
         where p.condominium_id = p_condominium and p.auth_user_id = p_id
         order by (p.status = 'active') desc, p.created_at limit 1),
        (select nullif(trim(pr.full_name), '') from public.profiles pr
         where pr.id = p_id and (
           exists (select 1 from public.condominium_memberships m
                   where m.condominium_id = p_condominium and m.user_id = p_id)
           or exists (select 1 from public.organization_memberships om
                      join public.condominiums c on c.organization_id = om.organization_id
                      where c.id = p_condominium and om.user_id = p_id))))
      into label;
    when 'concept' then
      select c.name into label from public.charge_concepts c where c.id = p_id and c.condominium_id = p_condominium;
    when 'charge_batch' then
      select concat_ws(' · ', b.name, b.period) into label from public.charge_batches b
      where b.id = p_id and b.condominium_id = p_condominium;
    when 'receivable' then
      select concat_ws(' · ', u.code, coalesce(nullif(trim(r.description), ''), c.name),
               to_char(r.issue_date, 'YYYY-MM-DD'), r.currency_code || ' ' || r.original_amount::text)
      into label
      from public.receivable_items r
      join public.units u on u.id = r.unit_id
      left join public.charge_concepts c on c.id = r.concept_id
      where r.id = p_id and r.condominium_id = p_condominium;
    when 'ledger_entry' then
      select concat_ws(' · ', u.code, nullif(trim(e.description), ''), to_char(e.effective_date, 'YYYY-MM-DD'),
               e.currency_code || ' ' || e.amount::text)
      into label
      from public.receivable_ledger_entries e
      left join public.units u on u.id = e.unit_id
      where e.id = p_id and e.condominium_id = p_condominium;
    when 'payment' then
      select concat_ws(' · ', u.code, to_char(p.payment_date, 'YYYY-MM-DD'),
               p.original_currency_code || ' ' || p.original_amount::text, nullif(trim(p.reference), ''))
      into label
      from public.payments p
      left join public.units u on u.id = p.unit_id
      -- Drafts are private to whoever prepares them and are not exported.
      where p.id = p_id and p.condominium_id = p_condominium and p.status <> 'draft';
    when 'allocation' then
      select habitta_internal.data_export_label(p_condominium, 'payment', a.payment_id) into label
      from public.payment_allocations a where a.id = p_id and a.condominium_id = p_condominium;
    when 'credit_application' then
      select concat_ws(' · ', u.code, a.credit_currency_code || ' ' || a.credit_amount::text,
               to_char(a.proposed_at, 'YYYY-MM-DD'))
      into label
      from public.credit_applications a
      left join public.units u on u.id = a.unit_id
      where a.id = p_id and a.condominium_id = p_condominium;
    when 'payment_method' then
      select m.display_name || ' (' || m.currency_code || ')' into label
      from public.condominium_payment_methods m where m.id = p_id and m.condominium_id = p_condominium;
    when 'agreement' then
      select concat_ws(' · ', u.code, a.currency_code, to_char(a.created_at, 'YYYY-MM-DD')) into label
      from public.payment_agreements a
      left join public.units u on u.id = a.unit_id
      where a.id = p_id and a.condominium_id = p_condominium;
    when 'proof' then
      select p.original_filename into label from public.payment_proofs p
      where p.id = p_id and p.condominium_id = p_condominium;
    when 'expense_category' then
      select c.name into label from public.expense_categories c where c.id = p_id and c.condominium_id = p_condominium;
    when 'vendor' then
      select v.name into label from public.vendors v where v.id = p_id and v.condominium_id = p_condominium;
    when 'expense' then
      select concat_ws(' · ', coalesce(nullif(trim(e.description), ''), e.invoice_number),
               to_char(e.expense_date, 'YYYY-MM-DD'), e.currency_code || ' ' || e.amount::text)
      into label
      from public.expenses e where e.id = p_id and e.condominium_id = p_condominium;
    when 'account' then
      select a.name || ' (' || a.currency_code || ')' into label
      from public.treasury_accounts a where a.id = p_id and a.condominium_id = p_condominium;
    when 'movement' then
      select concat_ws(' · ', a.name, to_char(m.occurred_on, 'YYYY-MM-DD'),
               m.currency_code || ' ' || m.amount::text, nullif(trim(m.description), ''))
      into label
      from public.treasury_movements m
      join public.treasury_accounts a on a.id = m.account_id
      where m.id = p_id and m.condominium_id = p_condominium;
    when 'transfer' then
      select concat_ws(' · ', f.name || ' → ' || t.name, to_char(x.occurred_on, 'YYYY-MM-DD'),
               x.currency_code || ' ' || x.amount::text)
      into label
      from public.treasury_transfers x
      join public.treasury_accounts f on f.id = x.from_account_id
      join public.treasury_accounts t on t.id = x.to_account_id
      where x.id = p_id and x.condominium_id = p_condominium;
    when 'reconciliation' then
      select concat_ws(' · ', a.name, to_char(r.period_start, 'YYYY-MM-DD') || ' – ' || to_char(r.period_end, 'YYYY-MM-DD'))
      into label
      from public.treasury_reconciliations r
      join public.treasury_accounts a on a.id = r.account_id
      where r.id = p_id and r.condominium_id = p_condominium;
    when 'exchange_rate' then
      select concat_ws(' · ', r.from_currency_code || '/' || r.to_currency_code, r.rate::text,
               to_char(r.effective_on, 'YYYY-MM-DD'))
      into label
      from public.condominium_exchange_rates r where r.id = p_id and r.condominium_id = p_condominium;
    when 'budget' then
      select b.name into label from public.budget_periods b where b.id = p_id and b.condominium_id = p_condominium;
    when 'budget_version' then
      select b.name || ' · v' || v.version_number into label
      from public.budget_versions v
      join public.budget_periods b on b.id = v.budget_period_id
      where v.id = p_id and v.condominium_id = p_condominium;
    when 'announcement' then
      select a.title into label from public.announcements a where a.id = p_id and a.condominium_id = p_condominium;
    when 'request_category' then
      select c.name into label from public.service_request_categories c
      where c.id = p_id and c.condominium_id = p_condominium;
    when 'request' then
      select concat_ws(' · ', r.request_number, r.title) into label
      from public.service_requests r where r.id = p_id and r.condominium_id = p_condominium;
    when 'request_comment' then
      select left(regexp_replace(c.body, '\s+', ' ', 'g'), 80) into label
      from public.service_request_comments c where c.id = p_id and c.condominium_id = p_condominium;
    when 'document_category' then
      select c.name into label from public.community_document_categories c
      where c.id = p_id and c.condominium_id = p_condominium;
    when 'folder' then
      select f.name into label from public.community_document_folders f
      where f.id = p_id and f.condominium_id = p_condominium;
    when 'document' then
      select d.title into label from public.community_documents d
      where d.id = p_id and d.condominium_id = p_condominium;
    when 'work_order' then
      select concat_ws(' · ', w.work_order_number, w.title) into label
      from public.maintenance_work_orders w where w.id = p_id and w.condominium_id = p_condominium;
    when 'quote' then
      select concat_ws(' · ', v.name, q.currency_code || ' ' || q.amount::text) into label
      from public.maintenance_quotes q
      left join public.vendors v on v.id = q.vendor_id
      where q.id = p_id and q.condominium_id = p_condominium;
    when 'proposal' then
      select g.title into label from public.governance_proposals g
      where g.id = p_id and g.condominium_id = p_condominium;
    when 'option' then
      select o.label into label from public.governance_options o
      where o.id = p_id and o.condominium_id = p_condominium;
    else
      label := null;
  end case;
  return label;
end;
$$;

-- p_refs maps a column to a kind, or to {"by": column, "map": {value: kind}} when the kind
-- depends on another column (a treasury movement's source, an audit event's entity).
create function habitta_internal.data_export_row_labels(p_condominium uuid, p_row jsonb, p_refs jsonb)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(x.column_name, x.label) filter (where x.label is not null), '{}'::jsonb)
  from (
    select ref.key as column_name,
      habitta_internal.data_export_label(p_condominium,
        case when jsonb_typeof(ref.value) = 'string' then ref.value #>> '{}'
             else ref.value -> 'map' ->> (p_row ->> (ref.value ->> 'by')) end,
        habitta_internal.data_export_uuid(p_row ->> ref.key)) as label
    from jsonb_each(p_refs) ref
    where p_row ? ref.key) x;
$$;
revoke all on function habitta_internal.data_export_uuid(text) from public, anon, authenticated, service_role;
revoke all on function habitta_internal.data_export_label(uuid, text, uuid) from public, anon, authenticated, service_role;
revoke all on function habitta_internal.data_export_row_labels(uuid, jsonb, jsonb) from public, anon, authenticated, service_role;

-- ============================================================================== export tables
create table habitta_internal.backup_settings (
  id boolean primary key default true check (id),
  daily_retention_days integer not null default 30 check (daily_retention_days between 7 and 365),
  monthly_retention_months integer not null default 12 check (monthly_retention_months between 1 and 120),
  export_link_days integer not null default 7 check (export_link_days between 1 and 30),
  rpo_target_hours integer not null default 24 check (rpo_target_hours between 1 and 168),
  rto_target_hours integer not null default 4 check (rto_target_hours between 1 and 168),
  drill_interval_days integer not null default 90 check (drill_interval_days between 7 and 365),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into habitta_internal.backup_settings (id) values (true);
revoke all on habitta_internal.backup_settings from public, anon, authenticated, service_role;

create table public.data_export_schedules (
  id uuid primary key default gen_random_uuid(),
  condominium_id uuid not null unique references public.condominiums(id) on delete cascade,
  active boolean not null default true,
  frequency text not null check (frequency in ('weekly', 'monthly')),
  day_of_week integer check (day_of_week between 1 and 7),
  day_of_month integer check (day_of_month between 1 and 28),
  modules text[] not null check (cardinality(modules) between 1 and 12),
  formats text[] not null check (cardinality(formats) between 1 and 2
    and formats <@ array['xlsx', 'csv']::text[]),
  include_files boolean not null default true,
  -- Language of the workbook's headings, values and guide; the CSV stays technical either way.
  language text not null default 'es' check (language in ('es', 'en')),
  -- Accepted by whoever saved the schedule: if the workbook would exceed what Excel opens
  -- comfortably, the data is delivered as CSV instead. Without it such an export fails.
  csv_fallback boolean not null default false,
  next_run_at timestamptz,
  last_enqueued_at timestamptz,
  suspended_reason text check (suspended_reason is null or suspended_reason in ('owner_without_permission')),
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((frequency = 'weekly' and day_of_week is not null and day_of_month is null)
      or (frequency = 'monthly' and day_of_month is not null and day_of_week is null))
);

create table public.data_export_jobs (
  id uuid primary key default gen_random_uuid(),
  condominium_id uuid not null references public.condominiums(id) on delete cascade,
  requested_by uuid references auth.users(id) on delete set null,
  origin text not null check (origin in ('manual', 'scheduled')),
  schedule_id uuid references public.data_export_schedules(id) on delete set null,
  schedule_period text,
  scope text not null check (scope in ('full', 'custom')),
  modules text[] not null check (cardinality(modules) between 1 and 12),
  formats text[] not null check (cardinality(formats) between 1 and 2
    and formats <@ array['xlsx', 'csv']::text[]),
  include_files boolean not null,
  period_from date,
  period_to date,
  language text not null default 'es' check (language in ('es', 'en')),
  csv_fallback boolean not null default false,
  status text not null default 'queued'
    check (status in ('queued', 'running', 'succeeded', 'failed', 'cancelled', 'expired')),
  attempts integer not null default 0 check (attempts between 0 and 10),
  lease_id uuid,
  lease_until timestamptz,
  pending_object_key text,
  pending_upload_id text,
  object_key text,
  file_name text,
  byte_size bigint check (byte_size is null or byte_size >= 0),
  sha256 text check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
  summary jsonb not null default '{}'::jsonb check (jsonb_typeof(summary) = 'object'),
  error_code text check (error_code is null or error_code ~ '^[a-z][a-z0-9_]{2,60}$'),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  expires_at timestamptz,
  expired_at timestamptz,
  check ((period_from is null) = (period_to is null)),
  check (period_from is null or period_from <= period_to),
  check (status <> 'succeeded' or (object_key is not null and sha256 is not null and expires_at is not null)),
  unique (schedule_id, schedule_period)
);
-- At most one export in progress per condominium: generation is heavy, and two at once would only
-- race for the same lease.
create unique index data_export_jobs_one_active
  on public.data_export_jobs (condominium_id) where status in ('queued', 'running');
create index data_export_jobs_condominium_idx on public.data_export_jobs (condominium_id, created_at desc);
create index data_export_jobs_status_idx on public.data_export_jobs (status, created_at);

create table public.data_export_events (
  id uuid primary key default gen_random_uuid(),
  condominium_id uuid not null references public.condominiums(id) on delete cascade,
  job_id uuid references public.data_export_jobs(id) on delete set null,
  actor_user_id uuid references auth.users(id) on delete set null,
  event_type text not null check (event_type in ('requested', 'started', 'succeeded', 'failed',
    'retry_scheduled', 'downloaded', 'cancelled', 'expired', 'schedule_saved', 'schedule_suspended',
    'permission_revoked')),
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  occurred_at timestamptz not null default now()
);
create index data_export_events_condominium_idx on public.data_export_events (condominium_id, occurred_at desc);

create function habitta_internal.data_export_events_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Links may be cleared when the job or the actor disappears; the content never changes.
  if tg_op = 'UPDATE'
    and (to_jsonb(new) - 'job_id' - 'actor_user_id') = (to_jsonb(old) - 'job_id' - 'actor_user_id') then
    return new;
  end if;
  -- The whole condominium is being deleted (cascade); its export history goes with it.
  if tg_op = 'DELETE' and not exists (
      select 1 from public.condominiums c where c.id = old.condominium_id) then
    return old;
  end if;
  raise exception 'data export events are append-only' using errcode = '42501';
end;
$$;
create trigger data_export_events_append_only
  before update or delete on public.data_export_events
  for each row execute function habitta_internal.data_export_events_append_only();

-- Objects of exports whose rows disappear (condominium deleted) are still swept from R2.
-- Every object an export may have left in R2 and that no export owns any more: an abandoned or
-- failed attempt, the package of a deleted condominium. A row is removed only after the Worker
-- confirms the object is gone (service_settle_data_export_orphan_v1); a claim only leases it.
create table habitta_internal.data_export_orphan_objects (
  object_key text primary key,
  upload_id text,
  recorded_at timestamptz not null default now(),
  attempts integer not null default 0 check (attempts >= 0),
  claimed_until timestamptz,
  last_error text check (last_error is null or last_error ~ '^[a-z][a-z0-9_]{2,60}$')
);
revoke all on habitta_internal.data_export_orphan_objects from public, anon, authenticated, service_role;

create function habitta_internal.data_export_jobs_keep_objects()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.object_key is not null and old.status <> 'expired' then
    insert into habitta_internal.data_export_orphan_objects (object_key)
    values (old.object_key) on conflict do nothing;
  end if;
  if old.pending_object_key is not null then
    insert into habitta_internal.data_export_orphan_objects (object_key, upload_id)
    values (old.pending_object_key, old.pending_upload_id) on conflict do nothing;
  end if;
  return old;
end;
$$;
create trigger data_export_jobs_keep_objects
  before delete on public.data_export_jobs
  for each row execute function habitta_internal.data_export_jobs_keep_objects();

-- An attempt's object (recorded, or possibly written) is handed to the orphan queue before the
-- job forgets it, so nothing in R2 is ever left without a reference.
create function habitta_internal.data_export_release_pending(p_object_key text, p_upload_id text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into habitta_internal.data_export_orphan_objects (object_key, upload_id)
  select p_object_key, p_upload_id where p_object_key is not null
  on conflict (object_key) do update
    set upload_id = coalesce(excluded.upload_id, habitta_internal.data_export_orphan_objects.upload_id);
$$;
revoke all on function habitta_internal.data_export_release_pending(text, text)
  from public, anon, authenticated, service_role;

-- Leases orphan objects for deletion. A key that a succeeded export or a live attempt still owns
-- is never handed out, whatever the queue says.
create function habitta_internal.data_export_take_orphans(p_limit integer)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  with picked as (
    select o.object_key from habitta_internal.data_export_orphan_objects o
    where (o.claimed_until is null or o.claimed_until < now())
      and not exists (select 1 from public.data_export_jobs j
                      where j.object_key = o.object_key and j.status = 'succeeded')
      and not exists (select 1 from public.data_export_jobs j
                      where j.pending_object_key = o.object_key and j.status = 'running'
                        and j.lease_until > now())
    order by o.recorded_at
    limit least(greatest(coalesce(p_limit, 20), 1), 100)
    for update of o skip locked),
  leased as (
    update habitta_internal.data_export_orphan_objects o
    set claimed_until = now() + interval '10 minutes', attempts = o.attempts + 1
    from picked where o.object_key = picked.object_key
    returning o.object_key, o.upload_id)
  select coalesce(jsonb_agg(jsonb_build_object('object_key', l.object_key, 'upload_id', l.upload_id)
                            order by l.object_key), '[]'::jsonb)
  from leased l;
$$;
revoke all on function habitta_internal.data_export_take_orphans(integer)
  from public, anon, authenticated, service_role;

-- Everything is read and written through the functions below.
alter table public.data_export_schedules enable row level security;
alter table public.data_export_jobs enable row level security;
alter table public.data_export_events enable row level security;
revoke all on public.data_export_schedules, public.data_export_jobs, public.data_export_events
  from public, anon, authenticated, service_role;

create function habitta_internal.record_data_export_event(
  p_condominium uuid, p_job uuid, p_actor uuid, p_event text, p_metadata jsonb default '{}'::jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.data_export_events (condominium_id, job_id, actor_user_id, event_type, metadata)
  values (p_condominium, p_job, p_actor, p_event, coalesce(p_metadata, '{}'::jsonb));
$$;
revoke all on function habitta_internal.record_data_export_event(uuid, uuid, uuid, text, jsonb)
  from public, anon, authenticated, service_role;

-- The public view of a job: never the storage key, lease or upload identifiers.
create function habitta_internal.data_export_job_json(j public.data_export_jobs)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', j.id, 'origin', j.origin, 'scope', j.scope, 'modules', to_jsonb(j.modules),
    'formats', to_jsonb(j.formats), 'include_files', j.include_files, 'language', j.language,
    'csv_fallback', j.csv_fallback,
    'period_from', j.period_from, 'period_to', j.period_to, 'status', j.status,
    'attempts', j.attempts, 'file_name', j.file_name, 'byte_size', j.byte_size,
    'sha256', j.sha256, 'summary', j.summary, 'error_code', j.error_code,
    'created_at', j.created_at, 'started_at', j.started_at, 'finished_at', j.finished_at,
    'expires_at', j.expires_at, 'requested_by', j.requested_by,
    'requested_by_name', (select p.full_name from public.profiles p where p.id = j.requested_by),
    'downloadable', j.status = 'succeeded' and j.expires_at > now());
$$;
revoke all on function habitta_internal.data_export_job_json(public.data_export_jobs)
  from public, anon, authenticated, service_role;

create function habitta_internal.data_export_all_modules()
returns text[]
language sql
stable
set search_path = ''
as $$
  select array_agg(m.module order by m.first_order)
  from (select d.module, min(d.sort_order) as first_order
        from habitta_internal.data_export_datasets d group by d.module) m;
$$;
revoke all on function habitta_internal.data_export_all_modules() from public, anon, authenticated, service_role;

create function habitta_internal.data_export_validate_choice(p_modules text[], p_formats text[])
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_modules is null or cardinality(p_modules) = 0
    or not (p_modules <@ habitta_internal.data_export_all_modules()) then
    raise exception 'choose at least one valid module' using errcode = '22023';
  end if;
  if p_formats is null or cardinality(p_formats) = 0
    or not (p_formats <@ array['xlsx', 'csv']::text[]) then
    raise exception 'choose at least one valid format' using errcode = '22023';
  end if;
end;
$$;
revoke all on function habitta_internal.data_export_validate_choice(text[], text[])
  from public, anon, authenticated, service_role;

create function habitta_internal.data_export_next_run(
  p_frequency text, p_day_of_week integer, p_day_of_month integer, p_after timestamptz)
returns timestamptz
language plpgsql
immutable
set search_path = ''
as $$
declare
  base date := (p_after at time zone 'UTC')::date;
  candidate date;
begin
  if p_frequency = 'weekly' then
    candidate := base + ((p_day_of_week - extract(isodow from base)::integer + 7) % 7);
    if ((candidate + time '06:00') at time zone 'UTC') <= p_after then
      candidate := candidate + 7;
    end if;
  else
    candidate := make_date(extract(year from base)::integer, extract(month from base)::integer, p_day_of_month);
    if ((candidate + time '06:00') at time zone 'UTC') <= p_after then
      candidate := (candidate + interval '1 month')::date;
    end if;
  end if;
  return (candidate + time '06:00') at time zone 'UTC';
end;
$$;
revoke all on function habitta_internal.data_export_next_run(text, integer, integer, timestamptz)
  from public, anon, authenticated, service_role;

-- ============================================================================ customer RPCs
create function public.get_condominium_data_export_overview_v1(p_condominium uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  s public.data_export_schedules;
begin
  if not public.can_export_condominium_data(p_condominium) then
    raise exception 'condominium administration required' using errcode = '42501';
  end if;
  select * into s from public.data_export_schedules x where x.condominium_id = p_condominium;
  return jsonb_build_object(
    'modules', (
      select jsonb_agg(jsonb_build_object(
          'module', m.module,
          'datasets', m.datasets) order by m.first_order)
      from (
        select d.module, min(d.sort_order) as first_order,
               jsonb_agg(jsonb_build_object('dataset', d.dataset, 'label', d.label_es,
                 'description', d.description_es, 'has_files', d.file_key_column is not null,
                 'period_filtered', d.period_column is not null) order by d.sort_order) as datasets
        from habitta_internal.data_export_datasets d group by d.module) m),
    'link_days', (select b.export_link_days from habitta_internal.backup_settings b),
    'schedule', case when s.id is null then null else jsonb_build_object(
      'active', s.active, 'frequency', s.frequency, 'day_of_week', s.day_of_week,
      'day_of_month', s.day_of_month, 'modules', to_jsonb(s.modules), 'formats', to_jsonb(s.formats),
      'include_files', s.include_files, 'language', s.language, 'csv_fallback', s.csv_fallback,
      'next_run_at', s.next_run_at,
      'last_enqueued_at', s.last_enqueued_at, 'suspended_reason', s.suspended_reason,
      'updated_at', s.updated_at) end,
    'jobs', coalesce((
      select jsonb_agg(habitta_internal.data_export_job_json(j) order by j.created_at desc)
      from public.data_export_jobs j
      where j.id in (select x.id from public.data_export_jobs x where x.condominium_id = p_condominium
                     order by x.created_at desc limit 25)), '[]'::jsonb));
end;
$$;
revoke all on function public.get_condominium_data_export_overview_v1(uuid) from public, anon;
grant execute on function public.get_condominium_data_export_overview_v1(uuid) to authenticated;

create function public.request_condominium_data_export_v1(
  p_condominium uuid,
  p_scope text,
  p_modules text[],
  p_formats text[],
  p_include_files boolean,
  p_period_from date default null,
  p_period_to date default null,
  p_language text default 'es',
  p_csv_fallback boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  chosen text[];
  j public.data_export_jobs;
  recent bigint;
  retry_after integer;
begin
  if not public.can_export_condominium_data(p_condominium) then
    raise exception 'condominium administration required' using errcode = '42501';
  end if;
  if p_scope not in ('full', 'custom') then
    raise exception 'invalid export scope' using errcode = '22023';
  end if;
  if coalesce(p_language, 'es') not in ('es', 'en') then
    raise exception 'invalid export language' using errcode = '22023';
  end if;
  chosen := case when p_scope = 'full' then habitta_internal.data_export_all_modules()
                 else (select array_agg(distinct m order by m) from unnest(p_modules) m) end;
  perform habitta_internal.data_export_validate_choice(chosen, p_formats);
  if p_scope = 'full' and (p_period_from is not null or p_period_to is not null) then
    raise exception 'a complete export covers the whole history' using errcode = '22023';
  end if;
  if (p_period_from is null) <> (p_period_to is null)
    or p_period_from > p_period_to
    or p_period_to > current_date
    or p_period_to - p_period_from > 3660 then
    raise exception 'invalid export period' using errcode = '22023';
  end if;
  -- Serialize requests per condominium; the partial unique index is the final guarantee.
  perform 1 from public.condominiums c where c.id = p_condominium for update;
  -- Both refusals are expected outcomes, not server faults. SQLSTATE PGRST lets PostgREST answer
  -- 409 and 429 (a plain 55P03 or 54000 became HTTP 500); the body keeps the same code and hint.
  if exists (select 1 from public.data_export_jobs x
             where x.condominium_id = p_condominium and x.status in ('queued', 'running')) then
    raise sqlstate 'PGRST' using
      message = json_build_object('code', '55P03', 'details', null, 'hint', 'export_in_progress',
        'message', 'an export of this condominium is already in progress')::text,
      detail = json_build_object('status', 409, 'headers', json_build_object())::text;
  end if;
  select count(*) into recent from public.data_export_jobs x
  where x.condominium_id = p_condominium and x.origin = 'manual'
    and x.created_at > now() - interval '24 hours';
  if recent >= 5 then
    -- Seconds until enough of the last day's requests leave the 24-hour window.
    select greatest(1, ceil(extract(epoch from x.created_at + interval '24 hours' - now())))::integer
    into retry_after
    from public.data_export_jobs x
    where x.condominium_id = p_condominium and x.origin = 'manual'
      and x.created_at > now() - interval '24 hours'
    order by x.created_at
    offset recent - 5 limit 1;
    raise sqlstate 'PGRST' using
      message = json_build_object('code', '54000', 'details', null, 'hint', 'export_daily_limit',
        'message', 'daily export limit reached for this condominium')::text,
      detail = json_build_object('status', 429,
        'headers', json_build_object('Retry-After', retry_after::text))::text;
  end if;
  insert into public.data_export_jobs
    (condominium_id, requested_by, origin, scope, modules, formats, include_files, period_from, period_to, language,
     csv_fallback)
  values
    (p_condominium, auth.uid(), 'manual', p_scope, chosen,
     (select array_agg(distinct f order by f) from unnest(p_formats) f),
     coalesce(p_include_files, false), p_period_from, p_period_to, coalesce(p_language, 'es'),
     coalesce(p_csv_fallback, false))
  returning * into j;
  perform habitta_internal.record_data_export_event(p_condominium, j.id, auth.uid(), 'requested',
    jsonb_build_object('scope', j.scope, 'modules', to_jsonb(j.modules), 'formats', to_jsonb(j.formats),
      'include_files', j.include_files, 'period_from', j.period_from, 'period_to', j.period_to,
      'language', j.language, 'csv_fallback', j.csv_fallback));
  return habitta_internal.data_export_job_json(j);
end;
$$;
revoke all on function public.request_condominium_data_export_v1(uuid, text, text[], text[], boolean, date, date, text, boolean) from public, anon;
grant execute on function public.request_condominium_data_export_v1(uuid, text, text[], text[], boolean, date, date, text, boolean) to authenticated;

create function public.cancel_condominium_data_export_v1(p_job uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  j public.data_export_jobs;
begin
  select * into j from public.data_export_jobs x where x.id = p_job for update;
  if not found or not public.can_export_condominium_data(j.condominium_id) then
    raise exception 'export not found' using errcode = '42501';
  end if;
  if j.status <> 'queued' then
    -- 409, not a server fault (a plain 55000 became HTTP 500).
    raise sqlstate 'PGRST' using
      message = json_build_object('code', '55000', 'details', null, 'hint', 'export_not_queued',
        'message', 'only a queued export can be cancelled')::text,
      detail = json_build_object('status', 409, 'headers', json_build_object())::text;
  end if;
  update public.data_export_jobs set status = 'cancelled', finished_at = now()
  where id = p_job returning * into j;
  perform habitta_internal.record_data_export_event(j.condominium_id, j.id, auth.uid(), 'cancelled');
  return habitta_internal.data_export_job_json(j);
end;
$$;
revoke all on function public.cancel_condominium_data_export_v1(uuid) from public, anon;
grant execute on function public.cancel_condominium_data_export_v1(uuid) to authenticated;

create function public.save_condominium_data_export_schedule_v1(
  p_condominium uuid,
  p_active boolean,
  p_frequency text,
  p_day integer,
  p_modules text[],
  p_formats text[],
  p_include_files boolean,
  p_language text default 'es',
  p_csv_fallback boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  chosen text[] := (select array_agg(distinct m order by m) from unnest(p_modules) m);
  s public.data_export_schedules;
begin
  if not public.can_export_condominium_data(p_condominium) then
    raise exception 'condominium administration required' using errcode = '42501';
  end if;
  perform habitta_internal.data_export_validate_choice(chosen, p_formats);
  if p_frequency not in ('weekly', 'monthly')
    or (p_frequency = 'weekly' and (p_day is null or p_day not between 1 and 7))
    or (p_frequency = 'monthly' and (p_day is null or p_day not between 1 and 28)) then
    raise exception 'invalid schedule' using errcode = '22023';
  end if;
  if coalesce(p_language, 'es') not in ('es', 'en') then
    raise exception 'invalid export language' using errcode = '22023';
  end if;
  insert into public.data_export_schedules as x
    (condominium_id, active, frequency, day_of_week, day_of_month, modules, formats, include_files,
     language, csv_fallback, next_run_at, created_by, updated_by)
  values
    (p_condominium, coalesce(p_active, true), p_frequency,
     case when p_frequency = 'weekly' then p_day end,
     case when p_frequency = 'monthly' then p_day end,
     chosen, (select array_agg(distinct f order by f) from unnest(p_formats) f), coalesce(p_include_files, true),
     coalesce(p_language, 'es'), coalesce(p_csv_fallback, false),
     habitta_internal.data_export_next_run(p_frequency,
       case when p_frequency = 'weekly' then p_day end,
       case when p_frequency = 'monthly' then p_day end, now()),
     auth.uid(), auth.uid())
  on conflict (condominium_id) do update set
    active = excluded.active, frequency = excluded.frequency, day_of_week = excluded.day_of_week,
    day_of_month = excluded.day_of_month, modules = excluded.modules, formats = excluded.formats,
    include_files = excluded.include_files, language = excluded.language,
    csv_fallback = excluded.csv_fallback, next_run_at = excluded.next_run_at,
    -- Whoever saves the schedule becomes the account it runs as and is re-authorized each time.
    created_by = auth.uid(), updated_by = auth.uid(), suspended_reason = null, updated_at = now()
  returning * into s;
  perform habitta_internal.record_data_export_event(p_condominium, null, auth.uid(), 'schedule_saved',
    jsonb_build_object('active', s.active, 'frequency', s.frequency, 'day_of_week', s.day_of_week,
      'day_of_month', s.day_of_month, 'modules', to_jsonb(s.modules), 'formats', to_jsonb(s.formats),
      'include_files', s.include_files, 'language', s.language, 'csv_fallback', s.csv_fallback));
  return public.get_condominium_data_export_overview_v1(p_condominium) -> 'schedule';
end;
$$;
revoke all on function public.save_condominium_data_export_schedule_v1(uuid, boolean, text, integer, text[], text[], boolean, text, boolean) from public, anon;
grant execute on function public.save_condominium_data_export_schedule_v1(uuid, boolean, text, integer, text[], text[], boolean, text, boolean) to authenticated;

-- The Worker calls this with the downloader's own session, so revoking a role revokes the link
-- immediately; there is no bearer URL that outlives the permission.
create function public.authorize_condominium_data_export_download_v1(p_job uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  j public.data_export_jobs;
begin
  select * into j from public.data_export_jobs x where x.id = p_job;
  if not found or not public.can_export_condominium_data(j.condominium_id) then
    raise exception 'export not found' using errcode = '42501';
  end if;
  if j.status <> 'succeeded' or j.expires_at <= now() then
    raise exception 'this export is no longer available' using errcode = '55000', hint = 'export_expired';
  end if;
  perform habitta_internal.record_data_export_event(j.condominium_id, j.id, auth.uid(), 'downloaded');
  return jsonb_build_object('condominium_id', j.condominium_id, 'object_key', j.object_key,
    'file_name', j.file_name, 'byte_size', j.byte_size, 'sha256', j.sha256);
end;
$$;
revoke all on function public.authorize_condominium_data_export_download_v1(uuid) from public, anon;
grant execute on function public.authorize_condominium_data_export_download_v1(uuid) to authenticated;

-- ============================================================================= worker (service)
create function public.service_claim_data_export_job_v1()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  j public.data_export_jobs;
  cleanup jsonb := '[]'::jsonb;
begin
  select * into j from public.data_export_jobs x
  where x.status = 'queued' or (x.status = 'running' and x.lease_until < now())
  order by x.created_at
  limit 1
  for update skip locked;
  -- A previous attempt that died mid-upload: its object goes to the orphan queue (persistent)
  -- before the job forgets it, and is deleted from there.
  if found and j.pending_object_key is not null then
    perform habitta_internal.data_export_release_pending(j.pending_object_key, j.pending_upload_id);
  end if;
  -- Objects to delete: leased, not removed, until the Worker confirms each deletion.
  cleanup := habitta_internal.data_export_take_orphans(20);
  if j.id is null then
    return jsonb_build_object('job', null, 'cleanup', cleanup);
  end if;

  if j.attempts >= 3 then
    update public.data_export_jobs set status = 'failed', error_code = 'attempts_exhausted',
      finished_at = now(), lease_id = null, lease_until = null,
      pending_object_key = null, pending_upload_id = null
    where id = j.id;
    perform habitta_internal.record_data_export_event(j.condominium_id, j.id, null, 'failed',
      jsonb_build_object('error_code', 'attempts_exhausted'));
    return jsonb_build_object('job', null, 'cleanup', cleanup);
  end if;

  if not habitta_internal.user_can_export_condominium_data(j.requested_by, j.condominium_id) then
    update public.data_export_jobs set status = 'failed', error_code = 'permission_revoked',
      finished_at = now(), lease_id = null, lease_until = null,
      pending_object_key = null, pending_upload_id = null
    where id = j.id;
    perform habitta_internal.record_data_export_event(j.condominium_id, j.id, null, 'permission_revoked');
    return jsonb_build_object('job', null, 'cleanup', cleanup);
  end if;

  update public.data_export_jobs set status = 'running', attempts = attempts + 1,
    lease_id = gen_random_uuid(), lease_until = now() + interval '14 minutes',
    started_at = coalesce(started_at, now()), pending_object_key = null, pending_upload_id = null,
    error_code = null
  where id = j.id
  returning * into j;
  perform habitta_internal.record_data_export_event(j.condominium_id, j.id, null, 'started',
    jsonb_build_object('attempt', j.attempts));

  return jsonb_build_object(
    'cleanup', cleanup,
    'job', jsonb_build_object(
      'id', j.id, 'lease_id', j.lease_id, 'attempt', j.attempts,
      'condominium_id', j.condominium_id,
      'condominium_name', (select c.name from public.condominiums c where c.id = j.condominium_id),
      'condominium_timezone', (select c.timezone from public.condominiums c where c.id = j.condominium_id),
      'language', j.language,
      'csv_fallback', j.csv_fallback,
      'scope', j.scope, 'modules', to_jsonb(j.modules), 'formats', to_jsonb(j.formats),
      'include_files', j.include_files, 'period_from', j.period_from, 'period_to', j.period_to,
      'origin', j.origin, 'created_at', j.created_at,
      'datasets', (
        select jsonb_agg(jsonb_build_object(
            'dataset', d.dataset, 'module', d.module, 'label_es', d.label_es, 'label_en', d.label_en,
            'description_es', d.description_es, 'has_files', d.file_key_column is not null,
            'period_filtered', d.period_column is not null)
          order by d.sort_order)
        from habitta_internal.data_export_datasets d where d.module = any(j.modules))));
end;
$$;

create function habitta_internal.data_export_running_job(p_job uuid, p_lease uuid)
returns public.data_export_jobs
language plpgsql
security definer
set search_path = ''
as $$
declare
  j public.data_export_jobs;
begin
  -- Each call is also a heartbeat: a live worker keeps its lease, a dead one loses it.
  update public.data_export_jobs set lease_until = now() + interval '14 minutes'
  where id = p_job and status = 'running' and lease_id = p_lease
  returning * into j;
  if not found then
    raise exception 'export lease lost' using errcode = '55000';
  end if;
  return j;
end;
$$;
revoke all on function habitta_internal.data_export_running_job(uuid, uuid) from public, anon, authenticated, service_role;

create function public.service_data_export_dataset_v1(p_job uuid, p_lease uuid, p_dataset text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  j public.data_export_jobs := habitta_internal.data_export_running_job(p_job, p_lease);
begin
  if not exists (select 1 from habitta_internal.data_export_datasets d
                 where d.dataset = p_dataset and d.module = any(j.modules)) then
    raise exception 'dataset not part of this export' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'columns', habitta_internal.data_export_columns(p_dataset),
    'count', habitta_internal.data_export_count(j.condominium_id, p_dataset, j.period_from, j.period_to));
end;
$$;

-- The condominium and the period come from the job, never from the caller.
create function public.service_data_export_page_v1(
  p_job uuid, p_lease uuid, p_dataset text, p_after text, p_limit integer, p_refs jsonb default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  j public.data_export_jobs := habitta_internal.data_export_running_job(p_job, p_lease);
begin
  if not exists (select 1 from habitta_internal.data_export_datasets d
                 where d.dataset = p_dataset and d.module = any(j.modules)) then
    raise exception 'dataset not part of this export' using errcode = '22023';
  end if;
  if p_refs is not null and (jsonb_typeof(p_refs) <> 'object'
      or (select count(*) from jsonb_object_keys(p_refs)) > 40) then
    raise exception 'invalid reference map' using errcode = '22023';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
        'k', r.row_key, 'd', r.row_data,
        -- Display labels for the workbook, resolved inside this condominium only. A column the
        -- export withholds is never resolved, because only columns present in the row are read.
        'l', case when p_refs is null then null else habitta_internal.data_export_row_labels(
               j.condominium_id, r.row_data, p_refs) end,
        -- A file row whose key is null was removed on purpose (retention): reported, not fetched.
        'f', case when not j.include_files or (r.file_key is null and r.file_name is null) then null
             else jsonb_build_object('key', r.file_key, 'name', r.file_name, 'sha256', r.file_sha256) end)
      order by r.row_key collate "C")
    from habitta_internal.data_export_rows(j.condominium_id, p_dataset, j.period_from, j.period_to,
      p_after, least(greatest(coalesce(p_limit, 500), 1), 1000)) r), '[]'::jsonb);
end;
$$;

create function public.service_record_data_export_upload_v1(
  p_job uuid, p_lease uuid, p_object_key text, p_upload_id text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  j public.data_export_jobs := habitta_internal.data_export_running_job(p_job, p_lease);
begin
  if p_object_key !~ ('^exports/' || j.condominium_id::text || '/' || j.id::text || '/[A-Za-z0-9._-]{1,120}$') then
    raise exception 'invalid export object key' using errcode = '22023';
  end if;
  -- Called first with no upload id (before anything exists in R2), then with the multipart
  -- upload's id. A different key recorded earlier is handed to the orphan queue, never dropped.
  if j.pending_object_key is not null and j.pending_object_key <> p_object_key then
    perform habitta_internal.data_export_release_pending(j.pending_object_key, j.pending_upload_id);
  end if;
  update public.data_export_jobs set pending_object_key = p_object_key,
    pending_upload_id = coalesce(p_upload_id, case when j.pending_object_key = p_object_key
                                                   then j.pending_upload_id end)
  where id = p_job;
end;
$$;

create function public.service_complete_data_export_job_v1(
  p_job uuid, p_lease uuid, p_object_key text, p_file_name text, p_byte_size bigint,
  p_sha256 text, p_summary jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  j public.data_export_jobs := habitta_internal.data_export_running_job(p_job, p_lease);
begin
  if p_object_key is distinct from j.pending_object_key then
    raise exception 'completed object does not match the recorded upload' using errcode = '22023';
  end if;
  if p_summary is null or jsonb_typeof(p_summary) <> 'object' or length(p_summary::text) > 20000 then
    raise exception 'invalid export summary' using errcode = '22023';
  end if;
  update public.data_export_jobs set status = 'succeeded', object_key = p_object_key,
    file_name = p_file_name, byte_size = p_byte_size, sha256 = p_sha256, summary = p_summary,
    finished_at = now(), lease_id = null, lease_until = null,
    pending_object_key = null, pending_upload_id = null,
    expires_at = now() + make_interval(days => (select b.export_link_days from habitta_internal.backup_settings b))
  where id = p_job returning * into j;
  if j.schedule_id is not null then
    update public.data_export_schedules set last_enqueued_at = coalesce(last_enqueued_at, now())
    where id = j.schedule_id;
  end if;
  perform habitta_internal.record_data_export_event(j.condominium_id, j.id, null, 'succeeded',
    jsonb_build_object('byte_size', j.byte_size, 'sha256', j.sha256, 'records', p_summary -> 'records',
      'files', p_summary -> 'files'));
  return habitta_internal.data_export_job_json(j);
end;
$$;

create function public.service_fail_data_export_job_v1(
  p_job uuid, p_lease uuid, p_error_code text, p_retryable boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  j public.data_export_jobs := habitta_internal.data_export_running_job(p_job, p_lease);
  code text := case when p_error_code ~ '^[a-z][a-z0-9_]{2,60}$' then p_error_code else 'export_failed' end;
begin
  -- The attempt's object may exist (a completed upload whose completion was not recorded): it
  -- goes to the orphan queue before the reference is cleared.
  perform habitta_internal.data_export_release_pending(j.pending_object_key, j.pending_upload_id);
  if coalesce(p_retryable, false) and j.attempts < 3 then
    update public.data_export_jobs set status = 'queued', error_code = code, lease_id = null,
      lease_until = null, pending_object_key = null, pending_upload_id = null
    where id = p_job returning * into j;
    perform habitta_internal.record_data_export_event(j.condominium_id, j.id, null, 'retry_scheduled',
      jsonb_build_object('error_code', code, 'attempt', j.attempts));
  else
    update public.data_export_jobs set status = 'failed', error_code = code, finished_at = now(),
      lease_id = null, lease_until = null, pending_object_key = null, pending_upload_id = null
    where id = p_job returning * into j;
    perform habitta_internal.record_data_export_event(j.condominium_id, j.id, null, 'failed',
      jsonb_build_object('error_code', code, 'attempt', j.attempts));
  end if;
  return habitta_internal.data_export_job_json(j);
end;
$$;

-- The Worker reports each leased orphan: deleted (the reference goes) or not (it stays, with
-- the error, and is leased again later). A key a succeeded export owns is never forgotten.
create function public.service_settle_data_export_orphan_v1(
  p_object_key text, p_deleted boolean, p_error text default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.data_export_jobs j
             where j.object_key = p_object_key and j.status = 'succeeded') then
    raise exception 'object belongs to a valid export' using errcode = '55000';
  end if;
  if coalesce(p_deleted, false) then
    delete from habitta_internal.data_export_orphan_objects o where o.object_key = p_object_key;
    return found;
  end if;
  update habitta_internal.data_export_orphan_objects o
  set last_error = case when p_error ~ '^[a-z][a-z0-9_]{2,60}$' then p_error else 'delete_failed' end,
      claimed_until = now() + make_interval(mins => least(o.attempts, 12) * 10)
  where o.object_key = p_object_key;
  return false;
end;
$$;

create function public.service_enqueue_due_data_export_schedules_v1(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.data_export_schedules;
  created integer := 0;
  period text;
  inserted uuid;
begin
  for s in
    select * from public.data_export_schedules x
    where x.active and x.next_run_at is not null and x.next_run_at <= p_now
    order by x.next_run_at
    limit 50
    for update skip locked
  loop
    period := to_char(s.next_run_at at time zone 'UTC', 'YYYY-MM-DD');
    if not habitta_internal.user_can_export_condominium_data(s.created_by, s.condominium_id) then
      update public.data_export_schedules set active = false,
        suspended_reason = 'owner_without_permission', updated_at = now()
      where id = s.id;
      perform habitta_internal.record_data_export_event(s.condominium_id, null, null, 'schedule_suspended',
        jsonb_build_object('reason', 'owner_without_permission'));
      continue;
    end if;
    inserted := null;
    -- A manual export already running takes this slot; the schedule tries again next period.
    if not exists (select 1 from public.data_export_jobs x
                   where x.condominium_id = s.condominium_id and x.status in ('queued', 'running')) then
      insert into public.data_export_jobs
        (condominium_id, requested_by, origin, schedule_id, schedule_period, scope, modules, formats, include_files, language,
         csv_fallback)
      values
        (s.condominium_id, s.created_by, 'scheduled', s.id, period,
         case when s.modules @> habitta_internal.data_export_all_modules() then 'full' else 'custom' end,
         s.modules, s.formats, s.include_files, s.language, s.csv_fallback)
      on conflict do nothing
      returning id into inserted;
    end if;
    if inserted is not null then
      created := created + 1;
      perform habitta_internal.record_data_export_event(s.condominium_id, inserted, null, 'requested',
        jsonb_build_object('origin', 'scheduled', 'period', period));
    end if;
    update public.data_export_schedules set
      last_enqueued_at = case when inserted is null then last_enqueued_at else p_now end,
      next_run_at = habitta_internal.data_export_next_run(s.frequency, s.day_of_week, s.day_of_month, p_now)
    where id = s.id;
  end loop;
  return created;
end;
$$;

create function public.service_list_expired_data_exports_v1(p_limit integer default 25)
returns table (job_id uuid, object_key text)
language sql
security definer
set search_path = ''
as $$
  select j.id, j.object_key
  from public.data_export_jobs j
  where j.status = 'succeeded' and j.expires_at <= now()
  order by j.expires_at
  limit least(greatest(coalesce(p_limit, 25), 1), 100);
$$;

create function public.service_mark_data_export_expired_v1(p_job uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  j public.data_export_jobs;
begin
  update public.data_export_jobs set status = 'expired', expired_at = now(), object_key = null
  where id = p_job and status = 'succeeded' and expires_at <= now()
  returning * into j;
  if found then
    perform habitta_internal.record_data_export_event(j.condominium_id, j.id, null, 'expired');
  end if;
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.service_claim_data_export_job_v1()',
    'public.service_data_export_dataset_v1(uuid, uuid, text)',
    'public.service_data_export_page_v1(uuid, uuid, text, text, integer, jsonb)',
    'public.service_record_data_export_upload_v1(uuid, uuid, text, text)',
    'public.service_complete_data_export_job_v1(uuid, uuid, text, text, bigint, text, jsonb)',
    'public.service_fail_data_export_job_v1(uuid, uuid, text, boolean)',
    'public.service_settle_data_export_orphan_v1(text, boolean, text)',
    'public.service_enqueue_due_data_export_schedules_v1(timestamptz)',
    'public.service_list_expired_data_exports_v1(integer)',
    'public.service_mark_data_export_expired_v1(uuid)']
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;

-- ======================================================================= technical backup runs
-- Written by the backup, object-archive and restore-drill workflows (as the database owner) and
-- read by Super Admin. Counts and checksums only: no data, names or credentials.
create table public.platform_backup_runs (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('database', 'objects', 'offsite_copy', 'restore_drill',
    'retention_check', 'condominium_recovery_plan')),
  status text not null check (status in ('succeeded', 'failed')),
  started_at timestamptz not null,
  finished_at timestamptz not null,
  source text not null default 'github_actions' check (source in ('github_actions', 'operator')),
  -- PostgreSQL regular expressions allow at most 255 repetitions ({m,n} <= 255), so the length is
  -- checked apart from the character set: the same limits, https:// plus 1 to 300 characters.
  run_reference text check (run_reference is null or (char_length(run_reference) between 9 and 308
    and run_reference ~ '^https://[A-Za-z0-9./_-]+$')),
  commit_sha text check (commit_sha is null or commit_sha ~ '^[0-9a-f]{40}$'),
  object_key text check (object_key is null or (char_length(object_key) between 1 and 300
    and object_key ~ '^[A-Za-z0-9/._:-]+$')),
  byte_size bigint check (byte_size is null or byte_size >= 0),
  sha256 text check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
  backup_created_at timestamptz,
  details jsonb not null default '{}'::jsonb
    check (jsonb_typeof(details) = 'object' and length(details::text) <= 8000),
  error_summary text check (error_summary is null or char_length(error_summary) <= 500),
  recorded_at timestamptz not null default now(),
  check (finished_at >= started_at)
);
create index platform_backup_runs_kind_idx on public.platform_backup_runs (kind, finished_at desc);
alter table public.platform_backup_runs enable row level security;
-- Not even the Worker's service role: evidence is written only by the workflows, as the owner.
revoke all on public.platform_backup_runs from public, anon, authenticated, service_role;

create function habitta_internal.backup_runs_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'backup runs are append-only evidence' using errcode = '42501';
end;
$$;
create trigger platform_backup_runs_append_only
  before update or delete on public.platform_backup_runs
  for each row execute function habitta_internal.backup_runs_append_only();

create function habitta_internal.record_backup_run(
  p_kind text, p_status text, p_started_at timestamptz, p_finished_at timestamptz,
  p_run_reference text, p_commit_sha text, p_object_key text, p_byte_size bigint, p_sha256 text,
  p_backup_created_at timestamptz, p_details jsonb, p_error_summary text)
returns uuid
language sql
security definer
set search_path = ''
as $$
  insert into public.platform_backup_runs
    (kind, status, started_at, finished_at, run_reference, commit_sha, object_key, byte_size, sha256,
     backup_created_at, details, error_summary)
  values
    (p_kind, p_status, p_started_at, coalesce(p_finished_at, now()), nullif(p_run_reference, ''),
     nullif(p_commit_sha, ''), nullif(p_object_key, ''), p_byte_size, nullif(p_sha256, ''),
     p_backup_created_at, coalesce(p_details, '{}'::jsonb), nullif(p_error_summary, ''))
  returning id;
$$;
revoke all on function habitta_internal.record_backup_run(text, text, timestamptz, timestamptz, text, text, text, bigint, text, timestamptz, jsonb, text)
  from public, anon, authenticated, service_role;

-- ============================================================================ recovery requests
create table public.platform_recovery_requests (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique default ('REC-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))),
  scope text not null check (scope in ('platform', 'condominium', 'documents')),
  condominium_id uuid references public.condominiums(id) on delete set null,
  condominium_name text,
  reason text not null check (char_length(reason) between 10 and 2000),
  incident_at timestamptz,
  status text not null default 'requested' check (status in ('requested', 'isolated_restore_verified',
    'impact_assessed', 'authorized', 'executed', 'failed', 'rejected', 'cancelled')),
  isolated_restore_run_id uuid references public.platform_backup_runs(id),
  impact_assessment text check (impact_assessment is null or char_length(impact_assessment) between 20 and 4000),
  pre_restore_backup_run_id uuid references public.platform_backup_runs(id),
  authorized_by uuid references auth.users(id) on delete set null,
  authorized_at timestamptz,
  authorization_reference text check (authorization_reference is null or char_length(authorization_reference) between 10 and 500),
  executed_by uuid references auth.users(id) on delete set null,
  executed_at timestamptz,
  execution_reference text check (execution_reference is null or char_length(execution_reference) between 10 and 500),
  execution_notes text check (execution_notes is null or char_length(execution_notes) <= 4000),
  requested_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (scope = 'platform' or condominium_id is not null or condominium_name is not null)
);
alter table public.platform_recovery_requests enable row level security;
revoke all on public.platform_recovery_requests from public, anon, authenticated, service_role;

create function habitta_internal.recovery_request_json(r public.platform_recovery_requests)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select to_jsonb(r) || jsonb_build_object(
    'requested_by_name', (select p.full_name from public.profiles p where p.id = r.requested_by),
    'authorized_by_name', (select p.full_name from public.profiles p where p.id = r.authorized_by),
    'executed_by_name', (select p.full_name from public.profiles p where p.id = r.executed_by),
    'isolated_restore', (select jsonb_build_object('finished_at', b.finished_at, 'run_reference', b.run_reference,
        'object_key', b.object_key) from public.platform_backup_runs b where b.id = r.isolated_restore_run_id),
    'pre_restore_backup', (select jsonb_build_object('finished_at', b.finished_at, 'run_reference', b.run_reference,
        'object_key', b.object_key) from public.platform_backup_runs b where b.id = r.pre_restore_backup_run_id));
$$;
revoke all on function habitta_internal.recovery_request_json(public.platform_recovery_requests)
  from public, anon, authenticated, service_role;

create function public.platform_create_recovery_request_v1(
  p_scope text, p_condominium uuid, p_reason text, p_incident_at timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.platform_recovery_requests;
begin
  if not public.is_platform_admin() then
    raise exception 'platform administrator required' using errcode = '42501';
  end if;
  if p_scope in ('condominium', 'documents') and p_condominium is null then
    raise exception 'choose the affected condominium' using errcode = '22023';
  end if;
  insert into public.platform_recovery_requests
    (scope, condominium_id, condominium_name, reason, incident_at, requested_by)
  values
    (p_scope, case when p_scope = 'platform' then null else p_condominium end,
     (select c.name from public.condominiums c where c.id = p_condominium and p_scope <> 'platform'),
     btrim(p_reason), p_incident_at, auth.uid())
  returning * into r;
  perform habitta_internal.record_platform_audit('recovery.request_created', 'recovery_request',
    r.id::text, null, r.reference, jsonb_build_object('scope', r.scope, 'condominium_id', r.condominium_id));
  return habitta_internal.recovery_request_json(r);
end;
$$;

-- Each step needs the evidence of the one before. Nothing here restores anything: execution is the
-- documented runbook, and this only records what was done, by whom and with which evidence.
create function public.platform_advance_recovery_request_v1(
  p_request uuid, p_action text, p_payload jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.platform_recovery_requests;
  run public.platform_backup_runs;
  payload jsonb := coalesce(p_payload, '{}'::jsonb);
begin
  if not public.is_platform_admin() then
    raise exception 'platform administrator required' using errcode = '42501';
  end if;
  select * into r from public.platform_recovery_requests x where x.id = p_request for update;
  if not found then
    raise exception 'recovery request not found' using errcode = '22023';
  end if;
  if r.status in ('executed', 'failed', 'rejected', 'cancelled') then
    raise exception 'this recovery request is closed' using errcode = '55000';
  end if;

  if p_action = 'record_isolated_restore' then
    select * into run from public.platform_backup_runs b
    where b.id = (payload ->> 'backup_run_id')::uuid and b.kind = 'restore_drill' and b.status = 'succeeded';
    if not found then
      raise exception 'a successful isolated restore drill is required' using errcode = '22023';
    end if;
    update public.platform_recovery_requests set isolated_restore_run_id = run.id,
      status = 'isolated_restore_verified', updated_at = now()
    where id = r.id returning * into r;
  elsif p_action = 'record_impact_assessment' then
    if r.isolated_restore_run_id is null then
      raise exception 'verify the restore in an isolated environment first' using errcode = '55000';
    end if;
    if char_length(coalesce(btrim(payload ->> 'assessment'), '')) < 20 then
      raise exception 'describe the impact in at least 20 characters' using errcode = '22023';
    end if;
    update public.platform_recovery_requests set impact_assessment = btrim(payload ->> 'assessment'),
      status = 'impact_assessed', updated_at = now()
    where id = r.id returning * into r;
  elsif p_action = 'record_pre_restore_backup' then
    select * into run from public.platform_backup_runs b
    where b.id = (payload ->> 'backup_run_id')::uuid and b.kind = 'database' and b.status = 'succeeded'
      and b.finished_at >= r.created_at;
    if not found then
      raise exception 'a successful database backup taken after the request is required' using errcode = '22023';
    end if;
    update public.platform_recovery_requests set pre_restore_backup_run_id = run.id, updated_at = now()
    where id = r.id returning * into r;
  elsif p_action = 'authorize' then
    if r.status <> 'impact_assessed' or r.isolated_restore_run_id is null
      or r.impact_assessment is null or r.pre_restore_backup_run_id is null then
      raise exception 'authorization needs an isolated restore, an impact assessment and a fresh backup'
        using errcode = '55000';
    end if;
    if char_length(coalesce(btrim(payload ->> 'authorization_reference'), '')) < 10 then
      raise exception 'record where the explicit authorization was given' using errcode = '22023';
    end if;
    update public.platform_recovery_requests set status = 'authorized', authorized_by = auth.uid(),
      authorized_at = now(), authorization_reference = btrim(payload ->> 'authorization_reference'),
      updated_at = now()
    where id = r.id returning * into r;
  elsif p_action = 'record_execution' then
    if r.status <> 'authorized' then
      raise exception 'only an authorized recovery can be recorded as executed' using errcode = '55000';
    end if;
    if coalesce(payload ->> 'result', '') not in ('executed', 'failed') then
      raise exception 'invalid execution result' using errcode = '22023';
    end if;
    if char_length(coalesce(btrim(payload ->> 'execution_reference'), '')) < 10 then
      raise exception 'record the evidence of the execution' using errcode = '22023';
    end if;
    update public.platform_recovery_requests set status = payload ->> 'result', executed_by = auth.uid(),
      executed_at = now(), execution_reference = btrim(payload ->> 'execution_reference'),
      execution_notes = nullif(btrim(payload ->> 'notes'), ''), updated_at = now()
    where id = r.id returning * into r;
  elsif p_action in ('reject', 'cancel') then
    update public.platform_recovery_requests set
      status = case when p_action = 'reject' then 'rejected' else 'cancelled' end,
      execution_notes = nullif(btrim(payload ->> 'notes'), ''), updated_at = now()
    where id = r.id returning * into r;
  else
    raise exception 'invalid recovery action' using errcode = '22023';
  end if;

  perform habitta_internal.record_platform_audit('recovery.' || p_action, 'recovery_request',
    r.id::text, null, r.reference, jsonb_build_object('status', r.status));
  return habitta_internal.recovery_request_json(r);
end;
$$;

-- ============================================================================ Super Admin reads
create function public.platform_get_backup_overview_v1()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  b habitta_internal.backup_settings;
  last_db public.platform_backup_runs;
  last_drill public.platform_backup_runs;
  result jsonb;
  alerts jsonb := '[]'::jsonb;
  largest_gap interval;
begin
  if not public.is_platform_admin() then
    raise exception 'platform administrator required' using errcode = '42501';
  end if;
  select * into b from habitta_internal.backup_settings;
  select * into last_db from public.platform_backup_runs r
    where r.kind = 'database' and r.status = 'succeeded' order by r.finished_at desc limit 1;
  select * into last_drill from public.platform_backup_runs r
    where r.kind = 'restore_drill' and r.status = 'succeeded' order by r.finished_at desc limit 1;

  -- Largest gap between consecutive successful database backups over the last 30 days, ending now.
  select max(gap) into largest_gap from (
    select coalesce(lead(r.finished_at) over (order by r.finished_at), now()) - r.finished_at as gap
    from public.platform_backup_runs r
    where r.kind = 'database' and r.status = 'succeeded' and r.finished_at > now() - interval '30 days') g;

  select jsonb_object_agg(k.kind, jsonb_build_object(
      'last_success', (select jsonb_build_object('finished_at', r.finished_at, 'started_at', r.started_at,
          'run_reference', r.run_reference, 'object_key', r.object_key, 'byte_size', r.byte_size,
          'sha256', r.sha256, 'details', r.details, 'backup_created_at', r.backup_created_at)
        from public.platform_backup_runs r where r.kind = k.kind and r.status = 'succeeded'
        order by r.finished_at desc limit 1),
      'last_failure', (select jsonb_build_object('finished_at', r.finished_at, 'run_reference', r.run_reference,
          'error_summary', r.error_summary)
        from public.platform_backup_runs r where r.kind = k.kind and r.status = 'failed'
        order by r.finished_at desc limit 1),
      'last_status', (select r.status from public.platform_backup_runs r where r.kind = k.kind
        order by r.finished_at desc limit 1)))
  into result
  from (values ('database'), ('objects'), ('offsite_copy'), ('restore_drill'), ('retention_check')) k(kind);

  if last_db.id is null then
    alerts := alerts || jsonb_build_array(jsonb_build_object('code', 'database_backup_unverified', 'severity', 'critical'));
  elsif last_db.finished_at < now() - make_interval(hours => b.rpo_target_hours + 2) then
    alerts := alerts || jsonb_build_array(jsonb_build_object('code', 'database_backup_stale', 'severity', 'critical',
      'since', last_db.finished_at));
  end if;
  if (result -> 'database' ->> 'last_status') = 'failed' then
    alerts := alerts || jsonb_build_array(jsonb_build_object('code', 'database_backup_failed', 'severity', 'critical',
      'at', result -> 'database' -> 'last_failure' ->> 'finished_at'));
  end if;
  if (result -> 'objects' ->> 'last_status') is distinct from 'succeeded' then
    alerts := alerts || jsonb_build_array(jsonb_build_object('code',
      case when result -> 'objects' ->> 'last_status' = 'failed' then 'objects_backup_failed' else 'objects_backup_unverified' end,
      'severity', 'critical'));
  end if;
  -- The object archive also compares every file the database references with the bucket.
  if coalesce((result -> 'objects' -> 'last_success' -> 'details' ->> 'missing_objects')::bigint, 0) > 0
     or coalesce((result -> 'objects' -> 'last_success' -> 'details' ->> 'checksum_mismatches')::bigint, 0) > 0 then
    alerts := alerts || jsonb_build_array(jsonb_build_object('code', 'objects_missing_references', 'severity', 'critical',
      'count', coalesce((result -> 'objects' -> 'last_success' -> 'details' ->> 'missing_objects')::bigint, 0)
             + coalesce((result -> 'objects' -> 'last_success' -> 'details' ->> 'checksum_mismatches')::bigint, 0)));
  end if;
  if (result -> 'offsite_copy' ->> 'last_status') is distinct from 'succeeded' then
    alerts := alerts || jsonb_build_array(jsonb_build_object('code',
      case when result -> 'offsite_copy' ->> 'last_status' = 'failed' then 'offsite_copy_failed' else 'offsite_copy_unverified' end,
      'severity', 'warning'));
  end if;
  if last_drill.id is null then
    alerts := alerts || jsonb_build_array(jsonb_build_object('code', 'restore_drill_missing', 'severity', 'warning'));
  elsif last_drill.finished_at < now() - make_interval(days => b.drill_interval_days) then
    alerts := alerts || jsonb_build_array(jsonb_build_object('code', 'restore_drill_overdue', 'severity', 'warning',
      'since', last_drill.finished_at));
  end if;
  if (result -> 'retention_check' ->> 'last_status') is distinct from 'succeeded' then
    alerts := alerts || jsonb_build_array(jsonb_build_object('code', 'retention_unverified', 'severity', 'warning'));
  end if;
  if exists (select 1 from public.data_export_jobs j where j.status = 'failed'
             and j.finished_at > now() - interval '7 days') then
    alerts := alerts || jsonb_build_array(jsonb_build_object('code', 'customer_exports_failed', 'severity', 'warning',
      'count', (select count(*) from public.data_export_jobs j where j.status = 'failed'
                and j.finished_at > now() - interval '7 days')));
  end if;

  return jsonb_build_object(
    'generated_at', now(),
    'policy', jsonb_build_object('daily_retention_days', b.daily_retention_days,
      'monthly_retention_months', b.monthly_retention_months, 'export_link_days', b.export_link_days,
      'rpo_target_hours', b.rpo_target_hours, 'rto_target_hours', b.rto_target_hours,
      'drill_interval_days', b.drill_interval_days, 'updated_at', b.updated_at),
    'kinds', coalesce(result, '{}'::jsonb),
    'observed', jsonb_build_object(
      -- RPO: what would be lost right now, and the worst case seen over the last 30 days.
      'rpo_current_minutes', case when last_db.id is null then null
        else floor(extract(epoch from now() - last_db.finished_at) / 60) end,
      'rpo_worst_30d_minutes', case when largest_gap is null then null
        else floor(extract(epoch from largest_gap) / 60) end,
      -- RTO: duration of the last successful isolated restore drill. It does not include
      -- incident detection, the authorization or the traffic cutover.
      'rto_last_drill_minutes', case when last_drill.id is null then null
        else ceil(extract(epoch from last_drill.finished_at - last_drill.started_at) / 60) end,
      'last_drill_at', last_drill.finished_at,
      'last_drill_backup_created_at', last_drill.backup_created_at),
    'alerts', alerts,
    'exports', jsonb_build_object(
      'last_30_days', (select coalesce(jsonb_object_agg(s.status, s.n), '{}'::jsonb) from (
        select j.status, count(*) as n from public.data_export_jobs j
        where j.created_at > now() - interval '30 days' group by j.status) s),
      'active_schedules', (select count(*) from public.data_export_schedules s where s.active)),
    'recovery', jsonb_build_object(
      'open', (select count(*) from public.platform_recovery_requests r
               where r.status in ('requested', 'isolated_restore_verified', 'impact_assessed', 'authorized'))));
end;
$$;

create function public.platform_list_backup_runs_v1(
  p_kind text default null, p_limit integer default 50, p_before timestamptz default null)
returns setof public.platform_backup_runs
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_platform_admin() then
    raise exception 'platform administrator required' using errcode = '42501';
  end if;
  return query
    select * from public.platform_backup_runs r
    where (p_kind is null or r.kind = p_kind) and (p_before is null or r.finished_at < p_before)
    order by r.finished_at desc
    limit least(greatest(coalesce(p_limit, 50), 1), 200);
end;
$$;

create function public.platform_list_data_exports_v1(p_status text default null, p_limit integer default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_platform_admin() then
    raise exception 'platform administrator required' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(habitta_internal.data_export_job_json(j)
        || jsonb_build_object('condominium_id', j.condominium_id,
             'condominium_name', (select c.name from public.condominiums c where c.id = j.condominium_id))
      order by j.created_at desc)
    from public.data_export_jobs j
    where j.id in (select x.id from public.data_export_jobs x where p_status is null or x.status = p_status
                   order by x.created_at desc limit least(greatest(coalesce(p_limit, 50), 1), 200))), '[]'::jsonb);
end;
$$;

create function public.platform_list_recovery_requests_v1()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_platform_admin() then
    raise exception 'platform administrator required' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(habitta_internal.recovery_request_json(r) order by r.created_at desc)
    from public.platform_recovery_requests r
    where r.id in (select x.id from public.platform_recovery_requests x order by x.created_at desc limit 100)), '[]'::jsonb);
end;
$$;

create function public.platform_update_backup_policy_v1(p_policy jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  before_row habitta_internal.backup_settings;
  after_row habitta_internal.backup_settings;
begin
  if not public.is_platform_admin() then
    raise exception 'platform administrator required' using errcode = '42501';
  end if;
  if p_policy is null or jsonb_typeof(p_policy) <> 'object' then
    raise exception 'invalid policy' using errcode = '22023';
  end if;
  select * into before_row from habitta_internal.backup_settings for update;
  update habitta_internal.backup_settings set
    daily_retention_days = coalesce((p_policy ->> 'daily_retention_days')::integer, daily_retention_days),
    monthly_retention_months = coalesce((p_policy ->> 'monthly_retention_months')::integer, monthly_retention_months),
    export_link_days = coalesce((p_policy ->> 'export_link_days')::integer, export_link_days),
    rpo_target_hours = coalesce((p_policy ->> 'rpo_target_hours')::integer, rpo_target_hours),
    rto_target_hours = coalesce((p_policy ->> 'rto_target_hours')::integer, rto_target_hours),
    drill_interval_days = coalesce((p_policy ->> 'drill_interval_days')::integer, drill_interval_days),
    updated_by = auth.uid(), updated_at = now()
  returning * into after_row;
  perform habitta_internal.record_platform_audit('backup.policy_updated', 'backup_policy', 'singleton',
    null, 'Política de respaldo actualizada',
    jsonb_build_object('before', to_jsonb(before_row) - 'updated_by' - 'updated_at',
                       'after', to_jsonb(after_row) - 'updated_by' - 'updated_at'));
  return public.platform_get_backup_overview_v1() -> 'policy';
end;
$$;

-- ============================================================== restore of one document object
-- A recovery request reference is only a name. Before the Worker writes a recovered document
-- back to R2, the database checks, for the Super Admin making the call:
--   - the request exists, is for documents, is AUTHORIZED (not executed, failed, rejected or
--     cancelled) and was authorized within the last 7 days;
--   - the object key belongs to a document record of that request's condominium (any table the
--     export catalogue lists with a file), still kept (not removed by retention);
--   - the record has a checksum; the Worker writes only bytes that match it.
-- It returns that checksum. The write itself is a conditional create in R2 (never an overwrite).
create function habitta_internal.recovery_object_record(p_condominium uuid, p_object_key text)
returns table (dataset text, sha256 text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  d habitta_internal.data_export_datasets;
  hit boolean;
  found_sha text;
begin
  for d in select * from habitta_internal.data_export_datasets x
           where x.file_key_column is not null order by x.sort_order loop
    hit := null;
    execute format(
      'select true, (%1$s)::text from public.%2$I t where (%3$s) and (%4$s)::text = $2 limit 1',
      case when d.file_sha_column is null then 'null' else format('t.%I', d.file_sha_column) end,
      d.source_table, d.scope_sql, coalesce(d.file_key_sql, format('t.%I', d.file_key_column)))
    into hit, found_sha using p_condominium, p_object_key;
    if hit then
      dataset := d.dataset;
      sha256 := found_sha;
      return next;
      return;
    end if;
  end loop;
end;
$$;
revoke all on function habitta_internal.recovery_object_record(uuid, text)
  from public, anon, authenticated, service_role;

create function public.platform_authorize_object_restore_v1(p_reference text, p_object_key text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.platform_recovery_requests;
  rec record;
begin
  if not public.is_platform_admin() then
    raise exception 'platform administrator required' using errcode = '42501';
  end if;
  select * into r from public.platform_recovery_requests x where x.reference = p_reference for update;
  if not found then
    raise exception 'recovery request not found' using errcode = '22023', hint = 'request_not_found';
  end if;
  if r.scope <> 'documents' or r.condominium_id is null then
    raise exception 'this recovery request is not for documents of a condominium'
      using errcode = '22023', hint = 'request_scope';
  end if;
  if r.status <> 'authorized' then
    raise exception 'this recovery request is not authorized' using errcode = '55000', hint = 'request_not_authorized';
  end if;
  if r.authorized_at is null or r.authorized_at < now() - interval '7 days' then
    raise exception 'the authorization has lapsed; authorize the request again'
      using errcode = '55000', hint = 'request_expired';
  end if;
  select * into rec from habitta_internal.recovery_object_record(r.condominium_id, p_object_key);
  if rec.dataset is null then
    raise exception 'the object is not a kept document of this condominium'
      using errcode = '22023', hint = 'object_out_of_scope';
  end if;
  if rec.sha256 is null or rec.sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'the document has no recorded checksum' using errcode = '22023', hint = 'object_without_checksum';
  end if;
  perform habitta_internal.record_platform_audit('recovery.object_restore_authorized', 'recovery_request',
    r.id::text, null, r.reference, jsonb_build_object('object_key', p_object_key, 'dataset', rec.dataset));
  return jsonb_build_object('request_id', r.id, 'reference', r.reference, 'condominium_id', r.condominium_id,
    'object_key', p_object_key, 'dataset', rec.dataset, 'sha256', rec.sha256);
end;
$$;

-- The Worker's outcome, in the platform audit: restored, already present (identical), refused
-- (an object exists) or uncertain (the storage did not answer). Only for an authorized request.
create function public.platform_record_object_restore_v1(
  p_reference text, p_object_key text, p_result text, p_sha256 text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.platform_recovery_requests;
begin
  if not public.is_platform_admin() then
    raise exception 'platform administrator required' using errcode = '42501';
  end if;
  select * into r from public.platform_recovery_requests x
  where x.reference = p_reference and x.scope = 'documents' and x.status = 'authorized';
  if not found then
    raise exception 'recovery request not found' using errcode = '22023';
  end if;
  if p_result not in ('restored', 'already_present', 'refused_existing', 'checksum_mismatch', 'uncertain') then
    raise exception 'invalid restore result' using errcode = '22023';
  end if;
  perform habitta_internal.record_platform_audit('recovery.object_' || p_result, 'recovery_request',
    r.id::text, null, r.reference, jsonb_build_object('object_key', p_object_key,
      'sha256', case when p_sha256 ~ '^[0-9a-f]{64}$' then p_sha256 end));
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.platform_create_recovery_request_v1(text, uuid, text, timestamptz)',
    'public.platform_advance_recovery_request_v1(uuid, text, jsonb)',
    'public.platform_get_backup_overview_v1()',
    'public.platform_list_backup_runs_v1(text, integer, timestamptz)',
    'public.platform_list_data_exports_v1(text, integer)',
    'public.platform_list_recovery_requests_v1()',
    'public.platform_update_backup_policy_v1(jsonb)',
    'public.platform_authorize_object_restore_v1(text, text)',
    'public.platform_record_object_restore_v1(text, text, text, text)']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;

-- ===================================================================== selective condominium recovery
-- Run only by an operator connected as the database owner, first on an isolated restored copy and,
-- with an authorized recovery request, on production. Never exposed through the API.
--
--   1. On the isolated copy:   select * from habitta_internal.condominium_recovery_extract(<id>);
--      saved as JSON lines (table_name, table_order, row_key, row_data) and kept encrypted.
--   2. On the target:          load into habitta_internal.recovery_snapshot_rows with a batch id,
--                              then  select * from habitta_internal.condominium_recovery_plan(...)
--   3. On the target:          habitta_internal.condominium_recovery_apply(...) with the plan's
--                              fingerprint. Inserts missing rows only; existing rows, later rows
--                              and every other condominium are left exactly as they are.

-- Tables that must never be replayed: queued notifications and integrations would be sent again,
-- export bookkeeping belongs to the current system, and deletion jobs describe the incident itself.
create table habitta_internal.recovery_excluded_tables (
  table_name text primary key,
  reason text not null
);
insert into habitta_internal.recovery_excluded_tables (table_name, reason) values
  ('notification_events', 'replaying would resend notifications'),
  ('notification_deliveries', 'replaying would resend email'),
  ('notifications', 'in-app notifications are not business records'),
  ('notification_live_email_audit', 'operational email audit'),
  ('integration_outbox', 'replaying would resend integration events'),
  ('data_export_jobs', 'export bookkeeping of the current system'),
  ('data_export_events', 'export bookkeeping of the current system'),
  ('data_export_schedules', 'export bookkeeping of the current system'),
  ('condominium_deletion_jobs', 'describes the incident being recovered from'),
  ('payment_provider_alerts', 'operational alerts'),
  ('platform_recovery_requests', 'the recovery process itself');
revoke all on habitta_internal.recovery_excluded_tables from public, anon, authenticated, service_role;

-- Child tables without condominium_id, reached through their parent.
create table habitta_internal.recovery_child_scopes (
  table_name text primary key,
  scope_sql text not null
);
insert into habitta_internal.recovery_child_scopes (table_name, scope_sql) values
  ('unit_owners', 'exists (select 1 from public.units u where u.id = t.unit_id and u.condominium_id = $1)'),
  ('unit_occupancies', 'exists (select 1 from public.units u where u.id = t.unit_id and u.condominium_id = $1)'),
  ('payment_agreement_receivables', 'exists (select 1 from public.payment_agreements a where a.id = t.agreement_id and a.condominium_id = $1)'),
  ('payment_agreement_events', 'exists (select 1 from public.payment_agreements a where a.id = t.agreement_id and a.condominium_id = $1)');
revoke all on habitta_internal.recovery_child_scopes from public, anon, authenticated, service_role;

create table habitta_internal.recovery_snapshot_rows (
  batch_id uuid not null,
  table_name text not null,
  table_order integer not null,
  row_key text not null,
  row_data jsonb not null,
  loaded_at timestamptz not null default now(),
  primary key (batch_id, table_name, row_key)
);
revoke all on habitta_internal.recovery_snapshot_rows from public, anon, authenticated, service_role;

-- Present only in disposable restore targets (the drill creates it); production never has a row.
create table habitta_internal.recovery_isolated_target (
  id boolean primary key default true check (id),
  marked_at timestamptz not null default now(),
  note text not null
);
revoke all on habitta_internal.recovery_isolated_target from public, anon, authenticated, service_role;

-- Condominium-scoped tables in foreign-key order (parents first), discovered from the catalogue
-- so a table added by a later migration is covered without editing this list.
create function habitta_internal.condominium_recovery_tables()
returns table (table_name text, table_order integer, scope_sql text, key_columns text[])
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  remaining text[];
  ordered text[] := array[]::text[];
  progress boolean;
  candidate text;
begin
  select array_agg(c.relname::text order by c.relname) into remaining
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r', 'p')
    and not exists (select 1 from habitta_internal.recovery_excluded_tables e where e.table_name = c.relname::text)
    and (c.relname = 'condominiums'
      or exists (select 1 from habitta_internal.recovery_child_scopes s where s.table_name = c.relname::text)
      or exists (select 1 from pg_catalog.pg_attribute a where a.attrelid = c.oid
                 and a.attname = 'condominium_id' and not a.attisdropped));

  loop
    progress := false;
    foreach candidate in array remaining loop
      -- Ready when every table it references (other than itself) inside the set is already placed.
      if not exists (
        select 1 from pg_catalog.pg_constraint k
        join pg_catalog.pg_class child on child.oid = k.conrelid
        join pg_catalog.pg_class parent on parent.oid = k.confrelid
        where k.contype = 'f' and child.relname = candidate
          and parent.relnamespace = 'public'::regnamespace
          and parent.relname <> candidate
          and parent.relname::text = any(remaining)) then
        ordered := ordered || candidate;
        remaining := array_remove(remaining, candidate);
        progress := true;
      end if;
    end loop;
    exit when cardinality(remaining) = 0;
    -- Tables that reference each other (for example a budget period and its approved version)
    -- cannot be ordered; they go last, and the apply step defers their foreign keys instead.
    if not progress then
      ordered := ordered || remaining;
      exit;
    end if;
  end loop;

  return query
    select o.t, o.i::integer,
      case when o.t = 'condominiums' then 't.id = $1'
           else coalesce((select s.scope_sql from habitta_internal.recovery_child_scopes s where s.table_name = o.t),
                         't.condominium_id = $1') end,
      (select array_agg(a.attname::text order by array_position(i.indkey::int2[], a.attnum))
       from pg_catalog.pg_index i
       join pg_catalog.pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
       where i.indrelid = ('public.' || quote_ident(o.t))::regclass and i.indisprimary)
    from unnest(ordered) with ordinality as o(t, i);
end;
$$;

create function habitta_internal.recovery_row_key(p_row jsonb, p_key_columns text[])
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_key_columns is null then md5(p_row::text)
    else (select jsonb_object_agg(k, p_row -> k) from unnest(p_key_columns) k)::text end;
$$;

create function habitta_internal.condominium_recovery_extract(p_condominium uuid)
returns table (table_name text, table_order integer, row_key text, row_data jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  t record;
begin
  for t in select * from habitta_internal.condominium_recovery_tables() loop
    return query execute format(
      'select %L::text, %s, habitta_internal.recovery_row_key(to_jsonb(t), %L::text[]), to_jsonb(t)
         from public.%I t where %s order by 3',
      t.table_name, t.table_order, t.key_columns, t.table_name, t.scope_sql)
    using p_condominium;
  end loop;
end;
$$;

create function habitta_internal.condominium_recovery_plan(p_batch uuid, p_condominium uuid)
returns table (table_name text, table_order integer, snapshot_rows bigint, missing bigint,
               identical bigint, diverged bigint, outside_condominium bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  t record;
begin
  for t in select * from habitta_internal.condominium_recovery_tables() loop
    return query execute format(
      'with cur as (
         select habitta_internal.recovery_row_key(to_jsonb(t), %1$L::text[]) as k, to_jsonb(t) as d
         from public.%2$I t where %3$s),
       snap as (
         select s.row_key, s.row_data from habitta_internal.recovery_snapshot_rows s
         where s.batch_id = $2 and s.table_name = %4$L)
       select %4$L::text, %5$s::integer,
         (select count(*) from snap),
         (select count(*) from snap where not exists (select 1 from cur where cur.k = snap.row_key)),
         (select count(*) from snap join cur on cur.k = snap.row_key where cur.d = snap.row_data),
         (select count(*) from snap join cur on cur.k = snap.row_key where cur.d <> snap.row_data),
         (select count(*) from snap
           where (snap.row_data ? ''condominium_id'' and snap.row_data ->> ''condominium_id'' <> $1::text)
              or (%4$L = ''condominiums'' and snap.row_data ->> ''id'' <> $1::text))',
      t.key_columns, t.table_name, t.scope_sql, t.table_name, t.table_order)
    using p_condominium, p_batch;
  end loop;
  -- Snapshot rows for a table this database does not recognise are reported, never ignored.
  return query
    select s.table_name, null::integer, count(*), count(*), 0::bigint, 0::bigint, 0::bigint
    from habitta_internal.recovery_snapshot_rows s
    where s.batch_id = p_batch
      and s.table_name not in (select r.table_name from habitta_internal.condominium_recovery_tables() r)
    group by s.table_name;
end;
$$;

create function habitta_internal.condominium_recovery_plan_fingerprint(p_batch uuid, p_condominium uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select md5(coalesce(string_agg(format('%s:%s:%s:%s:%s:%s', p.table_name, p.snapshot_rows, p.missing,
    p.identical, p.diverged, p.outside_condominium), '|' order by p.table_name), ''))
  from habitta_internal.condominium_recovery_plan(p_batch, p_condominium) p;
$$;

-- Per-condominium version of the restore drill's financial invariants. Every count must be zero.
create function habitta_internal.condominium_financial_invariants(p_condominium uuid)
returns table (invariant text, violations bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select 'allocations_missing_payment', count(*) from public.payment_allocations a
    left join public.payments p on p.id = a.payment_id and p.condominium_id = a.condominium_id
    where a.condominium_id = p_condominium and p.id is null
  union all
  select 'allocations_missing_receivable', count(*) from public.payment_allocations a
    left join public.receivable_items r on r.id = a.receivable_item_id and r.condominium_id = a.condominium_id
    where a.condominium_id = p_condominium and r.id is null
  union all
  select 'receipts_missing_payment', count(*) from public.payment_receipts r
    left join public.payments p on p.id = r.payment_id and p.condominium_id = r.condominium_id
    where r.condominium_id = p_condominium and p.id is null
  union all
  select 'ledger_missing_payment', count(*) from public.receivable_ledger_entries l
    left join public.payments p on p.id = l.payment_id and p.condominium_id = l.condominium_id
    where l.condominium_id = p_condominium and l.payment_id is not null and p.id is null
  union all
  select 'ledger_missing_allocation', count(*) from public.receivable_ledger_entries l
    left join public.payment_allocations a on a.id = l.payment_allocation_id and a.condominium_id = l.condominium_id
    where l.condominium_id = p_condominium and l.payment_allocation_id is not null and a.id is null
  union all
  select 'approved_without_receipt', count(*) from public.payments p
    left join public.payment_receipts r on r.payment_id = p.id
    where p.condominium_id = p_condominium and p.status = 'approved' and r.id is null
  union all
  select 'allocation_without_credit_ledger', count(*) from public.payment_allocations a
    left join public.receivable_ledger_entries l on l.payment_allocation_id = a.id
    where a.condominium_id = p_condominium and l.id is null;
$$;

create function habitta_internal.condominium_recovery_apply(
  p_batch uuid, p_condominium uuid, p_expected_fingerprint text, p_recovery_request uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  t record;
  plan_row record;
  cols text;
  inserted bigint;
  total bigint := 0;
  per_table jsonb := '{}'::jsonb;
  failures jsonb;
  deferred text[];
  fk text;
begin
  -- Production needs an authorized recovery request for this very condominium; an isolated
  -- restore target is marked as such by the drill and needs no request.
  if not exists (select 1 from habitta_internal.recovery_isolated_target)
    and not exists (select 1 from public.platform_recovery_requests r
                    where r.id = p_recovery_request and r.status = 'authorized'
                      and r.scope in ('condominium', 'documents') and r.condominium_id = p_condominium) then
    raise exception 'an authorized recovery request for this condominium is required' using errcode = '42501';
  end if;
  if habitta_internal.condominium_recovery_plan_fingerprint(p_batch, p_condominium)
     is distinct from p_expected_fingerprint then
    raise exception 'the recovery plan changed since it was reviewed' using errcode = '40001';
  end if;
  for plan_row in select * from habitta_internal.condominium_recovery_plan(p_batch, p_condominium) loop
    if plan_row.outside_condominium > 0 then
      raise exception 'snapshot carries rows of another condominium in %', plan_row.table_name using errcode = '42501';
    end if;
    if plan_row.table_order is null then
      raise exception 'snapshot table % does not exist in this database', plan_row.table_name using errcode = '55000';
    end if;
  end loop;

  -- Business triggers describe how live records may change; a restored record is history, so
  -- they are suspended for this transaction only. Foreign keys and checks stay enforced by
  -- Postgres: the ones between restored tables are deferred to the end of the load (so rows that
  -- reference each other can arrive in any order) and then checked all at once.
  -- Anything still pending from earlier in the transaction is checked first: ALTER TABLE refuses
  -- to run over pending trigger events.
  set constraints all immediate;
  for t in select * from habitta_internal.condominium_recovery_tables() loop
    execute format('alter table public.%I disable trigger user', t.table_name);
  end loop;
  deferred := array(
    select child.relname::text || '.' || k.conname::text
    from pg_catalog.pg_constraint k
    join pg_catalog.pg_class child on child.oid = k.conrelid
    join pg_catalog.pg_class parent on parent.oid = k.confrelid
    where k.contype = 'f' and not k.condeferrable
      and child.relnamespace = 'public'::regnamespace and parent.relnamespace = 'public'::regnamespace
      and child.relname::text in (select r.table_name from habitta_internal.condominium_recovery_tables() r)
      and parent.relname::text in (select r.table_name from habitta_internal.condominium_recovery_tables() r));
  foreach fk in array deferred loop
    execute format('alter table public.%I alter constraint %I deferrable initially deferred',
      split_part(fk, '.', 1), split_part(fk, '.', 2));
  end loop;
  -- The SET above pinned every constraint to immediate for the rest of the transaction.
  set constraints all deferred;

  for t in select * from habitta_internal.condominium_recovery_tables() order by 2 loop
    -- Only the columns this database has and the snapshot carries; anything newer keeps its default.
    select string_agg(quote_ident(a.attname), ', ' order by a.attnum) into cols
    from pg_catalog.pg_attribute a
    where a.attrelid = ('public.' || quote_ident(t.table_name))::regclass
      and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''
      and exists (select 1 from habitta_internal.recovery_snapshot_rows s
                  where s.batch_id = p_batch and s.table_name = t.table_name and s.row_data ? a.attname);
    continue when cols is null;
    execute format(
      'insert into public.%1$I (%2$s) overriding system value
       select %2$s from (
         select (jsonb_populate_record(null::public.%1$I, s.row_data)).*
         from habitta_internal.recovery_snapshot_rows s
         where s.batch_id = $2 and s.table_name = %3$L
           and not exists (select 1 from public.%1$I t
                           where (%4$s) and habitta_internal.recovery_row_key(to_jsonb(t), %5$L::text[]) = s.row_key)) r',
      t.table_name, cols, t.table_name, t.scope_sql, t.key_columns)
    using p_condominium, p_batch;
    get diagnostics inserted = row_count;
    if inserted > 0 then
      per_table := per_table || jsonb_build_object(t.table_name, inserted);
      total := total + inserted;
    end if;
  end loop;

  -- Every deferred foreign key is checked here; one dangling reference aborts the whole recovery.
  set constraints all immediate;
  foreach fk in array deferred loop
    execute format('alter table public.%I alter constraint %I not deferrable',
      split_part(fk, '.', 1), split_part(fk, '.', 2));
  end loop;
  for t in select * from habitta_internal.condominium_recovery_tables() loop
    execute format('alter table public.%I enable trigger user', t.table_name);
  end loop;

  select jsonb_object_agg(i.invariant, i.violations) into failures
  from habitta_internal.condominium_financial_invariants(p_condominium) i where i.violations > 0;
  if failures is not null then
    raise exception 'financial invariants fail after recovery: %', failures using errcode = '23514';
  end if;

  delete from habitta_internal.recovery_snapshot_rows s where s.batch_id = p_batch;
  return jsonb_build_object('inserted_total', total, 'inserted', per_table,
    'invariants', 'ok', 'applied_at', now());
end;
$$;

revoke all on function habitta_internal.condominium_recovery_tables() from public, anon, authenticated, service_role;
revoke all on function habitta_internal.recovery_row_key(jsonb, text[]) from public, anon, authenticated, service_role;
revoke all on function habitta_internal.condominium_recovery_extract(uuid) from public, anon, authenticated, service_role;
revoke all on function habitta_internal.condominium_recovery_plan(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function habitta_internal.condominium_recovery_plan_fingerprint(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function habitta_internal.condominium_financial_invariants(uuid) from public, anon, authenticated, service_role;
revoke all on function habitta_internal.condominium_recovery_apply(uuid, uuid, text, uuid) from public, anon, authenticated, service_role;
