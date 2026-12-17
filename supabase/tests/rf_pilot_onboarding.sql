-- Release F, F1: a free pilot invited from Super Admin, onboarded through the guided path and
-- activated in one audited step that never bills; recurring billing honours gifts and coupons.
begin;
select plan(37);

select has_column('public','customer_invitations','commercial_condition','commercial condition is persisted');
select has_column('public','customer_invitations','pilot_months','pilot length is persisted');
select has_function('public','create_customer_invitation_v3',
  array['text','text','text','text','text','timestamp with time zone','text','integer'],'v3 issuing RPC exists');
select has_function('public','platform_start_free_pilot',array['uuid','integer','text','text'],'pilot activation RPC exists');

insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at) values
('f1000000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','operator@rf.test','x',now(),now()),
('f1000000-0000-4000-8000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','pilot@rf.test','x',now(),now()),
('f1000000-0000-4000-8000-000000000003','00000000-0000-0000-0000-000000000000','authenticated','authenticated','other@rf.test','x',now(),now());
insert into public.platform_admins(user_id) values ('f1000000-0000-4000-8000-000000000001');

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

select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000002',true);
select throws_ok(
  format($q$select public.platform_start_free_pilot('%s'::uuid,6)$q$, current_setting('rf.condo')),
  '42501','platform administrator required','the customer cannot start its own pilot');

select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000001',true);
select throws_ok(
  format($q$select public.platform_start_free_pilot('%s'::uuid,0)$q$, current_setting('rf.condo')),
  '22023','pilot months must be between 1 and 12','the pilot length is bounded');
select throws_ok(
  format($q$select public.platform_start_free_pilot('%s'::uuid,6,'comunidad')$q$, current_setting('rf.condo')),
  '23514','subscription plan does not match customer invitation','the invited plan cannot be swapped');
select is(
  (public.platform_start_free_pilot(current_setting('rf.condo')::uuid, 6, null, 'Piloto acordado'))->>'pilot_ends_on',
  (current_date + interval '6 months')::date::text,'the pilot starts today and lasts the invited months');

reset role;
select is(
  (select status::text || ':' || commercial_status::text || ':' || auto_bill_enabled::text
     || ':' || (billing_consent_at is null)::text
     from public.subscriptions where condominium_id=current_setting('rf.condo')::uuid),
  'active:confirmed:false:true','active and confirmed, without automatic billing or consent');
select is(
  (select plan_code || ':' || billing_period || ':' || origin from public.subscription_terms t
     join public.subscriptions s on s.id=t.subscription_id where s.condominium_id=current_setting('rf.condo')::uuid),
  'esencial:monthly:catalog','the term after the pilot is the invited catalogue plan');
select is(
  (select source || ':' || adjustment_kind || ':' || effective_period_amount::text from public.subscription_adjustments a
     join public.subscriptions s on s.id=a.subscription_id where s.condominium_id=current_setting('rf.condo')::uuid),
  'gift:free:0.00','the pilot is a gifted free adjustment');
select is(
  (select count(*)::int from public.platform_admin_audit_events where action='subscriptions.free_pilot_started'
     and target_id=current_setting('rf.condo')),
  1,'the activation is audited');
select is(
  (select count(*)::int from public.payments p where p.condominium_id=current_setting('rf.condo')::uuid)
  + (select count(*)::int from public.saas_invoices i where i.condominium_id=current_setting('rf.condo')::uuid),
  0,'no payment or billing document is created');

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000001',true);
select is(
  (select next_action_code || ':' || guided_activation_pending::text || ':' || subscription_status
     from public.list_customer_invitations_for_platform() where id=current_setting('rf.id')::uuid),
  'open_customer_360:false:active','the queue clears once the subscription is confirmed');
select throws_ok(
  format($q$select public.platform_start_free_pilot('%s'::uuid,3)$q$, current_setting('rf.condo')),
  '23P01',null,'a second overlapping pilot is rejected (HAB-424 no stacking)');

select is(
  (select outcome from public.platform_generate_subscription_invoices((current_date + interval '1 month')::date, true)
    where condominium_id=current_setting('rf.condo')::uuid),
  'skipped_gifted','no billing document during the pilot');
select is(
  (select outcome from public.platform_generate_subscription_invoices((current_date + interval '7 months')::date, true)
    where condominium_id=current_setting('rf.condo')::uuid),
  'would_issue','billing documents resume after the pilot, never automatically charged');
select is(
  (select count(*)::int from public.platform_generate_subscription_invoices((current_date + interval '1 month')::date, false)
    where condominium_id=current_setting('rf.condo')::uuid and outcome='issued'),
  0,'issuing a period inside the pilot skips it');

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
       (current_date + interval '7 months')::date, (current_date + interval '9 months')::date,
       'f1000000-0000-4000-8000-000000000001'
from public.subscriptions s
join public.subscription_terms t on t.subscription_id=s.id
cross join offer
where s.condominium_id=current_setting('rf.condo')::uuid;
select set_config('rf.half', (select round(contracted_period_amount / 2, 2)::text from public.subscription_terms t
  join public.subscriptions s on s.id=t.subscription_id where s.condominium_id=current_setting('rf.condo')::uuid), true);
set local role authenticated;
select is(
  (select amount from public.platform_generate_subscription_invoices((current_date + interval '8 months')::date, true)
    where condominium_id=current_setting('rf.condo')::uuid),
  current_setting('rf.half')::numeric,
  'a coupon month is billed at its effective amount');

-- The web app path: a second pilot accepted, the wizard calls create_admin_workspace_v2 and the
-- HAB-484 trigger links the invitation (no guided_activation in that snapshot).
reset role;
insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at) values
('f1000000-0000-4000-8000-000000000004','00000000-0000-0000-0000-000000000000','authenticated','authenticated','wizard@rf.test','x',now(),now());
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
select is(
  (select (platform_start_free_pilot(onboarding_condominium_id, 3))->>'plan_code'
     from public.list_customer_invitations_for_platform() where id=current_setting('rf.id2')::uuid),
  'comunidad','and starts on the invited plan');

select * from finish();
rollback;
