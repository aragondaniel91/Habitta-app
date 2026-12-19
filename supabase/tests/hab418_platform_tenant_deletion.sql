begin;
select plan(23);

/*
 * HAB-418 (2026-12-19): the Super Admin deletes a test tenant through its own entry point, signed in
 * as itself, without the owner's credentials and without impersonating anyone. The purge is the one
 * the product's danger zone uses (habitta_internal.purge_condominium_for_deletion); only the
 * authorization differs. Synthetic data only.
 *
 * Also covered: the export history no longer aborts the purge (both entry points), SaaS billing keeps
 * its own guard (a condominium-level invoice stops the deletion with nothing written), and the
 * organization's own records go with the organization.
 */

insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at) values
  ('41800000-0000-4000-8000-0000000000a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'hab418-admin@example.invalid', 'x', now(), now()),
  ('41800000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'hab418-owner-1@example.invalid', 'x', now(), now()),
  ('41800000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'hab418-owner-2@example.invalid', 'x', now(), now());
insert into public.platform_admins(user_id) values ('41800000-0000-4000-8000-0000000000a1');

insert into public.organizations(id, name, created_by) values
  ('41801000-0000-4000-8000-000000000001', 'HAB-418 Org Uno', '41800000-0000-4000-8000-000000000001'),
  ('41801000-0000-4000-8000-000000000002', 'HAB-418 Org Dos', '41800000-0000-4000-8000-000000000002');
insert into public.organization_memberships(organization_id, user_id, role) values
  ('41801000-0000-4000-8000-000000000001', '41800000-0000-4000-8000-000000000001', 'organization_owner'),
  ('41801000-0000-4000-8000-000000000002', '41800000-0000-4000-8000-000000000002', 'organization_owner');
insert into public.condominiums(id, organization_id, name, created_by) values
  ('41802000-0000-4000-8000-000000000001', '41801000-0000-4000-8000-000000000001', 'Torre Uno', '41800000-0000-4000-8000-000000000001'),
  ('41802000-0000-4000-8000-000000000003', '41801000-0000-4000-8000-000000000001', 'Torre Facturada', '41800000-0000-4000-8000-000000000001'),
  ('41802000-0000-4000-8000-000000000002', '41801000-0000-4000-8000-000000000002', 'Torre Dos', '41800000-0000-4000-8000-000000000002');

-- Torre Uno: subscription with a free pilot, export history with a stored file, a support request.
insert into public.subscriptions(id, condominium_id, status, commercial_status) values
  ('41803000-0000-4000-8000-000000000001', '41802000-0000-4000-8000-000000000001', 'active', 'confirmed');
insert into public.subscription_pilots(subscription_id, condominium_id, initial_months, starts_on, ends_on)
values ('41803000-0000-4000-8000-000000000001', '41802000-0000-4000-8000-000000000001', 3, current_date, current_date + 90);
insert into public.data_export_jobs(id, condominium_id, origin, scope, modules, formats, include_files, status, object_key, sha256, expires_at) values
  ('41804000-0000-4000-8000-000000000001', '41802000-0000-4000-8000-000000000001', 'manual', 'full', array['payments'], array['xlsx'], false,
   'succeeded', 'exports/hab418/torre-uno.zip', repeat('a', 64), now() + interval '1 day'),
  ('41804000-0000-4000-8000-000000000002', '41802000-0000-4000-8000-000000000002', 'manual', 'full', array['payments'], array['xlsx'], false,
   'succeeded', 'exports/hab418/torre-dos.zip', repeat('b', 64), now() + interval '1 day');
insert into public.data_export_events(condominium_id, job_id, event_type) values
  ('41802000-0000-4000-8000-000000000001', '41804000-0000-4000-8000-000000000001', 'requested'),
  ('41802000-0000-4000-8000-000000000002', '41804000-0000-4000-8000-000000000002', 'requested');
insert into public.support_requests(id, source, category, subject, description, organization_id, condominium_id, requester_user_id) values
  ('41805000-0000-4000-8000-000000000001', 'app', 'technical', 'Consulta de prueba', 'Solicitud sintética', '41801000-0000-4000-8000-000000000001', '41802000-0000-4000-8000-000000000001', '41800000-0000-4000-8000-000000000001');
insert into public.support_request_messages(request_id, author_kind, body) values
  ('41805000-0000-4000-8000-000000000001', 'customer', 'Mensaje sintético');

-- SaaS billing, issued by the platform admin: one invoice for Torre Facturada, one for Org Dos itself.
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '41800000-0000-4000-8000-0000000000a1', 'role', 'authenticated')::text, true);
select public.platform_issue_saas_invoice('41801000-0000-4000-8000-000000000001', '41802000-0000-4000-8000-000000000003',
  'Cuota del condominio', current_date, current_date + 30, 'USD', 29);
select public.platform_issue_saas_invoice('41801000-0000-4000-8000-000000000002', null,
  'Servicio de la organización', current_date, current_date + 30, 'USD', 15);
reset role;

-- ------------------------------------------------------------------ who may call what
select ok(
  not has_function_privilege('authenticated', 'habitta_internal.purge_condominium_for_deletion(uuid,uuid,text,uuid)', 'execute')
  and not has_function_privilege('anon', 'habitta_internal.purge_condominium_for_deletion(uuid,uuid,text,uuid)', 'execute'),
  'no client role can run the tenant purge directly'
);
select ok(
  not has_function_privilege('anon', 'public.platform_request_condominium_deletion(uuid,text)', 'execute'),
  'anon cannot reach the platform deletion'
);

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '41800000-0000-4000-8000-000000000001', 'role', 'authenticated')::text, true);
select throws_ok(
  $$select * from public.platform_request_condominium_deletion('41802000-0000-4000-8000-000000000001', 'ELIMINAR Torre Uno')$$,
  '42501', 'platform administrator required',
  'the organization owner cannot use the platform entry point'
);

select set_config('request.jwt.claims', json_build_object('sub', '41800000-0000-4000-8000-0000000000a1', 'role', 'authenticated')::text, true);
select throws_ok(
  $$select * from public.platform_request_condominium_deletion('41802000-0000-4000-8000-000000000001', 'ELIMINAR Torre')$$,
  '22023', 'Confirmation does not match condominium name',
  'the platform admin types the exact confirmation'
);
select throws_ok(
  $$select * from public.request_condominium_deletion('41802000-0000-4000-8000-000000000002', 'ELIMINAR Torre Dos')$$,
  '42501', 'Organization owner required',
  'the owner entry point keeps its own rule: a platform admin is not the owner'
);
reset role;
select is(
  (select count(*)::int from public.condominiums where id in ('41802000-0000-4000-8000-000000000001', '41802000-0000-4000-8000-000000000002')),
  2, 'refused calls delete nothing'
);

-- ------------------------------------------------------------------ the platform deletion
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '41800000-0000-4000-8000-0000000000a1', 'role', 'authenticated')::text, true);
create temporary table hab418_job on commit drop as
select * from public.platform_request_condominium_deletion('41802000-0000-4000-8000-000000000001', 'ELIMINAR Torre Uno');
reset role;

select is((select deleted_condominium_name from hab418_job), 'Torre Uno', 'the platform admin deletes the condominium');
select is((select count(*)::int from public.condominiums where id = '41802000-0000-4000-8000-000000000001'), 0, 'the condominium is gone');
select is((select count(*)::int from public.data_export_events where condominium_id = '41802000-0000-4000-8000-000000000001'), 0,
  'its export history no longer stops the purge and goes with it');
select is((select count(*)::int from public.data_export_jobs where condominium_id = '41802000-0000-4000-8000-000000000001'), 0, 'its export jobs are gone');
select is((select count(*)::int from habitta_internal.data_export_orphan_objects where object_key = 'exports/hab418/torre-uno.zip'), 1,
  'its stored export file is handed to the orphan queue for deletion from R2');
select is((select count(*)::int from public.support_requests where id = '41805000-0000-4000-8000-000000000001'), 0, 'its support request is gone');
select is(
  (select count(*)::int from public.subscriptions where condominium_id = '41802000-0000-4000-8000-000000000001')
  + (select count(*)::int from public.subscription_pilots where condominium_id = '41802000-0000-4000-8000-000000000001'),
  0, 'its subscription and free pilot are gone');
select ok(
  (select requested_by = '41800000-0000-4000-8000-0000000000a1' and database_deleted_at is not null
     from public.condominium_deletion_jobs where id = (select job_id from hab418_job)),
  'the deletion job names the platform admin and records the database deletion');
select is(
  (select count(*)::int from public.platform_admin_audit_events
    where action = 'tenant.condominium_deleted' and target_id = '41802000-0000-4000-8000-000000000001'
      and organization_id = '41801000-0000-4000-8000-000000000001'
      and actor_user_id = '41800000-0000-4000-8000-0000000000a1'),
  1, 'the deletion is in the Super Admin audit');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '41800000-0000-4000-8000-0000000000a1', 'role', 'authenticated')::text, true);
select ok(
  public.finish_condominium_deletion_storage_cleanup((select job_id from hab418_job), true, null),
  'the same platform session closes the R2 cleanup of its job');

-- ------------------------------------------------------------------ the owner path, same purge
select set_config('request.jwt.claims', json_build_object('sub', '41800000-0000-4000-8000-000000000002', 'role', 'authenticated')::text, true);
select is(
  (select deleted_condominium_name from public.request_condominium_deletion('41802000-0000-4000-8000-000000000002', 'ELIMINAR Torre Dos')),
  'Torre Dos', 'the owner deletes a condominium with export history through the danger zone');
reset role;
select is((select count(*)::int from public.data_export_events where condominium_id = '41802000-0000-4000-8000-000000000002'), 0,
  'the owner path removes the export history too');

-- ------------------------------------------------------------------ SaaS billing keeps its guard
select set_config('hab418.jobs', (select count(*)::text from public.condominium_deletion_jobs), true);
select set_config('hab418.audit', (select count(*)::text from public.platform_admin_audit_events), true);
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '41800000-0000-4000-8000-0000000000a1', 'role', 'authenticated')::text, true);
select throws_ok(
  $$select * from public.platform_request_condominium_deletion('41802000-0000-4000-8000-000000000003', 'ELIMINAR Torre Facturada')$$,
  '42501', 'SaaS billing records cannot be deleted',
  'a condominium with its own SaaS invoice cannot be purged: billing records go only with their organization'
);
reset role;
select ok(
  exists (select 1 from public.condominiums where id = '41802000-0000-4000-8000-000000000003')
  and (select count(*)::text from public.condominium_deletion_jobs) = current_setting('hab418.jobs')
  and (select count(*)::text from public.platform_admin_audit_events) = current_setting('hab418.audit'),
  'the refused deletion wrote nothing: condominium, jobs and audit unchanged');

-- ------------------------------------------------------------------ the organization afterwards
select lives_ok(
  $$delete from public.organizations where id = '41801000-0000-4000-8000-000000000002'$$,
  'an organization without condominiums is deleted with its own SaaS invoice');
select is((select count(*)::int from public.saas_invoices where organization_id = '41801000-0000-4000-8000-000000000002'), 0,
  'its organization-level invoice went with it');
select ok(
  exists (select 1 from public.platform_admin_audit_events where action = 'billing.invoice_issued' and organization_id is null),
  'the Super Admin audit keeps its events, without the link to the deleted organization');

select * from finish();
rollback;
