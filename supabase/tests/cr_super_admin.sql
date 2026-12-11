-- Commercial Readiness CR-C: Super Admin plans, manual SaaS billing (CR-D05), support,
-- communications, health and users. Habitta revenue stays apart from condominium funds.
begin;
select plan(42);

insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at) values
('c9000000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','platform@crc.test','x',now(),now()),
('c9000000-0000-4000-8000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','owner@crc.test','x',now(),now()),
('c9000000-0000-4000-8000-000000000003','00000000-0000-0000-0000-000000000000','authenticated','authenticated','admin@crc.test','x',now(),now()),
('c9000000-0000-4000-8000-000000000004','00000000-0000-0000-0000-000000000000','authenticated','authenticated','resident@crc.test','x',now(),now());
insert into public.platform_admins(user_id) values ('c9000000-0000-4000-8000-000000000001');
insert into public.organizations(id,name,created_by) values
('c9100000-0000-4000-8000-000000000001','CRC Cliente','c9000000-0000-4000-8000-000000000002');
insert into public.organization_memberships(organization_id,user_id,role) values
('c9100000-0000-4000-8000-000000000001','c9000000-0000-4000-8000-000000000002','organization_owner');
insert into public.condominiums(id,organization_id,name,created_by) values
('c9200000-0000-4000-8000-000000000001','c9100000-0000-4000-8000-000000000001','CRC Condo','c9000000-0000-4000-8000-000000000002');
insert into public.condominium_memberships(condominium_id,user_id,role) values
('c9200000-0000-4000-8000-000000000001','c9000000-0000-4000-8000-000000000003','condominium_admin'),
('c9200000-0000-4000-8000-000000000001','c9000000-0000-4000-8000-000000000004','owner');

set local role authenticated;

-- ---------------------------------------------------------------------------------- plans
select set_config('request.jwt.claim.sub','c9000000-0000-4000-8000-000000000003',true);
select throws_ok($$ select * from public.platform_list_plans() $$, '42501', null, 'a customer admin cannot read the plan administration');
select throws_ok($$ select public.platform_save_plan('esencial','X',1,10,10,true,1,'{}') $$, '42501', null, 'a customer admin cannot edit plans');

select set_config('request.jwt.claim.sub','c9000000-0000-4000-8000-000000000001',true);
select ok((select count(*) >= 5 from public.platform_list_plans()), 'the platform admin lists the existing catalogue');
select lives_ok($$ select public.platform_save_plan('esencial','Habitta Esencial',35.00,350.00,30,true,1,
  (select array_agg(capability) from public.plan_capabilities where plan_code='esencial')) $$, 'the platform admin changes a catalogue price');
select is((select catalog_monthly_usd from public.get_public_plan_catalog() where code='esencial'), 35.00::numeric,
  'the public catalogue used by mihabitta.com reflects the change');
select throws_ok($$ select public.platform_save_plan('esencial','Habitta Esencial',35.005,350,30,true,1,'{}') $$,
  '22023', null, 'prices must have two decimals');
select throws_ok($$ select public.platform_save_plan('nuevo','Nuevo',10,100,10,false,9,array['no.such_capability']) $$,
  '22023', null, 'unknown capabilities are refused');
select ok((select count(*) = 1 from public.platform_list_audit_events('plan','esencial',10,null) where action='plans.updated'),
  'the price change is audited with before and after');

-- ------------------------------------------------------------------ manual SaaS billing
select is((select legal_entity_status from public.platform_get_business_settings()), 'pending_incorporation',
  'CR-D01: the business starts as pending incorporation, with no invented legal data');
select throws_ok($$ select public.platform_update_business_settings('{"legal_entity_name":"Empresa Inventada"}') $$,
  '23514', null, 'a legal name cannot be recorded while incorporation is pending');
select lives_ok($$ select public.platform_save_collection_account(null,'Transferencia USD','bank_transfer','USD','Datos por confirmar',true) $$,
  'a Habitta receiving account for manual collection');

select lives_ok($$ select public.platform_issue_saas_invoice('c9100000-0000-4000-8000-000000000001','c9200000-0000-4000-8000-000000000001',
  'Suscripción Habitta Esencial diciembre', date_trunc('month', current_date)::date, (date_trunc('month', current_date) + interval '1 month - 1 day')::date, 'USD', 35.00) $$,
  'the platform admin issues a manual invoice');
reset role;
create temporary table crc_inv on commit drop as select id as invoice_id, invoice_number from public.saas_invoices;
grant select on crc_inv to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub','c9000000-0000-4000-8000-000000000001',true);
select matches((select invoice_number from crc_inv), '^HB-[0-9]{4}-00001$', 'invoices are numbered per year');
select is((select payment_state from public.platform_list_saas_invoices(null,null,10)), 'pending', 'a new invoice is pending');
select throws_ok($$ select public.platform_record_saas_payment((select invoice_id from crc_inv),40.00,'USD',current_date,'bank_transfer','REF-1') $$,
  '22023', null, 'a payment above the outstanding amount is refused');
select throws_ok($$ select public.platform_record_saas_payment((select invoice_id from crc_inv),10.00,'VES',current_date,'bank_transfer','REF-1') $$,
  '22023', null, 'a payment in another currency is refused');
select lives_ok($$ select public.platform_record_saas_payment((select invoice_id from crc_inv),15.00,'USD',current_date,'bank_transfer','REF-1') $$,
  'a partial manual payment');
select is((select payment_state from public.platform_list_saas_invoices(null,null,10)), 'partially_paid', 'the invoice is partially paid');
select throws_ok($$ select public.platform_record_saas_payment((select invoice_id from crc_inv),5.00,'USD',current_date,'bank_transfer','REF-1') $$,
  '23505', null, 'the same transfer reference cannot be recorded twice');
select lives_ok($$ select public.platform_record_saas_payment((select invoice_id from crc_inv),20.00,'USD',current_date,'zelle','Z-2') $$,
  'the rest is collected');
select is((select payment_state from public.platform_list_saas_invoices(null,null,10)), 'paid', 'the invoice is paid');
select is((select collected_this_month from public.platform_billing_summary() where currency='USD'), 35.00::numeric,
  'the revenue indicator only counts money actually recorded');
select throws_ok($$ select public.platform_void_saas_invoice((select invoice_id from crc_inv),'error de importe') $$,
  '55000', null, 'an invoice with payments cannot be voided before reversing them');
reset role;
select throws_ok($$ update public.saas_invoices set amount = 1 $$, '42501', null, 'issued invoices are immutable');
select is((select count(*)::int from information_schema.table_constraints tc
  join information_schema.constraint_column_usage u on u.constraint_name = tc.constraint_name
  where tc.table_name in ('saas_invoices','saas_payments_received') and tc.constraint_type='FOREIGN KEY'
    and u.table_name in ('payments','receivable_ledger_entries','treasury_accounts','payment_allocations')), 0,
  'Habitta billing has no link to condominium payments, ledger or treasury');
set local role authenticated;

-- ------------------------------------------------------------------------------- support
select set_config('request.jwt.claim.sub','c9000000-0000-4000-8000-000000000004',true);
select throws_ok($$ select public.create_support_request('c9200000-0000-4000-8000-000000000001','technical','No puedo entrar','Detalle') $$,
  '42501', null, 'a resident does not open platform support requests');
select set_config('request.jwt.claim.sub','c9000000-0000-4000-8000-000000000003',true);
select lives_ok($$ select public.create_support_request('c9200000-0000-4000-8000-000000000001','billing','Factura de diciembre','¿Cuándo vence?') $$,
  'the condominium admin opens a support request');
reset role;
create temporary table crc_sr on commit drop as select id as request_id from public.support_requests where source='app';
grant select on crc_sr to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub','c9000000-0000-4000-8000-000000000001',true);
select lives_ok($$ select public.add_support_request_message((select request_id from crc_sr),'Nota interna',true) $$, 'Habitta adds an internal note');
select lives_ok($$ select public.add_support_request_message((select request_id from crc_sr),'Vence el día 10.',false) $$, 'Habitta answers');
select is((select status from public.platform_get_support_request((select request_id from crc_sr))), 'in_progress', 'answering moves the request to in progress');
select set_config('request.jwt.claim.sub','c9000000-0000-4000-8000-000000000003',true);
select is((select count(*)::int from public.get_support_request_thread((select request_id from crc_sr))), 1,
  'the customer sees the answer but never the internal note');

reset role;
set local role anon;
select matches(public.submit_demo_request('Ana Pérez','ana@example.com',null,'Residencias Ávila',40,'Quiero una demo'), '^SR-',
  'the website demo form creates a request with a reference');
set local role authenticated;
select set_config('request.jwt.claim.sub','c9000000-0000-4000-8000-000000000001',true);
select is((select count(*)::int from public.platform_list_support_requests(null,'sales_demo',10)), 1, 'the demo request reaches the Super Admin queue');

-- ------------------------------------------------------------------------ communications
select lives_ok($$ select public.platform_save_announcement(null,'Mantenimiento programado','El sábado 20 la app estará en mantenimiento.','maintenance','all_customers',null) $$,
  'a draft announcement');
select is((select recipient_count from public.platform_publish_announcement((select id from public.platform_list_announcements() limit 1))), 2,
  'published to the organization owner and the condominium admin');
select set_config('request.jwt.claim.sub','c9000000-0000-4000-8000-000000000004',true);
select is((select count(*)::int from public.get_my_platform_announcements()), 0, 'residents never receive platform announcements');
select set_config('request.jwt.claim.sub','c9000000-0000-4000-8000-000000000003',true);
select is((select count(*)::int from public.get_my_platform_announcements()), 1, 'the condominium admin sees it in the app');

-- ------------------------------------------------------------------------ health and users
select set_config('request.jwt.claim.sub','c9000000-0000-4000-8000-000000000001',true);
select ok((public.platform_get_health() -> 'database' ->> 'reachable')::boolean, 'health reports real database signals');
select ok(public.platform_get_health() -> 'not_observable_here' ? 'r2_storage', 'health says what it cannot observe instead of simulating it');
select is((select organizations -> 0 ->> 'role' from public.platform_list_users('owner@crc.test',10)), 'organization_owner',
  'users show their organization and role');
select throws_ok($$ select public.platform_authorize_user_action('c9000000-0000-4000-8000-000000000001','suspend','x') $$,
  '42501', null, 'a platform admin cannot suspend their own account');

-- --------------------------------------------- pre-launch reset of a synthetic tenant
-- The reset purges condominiums through the API first and then deletes organizations; here an
-- organization without condominiums stands for that last step.
reset role;
insert into public.organizations(id,name,created_by) values
('c9100000-0000-4000-8000-000000000002','CRC Demo','c9000000-0000-4000-8000-000000000002');
set local role authenticated;
select set_config('request.jwt.claim.sub','c9000000-0000-4000-8000-000000000001',true);
select public.platform_issue_saas_invoice('c9100000-0000-4000-8000-000000000002',null,'Prueba demo',current_date,current_date,'USD',10.00);
select public.platform_record_saas_payment((select id from public.saas_invoices where organization_id='c9100000-0000-4000-8000-000000000002'),10.00,'USD',current_date,'cash',null);
reset role;
insert into public.support_requests(source,category,subject,description,organization_id,requester_user_id)
values ('app','technical','Prueba','Prueba','c9100000-0000-4000-8000-000000000002','c9000000-0000-4000-8000-000000000002');
delete from public.organizations where id='c9100000-0000-4000-8000-000000000002';
select is((select count(*)::int from public.saas_invoices where organization_id='c9100000-0000-4000-8000-000000000002')
        + (select count(*)::int from public.support_requests where organization_id='c9100000-0000-4000-8000-000000000002'), 0,
  'deleting a synthetic organization removes its Habitta invoices, payments and support history');

select * from finish();
rollback;
