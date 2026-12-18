-- Release F: a free pilot invited from Super Admin, onboarded through the guided path and started
-- from its invitation. The pilot is a persistent commercial condition: no subscription invoice
-- (individual or recurring) and no automatic charge while it applies, for current, future and
-- partly covered periods; expiry only flags a pending decision; Super Admin extends, converts (from
-- an explicit effective date, never retroactively) or closes it. An earlier web app cannot turn a
-- pilot into a trial. Ordinary subscriptions and other tenants keep billing as before.
begin;
select plan(101);

-- ============================================================ structure
select has_column('public','customer_invitations','commercial_condition','commercial condition is persisted');
select has_column('public','customer_invitations','pilot_months','pilot length is persisted');
select has_table('public','subscription_pilots','the pilot condition is a table of its own');
select has_function('public','create_customer_invitation_v3',
  array['text','text','text','text','text','timestamp with time zone','text','integer'],'v3 issuing RPC exists');
select has_function('public','platform_start_free_pilot',array['uuid','integer','text','text'],'pilot activation RPC exists');
select has_function('public','platform_extend_free_pilot',array['uuid','date','integer','text'],'extension RPC exists');
select has_function('public','platform_convert_free_pilot',
  array['uuid','date','date','timestamp with time zone','text','text'],'conversion RPC exists');
select has_function('public','platform_close_free_pilot',array['uuid','date','date','text'],'closing RPC exists');
select ok(exists (select 1 from pg_trigger where tgname = 'rf_free_pilot_invoice_guard' and not tgisinternal),
  'every subscription invoice passes through the pilot guard');
select ok(exists (select 1 from pg_trigger where tgname = 'rf_free_pilot_charge_guard' and not tgisinternal),
  'every automatic charge attempt passes through the pilot guard');

insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at) values
('f1000000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','operator@rf.test','x',now(),now()),
('f1000000-0000-4000-8000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','pilot@rf.test','x',now(),now()),
('f1000000-0000-4000-8000-000000000003','00000000-0000-0000-0000-000000000000','authenticated','authenticated','other@rf.test','x',now(),now()),
('f1000000-0000-4000-8000-000000000004','00000000-0000-0000-0000-000000000000','authenticated','authenticated','wizard@rf.test','x',now(),now()),
('f1000000-0000-4000-8000-000000000005','00000000-0000-0000-0000-000000000000','authenticated','authenticated','rollback@rf.test','x',now(),now()),
('f1000000-0000-4000-8000-000000000006','00000000-0000-0000-0000-000000000000','authenticated','authenticated','ordinary@rf.test','x',now(),now());
insert into public.platform_admins(user_id) values ('f1000000-0000-4000-8000-000000000001');

-- ============================================================ invitation rules
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000003',true);
select throws_ok(
  $$select public.create_customer_invitation_v3('pilot@rf.test','esencial','monthly',null,null,null,'free_pilot',6)$$,
  '42501','platform administrator required','ordinary users cannot issue a pilot invitation');

select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000001',true);
select throws_ok(
  $$select public.create_customer_invitation_v3('pilot@rf.test','esencial','monthly',null,null,null,'free_pilot',null)$$,
  '22023','pilot months must be between 1 and 12','a pilot needs its length');
select throws_ok(
  $$select public.create_customer_invitation_v3('pilot@rf.test','esencial','monthly',null,null,null,'free_pilot',13)$$,
  '22023','pilot months must be between 1 and 12','a pilot lasts at most 12 months');
select throws_ok(
  $$select public.create_customer_invitation_v3('pilot@rf.test','esencial','annual',null,null,null,'free_pilot',6)$$,
  '22023','a free pilot is billed monthly after it ends','a pilot is monthly');
select throws_ok(
  $$select public.create_customer_invitation_v3('pilot@rf.test','esencial','monthly',null,null,null,'standard',6)$$,
  '22023','pilot months apply only to a free pilot','a standard invitation has no pilot months');
select throws_ok(
  $$select public.create_customer_invitation_v3('pilot@rf.test','esencial','monthly',null,null,null,'courtesy',null)$$,
  '22023','commercial condition must be standard or free_pilot','unknown conditions are rejected');
select is(
  public.create_customer_invitation_v3('std@rf.test','esencial','annual','STD',null,null)->>'commercial_condition',
  'standard','the default condition keeps today''s behaviour');

select set_config('rf.token', issued->>'token', true), set_config('rf.id', issued->>'id', true)
from (select public.create_customer_invitation_v3('pilot@rf.test','esencial','monthly','PILOTO-1',null,null,'free_pilot',6) issued) i;
select is(
  (select commercial_condition || ':' || pilot_months from public.list_customer_invitations_for_platform()
    where id=current_setting('rf.id')::uuid),
  'free_pilot:6','the queue shows the pilot and its length');

reset role;
set local role anon;
select is(
  public.get_customer_invitation_preview_v2(current_setting('rf.token'))->>'commercial_condition',
  'free_pilot','the customer landing page can say it is a free pilot');
select is(
  public.get_customer_invitation_preview_v2(current_setting('rf.token'))->>'pilot_months',
  '6','and for how long');

-- ============================================================ onboarding (guided path)
reset role;
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000002',true);
select lives_ok(
  format($q$select public.accept_customer_invitation_v2('%s')$q$,current_setting('rf.token')),
  'the invited account accepts');
select lives_ok(
  format($q$select public.create_customer_invitation_workspace_v1(
    '%s'::uuid,'f1000000-0000-4000-8000-0000000000aa'::uuid,
    'Piloto Org','independent','Piloto Condo','VE','Av Piloto','Caracas','America/Caracas','USD',
    'house_community'::public.condominium_property_topology,
    p_declared_unit_count => 12)$q$, current_setting('rf.id')),
  'the customer provisions the first condominium from the invitation');

reset role;
select set_config('rf.condo', (select onboarding_condominium_id::text from public.customer_invitations where id=current_setting('rf.id')::uuid), true);
select set_config('rf.org', (select organization_id::text from public.condominiums where id=current_setting('rf.condo')::uuid), true);
select is(
  (select count(*)::int from public.subscriptions where condominium_id=current_setting('rf.condo')::uuid),
  0,'a free pilot never starts the self-service trial');
select is(
  (select onboarding_result #>> '{guided_activation,commercial_condition}' from public.customer_invitations where id=current_setting('rf.id')::uuid),
  'free_pilot','the onboarding snapshot records the pilot');

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000001',true);
select is(
  (select next_action_code || ':' || guided_activation_pending::text from public.list_customer_invitations_for_platform()
    where id=current_setting('rf.id')::uuid),
  'start_free_pilot:true','Super Admin is told to start the pilot');

-- ============================================================ start: authorization and consistency
select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000002',true);
select throws_ok(
  format($q$select public.platform_start_free_pilot('%s'::uuid,6)$q$, current_setting('rf.condo')),
  '42501','platform administrator required','the customer cannot start its own pilot');

select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000001',true);
select throws_ok(
  format($q$select public.platform_start_free_pilot('%s'::uuid,0)$q$, current_setting('rf.condo')),
  '22023','pilot months must be between 1 and 12','the pilot length is bounded');
select throws_ok(
  format($q$select public.platform_start_free_pilot('%s'::uuid,5)$q$, current_setting('rf.condo')),
  '22023','pilot months do not match the invitation','the duration must be the authorized one');
select throws_ok(
  format($q$select public.platform_start_free_pilot('%s'::uuid,6,'comunidad')$q$, current_setting('rf.condo')),
  '22023','plan does not match the invitation','the invited plan cannot be swapped');
select is(
  (public.platform_start_free_pilot(current_setting('rf.condo')::uuid, 6, null, 'Piloto acordado'))->>'pilot_ends_on',
  (current_date + interval '6 months')::date::text,'the pilot starts today and lasts the invited months');
select is(
  (public.platform_start_free_pilot(current_setting('rf.condo')::uuid, 6))->>'already_started',
  'true','repeating the activation returns the pilot already started (idempotent)');

reset role;
select is(
  (select count(*)::int from public.subscription_pilots where condominium_id=current_setting('rf.condo')::uuid)
  + (select count(*)::int from public.subscription_adjustments a join public.subscriptions s on s.id=a.subscription_id
       where s.condominium_id=current_setting('rf.condo')::uuid)
  + (select count(*)::int from public.platform_admin_audit_events where action='subscriptions.free_pilot_started'
       and target_id=current_setting('rf.condo')),
  3,'the repeat wrote nothing: one pilot, one gift, one audit record');
select is(
  (select status || ':' || initial_months || ':' || (invitation_id = current_setting('rf.id')::uuid)::text
     from public.subscription_pilots where condominium_id=current_setting('rf.condo')::uuid),
  'active:6:true','the pilot is persisted as active and tied to its invitation');
select is(
  (select status::text || ':' || commercial_status::text || ':' || auto_bill_enabled::text
     || ':' || (billing_consent_at is null)::text
     from public.subscriptions where condominium_id=current_setting('rf.condo')::uuid),
  'active:confirmed:false:true','active and confirmed, without automatic billing or consent');
select is(
  (select plan_code || ':' || billing_period || ':' || origin from public.subscription_terms t
     join public.subscriptions s on s.id=t.subscription_id where s.condominium_id=current_setting('rf.condo')::uuid),
  'esencial:monthly:catalog','the term is the invited catalogue plan');
select is(
  (select count(*)::int from public.payments p where p.condominium_id=current_setting('rf.condo')::uuid)
  + (select count(*)::int from public.saas_invoices i where i.condominium_id=current_setting('rf.condo')::uuid),
  0,'no payment or billing document is created');

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000001',true);
select is(
  (select next_action_code || ':' || guided_activation_pending::text || ':' || subscription_status || ':' || pilot_status
     from public.list_customer_invitations_for_platform() where id=current_setting('rf.id')::uuid),
  'open_customer_360:false:active:active','the queue clears once the pilot is started');
select throws_ok(
  $$select * from public.subscription_pilots$$, '42501', null, 'clients cannot read the pilot table directly');

-- ============================================================ no billing while the pilot applies
select is(
  (select count(*)::int from public.platform_generate_subscription_invoices(current_date, true)
    where condominium_id=current_setting('rf.condo')::uuid and outcome in ('would_issue', 'issued')),
  0,'the current, partly covered month is not billed by the run');
select throws_ok(
  format($q$select public.platform_issue_saas_invoice('%s'::uuid,'%s'::uuid,'Mes en curso',
    date_trunc('month', current_date)::date,(date_trunc('month', current_date) + interval '1 month - 1 day')::date,'USD',29)$q$,
    current_setting('rf.org'), current_setting('rf.condo')),
  '23514','free pilot: this subscription is not invoiced for that period','nor individually');
select is(
  (select outcome from public.platform_generate_subscription_invoices((current_date + interval '1 month')::date, true)
    where condominium_id=current_setting('rf.condo')::uuid),
  'skipped_free_pilot','a month inside the pilot is not billed');
select is(
  (select outcome from public.platform_generate_subscription_invoices((current_date + interval '9 months')::date, true)
    where condominium_id=current_setting('rf.condo')::uuid),
  'skipped_free_pilot','a month after the free months is not billed without a conversion');
select is(
  (select count(*)::int from public.platform_generate_subscription_invoices((current_date + interval '9 months')::date, false)
    where condominium_id=current_setting('rf.condo')::uuid and outcome='issued'),
  0,'the collective run issues nothing for the pilot');
select throws_ok(
  format($q$select public.platform_issue_saas_invoice('%s'::uuid,'%s'::uuid,'Cuota manual',
    (current_date + interval '9 months')::date,(current_date + interval '10 months')::date,'USD',29)$q$,
    current_setting('rf.org'), current_setting('rf.condo')),
  '23514','free pilot: this subscription is not invoiced for that period','an individual invoice is refused');
select throws_ok(
  format($q$select public.platform_issue_saas_invoice('%s'::uuid,null,'Cuota de la organización',
    current_date,(current_date + interval '1 month')::date,'USD',29)$q$, current_setting('rf.org')),
  '23514','free pilot: an organization with a free pilot is invoiced per condominium',
  'an organization-level invoice cannot bypass the pilot');

reset role;
select throws_ok(
  format($q$insert into public.saas_invoices(invoice_number, organization_id, condominium_id, description,
      period_start, period_end, currency, amount, due_date)
    values ('RF-DIRECT-1','%s','%s','Directo', current_date + 400, current_date + 430, 'USD', 29, current_date + 440)$q$,
    current_setting('rf.org'), current_setting('rf.condo')),
  '23514','free pilot: this subscription is not invoiced for that period','even a direct write is refused by PostgreSQL');
select throws_ok(
  format($q$insert into habitta_internal.saas_billing_attempts(subscription_id, condominium_id, billing_cycle_on,
      attempt_no, expected_amount, currency, provider, provider_customer_ref, payment_method_ref)
    select s.id, s.condominium_id, current_date + 200, 1, 29, 'USD', 'stripe', 'cus_rf', 'pm_rf'
      from public.subscriptions s where s.condominium_id = '%s'$q$, current_setting('rf.condo')),
  '23514','free pilot: this subscription is not charged for that period','no automatic charge attempt is accepted');
select throws_ok(
  format($q$update public.subscriptions set auto_bill_enabled = true where condominium_id = '%s'$q$,
    current_setting('rf.condo')),
  '23514','free pilot: automatic billing stays off until the pilot is converted','automatic billing cannot be enabled');

-- ============================================================ expiry without a decision
-- The free months are over (dates moved back as the owner; the clock cannot be moved).
update public.subscription_pilots
   set starts_on = current_date - 190, ends_on = current_date - 8
 where condominium_id = current_setting('rf.condo')::uuid;
update public.subscription_adjustments a
   set effective_from = current_date - 190, effective_to = current_date - 8
  from public.subscriptions s
 where s.id = a.subscription_id and s.condominium_id = current_setting('rf.condo')::uuid;
select public.process_expired_trials();
select public.process_scheduled_cancellations();
select is(
  (select status::text || ':' || auto_bill_enabled::text from public.subscriptions
    where condominium_id=current_setting('rf.condo')::uuid),
  'active:false','expiry does not suspend, cancel or charge');
select ok(
  exists (select 1 from public.condominiums where id=current_setting('rf.condo')::uuid)
  and (select count(*) from public.condominium_memberships where condominium_id=current_setting('rf.condo')::uuid) > 0,
  'expiry deletes nothing and keeps access');

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000001',true);
select is(
  (select blocker_code || ':' || next_action_code || ':' || pilot_status
     from public.list_customer_invitations_for_platform() where id=current_setting('rf.id')::uuid),
  'pilot_decision_pending:decide_free_pilot:decision_pending','Super Admin sees «Decisión comercial pendiente»');
select is(
  (select outcome from public.platform_generate_subscription_invoices(current_date + 40, true)
    where condominium_id=current_setting('rf.condo')::uuid),
  'skipped_free_pilot','an expired, undecided pilot is still not billed');

-- ============================================================ extend
select set_config('rf.ends', (current_date - 8)::text, true);
select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000002',true);
select throws_ok(
  format($q$select public.platform_extend_free_pilot('%s'::uuid,'%s'::date,3,'Más tiempo')$q$,
    current_setting('rf.condo'), current_setting('rf.ends')),
  '42501','platform administrator required','the customer cannot extend its own pilot');
select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000001',true);
select throws_ok(
  format($q$select public.platform_extend_free_pilot('%s'::uuid,'%s'::date,3,'Más tiempo')$q$,
    current_setting('rf.condo'), (current_date + 1)::text),
  'PT409','the free pilot changed since it was read; reload and decide again','a decision on a stale view is refused');
select throws_ok(
  format($q$select public.platform_extend_free_pilot('%s'::uuid,'%s'::date,3,'')$q$,
    current_setting('rf.condo'), current_setting('rf.ends')),
  '22023','a reason of 3 to 500 characters is required','an extension states its reason');
select ok(
  not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'habitta_internal') and p.proname like '%free_pilot%'
       and p.prosrc like '%''40001''%'),
  'no pilot RPC refuses with 40001, which PostgREST would retry until the gateway times out');
select is(
  (public.platform_extend_free_pilot(current_setting('rf.condo')::uuid, current_setting('rf.ends')::date, 3,
    'La administradora necesita un trimestre más'))->>'pilot_ends_on',
  (current_date + interval '3 months')::date::text,'an expired pilot is extended from today');
select throws_ok(
  format($q$select public.platform_extend_free_pilot('%s'::uuid,'%s'::date,3,'Doble clic')$q$,
    current_setting('rf.condo'), current_setting('rf.ends')),
  'PT409','the free pilot changed since it was read; reload and decide again','a repeated extension request is not applied twice');
select is(
  (select next_action_code || ':' || pilot_status || ':' || pilot_ends_on::text
     from public.list_customer_invitations_for_platform() where id=current_setting('rf.id')::uuid),
  'open_customer_360:active:' || (current_date + interval '3 months')::date::text,'the decision is no longer pending');

-- ============================================================ convert
select set_config('rf.ends', (current_date + interval '3 months')::date::text, true);
select set_config('rf.from', (date_trunc('month', current_date + interval '4 months'))::date::text, true);
select throws_ok(
  format($q$select public.platform_convert_free_pilot('%s'::uuid,'%s'::date,current_date - 1,now(),'Correo de aceptación','Pasa a pago')$q$,
    current_setting('rf.condo'), current_setting('rf.ends')),
  '22023','the effective date cannot be in the past','a conversion is never retroactive');
select throws_ok(
  format($q$select public.platform_convert_free_pilot('%s'::uuid,'%s'::date,current_date + 30,now(),'Correo de aceptación','Pasa a pago')$q$,
    current_setting('rf.condo'), current_setting('rf.ends')),
  '22023','the effective date cannot be inside the free pilot months','the free months are never billed');
select throws_ok(
  format($q$select public.platform_convert_free_pilot('%s'::uuid,'%s'::date,'%s'::date,now() + interval '1 day','Correo','Pasa a pago')$q$,
    current_setting('rf.condo'), current_setting('rf.ends'), current_setting('rf.from')),
  '22023','the customer commercial acceptance is required and cannot be in the future','the acceptance must have happened');
select throws_ok(
  format($q$select public.platform_convert_free_pilot('%s'::uuid,'%s'::date,'%s'::date,now(),'','Pasa a pago')$q$,
    current_setting('rf.condo'), current_setting('rf.ends'), current_setting('rf.from')),
  '22023','an acceptance reference of 3 to 300 characters is required','the acceptance is referenced');
select is(
  (public.platform_convert_free_pilot(current_setting('rf.condo')::uuid, current_setting('rf.ends')::date,
    current_setting('rf.from')::date, now() - interval '1 hour', 'Correo del cliente del día', 'Cliente acepta el plan Esencial'))->>'billable_from',
  current_setting('rf.from'),'the pilot is converted with its effective date');
select throws_ok(
  format($q$select public.platform_convert_free_pilot('%s'::uuid,'%s'::date,'%s'::date,now(),'Correo','Otra vez')$q$,
    current_setting('rf.condo'), current_setting('rf.ends'), current_setting('rf.from')),
  '23514','the free pilot was already converted or closed','a pilot is decided once');
select is(
  (select outcome from public.platform_generate_subscription_invoices(current_date + 40, true)
    where condominium_id=current_setting('rf.condo')::uuid),
  'skipped_free_pilot','no retroactive billing of the free period');
select is(
  (select outcome from public.platform_generate_subscription_invoices(current_setting('rf.ends')::date, true)
    where condominium_id=current_setting('rf.condo')::uuid),
  'skipped_free_pilot','the month in which the pilot ends is not billed (partly covered)');
select is(
  (select outcome from public.platform_generate_subscription_invoices(current_setting('rf.from')::date, true)
    where condominium_id=current_setting('rf.condo')::uuid),
  'would_issue','billing starts with the first period from the effective date');
select throws_ok(
  format($q$select public.platform_issue_saas_invoice('%s'::uuid,'%s'::uuid,'Cuota anterior',
    (date '%s' - 1),(date '%s' + 29),'USD',29)$q$,
    current_setting('rf.org'), current_setting('rf.condo'), current_setting('rf.from'), current_setting('rf.from')),
  '23514','free pilot: this subscription is not invoiced for that period','an individual invoice cannot reach back before the effective date');
select is(
  (select count(*)::int from public.platform_generate_subscription_invoices(current_setting('rf.from')::date, false)
    where condominium_id=current_setting('rf.condo')::uuid and outcome='issued'),
  1,'the first paid period is issued');

reset role;
select is(
  (select status || ':' || billable_from::text || ':' || (commercial_acceptance_at is not null)::text
     || ':' || commercial_acceptance_reference from public.subscription_pilots
    where condominium_id=current_setting('rf.condo')::uuid),
  'converted:' || current_setting('rf.from') || ':true:Correo del cliente del día','the decision and the acceptance are on record');
select is(
  (select auto_bill_enabled::text from public.subscriptions where condominium_id=current_setting('rf.condo')::uuid),
  'false','conversion does not enable automatic charges');
select is(
  (select string_agg(action, ',' order by action) from public.platform_admin_audit_events
    where target_id=current_setting('rf.condo') and action like 'subscriptions.free_pilot_%'),
  'subscriptions.free_pilot_converted,subscriptions.free_pilot_extended,subscriptions.free_pilot_started',
  'start, extension and conversion are audited');

-- ============================================================ web app path, then close
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000001',true);
select set_config('rf.token2', issued->>'token', true), set_config('rf.id2', issued->>'id', true)
from (select public.create_customer_invitation_v3('wizard@rf.test','comunidad','monthly',null,null,null,'free_pilot',3) issued) i;
select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000004',true);
select public.accept_customer_invitation_v2(current_setting('rf.token2'));
select is(
  public.get_my_customer_onboarding_invitation()->>'commercial_condition',
  'free_pilot','the signed-in customer recovers the pilot, so the app skips the trial intent');
select ok(
  public.get_my_customer_onboarding_invitation() ? 'billing_period'
  and public.get_my_customer_onboarding_invitation()->>'billing_period' is null
  and public.get_my_customer_onboarding_invitation()->>'plan_code' = 'comunidad',
  'an earlier web app gets no billing period for a pilot, so it never builds a trial intent');
select public.create_admin_workspace_v2(
  organization_name => 'Wizard Org', organization_type => 'independent', condominium_name => 'Wizard Condo',
  country_code => 'VE', address_line1 => 'Av Wizard', city => 'Valencia', timezone => 'America/Caracas',
  primary_currency_code => 'USD', property_topology => 'house_community'::public.condominium_property_topology,
  declared_unit_count => 8);
select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000001',true);
select is(
  (select blocker_code || ':' || next_action_code from public.list_customer_invitations_for_platform()
    where id=current_setting('rf.id2')::uuid),
  'pending_platform_activation:start_free_pilot','a pilot onboarded by the web app is flagged for activation');
select set_config('rf.condo2', (select onboarding_condominium_id::text from public.list_customer_invitations_for_platform()
  where id=current_setting('rf.id2')::uuid), true);
select is(
  (public.platform_start_free_pilot(current_setting('rf.condo2')::uuid, 3))->>'plan_code',
  'comunidad','and starts on the invited plan');
select throws_ok(
  format($q$select public.platform_close_free_pilot('%s'::uuid,'%s'::date,current_date - 1,'No continúa')$q$,
    current_setting('rf.condo2'), (current_date + interval '3 months')::date::text),
  '22023','the closing date cannot be in the past','a closure is not retroactive');
select is(
  (public.platform_close_free_pilot(current_setting('rf.condo2')::uuid, (current_date + interval '3 months')::date,
    (current_date + interval '3 months')::date, 'La comunidad no continuará'))->>'pilot_status',
  'closed','Super Admin closes the pilot');
select throws_ok(
  format($q$select public.platform_extend_free_pilot('%s'::uuid,'%s'::date,1,'Reabrir')$q$,
    current_setting('rf.condo2'), (current_date + interval '3 months')::date::text),
  '23514','the free pilot was already converted or closed','a closed pilot is not reopened by an extension');
select is(
  (select outcome from public.platform_generate_subscription_invoices((current_date + interval '12 months')::date, true)
    where condominium_id=current_setting('rf.condo2')::uuid),
  'skipped_free_pilot','a closed pilot is never billed');
reset role;
select is(
  (select status::text || ':' || cancel_at::text from public.subscriptions where condominium_id=current_setting('rf.condo2')::uuid),
  'active:' || (current_date + interval '3 months')::date::text,
  'closing schedules the end of the subscription; access is not cut today and nothing is deleted');

-- ============================================================ organization-level invoices
-- An invoice without a condominium covers the whole organization: refused while any of its pilots
-- blocks that period (closed, or converted before its effective date), with nothing written; its
-- eligible condominiums (a mixed organization) and later periods are still invoiced.
select set_config('rf.org2', (select organization_id::text from public.condominiums
  where id = current_setting('rf.condo2')::uuid), true);
with c as (
  insert into public.condominiums(organization_id, name, created_by)
  values (current_setting('rf.org2')::uuid, 'Comercial Mixto', 'f1000000-0000-4000-8000-000000000004')
  returning id
)
select set_config('rf.condo7', c.id::text, true) from c;
insert into public.subscriptions(condominium_id, status, commercial_status)
values (current_setting('rf.condo7')::uuid, 'active', 'confirmed');
select set_config('rf.writes', (
  (select count(*) from public.saas_invoices)
  + (select count(*) from public.platform_admin_audit_events where action = 'billing.invoice_issued')
  + (select coalesce(sum(last_number), 0) from habitta_internal.saas_invoice_sequences))::text, true);

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000001',true);
select throws_ok(
  format($q$select public.platform_issue_saas_invoice('%s'::uuid,null,'Servicio de la organización',
    current_date + 400, current_date + 430,'USD',15)$q$, current_setting('rf.org2')),
  '23514','free pilot: an organization with a free pilot is invoiced per condominium',
  'a closed pilot cannot be billed through an organization-level invoice (mixed organization)');
select throws_ok(
  format($q$select public.platform_issue_saas_invoice('%s'::uuid,null,'Servicio de la organización',
    (date '%s' - 1),(date '%s' + 29),'USD',15)$q$,
    current_setting('rf.org'), current_setting('rf.from'), current_setting('rf.from')),
  '23514','free pilot: an organization with a free pilot is invoiced per condominium',
  'a converted pilot cannot be billed at organization level before its effective date');
reset role;
select is(
  ((select count(*) from public.saas_invoices)
   + (select count(*) from public.platform_admin_audit_events where action = 'billing.invoice_issued')
   + (select coalesce(sum(last_number), 0) from habitta_internal.saas_invoice_sequences))::text,
  current_setting('rf.writes'),
  'a refused organization invoice writes nothing: no invoice, no number used, no audit record');

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000001',true);
select lives_ok(
  format($q$select public.platform_issue_saas_invoice('%s'::uuid,'%s'::uuid,'Cuota del condominio comercial',
    current_date,(current_date + 30),'USD',29)$q$, current_setting('rf.org2'), current_setting('rf.condo7')),
  'the eligible condominium of a mixed organization is still invoiced');
select lives_ok(
  format($q$select public.platform_issue_saas_invoice('%s'::uuid,null,'Servicio de la organización',
    '%s'::date,(date '%s' + 29),'USD',15)$q$,
    current_setting('rf.org'), current_setting('rf.from'), current_setting('rf.from')),
  'a converted pilot''s organization is invoiced at organization level from the effective date');
reset role;
select is(
  (select count(*)::int from public.saas_invoices
    where (organization_id = current_setting('rf.org2')::uuid and condominium_id = current_setting('rf.condo7')::uuid)
       or (organization_id = current_setting('rf.org')::uuid and condominium_id is null
           and period_start = current_setting('rf.from')::date)),
  2,'both legitimate invoices were written');

-- ============================================================ rollback: an earlier web app
-- The earlier app reads a pending or accepted pilot as a plan intent and calls the trial. It stops
-- before writing anything; the invitation remains usable by the current app.
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000001',true);
select set_config('rf.token3', issued->>'token', true), set_config('rf.id3', issued->>'id', true)
from (select public.create_customer_invitation_v3('rollback@rf.test','esencial','monthly',null,null,null,'free_pilot',2) issued) i;

select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000005',true);
select throws_ok(
  $$select public.create_self_service_trial_workspace_v1(
    p_organization_name := 'Rollback Org', p_organization_type := 'independent',
    p_condominium_name := 'Rollback Condo', p_country_code := 'VE', p_address_line1 := 'Av Rollback',
    p_city := 'Caracas', p_timezone := 'America/Caracas', p_primary_currency_code := 'USD',
    p_property_topology := 'house_community', p_plan_code := 'esencial', p_billing_period := 'monthly',
    p_idempotency_key := 'f1000000-0000-4000-8000-0000000000b1', p_declared_unit_count := 6)$$,
  '23514','free pilot: selected plan requires guided onboarding, not a trial',
  'a pending pilot invitation cannot become a trial');
select public.accept_customer_invitation_v2(current_setting('rf.token3'));
select throws_ok(
  $$select public.create_self_service_trial_workspace_v1(
    p_organization_name := 'Rollback Org', p_organization_type := 'independent',
    p_condominium_name := 'Rollback Condo', p_country_code := 'VE', p_address_line1 := 'Av Rollback',
    p_city := 'Caracas', p_timezone := 'America/Caracas', p_primary_currency_code := 'USD',
    p_property_topology := 'house_community', p_plan_code := 'esencial', p_billing_period := 'monthly',
    p_idempotency_key := 'f1000000-0000-4000-8000-0000000000b2', p_declared_unit_count := 6)$$,
  '23514','free pilot: selected plan requires guided onboarding, not a trial',
  'an accepted pilot invitation cannot become a trial');
reset role;
select is(
  (select count(*)::int from public.organizations where created_by='f1000000-0000-4000-8000-000000000005')
  + (select count(*)::int from public.customer_invitations where id=current_setting('rf.id3')::uuid
      and (status <> 'accepted' or onboarding_completed_at is not null)),
  0,'the refused attempt wrote nothing and left the invitation accepted and unused');
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000005',true);
select lives_ok(
  $$select public.create_admin_workspace_v2(
    organization_name => 'Rollback Org', organization_type => 'independent', condominium_name => 'Rollback Condo',
    country_code => 'VE', address_line1 => 'Av Rollback', city => 'Caracas', timezone => 'America/Caracas',
    primary_currency_code => 'USD', property_topology => 'house_community'::public.condominium_property_topology,
    declared_unit_count => 6)$$,
  'the current app then completes the guided onboarding with the same invitation');
select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000001',true);
select is(
  (select next_action_code from public.list_customer_invitations_for_platform() where id=current_setting('rf.id3')::uuid),
  'start_free_pilot','and the pilot is ready to start');
reset role;
select throws_ok(
  format($q$insert into public.subscriptions(condominium_id, status, trial_starts_at, trial_ends_at)
    select onboarding_condominium_id, 'trialing', now(), now() + interval '30 days'
      from public.customer_invitations where id = '%s'$q$, current_setting('rf.id3')),
  '23514','free pilot: selected plan requires guided onboarding, not a trial',
  'no path can turn a pilot condominium into a trial');

-- ============================================================ ordinary subscriptions and isolation
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000006',true);
select is(
  (public.create_self_service_trial_workspace_v1(
    p_organization_name := 'Ordinaria Org', p_organization_type := 'independent',
    p_condominium_name := 'Ordinaria Condo', p_country_code := 'VE', p_address_line1 := 'Av Ordinaria',
    p_city := 'Caracas', p_timezone := 'America/Caracas', p_primary_currency_code := 'USD',
    p_property_topology := 'house_community', p_plan_code := 'esencial', p_billing_period := 'monthly',
    p_idempotency_key := 'f1000000-0000-4000-8000-0000000000c1', p_declared_unit_count := 10)) #>> '{trial,plan_code}',
  'esencial','the self-service trial still works for everyone else');
reset role;
select set_config('rf.condo6', (select c.id::text from public.condominiums c
  where c.created_by='f1000000-0000-4000-8000-000000000006'), true);
select set_config('rf.org6', (select organization_id::text from public.condominiums where id=current_setting('rf.condo6')::uuid), true);
update public.subscriptions set status='active', commercial_status='confirmed', auto_bill_enabled=false
 where condominium_id=current_setting('rf.condo6')::uuid;
select is(
  (select auto_bill_enabled::text from public.subscriptions where condominium_id=current_setting('rf.condo6')::uuid),
  'false','an ordinary subscription is untouched by the pilot guards');

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000001',true);
select is(
  (select string_agg(condominium_id::text || '=' || outcome, ',' order by condominium_id::text)
     from public.platform_generate_subscription_invoices((current_date + interval '1 month')::date, true)
    where condominium_id in (current_setting('rf.condo6')::uuid, current_setting('rf.condo2')::uuid)),
  (select string_agg(x, ',' order by x) from (values
    (current_setting('rf.condo6') || '=would_issue'), (current_setting('rf.condo2') || '=skipped_free_pilot')) v(x)),
  'in the same run the ordinary subscription is billed and the pilot is not');
select lives_ok(
  format($q$select public.platform_issue_saas_invoice('%s'::uuid,'%s'::uuid,'Cuota manual',
    current_date,(current_date + interval '1 month')::date,'USD',29)$q$,
    current_setting('rf.org6'), current_setting('rf.condo6')),
  'an ordinary customer is invoiced individually as before');
select lives_ok(
  format($q$select public.platform_issue_saas_invoice('%s'::uuid,null,'Servicio de la organización',
    current_date,(current_date + interval '1 month')::date,'USD',15)$q$, current_setting('rf.org6')),
  'and at organization level as before');

-- A coupon bills its effective amount (it used to bill the full contracted amount).
reset role;
with offer as (
  insert into public.commercial_offers(code, kind, percentage_off, created_by)
  values ('RFHALF', 'percentage', 50, 'f1000000-0000-4000-8000-000000000001') returning id
)
insert into public.subscription_adjustments(subscription_id, offer_id, source, adjustment_kind, percentage_off,
  fixed_amount, currency, reference_period_amount, effective_period_amount, effective_from, effective_to, authorized_by)
select s.id, offer.id, 'coupon', 'percentage', 50, null, 'USD', t.contracted_period_amount,
       round(t.contracted_period_amount / 2, 2),
       (current_date + interval '2 months')::date, (current_date + interval '4 months')::date,
       'f1000000-0000-4000-8000-000000000001'
from public.subscriptions s
join public.subscription_terms t on t.subscription_id=s.id
cross join offer
where s.condominium_id=current_setting('rf.condo6')::uuid;
select set_config('rf.half', (select round(contracted_period_amount / 2, 2)::text from public.subscription_terms t
  join public.subscriptions s on s.id=t.subscription_id where s.condominium_id=current_setting('rf.condo6')::uuid), true);
set local role authenticated;
select is(
  (select amount from public.platform_generate_subscription_invoices((current_date + interval '3 months')::date, true)
    where condominium_id=current_setting('rf.condo6')::uuid),
  current_setting('rf.half')::numeric,
  'a coupon month is billed at its effective amount');

select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000003',true);
select throws_ok(
  format($q$select public.platform_close_free_pilot('%s'::uuid,'%s'::date,current_date,'Intento ajeno')$q$,
    current_setting('rf.condo'), current_setting('rf.ends')),
  '42501','platform administrator required','no tenant can decide on another customer''s pilot');

select * from finish();
rollback;
