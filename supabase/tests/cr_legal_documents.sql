begin;
select plan(30);

/*
 * Commercial Readiness CR-B: versioned legal documents and acceptance evidence.
 * Founder decisions CR-D01, CR-D03 and CR-D04 (2026-12-09): drafts are never acceptable, the
 * system ships switched off, evidence is minimal and outlives a deleted account only for a
 * configured retention period.
 */

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, created_at, updated_at) values
  ('c7000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'cr-platform@test.local', 'x', now(), now()),
  ('c7000000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'cr-user@test.local', 'x', now(), now()),
  ('c7000000-0000-4000-8000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'cr-leaver@test.local', 'x', now(), now());
insert into public.platform_admins (user_id) values ('c7000000-0000-4000-8000-000000000001');

set local role authenticated;

-- ------------------------------------------------------------------------- access control
select set_config('request.jwt.claim.sub', 'c7000000-0000-4000-8000-000000000002', true);
select throws_ok(
  $$ select public.platform_save_legal_document_draft(null, 'terms', 'es', '0.1', 'Términos', 'Texto') $$,
  '42501', 'platform administrator required',
  'a regular user cannot create legal documents');
select throws_ok($$ select public.platform_update_legal_settings('preview', null, false) $$,
  '42501', null, 'a regular user cannot change legal settings');

select set_config('request.jwt.claim.sub', 'c7000000-0000-4000-8000-000000000001', true);
select lives_ok($$
  select public.platform_save_legal_document_draft(null, 'terms', 'es', '0.1', 'Términos y condiciones', 'Borrador de términos', 'Primer borrador', false)
$$, 'the platform admin creates a terms draft');
select lives_ok($$
  select public.platform_save_legal_document_draft(null, 'privacy', 'es', '0.1', 'Política de privacidad', 'Borrador de privacidad', null, false)
$$, 'the platform admin creates a privacy draft');

reset role;
create temporary table cr_ids on commit drop as
  select kind, version, id from public.legal_documents;
grant select on cr_ids to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub', 'c7000000-0000-4000-8000-000000000001', true);
select is((select lifecycle_state from public.legal_document_states where kind = 'terms' and version = '0.1'),
  'draft', 'a new document starts as a draft');
select is((select count(*)::int from public.get_current_legal_documents('es')), 0,
  'drafts are never returned as current documents');
select is(public.get_legal_acceptance_mode(), 'off', 'the system ships switched off');

-- --------------------------------------------------------------- drafts cannot be accepted
select set_config('request.jwt.claim.sub', 'c7000000-0000-4000-8000-000000000002', true);
select throws_ok(
  format($$ select public.accept_legal_documents(array['%s']::uuid[], 'signup') $$,
    (select id from cr_ids where kind = 'terms')),
  '55000', 'legal acceptance is not enabled',
  'with enforcement off the database records nothing');

reset role;
update public.legal_settings set acceptance_enforcement = 'enforced';
set local role authenticated;
select throws_ok(
  format($$ select public.accept_legal_documents(array['%s']::uuid[], 'signup') $$,
    (select id from cr_ids where kind = 'terms')),
  '22023', 'legal document is not acceptable',
  'even with enforcement on, a draft is refused by the database');

-- ---------------------------------------------------------------------------- publication
select set_config('request.jwt.claim.sub', 'c7000000-0000-4000-8000-000000000001', true);
select throws_ok($$
  select public.platform_publish_legal_document((select id from cr_ids where kind = 'terms'), now() - interval '1 day')
$$, '22023', null, 'a document cannot take effect in the past');
select lives_ok($$
  select public.platform_publish_legal_document((select id from cr_ids where kind = 'terms'))
$$, 'publishing a draft');
select is((select lifecycle_state from public.legal_document_states where kind = 'terms' and version = '0.1'),
  'current', 'a document published now is current');
select is(
  (select content_sha256 from public.legal_documents where kind = 'terms' and version = '0.1'),
  public.legal_document_hash('terms', 'es', '0.1', 'Términos y condiciones', 'Borrador de términos'),
  'the integrity hash covers kind, language, version, title and body');
select throws_ok($$
  select public.platform_save_legal_document_draft((select id from cr_ids where kind = 'terms'), 'terms', 'es', '0.1', 'Otro', 'Otro texto')
$$, '42501', 'only drafts can be edited', 'a published document cannot be edited through the API');

reset role;
select throws_ok($$ update public.legal_documents set body_markdown = 'cambiado' where kind = 'terms' and version = '0.1' $$,
  '42501', 'published legal documents are immutable', 'not even the table owner can rewrite a published text');
select throws_ok($$ delete from public.legal_documents where kind = 'terms' and version = '0.1' $$,
  '42501', null, 'a published document cannot be deleted');
set local role authenticated;

select set_config('request.jwt.claim.sub', 'c7000000-0000-4000-8000-000000000001', true);
select lives_ok($$
  select public.platform_publish_legal_document((select id from cr_ids where kind = 'privacy'), now() + interval '2 days')
$$, 'publishing privacy with a future effective date');
select is((select lifecycle_state from public.legal_document_states where kind = 'privacy' and version = '0.1'),
  'scheduled', 'a document with a future date is published but not yet current');

-- ------------------------------------------------------------------------------ acceptance
select set_config('request.jwt.claim.sub', 'c7000000-0000-4000-8000-000000000002', true);
select throws_ok(
  format($$ select public.accept_legal_documents(array['%s']::uuid[], 'signup') $$,
    (select id from cr_ids where kind = 'privacy')),
  '22023', null, 'a scheduled document cannot be accepted before it takes effect');
select is(
  (select count(*)::int from public.accept_legal_documents(
    array[(select id from cr_ids where kind = 'terms')], 'signup', 'Mozilla/5.0 test')),
  1, 'the user accepts the current terms');
select is((select user_agent from public.legal_acceptances where user_id = 'c7000000-0000-4000-8000-000000000002'),
  null, 'the browser is not stored unless the setting allows it');
select is((select content_sha256 = (select c.content_sha256 from public.get_current_legal_documents('es') c where c.kind = 'terms')
           from public.legal_acceptances where user_id = 'c7000000-0000-4000-8000-000000000002'),
  true, 'the evidence carries the hash of the exact text accepted');
select is(
  (select count(*)::int from public.accept_legal_documents(
    array[(select id from cr_ids where kind = 'terms')], 'reacceptance')),
  0, 'accepting the same version twice adds nothing');
select throws_ok($$ update public.legal_acceptances set context = 'reacceptance' $$,
  '42501', null, 'evidence cannot be edited');
select is((select needs_acceptance from public.get_my_legal_acceptance_status('es') where kind = 'terms'),
  false, 'nothing pending for terms after acceptance');

select set_config('request.jwt.claim.sub', 'c7000000-0000-4000-8000-000000000003', true);
select is((select count(*)::int from public.legal_acceptances), 0,
  'a user cannot read anyone else''s acceptance evidence');
select is((select needs_acceptance from public.get_my_legal_acceptance_status('es') where kind = 'terms'),
  true, 'a user who never accepted the current terms must accept them');
select lives_ok($$
  select public.accept_legal_documents(array[(select id from cr_ids where kind = 'terms')], 'signup')
$$, 'a second user accepts');

-- ------------------------------------------------------------------- retention (CR-D04)
reset role;
update public.legal_settings set evidence_retention_days = 30;
delete from auth.users where id = 'c7000000-0000-4000-8000-000000000003';
select ok(
  (select user_id is null and subject_deleted_at is not null
          and retain_until > now() + interval '29 days' and retain_until < now() + interval '31 days'
   from public.legal_acceptances where subject_hash = encode(extensions.digest('c7000000-0000-4000-8000-000000000003', 'sha256'), 'hex')),
  'deleting the account keeps pseudonymous evidence for the configured period only');
update public.legal_settings set evidence_retention_days = null;
delete from auth.users where id = 'c7000000-0000-4000-8000-000000000002';
select is(public.purge_expired_legal_acceptances(), 1,
  'with no approved period, evidence of a deleted account is purged at the next run');

select * from finish();
rollback;
