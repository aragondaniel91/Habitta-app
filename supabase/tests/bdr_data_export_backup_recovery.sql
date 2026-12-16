-- Backup, Data Export & Disaster Recovery (20261213120000).
begin;
select plan(130);

-- Users: 1 platform admin, 2 admin of A, 3 accountant of A, 4 owner of org B, 5 admin of B,
-- 6 a second admin of A whose role is revoked during the test.
insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at)
select ('b0000000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'u' || n || '@bdr.invalid', 'x', now(), now()
from generate_series(1, 6) n;
insert into public.platform_admins(user_id) values ('b0000000-0000-4000-8000-000000000001');
insert into public.organizations(id,name,created_by,account_type) values
('b1000000-0000-4000-8000-00000000000a','BDR Org A','b0000000-0000-4000-8000-000000000002','customer'),
('b1000000-0000-4000-8000-00000000000b','BDR Org B','b0000000-0000-4000-8000-000000000004','customer');
insert into public.organization_memberships(organization_id,user_id,role) values
('b1000000-0000-4000-8000-00000000000b','b0000000-0000-4000-8000-000000000004','organization_owner');
insert into public.condominiums(id,organization_id,name,created_by) values
('b2000000-0000-4000-8000-00000000000a','b1000000-0000-4000-8000-00000000000a','Residencias Alfa','b0000000-0000-4000-8000-000000000002'),
('b2000000-0000-4000-8000-00000000000b','b1000000-0000-4000-8000-00000000000b','Torre Beta','b0000000-0000-4000-8000-000000000004');
insert into public.condominium_memberships(condominium_id,user_id,role) values
('b2000000-0000-4000-8000-00000000000a','b0000000-0000-4000-8000-000000000002','condominium_admin'),
('b2000000-0000-4000-8000-00000000000a','b0000000-0000-4000-8000-000000000003','accountant'),
('b2000000-0000-4000-8000-00000000000b','b0000000-0000-4000-8000-000000000005','condominium_admin'),
('b2000000-0000-4000-8000-00000000000a','b0000000-0000-4000-8000-000000000006','condominium_admin');
insert into public.buildings(id,condominium_id,name,created_by) values
('b3000000-0000-4000-8000-00000000000a','b2000000-0000-4000-8000-00000000000a','Torre Norte','b0000000-0000-4000-8000-000000000002'),
('b3000000-0000-4000-8000-0000000000aa','b2000000-0000-4000-8000-00000000000a','Anexo','b0000000-0000-4000-8000-000000000002'),
('b3000000-0000-4000-8000-00000000000b','b2000000-0000-4000-8000-00000000000b','Torre Beta Sur','b0000000-0000-4000-8000-000000000004');
insert into public.units(id,condominium_id,building_id,code,type,ownership_percentage,created_by) values
('b4000000-0000-4000-8000-00000000000a','b2000000-0000-4000-8000-00000000000a','b3000000-0000-4000-8000-00000000000a','A-1','apartment',12.3456,'b0000000-0000-4000-8000-000000000002'),
('b4000000-0000-4000-8000-00000000000b','b2000000-0000-4000-8000-00000000000b','b3000000-0000-4000-8000-00000000000b','B-1','apartment',50,'b0000000-0000-4000-8000-000000000004');
insert into public.vendors(id,condominium_id,name,tax_identifier,created_by) values
('b5000000-0000-4000-8000-00000000000a','b2000000-0000-4000-8000-00000000000a','=Proveedor Alfa','J-1','b0000000-0000-4000-8000-000000000002'),
('b5000000-0000-4000-8000-00000000000b','b2000000-0000-4000-8000-00000000000b','Proveedor Beta','J-2','b0000000-0000-4000-8000-000000000004');
-- A service request with a comment in each condominium: the comment names its request.
insert into public.service_request_categories(id,condominium_id,code,name,created_by) values
('b8000000-0000-4000-8000-00000000000a','b2000000-0000-4000-8000-00000000000a','bdr-prueba','Prueba BDR','b0000000-0000-4000-8000-000000000002'),
('b8000000-0000-4000-8000-00000000000b','b2000000-0000-4000-8000-00000000000b','bdr-prueba','Prueba BDR','b0000000-0000-4000-8000-000000000004');
insert into public.service_requests(id,condominium_id,category_id,submitted_by_user_id,title,description) values
('b9000000-0000-4000-8000-00000000000a','b2000000-0000-4000-8000-00000000000a','b8000000-0000-4000-8000-00000000000a','b0000000-0000-4000-8000-000000000002','Filtración en el lobby','Agua en el piso del lobby.'),
('b9000000-0000-4000-8000-00000000000b','b2000000-0000-4000-8000-00000000000b','b8000000-0000-4000-8000-00000000000b','b0000000-0000-4000-8000-000000000004','Solicitud Beta','Pendiente en Torre Beta.');
insert into public.service_request_comments(id,condominium_id,request_id,author_user_id,body) values
('ba000000-0000-4000-8000-00000000000a','b2000000-0000-4000-8000-00000000000a','b9000000-0000-4000-8000-00000000000a','b0000000-0000-4000-8000-000000000002','Plomero asignado.'),
('ba000000-0000-4000-8000-00000000000b','b2000000-0000-4000-8000-00000000000b','b9000000-0000-4000-8000-00000000000b','b0000000-0000-4000-8000-000000000004','Comentario Beta.');
insert into public.service_request_attachments(id,condominium_id,request_id,comment_id,storage_key,original_filename,content_type,size_bytes,sha256,uploaded_by) values
('bb000000-0000-4000-8000-00000000000a','b2000000-0000-4000-8000-00000000000a','b9000000-0000-4000-8000-00000000000a','ba000000-0000-4000-8000-00000000000a',
 'requests/b2000000-0000-4000-8000-00000000000a/acta.pdf','acta.pdf','application/pdf',10,repeat('a',64),'b0000000-0000-4000-8000-000000000002'),
('bb000000-0000-4000-8000-00000000000b','b2000000-0000-4000-8000-00000000000b','b9000000-0000-4000-8000-00000000000b','ba000000-0000-4000-8000-00000000000b',
 'requests/b2000000-0000-4000-8000-00000000000b/acta.pdf','acta.pdf','application/pdf',10,repeat('b',64),'b0000000-0000-4000-8000-000000000004');

create temporary table bdr (key text primary key, value text) on commit drop;
grant all on bdr to authenticated, anon, service_role;

-- ======================================================================= isolation and content
-- Every dataset of condominium A, read through the same function the Worker pages through.
create temporary table bdr_rows on commit drop as
select d.dataset, r.row_key, r.row_data
from habitta_internal.data_export_datasets d
cross join lateral habitta_internal.data_export_rows(
  'b2000000-0000-4000-8000-00000000000a', d.dataset, null, null, null, 100000) r;

select is((select count(*) from bdr_rows where row_data::text like '%b2000000-0000-4000-8000-00000000000b%'
            or row_data::text like '%Torre Beta%' or row_data::text like '%Proveedor Beta%'), 0::bigint,
  'nothing of condominium B appears anywhere in the export of condominium A');
select is((select count(*) from bdr_rows where row_data ? 'condominium_id'
            and row_data ->> 'condominium_id' <> 'b2000000-0000-4000-8000-00000000000a'), 0::bigint,
  'every exported row that names a condominium names A');
select is((select count(*) from bdr_rows where dataset = 'unidades'), 1::bigint, 'A exports exactly its one unit');
select is((select row_data ->> 'ownership_percentage' from bdr_rows where dataset = 'unidades'), '12.3456',
  'amounts and percentages travel as exact decimal text');
select is((select count(*) from bdr_rows where dataset = 'edificios'), 2::bigint, 'both buildings of A are exported');
-- request_id: kept where it relates a comment or attachment to its request, withheld elsewhere.
select is((select row_data ->> 'request_id' from bdr_rows where dataset = 'solicitudes_comentarios'),
  'b9000000-0000-4000-8000-00000000000a', 'a request comment keeps the identifier of its request');
select ok(habitta_internal.data_export_columns('solicitudes_adjuntos') @> '[{"name": "request_id"}]'::jsonb,
  'request attachments list the request they belong to');
select ok(not habitta_internal.data_export_columns('presupuestos_versiones') @> '[{"name": "request_id"}]'::jsonb
  and not habitta_internal.data_export_columns('aplicaciones_credito') @> '[{"name": "request_id"}]'::jsonb,
  'request_id stays withheld where it is an idempotency key');
select is(habitta_internal.data_export_label('b2000000-0000-4000-8000-00000000000a', 'request',
  'b9000000-0000-4000-8000-00000000000a') like '% · Filtración en el lobby', true,
  'the workbook names the request by its number and subject');
select is(habitta_internal.data_export_label('b2000000-0000-4000-8000-00000000000a', 'request',
  'b9000000-0000-4000-8000-00000000000b'), null, 'a request of condominium B never resolves in A');

select is((select count(*) from bdr_rows r, jsonb_object_keys(r.row_data) k
           where k in ('storage_key', 'object_key', 'idempotency_key', 'url', 'support_url')
              or k ~* '(token|secret|password|credential|api_key|signature)'), 0::bigint,
  'no storage location, idempotency key or credential-like column leaves Habitta');
select is((select count(*) from habitta_internal.data_export_datasets d,
             jsonb_array_elements(habitta_internal.data_export_columns(d.dataset)) c
           where c ->> 'name' in ('storage_key', 'object_key', 'idempotency_key')
              or c ->> 'name' ~* '(token|secret|password|credential)'), 0::bigint,
  'the column catalogue the Worker writes headers from carries no denied column');
select is((select count(*) from habitta_internal.data_export_datasets d
           where to_regclass('public.' || d.source_table) is null), 0::bigint,
  'every export dataset reads an existing table');
select is((select count(*) from habitta_internal.data_export_datasets d
           where d.period_column is not null and not exists (
             select 1 from pg_attribute a where a.attrelid = to_regclass('public.' || d.source_table)
               and a.attname = d.period_column and not a.attisdropped)), 0::bigint,
  'every period filter names a real column');
select is((select count(*) from habitta_internal.data_export_datasets d
           where d.file_key_column is not null and not exists (
             select 1 from pg_attribute a where a.attrelid = to_regclass('public.' || d.source_table)
               and a.attname = d.file_key_column and not a.attisdropped)), 0::bigint,
  'every file dataset names a real storage column');
select is((select count(*) from habitta_internal.data_export_datasets
           where dataset in ('pagos', 'comprobantes_pago', 'auditoria_pagos') and scope_sql like '%<> ''draft''%'), 3::bigint,
  'private payment drafts, their proofs and their events never enter an export');
select is(habitta_internal.data_export_count('b2000000-0000-4000-8000-00000000000a', 'proveedores', null, null),
  1::bigint, 'the count the Worker checks against matches the rows');
select is((select count(*) from habitta_internal.data_export_rows('b2000000-0000-4000-8000-00000000000a',
             'edificios', null, null, (select min(row_key) from bdr_rows where dataset = 'edificios'), 10)),
  1::bigint, 'keyset pagination continues strictly after the last key');

-- ================================================================================ permissions
set local role authenticated;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000003',true);
select throws_ok($$ select public.request_condominium_data_export_v1('b2000000-0000-4000-8000-00000000000a',
  'full', null, array['xlsx'], true) $$, '42501', null, 'an accountant cannot export the condominium');
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000005',true);
select throws_ok($$ select public.request_condominium_data_export_v1('b2000000-0000-4000-8000-00000000000a',
  'full', null, array['xlsx'], true) $$, '42501', null, 'the administrator of B cannot export A');
select throws_ok($$ select public.get_condominium_data_export_overview_v1('b2000000-0000-4000-8000-00000000000a') $$,
  '42501', null, 'nor read the export history of A');
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000004',true);
select ok((public.get_condominium_data_export_overview_v1('b2000000-0000-4000-8000-00000000000b') -> 'modules') is not null,
  'the organization owner of B may export B');
select throws_ok($$ select public.service_claim_data_export_job_v1() $$, '42501', null,
  'a signed-in user cannot call the Worker functions');
select throws_ok($$ select * from public.data_export_jobs $$, '42501', null,
  'export jobs are not readable directly');

-- ========================================================================== request validation
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000002',true);
select throws_ok($$ select public.request_condominium_data_export_v1('b2000000-0000-4000-8000-00000000000a',
  'custom', array['nada'], array['xlsx'], true) $$, '22023', null, 'unknown modules are rejected');
select throws_ok($$ select public.request_condominium_data_export_v1('b2000000-0000-4000-8000-00000000000a',
  'custom', array['pagos'], array['pdf'], true) $$, '22023', null, 'unknown formats are rejected');
select throws_ok($$ select public.request_condominium_data_export_v1('b2000000-0000-4000-8000-00000000000a',
  'custom', array['pagos'], array['csv'], false, current_date, current_date - 1) $$, '22023', null,
  'an inverted period is rejected');
select throws_ok($$ select public.request_condominium_data_export_v1('b2000000-0000-4000-8000-00000000000a',
  'full', null, array['csv'], false, current_date - 30, current_date) $$, '22023', null,
  'a complete export cannot be cut by period');
select throws_ok($$ select public.request_condominium_data_export_v1('b2000000-0000-4000-8000-00000000000a',
  'full', null, array['csv'], false, null, null, 'fr') $$, '22023', null,
  'the workbook language is Spanish or English');

insert into bdr values ('job1', public.request_condominium_data_export_v1('b2000000-0000-4000-8000-00000000000a',
  'full', null, array['xlsx','csv'], true) ->> 'id');
select is((public.get_condominium_data_export_overview_v1('b2000000-0000-4000-8000-00000000000a') -> 'jobs' -> 0 ->> 'csv_fallback'),
  'false', 'the CSV fallback is off unless the administrator accepts it');
select is((public.get_condominium_data_export_overview_v1('b2000000-0000-4000-8000-00000000000a') -> 'jobs' -> 0 ->> 'status'),
  'queued', 'the administrator of A queues a complete export');
select ok(not ((public.get_condominium_data_export_overview_v1('b2000000-0000-4000-8000-00000000000a') -> 'jobs' -> 0) ? 'object_key'),
  'the history never shows the storage key');
select throws_ok($$ select public.request_condominium_data_export_v1('b2000000-0000-4000-8000-00000000000a',
  'custom', array['pagos'], array['csv'], false) $$, 'PGRST', null,
  'a second export of the same condominium waits for the first');
select throws_like($$ select public.request_condominium_data_export_v1('b2000000-0000-4000-8000-00000000000a',
  'custom', array['pagos'], array['csv'], false) $$, '%"code" : "55P03"%"hint" : "export_in_progress"%',
  'the refusal keeps code 55P03 and hint export_in_progress for the web');
select ok(exists (select 1 from pg_proc p where p.proname = 'request_condominium_data_export_v1'
    and p.prosrc like '%''status'', 409%' and p.prosrc like '%''status'', 429%'),
  'PostgREST answers 409 for an export in progress and 429 for the daily limit, not 500');

-- ===================================================================== generation (service role)
reset role;
set local role service_role;
insert into bdr select 'claim', public.service_claim_data_export_job_v1()::text;
select is((select value::jsonb -> 'job' ->> 'id' from bdr where key = 'claim'), (select value from bdr where key = 'job1'),
  'the Worker claims the queued export');
select is((select value::jsonb -> 'job' ->> 'condominium_id' from bdr where key = 'claim'),
  'b2000000-0000-4000-8000-00000000000a', 'the condominium comes from the job');
select ok((select jsonb_array_length(value::jsonb -> 'job' -> 'datasets') from bdr where key = 'claim') > 40,
  'a complete export lists every dataset');
select is((public.service_claim_data_export_job_v1() -> 'job'), 'null'::jsonb,
  'a running export is not claimed twice');
select throws_ok($$ select public.service_data_export_page_v1((select value::uuid from bdr where key = 'job1'),
  gen_random_uuid(), 'unidades', null, 10) $$, '55000', null, 'a Worker without the lease reads nothing');
select is(jsonb_array_length(public.service_data_export_page_v1((select value::uuid from bdr where key = 'job1'),
  (select (value::jsonb -> 'job' ->> 'lease_id')::uuid from bdr where key = 'claim'), 'unidades', null, 10)),
  1, 'the lease holder pages the rows of its own condominium');
-- Workbook labels: resolved inside the job's condominium only, never from another one.
select is(public.service_data_export_page_v1((select value::uuid from bdr where key = 'job1'),
  (select (value::jsonb -> 'job' ->> 'lease_id')::uuid from bdr where key = 'claim'), 'unidades', null, 10,
  '{"building_id": "building", "created_by": "user"}'::jsonb) -> 0 -> 'l',
  '{"building_id": "Torre Norte"}'::jsonb,
  'a unit shows its building''s name; an account with no person or profile stays unnamed');
reset role;
select is(habitta_internal.data_export_label('b2000000-0000-4000-8000-00000000000a', 'unit',
  'b4000000-0000-4000-8000-00000000000b'), null,
  'a unit of condominium B never resolves in an export of condominium A');
select is(habitta_internal.data_export_label('b2000000-0000-4000-8000-00000000000a', 'vendor',
  'b5000000-0000-4000-8000-00000000000b'), null,
  'nor does a vendor of condominium B');
select is(habitta_internal.data_export_label('b2000000-0000-4000-8000-00000000000a', 'unknown_kind',
  'b4000000-0000-4000-8000-00000000000a'), null, 'an unknown kind resolves to nothing');
set local role service_role;
select is((select value::jsonb -> 'job' ->> 'language' from bdr where key = 'claim'), 'es',
  'the claimed job carries its language (Spanish by default)');
select is((public.service_data_export_dataset_v1((select value::uuid from bdr where key = 'job1'),
  (select (value::jsonb -> 'job' ->> 'lease_id')::uuid from bdr where key = 'claim'), 'proveedores') ->> 'count')::integer,
  1, 'the dataset count is the condominium''s own');
select throws_ok($$ select public.service_record_data_export_upload_v1((select value::uuid from bdr where key = 'job1'),
  (select (value::jsonb -> 'job' ->> 'lease_id')::uuid from bdr where key = 'claim'),
  'exports/b2000000-0000-4000-8000-00000000000b/x/y.zip', 'u1') $$, '22023', null,
  'an export cannot be written under another condominium''s folder');
select lives_ok($$ select public.service_record_data_export_upload_v1((select value::uuid from bdr where key = 'job1'),
  (select (value::jsonb -> 'job' ->> 'lease_id')::uuid from bdr where key = 'claim'),
  'exports/b2000000-0000-4000-8000-00000000000a/' || (select value from bdr where key = 'job1') || '/Alfa-1.zip', 'u1') $$,
  'the upload is recorded before any byte is written');

-- A crash mid-upload: the lease runs out, and the next claim hands the partial upload back for
-- abort before starting again.
reset role;
update public.data_export_jobs set lease_until = now() - interval '1 minute'
where id = (select value::uuid from bdr where key = 'job1');
set local role service_role;
delete from bdr where key = 'claim';
insert into bdr select 'claim', public.service_claim_data_export_job_v1()::text;
select is((select value::jsonb -> 'cleanup' -> 0 ->> 'upload_id' from bdr where key = 'claim'), 'u1',
  'the abandoned upload is returned for abort before the retry');
select is((select value::jsonb -> 'job' ->> 'attempt' from bdr where key = 'claim'), '2', 'the retry is attempt 2');
-- R2 lifecycle: the abandoned object is kept in a persistent queue until its deletion is confirmed.
reset role;
select is((select count(*) from habitta_internal.data_export_orphan_objects
           where object_key like '%/Alfa-1.zip' and upload_id = 'u1' and claimed_until > now()), 1::bigint,
  'the abandoned object stays queued (leased) until its deletion is confirmed');
set local role service_role;
select is(public.service_claim_data_export_job_v1() -> 'cleanup', '[]'::jsonb,
  'a leased orphan is not handed out twice');
select is(public.service_settle_data_export_orphan_v1(
  'exports/b2000000-0000-4000-8000-00000000000a/' || (select value from bdr where key = 'job1') || '/Alfa-1.zip',
  false, 'delete_failed'), false, 'a failed deletion keeps the reference');
reset role;
select is((select last_error from habitta_internal.data_export_orphan_objects where object_key like '%/Alfa-1.zip'),
  'delete_failed', 'with the error, for a later attempt');
set local role service_role;
select is(public.service_settle_data_export_orphan_v1(
  'exports/b2000000-0000-4000-8000-00000000000a/' || (select value from bdr where key = 'job1') || '/Alfa-1.zip',
  true), true, 'a confirmed deletion removes the reference');
-- The key is recorded before the upload exists, then with the upload id; a failure after the
-- upload completed hands the object to the queue instead of forgetting it.
select lives_ok($$ select public.service_record_data_export_upload_v1((select value::uuid from bdr where key = 'job1'),
  (select (value::jsonb -> 'job' ->> 'lease_id')::uuid from bdr where key = 'claim'),
  'exports/b2000000-0000-4000-8000-00000000000a/' || (select value from bdr where key = 'job1') || '/Alfa-2.zip', null) $$,
  'the key is recorded before the upload exists');
select lives_ok($$ select public.service_record_data_export_upload_v1((select value::uuid from bdr where key = 'job1'),
  (select (value::jsonb -> 'job' ->> 'lease_id')::uuid from bdr where key = 'claim'),
  'exports/b2000000-0000-4000-8000-00000000000a/' || (select value from bdr where key = 'job1') || '/Alfa-2.zip', 'u2') $$,
  'and again with the upload id');
-- A handled failure: the Worker aborted its own upload, so the job simply goes back to the queue.
select is(public.service_fail_data_export_job_v1((select value::uuid from bdr where key = 'job1'),
  (select (value::jsonb -> 'job' ->> 'lease_id')::uuid from bdr where key = 'claim'), 'r2_unavailable', true) ->> 'status',
  'queued', 'a retryable failure requeues the export');
reset role;
select is((select upload_id from habitta_internal.data_export_orphan_objects where object_key like '%/Alfa-2.zip'),
  'u2', 'the failed attempt''s object (perhaps complete) goes to the queue before the job forgets it');
set local role service_role;
delete from bdr where key = 'claim';
insert into bdr select 'claim', public.service_claim_data_export_job_v1()::text;
select is((select value::jsonb -> 'job' ->> 'attempt' from bdr where key = 'claim'), '3', 'the last attempt is attempt 3');
select lives_ok($$ select public.service_record_data_export_upload_v1((select value::uuid from bdr where key = 'job1'),
  (select (value::jsonb -> 'job' ->> 'lease_id')::uuid from bdr where key = 'claim'),
  'exports/b2000000-0000-4000-8000-00000000000a/' || (select value from bdr where key = 'job1') || '/Alfa-3.zip', 'u3') $$,
  'the retry records its own upload');
select throws_ok($$ select public.service_complete_data_export_job_v1((select value::uuid from bdr where key = 'job1'),
  (select (value::jsonb -> 'job' ->> 'lease_id')::uuid from bdr where key = 'claim'),
  'exports/b2000000-0000-4000-8000-00000000000a/other.zip', 'x.zip', 10, repeat('a', 64), '{}') $$, '22023', null,
  'completion must name the recorded upload');
select is(public.service_complete_data_export_job_v1((select value::uuid from bdr where key = 'job1'),
  (select (value::jsonb -> 'job' ->> 'lease_id')::uuid from bdr where key = 'claim'),
  'exports/b2000000-0000-4000-8000-00000000000a/' || (select value from bdr where key = 'job1') || '/Alfa-3.zip',
  'Alfa-datos.zip', 2048, repeat('a', 64), '{"records": 7}') ->> 'status', 'succeeded', 'the export completes');
-- A key a succeeded export owns is never handed out for deletion, even if it reaches the queue.
reset role;
insert into habitta_internal.data_export_orphan_objects (object_key)
values ('exports/b2000000-0000-4000-8000-00000000000a/' || (select value from bdr where key = 'job1') || '/Alfa-3.zip');
set local role service_role;
select ok(not (public.service_claim_data_export_job_v1() -> 'cleanup')::text like '%Alfa-3.zip%',
  'a registered export object is never leased for deletion');
select throws_ok($$ select public.service_settle_data_export_orphan_v1(
  'exports/b2000000-0000-4000-8000-00000000000a/' || (select value from bdr where key = 'job1') || '/Alfa-3.zip', true) $$,
  '55000', null, 'nor forgotten as deleted');
reset role;
delete from habitta_internal.data_export_orphan_objects where object_key like '%/Alfa-3.zip';
set local role service_role;

-- ============================================================================ private download
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000006',true);
select is(public.authorize_condominium_data_export_download_v1((select value::uuid from bdr where key = 'job1')) ->> 'object_key',
  'exports/b2000000-0000-4000-8000-00000000000a/' || (select value from bdr where key = 'job1') || '/Alfa-3.zip',
  'another administrator of A may download it');
reset role;
delete from public.condominium_memberships where user_id = 'b0000000-0000-4000-8000-000000000006';
set local role authenticated;
select throws_ok($$ select public.authorize_condominium_data_export_download_v1((select value::uuid from bdr where key = 'job1')) $$,
  '42501', null, 'revoking the role revokes the download at once');
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000005',true);
select throws_ok($$ select public.authorize_condominium_data_export_download_v1((select value::uuid from bdr where key = 'job1')) $$,
  '42501', null, 'the administrator of B cannot download A''s export');
reset role;
select is((select count(*) from public.data_export_events where job_id = (select value::uuid from bdr where key = 'job1')
           and event_type = 'downloaded'), 1::bigint, 'each authorized download is audited');
select throws_ok($$ update public.data_export_events set event_type = 'cancelled'
  where job_id = (select value::uuid from bdr where key = 'job1') $$, '42501', null, 'the export audit trail is append-only');

-- Expiry: the link stops working and the Worker is told which object to delete.
update public.data_export_jobs set expires_at = now() - interval '1 minute'
where id = (select value::uuid from bdr where key = 'job1');
set local role authenticated;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000002',true);
select throws_ok($$ select public.authorize_condominium_data_export_download_v1((select value::uuid from bdr where key = 'job1')) $$,
  '55000', null, 'an expired export cannot be downloaded');
reset role;
set local role service_role;
select is((select count(*) from public.service_list_expired_data_exports_v1(25)
           where job_id = (select value::uuid from bdr where key = 'job1')), 1::bigint, 'the expired object is listed for deletion');
select lives_ok($$ select public.service_mark_data_export_expired_v1((select value::uuid from bdr where key = 'job1')) $$,
  'the Worker marks it expired after deleting it');
reset role;
select is((select status from public.data_export_jobs where id = (select value::uuid from bdr where key = 'job1')), 'expired',
  'the export shows as expired');

-- ======================================================================== limits and attempts
update public.data_export_jobs set created_at = now() - interval '1 hour' where condominium_id = 'b2000000-0000-4000-8000-00000000000a';
insert into public.data_export_jobs (condominium_id, requested_by, origin, scope, modules, formats, include_files, status)
select 'b2000000-0000-4000-8000-00000000000a', 'b0000000-0000-4000-8000-000000000002', 'manual', 'custom',
  array['pagos'], array['csv'], false, 'cancelled' from generate_series(1, 4);
set local role authenticated;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000002',true);
select throws_ok($$ select public.request_condominium_data_export_v1('b2000000-0000-4000-8000-00000000000a',
  'custom', array['pagos'], array['csv'], false) $$, 'PGRST', null, 'five manual exports a day per condominium');
select throws_like($$ select public.request_condominium_data_export_v1('b2000000-0000-4000-8000-00000000000a',
  'custom', array['pagos'], array['csv'], false) $$, '%"code" : "54000"%"hint" : "export_daily_limit"%',
  'the daily limit keeps code 54000 and hint export_daily_limit for the web');
reset role;

insert into public.data_export_jobs (id, condominium_id, requested_by, origin, scope, modules, formats, include_files, status, attempts, lease_until)
values ('b6000000-0000-4000-8000-000000000001', 'b2000000-0000-4000-8000-00000000000b', 'b0000000-0000-4000-8000-000000000005',
  'manual', 'custom', array['pagos'], array['csv'], false, 'running', 3, now() - interval '1 minute');
set local role service_role;
select is(public.service_claim_data_export_job_v1() -> 'job', 'null'::jsonb, 'an export that died three times is not retried');
reset role;
select is((select error_code from public.data_export_jobs where id = 'b6000000-0000-4000-8000-000000000001'),
  'attempts_exhausted', 'and is reported as failed');

insert into public.data_export_jobs (id, condominium_id, requested_by, origin, scope, modules, formats, include_files)
values ('b6000000-0000-4000-8000-000000000002', 'b2000000-0000-4000-8000-00000000000b', 'b0000000-0000-4000-8000-000000000003',
  'manual', 'custom', array['pagos'], array['csv'], false);
set local role service_role;
select is(public.service_claim_data_export_job_v1() -> 'job', 'null'::jsonb, 'a requester without permission is not served');
reset role;
select is((select error_code from public.data_export_jobs where id = 'b6000000-0000-4000-8000-000000000002'),
  'permission_revoked', 'the export fails as permission revoked');

-- ================================================================================== schedules
set local role authenticated;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000005',true);
select throws_ok($$ select public.save_condominium_data_export_schedule_v1('b2000000-0000-4000-8000-00000000000b',
  true, 'monthly', 31, array['pagos'], array['csv'], false) $$, '22023', null, 'a monthly schedule runs on day 1 to 28');
select ok((public.save_condominium_data_export_schedule_v1('b2000000-0000-4000-8000-00000000000b',
  true, 'weekly', 1, array['pagos','gastos'], array['xlsx'], false, 'en', true) ->> 'next_run_at')::timestamptz > now(),
  'a weekly schedule gets its next run in the future');
reset role;
set local role service_role;
select is(public.service_enqueue_due_data_export_schedules_v1(now() + interval '8 days'), 1,
  'the due schedule creates one export');
-- The table itself is closed to service_role: read it as the test owner, then go back.
reset role;
select is((select language from public.data_export_jobs where condominium_id = 'b2000000-0000-4000-8000-00000000000b'
           and origin = 'scheduled'), 'en', 'the scheduled export keeps the schedule''s language');
select is((select csv_fallback from public.data_export_jobs where condominium_id = 'b2000000-0000-4000-8000-00000000000b'
           and origin = 'scheduled'), true, 'and the CSV fallback accepted when the schedule was saved');
set local role service_role;
select is(public.service_enqueue_due_data_export_schedules_v1(now() + interval '8 days'), 0,
  'and only one per period');
reset role;
update public.data_export_jobs set status = 'cancelled' where condominium_id = 'b2000000-0000-4000-8000-00000000000b' and status = 'queued';
delete from public.condominium_memberships where user_id = 'b0000000-0000-4000-8000-000000000005';
set local role service_role;
select is(public.service_enqueue_due_data_export_schedules_v1(now() + interval '30 days'), 0,
  'a schedule whose author lost the role creates nothing');
reset role;
select is((select suspended_reason from public.data_export_schedules where condominium_id = 'b2000000-0000-4000-8000-00000000000b'),
  'owner_without_permission', 'and is suspended with the reason');

-- ============================================================== backup evidence for Super Admin
set local role authenticated;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000002',true);
select throws_ok($$ select public.platform_get_backup_overview_v1() $$, '42501', null,
  'a customer administrator cannot read backup operations');
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000001',true);
-- No backup evidence exists yet in this transaction (nothing seeds platform_backup_runs), and the
-- evidence table is read only through the Super Admin functions: authenticated has no grant on it.
select ok((select bool_or(a ->> 'code' = 'database_backup_unverified')
           from jsonb_array_elements(public.platform_get_backup_overview_v1() -> 'alerts') a),
  'without a recorded backup Super Admin says it is not verifiable, never healthy');
reset role;
select ok(habitta_internal.record_backup_run('database', 'succeeded', now() - interval '20 minutes', now() - interval '10 minutes',
  'https://github.com/aragondaniel91/Habitta-app/actions/runs/1', repeat('c', 40),
  'daily/2026/12/13/x.tar.gz.enc', 1024, repeat('d', 64), now() - interval '20 minutes', '{"auth_users": 3}', null) is not null,
  'the backup workflow records its run');
select ok(habitta_internal.record_backup_run('restore_drill', 'succeeded', now() - interval '9 minutes', now() - interval '2 minutes',
  'https://github.com/aragondaniel91/Habitta-app/actions/runs/2', repeat('c', 40),
  'daily/2026/12/13/x.tar.gz.enc', null, null, now() - interval '20 minutes', '{"invariants": "ok"}', null) is not null,
  'the restore drill records its run');
select throws_ok($$ update public.platform_backup_runs set status = 'failed' $$, '42501', null,
  'backup evidence is append-only');
set local role service_role;
select throws_ok($$ insert into public.platform_backup_runs (kind, status, started_at, finished_at)
  values ('database', 'succeeded', now(), now()) $$, '42501', null,
  'not even the Worker''s service role can write backup evidence');
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000001',true);
select is((public.platform_get_backup_overview_v1() -> 'observed' ->> 'rto_last_drill_minutes')::integer, 7,
  'observed RTO is the duration of the last isolated restore drill');
select ok((public.platform_get_backup_overview_v1() -> 'observed' ->> 'rpo_current_minutes')::integer between 9 and 11,
  'observed RPO is the age of the last successful backup');
select ok((select bool_or(a ->> 'code' = 'objects_backup_unverified')
           from jsonb_array_elements(public.platform_get_backup_overview_v1() -> 'alerts') a),
  'file backups without evidence stay flagged as not verifiable');

-- ========================================================================= recovery requests
insert into bdr select 'req', public.platform_create_recovery_request_v1('condominium',
  'b2000000-0000-4000-8000-00000000000a', 'Borrado accidental de un edificio y un proveedor', now())::text;
select throws_ok($$ select public.platform_advance_recovery_request_v1((select (value::jsonb ->> 'id')::uuid from bdr where key = 'req'),
  'authorize', '{"authorization_reference": "Autorizado por correo"}') $$, '55000', null,
  'nothing is authorized before an isolated restore and an impact assessment');
select is(public.platform_advance_recovery_request_v1((select (value::jsonb ->> 'id')::uuid from bdr where key = 'req'),
  'record_isolated_restore', jsonb_build_object('backup_run_id',
    (select r.id from public.platform_list_backup_runs_v1('restore_drill', 1, null) r))) ->> 'status',
  'isolated_restore_verified', 'the isolated restore is recorded first');
select is(public.platform_advance_recovery_request_v1((select (value::jsonb ->> 'id')::uuid from bdr where key = 'req'),
  'record_impact_assessment', '{"assessment": "Solo Residencias Alfa; insertar filas faltantes, sin tocar registros posteriores."}') ->> 'status',
  'impact_assessed', 'then the impact assessment');
select throws_ok($$ select public.platform_advance_recovery_request_v1((select (value::jsonb ->> 'id')::uuid from bdr where key = 'req'),
  'authorize', '{"authorization_reference": "Autorizado por correo"}') $$, '55000', null,
  'authorization still needs a backup taken after the request');

-- ========================================================== restore of one document object
-- A REC reference is only a name: existence, status, validity, scope and the object record are
-- checked in the database for the Super Admin making the call.
reset role;
insert into public.platform_recovery_requests (reference, scope, condominium_id, reason, status, authorized_at, authorized_by)
values ('REC-DOCSA001', 'documents', 'b2000000-0000-4000-8000-00000000000a', 'Acta borrada por error en Residencias Alfa', 'authorized', now() - interval '1 hour', 'b0000000-0000-4000-8000-000000000001'),
       ('REC-DOCSOLD1', 'documents', 'b2000000-0000-4000-8000-00000000000a', 'Autorización antigua de documentos de Alfa', 'authorized', now() - interval '8 days', 'b0000000-0000-4000-8000-000000000001'),
       ('REC-DOCSPEN1', 'documents', 'b2000000-0000-4000-8000-00000000000a', 'Solicitud de documentos todavía sin autorizar', 'impact_assessed', null, null),
       ('REC-CONDO001', 'condominium', 'b2000000-0000-4000-8000-00000000000a', 'Recuperación de filas, no de documentos', 'authorized', now(), 'b0000000-0000-4000-8000-000000000001');
set local role authenticated;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000001',true);
select is(public.platform_authorize_object_restore_v1('REC-DOCSA001',
  'requests/b2000000-0000-4000-8000-00000000000a/acta.pdf') ->> 'sha256', repeat('a', 64),
  'an authorized, current documents request returns the checksum recorded for that document');
select throws_ok($$ select public.platform_authorize_object_restore_v1('REC-ZZZZZZZZ',
  'requests/b2000000-0000-4000-8000-00000000000a/acta.pdf') $$, '22023', null,
  'a well-formed reference that does not exist authorizes nothing');
select throws_ok($$ select public.platform_authorize_object_restore_v1('REC-DOCSPEN1',
  'requests/b2000000-0000-4000-8000-00000000000a/acta.pdf') $$, '55000', null, 'nor does one not yet authorized');
select throws_ok($$ select public.platform_authorize_object_restore_v1('REC-DOCSOLD1',
  'requests/b2000000-0000-4000-8000-00000000000a/acta.pdf') $$, '55000', null, 'nor one authorized more than 7 days ago');
select throws_ok($$ select public.platform_authorize_object_restore_v1('REC-CONDO001',
  'requests/b2000000-0000-4000-8000-00000000000a/acta.pdf') $$, '22023', null, 'nor one that is not for documents');
select throws_ok($$ select public.platform_authorize_object_restore_v1('REC-DOCSA001',
  'requests/b2000000-0000-4000-8000-00000000000b/acta.pdf') $$, '22023', null,
  'a document of another condominium is outside the request''s scope');
select throws_ok($$ select public.platform_authorize_object_restore_v1('REC-DOCSA001',
  'requests/b2000000-0000-4000-8000-00000000000a/inventado.pdf') $$, '22023', null,
  'and so is a key no document record names');
select lives_ok($$ select public.platform_record_object_restore_v1('REC-DOCSA001',
  'requests/b2000000-0000-4000-8000-00000000000a/acta.pdf', 'restored', repeat('a', 64)) $$,
  'the outcome is recorded');
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000002',true);
select throws_ok($$ select public.platform_authorize_object_restore_v1('REC-DOCSA001',
  'requests/b2000000-0000-4000-8000-00000000000a/acta.pdf') $$, '42501', null,
  'only a Super Admin can ask, not the condominium''s administrator');
reset role;
select is((select count(*) from public.platform_admin_audit_events
           where action in ('recovery.object_restore_authorized', 'recovery.object_restored') and summary = 'REC-DOCSA001'),
  2::bigint, 'the authorization and the outcome are audited');

-- ================================================================== selective condominium recovery
reset role;
insert into habitta_internal.recovery_snapshot_rows (batch_id, table_name, table_order, row_key, row_data)
select 'b7000000-0000-4000-8000-000000000001', e.table_name, e.table_order, e.row_key, e.row_data
from habitta_internal.condominium_recovery_extract('b2000000-0000-4000-8000-00000000000a') e;
select is((select count(*) from habitta_internal.recovery_snapshot_rows
           where batch_id = 'b7000000-0000-4000-8000-000000000001' and row_data::text like '%b2000000-0000-4000-8000-00000000000b%'),
  0::bigint, 'the condominium snapshot carries nothing of B');
-- The incident: a building and a vendor of A are deleted.
alter table public.buildings disable trigger user;
alter table public.vendors disable trigger user;
delete from public.buildings where id = 'b3000000-0000-4000-8000-0000000000aa';
delete from public.vendors where id = 'b5000000-0000-4000-8000-00000000000a';
alter table public.buildings enable trigger user;
alter table public.vendors enable trigger user;
select is((select sum(missing) from habitta_internal.condominium_recovery_plan('b7000000-0000-4000-8000-000000000001',
  'b2000000-0000-4000-8000-00000000000a')), 2::numeric, 'the plan finds exactly the two missing rows');
select is((select sum(outside_condominium) from habitta_internal.condominium_recovery_plan('b7000000-0000-4000-8000-000000000001',
  'b2000000-0000-4000-8000-00000000000a')), 0::numeric, 'and nothing outside the condominium');
insert into bdr values ('fp', habitta_internal.condominium_recovery_plan_fingerprint('b7000000-0000-4000-8000-000000000001',
  'b2000000-0000-4000-8000-00000000000a'));
select throws_ok($$ select habitta_internal.condominium_recovery_apply('b7000000-0000-4000-8000-000000000001',
  'b2000000-0000-4000-8000-00000000000a', (select value from bdr where key = 'fp'), null) $$, '42501', null,
  'outside an isolated target nothing is applied without an authorized request');
insert into habitta_internal.recovery_isolated_target (note) values ('pgTAP');
select throws_ok($$ select habitta_internal.condominium_recovery_apply('b7000000-0000-4000-8000-000000000001',
  'b2000000-0000-4000-8000-00000000000a', 'not-the-reviewed-plan', null) $$, '40001', null,
  'a plan that differs from the reviewed one is refused');
-- Something newer than the backup must survive the recovery untouched.
insert into public.vendors(id,condominium_id,name,created_by) values
('b5000000-0000-4000-8000-0000000000a2','b2000000-0000-4000-8000-00000000000a','Proveedor posterior','b0000000-0000-4000-8000-000000000002');
update bdr set value = habitta_internal.condominium_recovery_plan_fingerprint('b7000000-0000-4000-8000-000000000001',
  'b2000000-0000-4000-8000-00000000000a') where key = 'fp';
select is((habitta_internal.condominium_recovery_apply('b7000000-0000-4000-8000-000000000001',
  'b2000000-0000-4000-8000-00000000000a', (select value from bdr where key = 'fp'), null) ->> 'inserted_total')::integer,
  2, 'the recovery inserts only the two missing rows');
select is((select name from public.vendors where id = 'b5000000-0000-4000-8000-00000000000a'), '=Proveedor Alfa',
  'the deleted vendor is back exactly as it was');
select ok(exists (select 1 from public.vendors where id = 'b5000000-0000-4000-8000-0000000000a2'),
  'the record created after the backup is preserved');
select is((select count(*) from public.vendors where condominium_id = 'b2000000-0000-4000-8000-00000000000b'), 1::bigint,
  'condominium B is untouched');
select is((select count(*) from habitta_internal.condominium_financial_invariants('b2000000-0000-4000-8000-00000000000a')
           where violations > 0), 0::bigint, 'the financial invariants of A hold after the recovery');
select ok((select bool_and(not k.condeferrable) from pg_constraint k
           join pg_class c on c.oid = k.conrelid where k.contype = 'f' and c.relname in ('buildings', 'units', 'vendors')),
  'foreign keys are back to immediate once the recovery ends');
select is((select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid
           where c.relname in ('payments', 'units', 'condominiums') and not t.tgisinternal and t.tgenabled = 'D'), 0::bigint,
  'business triggers are enabled again once the recovery ends');

-- ============================================ regression: evidence limits (PostgreSQL regex <= 255)
-- The run reference and object key limits are 300 characters, above what a regex repetition can
-- express, so the length is checked apart; these cases pin both bounds and the character set.
select lives_ok($$ select habitta_internal.record_backup_run('retention_check', 'failed', now() - interval '40 days',
  now() - interval '40 days', 'https://' || repeat('a', 300), null, repeat('k', 300), null, null, null, null, 'limit') $$,
  'a run reference and an object key at exactly 300 characters are accepted');
select throws_ok($$ select habitta_internal.record_backup_run('retention_check', 'failed', now() - interval '40 days',
  now() - interval '40 days', 'https://' || repeat('a', 301), null, null, null, null, null, null, 'limit') $$, '23514', null,
  'a run reference one character too long is refused');
select throws_ok($$ select habitta_internal.record_backup_run('retention_check', 'failed', now() - interval '40 days',
  now() - interval '40 days', null, null, repeat('k', 301), null, null, null, null, 'limit') $$, '23514', null,
  'an object key one character too long is refused');
select throws_ok($$ select habitta_internal.record_backup_run('retention_check', 'failed', now() - interval '40 days',
  now() - interval '40 days', 'http://github.com/x', null, null, null, null, null, null, 'limit') $$, '23514', null,
  'a run reference that is not https is refused');
select throws_ok($$ select habitta_internal.record_backup_run('retention_check', 'failed', now() - interval '40 days',
  now() - interval '40 days', 'https://', null, null, null, null, null, null, 'limit') $$, '23514', null,
  'an https reference with nothing after the scheme is refused');
select throws_ok($$ select habitta_internal.record_backup_run('retention_check', 'failed', now() - interval '40 days',
  now() - interval '40 days', null, null, 'daily/../x y', null, null, null, null, 'limit') $$, '23514', null,
  'an object key with characters outside the allowed set is refused');

select * from finish();
rollback;
