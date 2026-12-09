begin;
select plan(72);

/*
 * Epic #515 Release C3 — roles, permissions and delegations (P15, P16, P19, P20, P21, P22, P23)
 * under the founder decisions of 2026-12-08:
 *   D1 closing a link revokes it at once, other current links keep their permissions;
 *   D2 the vote belongs to the unit; D3 participation at most 100%, incomplete only warns;
 *   D4 closed catalog of capabilities per person, period and scope, no escalation;
 *   D5 one board per condominium, building representatives without financial access;
 *   D6 single home without board or towers, principal responsible among co-owners.
 */

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, created_at, updated_at) values
  ('c3000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'c3-admin@test.local', 'x', now(), now()),
  ('c3000000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'c3-assistant@test.local', 'x', now(), now()),
  ('c3000000-0000-4000-8000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'c3-owner@test.local', 'x', now(), now()),
  ('c3000000-0000-4000-8000-000000000004', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'c3-tenant@test.local', 'x', now(), now()),
  ('c3000000-0000-4000-8000-000000000005', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'c3-family@test.local', 'x', now(), now()),
  ('c3000000-0000-4000-8000-000000000006', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'c3-board@test.local', 'x', now(), now()),
  ('c3000000-0000-4000-8000-000000000007', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'c3-rep@test.local', 'x', now(), now()),
  ('c3000000-0000-4000-8000-000000000008', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'c3-buyer@test.local', 'x', now(), now()),
  ('c3000000-0000-4000-8000-000000000009', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'c3-owner2@test.local', 'x', now(), now());

insert into public.organizations (id, name, created_by) values
  ('c3100000-0000-4000-8000-000000000001', 'C3 Org', 'c3000000-0000-4000-8000-000000000001');
insert into public.organization_memberships (organization_id, user_id, role) values
  ('c3100000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000001', 'organization_owner');
insert into public.condominiums (id, organization_id, name, created_by, property_topology, declared_building_count, timezone) values
  ('c3110000-0000-4000-8000-000000000001', 'c3100000-0000-4000-8000-000000000001', 'C3 Torres', 'c3000000-0000-4000-8000-000000000001', 'multi_building_complex', 2, 'America/Caracas'),
  ('c3110000-0000-4000-8000-000000000002', 'c3100000-0000-4000-8000-000000000001', 'C3 Conjunto general', 'c3000000-0000-4000-8000-000000000001', 'multi_building_complex', 3, 'America/Caracas');
insert into public.condominium_memberships (condominium_id, user_id, role) values
  ('c3110000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000001', 'condominium_admin'),
  ('c3110000-0000-4000-8000-000000000002', 'c3000000-0000-4000-8000-000000000001', 'condominium_admin'),
  ('c3110000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000002', 'assistant'),
  ('c3110000-0000-4000-8000-000000000002', 'c3000000-0000-4000-8000-000000000002', 'assistant'),
  ('c3110000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000003', 'owner'),
  ('c3110000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000004', 'tenant'),
  ('c3110000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000005', 'family_member'),
  ('c3110000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000008', 'owner'),
  ('c3110000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000009', 'owner');
insert into public.buildings (id, condominium_id, name, created_by) values
  ('c3120000-0000-4000-8000-000000000001', 'c3110000-0000-4000-8000-000000000001', 'Torre 1', 'c3000000-0000-4000-8000-000000000001');
insert into public.units (id, condominium_id, building_id, code, type, status, created_by) values
  ('c3130000-0000-4000-8000-000000000001', 'c3110000-0000-4000-8000-000000000001', 'c3120000-0000-4000-8000-000000000001', 'T1-01', 'apartment', 'active', 'c3000000-0000-4000-8000-000000000001'),
  ('c3130000-0000-4000-8000-000000000002', 'c3110000-0000-4000-8000-000000000001', 'c3120000-0000-4000-8000-000000000001', 'T1-02', 'apartment', 'active', 'c3000000-0000-4000-8000-000000000001');
insert into public.people (id, condominium_id, auth_user_id, first_name, last_name, email, status, created_by) values
  ('c3140000-0000-4000-8000-000000000001', 'c3110000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000001', 'Ana', 'Admin', 'c3-admin@test.local', 'active', 'c3000000-0000-4000-8000-000000000001'),
  ('c3140000-0000-4000-8000-000000000003', 'c3110000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000003', 'Oscar', 'Owner', 'c3-owner@test.local', 'active', 'c3000000-0000-4000-8000-000000000001'),
  ('c3140000-0000-4000-8000-000000000004', 'c3110000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000004', 'Tina', 'Tenant', 'c3-tenant@test.local', 'active', 'c3000000-0000-4000-8000-000000000001'),
  ('c3140000-0000-4000-8000-000000000005', 'c3110000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000005', 'Fede', 'Family', 'c3-family@test.local', 'active', 'c3000000-0000-4000-8000-000000000001'),
  ('c3140000-0000-4000-8000-000000000006', 'c3110000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000006', 'Bea', 'Board', 'c3-board@test.local', 'active', 'c3000000-0000-4000-8000-000000000001'),
  ('c3140000-0000-4000-8000-000000000007', 'c3110000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000007', 'Rui', 'Rep', 'c3-rep@test.local', 'active', 'c3000000-0000-4000-8000-000000000001'),
  ('c3140000-0000-4000-8000-000000000008', 'c3110000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000008', 'Bruno', 'Buyer', 'c3-buyer@test.local', 'active', 'c3000000-0000-4000-8000-000000000001'),
  ('c3140000-0000-4000-8000-000000000009', 'c3110000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000009', 'Olga', 'Owner', 'c3-owner2@test.local', 'active', 'c3000000-0000-4000-8000-000000000001');
insert into public.unit_owners (id, unit_id, person_id, ownership_percentage, is_primary_contact, starts_at, created_by) values
  ('c3150000-0000-4000-8000-000000000001', 'c3130000-0000-4000-8000-000000000001', 'c3140000-0000-4000-8000-000000000003', 60, true, current_date - 30, 'c3000000-0000-4000-8000-000000000001'),
  ('c3150000-0000-4000-8000-000000000002', 'c3130000-0000-4000-8000-000000000002', 'c3140000-0000-4000-8000-000000000003', 100, true, current_date - 30, 'c3000000-0000-4000-8000-000000000001'),
  ('c3150000-0000-4000-8000-000000000003', 'c3130000-0000-4000-8000-000000000001', 'c3140000-0000-4000-8000-000000000009', null, false, current_date - 30, 'c3000000-0000-4000-8000-000000000001');
insert into public.unit_occupancies (id, unit_id, person_id, occupancy_type, is_primary_contact, starts_at, created_by) values
  ('c3160000-0000-4000-8000-000000000004', 'c3130000-0000-4000-8000-000000000001', 'c3140000-0000-4000-8000-000000000004', 'tenant', true, current_date - 30, 'c3000000-0000-4000-8000-000000000001'),
  ('c3160000-0000-4000-8000-000000000005', 'c3130000-0000-4000-8000-000000000001', 'c3140000-0000-4000-8000-000000000005', 'family_member', false, current_date - 30, 'c3000000-0000-4000-8000-000000000001');

-- ---------------------------------------------------------------------------------- D1 / P23
set local role authenticated;
select set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000004', true);
select is(public.can_read_unit('c3130000-0000-4000-8000-000000000001'), true, 'D1: the tenant reads the unit while the tenancy is current');

select set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000001', true);
update public.unit_occupancies set ends_at = current_date where id = 'c3160000-0000-4000-8000-000000000004';
reset role;

select ok(
  (select revoked_at is not null and revoked_by = 'c3000000-0000-4000-8000-000000000001'
   from public.unit_occupancies where id = 'c3160000-0000-4000-8000-000000000004'),
  'D1: closing a tenancy today records when and by whom'
);

set local role authenticated;
select set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000004', true);
select is(public.can_read_unit('c3130000-0000-4000-8000-000000000001'), false, 'D1: the closed tenancy stops giving access at once, not at day end');
select is(public.can_read_financial_unit('c3130000-0000-4000-8000-000000000001'), false, 'D1: no financial access through the closed tenancy');
reset role;

select is(
  (select count(*) from public.condominium_memberships
   where condominium_id = 'c3110000-0000-4000-8000-000000000001'
     and user_id = 'c3000000-0000-4000-8000-000000000004' and role = 'tenant'),
  0::bigint,
  'D1: the last tenancy closing today removes the tenant role at once'
);

update public.unit_occupancies set revoked_at = null, revoked_by = null where id = 'c3160000-0000-4000-8000-000000000004';
select ok(
  (select revoked_at is not null from public.unit_occupancies where id = 'c3160000-0000-4000-8000-000000000004'),
  'D1: the revocation instant cannot be cleared'
);

set local role authenticated;
select set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000001', true);
update public.unit_owners set ends_at = current_date where id = 'c3150000-0000-4000-8000-000000000002';
select set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000003', true);
select is(public.can_read_financial_unit('c3130000-0000-4000-8000-000000000002'), false, 'D1: the owner loses the unit whose ownership closed today');
select is(public.can_read_financial_unit('c3130000-0000-4000-8000-000000000001'), true, 'D1: the same owner keeps the unit whose ownership is still current');
reset role;

insert into public.unit_occupancies (id, unit_id, person_id, occupancy_type, is_primary_contact, starts_at, created_by) values
  ('c3160000-0000-4000-8000-000000000007', 'c3130000-0000-4000-8000-000000000002', 'c3140000-0000-4000-8000-000000000007', 'authorized_occupant', false, current_date - 5, 'c3000000-0000-4000-8000-000000000001');
update public.unit_occupancies set ends_at = current_date + 5 where id = 'c3160000-0000-4000-8000-000000000005';
select ok(
  (select revoked_at is null from public.unit_occupancies where id = 'c3160000-0000-4000-8000-000000000005'),
  'D1: a future end date is a scheduled end, not a revocation'
);
set local role authenticated;
select set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000005', true);
select is(public.has_active_resident_relation('c3110000-0000-4000-8000-000000000001', 'family_member'), true, 'D1: a scheduled end keeps access until that date');
reset role;

-- ---------------------------------------------------------------------------------- D5 / P21
set local role authenticated;
select set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000002', true);
select throws_ok(
  $$insert into public.condominium_person_relationships (condominium_id, person_id, relationship_type, created_by)
    values ('c3110000-0000-4000-8000-000000000001', 'c3140000-0000-4000-8000-000000000006', 'board_member', 'c3000000-0000-4000-8000-000000000002')$$,
  '42501', 'board_appointment_requires_administrator',
  'D5: an assistant cannot appoint board members'
);

select set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000001', true);
insert into public.condominium_person_relationships (id, condominium_id, person_id, relationship_type, title, term_ends_on, created_by)
values ('c3170000-0000-4000-8000-000000000006', 'c3110000-0000-4000-8000-000000000001', 'c3140000-0000-4000-8000-000000000006', 'board_member', 'Presidencia', current_date + 700, 'c3000000-0000-4000-8000-000000000001');
reset role;
select is(
  (select count(*) from public.condominium_memberships
   where condominium_id = 'c3110000-0000-4000-8000-000000000001'
     and user_id = 'c3000000-0000-4000-8000-000000000006' and role = 'board_member'),
  1::bigint,
  'D5: appointing a board seat gives the board role'
);
set local role authenticated;
select set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000006', true);
select is(public.can_read_board_aggregates('c3110000-0000-4000-8000-000000000001'), true, 'D5: the board member reads board aggregates');

select set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000001', true);
select throws_ok(
  $$insert into public.condominium_person_relationships (condominium_id, person_id, relationship_type, starts_at, created_by)
    values ('c3110000-0000-4000-8000-000000000001', 'c3140000-0000-4000-8000-000000000007', 'board_member', current_date + 3, 'c3000000-0000-4000-8000-000000000001')$$,
  '23514', 'board_term_cannot_start_in_future',
  'D5: a board seat is recorded when it starts'
);
select throws_ok(
  $$update public.condominium_person_relationships set ends_at = current_date + 30 where id = 'c3170000-0000-4000-8000-000000000006'$$,
  '23514', 'board_term_end_cannot_be_future',
  'D5: a board seat is closed when it ends, so the role never outlives it'
);
update public.condominium_person_relationships set ends_at = current_date where id = 'c3170000-0000-4000-8000-000000000006';
reset role;
select is(
  (select count(*) from public.condominium_memberships
   where condominium_id = 'c3110000-0000-4000-8000-000000000001'
     and user_id = 'c3000000-0000-4000-8000-000000000006' and role = 'board_member'),
  0::bigint,
  'D1/D5: closing the last board seat today removes the board role at once'
);
set local role authenticated;
select set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000006', true);
select is(public.can_read_board_aggregates('c3110000-0000-4000-8000-000000000001'), false, 'D1/D5: the former board member loses board aggregates immediately');

select set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000001', true);
select lives_ok(
  $$insert into public.condominium_person_relationships (condominium_id, person_id, relationship_type, title, building_id, created_by)
    values ('c3110000-0000-4000-8000-000000000001', 'c3140000-0000-4000-8000-000000000007', 'representative', 'Representante Torre 1', 'c3120000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000001')$$,
  'D5: a representative can speak for a building'
);
select throws_ok(
  $$insert into public.condominium_person_relationships (condominium_id, person_id, relationship_type, building_id, created_by)
    values ('c3110000-0000-4000-8000-000000000001', 'c3140000-0000-4000-8000-000000000007', 'emergency_contact', 'c3120000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000001')$$,
  '23514', null,
  'D5: only representatives are scoped to a building'
);
select throws_ok(
  $$insert into public.condominium_person_relationships (condominium_id, person_id, relationship_type, created_by)
    values ('c3110000-0000-4000-8000-000000000001', 'c3140000-0000-4000-8000-000000000007', 'household_responsible', 'c3000000-0000-4000-8000-000000000001')$$,
  '23514', 'household_responsible_requires_single_home',
  'D6: household responsibles exist only in a single home'
);
select set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000007', true);
select is(public.can_read_board_aggregates('c3110000-0000-4000-8000-000000000001'), false, 'D5: a building representative has no implicit board finance access');
select is(public.can_read_financial_unit('c3130000-0000-4000-8000-000000000001'), false, 'D5: a building representative has no implicit unit finance access');
reset role;

-- ------------------------------------------------------------------------- D6 / P15 / P16
set local role authenticated;
select set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000001', true);
create temporary table c3_home as
select public.create_condominium_with_profile_v2(
  target_organization_id => 'c3100000-0000-4000-8000-000000000001',
  condominium_name => 'Casa Rivas',
  country_code => 'VE',
  address_line1 => 'Calle 1',
  city => 'Caracas',
  timezone => 'America/Caracas',
  primary_currency_code => 'USD',
  property_topology => 'single_home'
) as payload;
reset role;

select results_eq(
  $$select u.code, u.type::text, u.building_id is null from public.units u
    where u.condominium_id = (select (payload #>> '{condominium,id}')::uuid from c3_home)$$,
  $$values ('CASA'::text, 'house'::text, true)$$,
  'D6: a single home is created with its one house and no tower'
);
select throws_ok(
  format($$insert into public.units (condominium_id, code, type, status, created_by) values (%L, 'CASA-2', 'house', 'active', 'c3000000-0000-4000-8000-000000000001')$$,
    (select payload #>> '{condominium,id}' from c3_home)),
  'P0001', 'single home cannot contain more than one unit',
  'D6: a single home never gets a second unit'
);
select throws_ok(
  format($$insert into public.buildings (condominium_id, name, created_by) values (%L, 'Torre', 'c3000000-0000-4000-8000-000000000001')$$,
    (select payload #>> '{condominium,id}' from c3_home)),
  'P0001', 'single home cannot contain buildings',
  'D6: a single home has no towers'
);

insert into public.people (id, condominium_id, auth_user_id, first_name, last_name, email, status, created_by) values
  ('c3140000-0000-4000-8000-000000000021', (select (payload #>> '{condominium,id}')::uuid from c3_home), null, 'Rosa', 'Rivas', 'rosa@test.local', 'active', 'c3000000-0000-4000-8000-000000000001'),
  ('c3140000-0000-4000-8000-000000000022', (select (payload #>> '{condominium,id}')::uuid from c3_home), null, 'Raul', 'Rivas', 'raul@test.local', 'active', 'c3000000-0000-4000-8000-000000000001');
insert into public.unit_owners (id, unit_id, person_id, ownership_percentage, is_primary_contact, starts_at, created_by)
select 'c3150000-0000-4000-8000-000000000021', u.id, 'c3140000-0000-4000-8000-000000000021', 50, true, current_date - 10, 'c3000000-0000-4000-8000-000000000001'
from public.units u where u.condominium_id = (select (payload #>> '{condominium,id}')::uuid from c3_home);
insert into public.unit_owners (id, unit_id, person_id, ownership_percentage, is_primary_contact, starts_at, created_by)
select 'c3150000-0000-4000-8000-000000000022', u.id, 'c3140000-0000-4000-8000-000000000022', 50, false, current_date - 10, 'c3000000-0000-4000-8000-000000000001'
from public.units u where u.condominium_id = (select (payload #>> '{condominium,id}')::uuid from c3_home);

set local role authenticated;
select set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000001', true);
select throws_ok(
  format($$insert into public.condominium_person_relationships (condominium_id, person_id, relationship_type, created_by) values (%L, 'c3140000-0000-4000-8000-000000000022', 'board_member', 'c3000000-0000-4000-8000-000000000001')$$,
    (select payload #>> '{condominium,id}' from c3_home)),
  '23514', 'board_not_available_for_single_home',
  'D6: a single home has no board'
);
select lives_ok(
  format($$insert into public.condominium_person_relationships (condominium_id, person_id, relationship_type, created_by) values (%L, 'c3140000-0000-4000-8000-000000000022', 'household_responsible', 'c3000000-0000-4000-8000-000000000001')$$,
    (select payload #>> '{condominium,id}' from c3_home)),
  'D6: the owner names household responsibles'
);
select is(
  (public.designate_unit_primary_owner(
    (select (payload #>> '{condominium,id}')::uuid from c3_home),
    (select u.id from public.units u where u.condominium_id = (select (payload #>> '{condominium,id}')::uuid from c3_home)),
    'c3150000-0000-4000-8000-000000000022'
  )).is_primary_contact,
  true,
  'D6: a co-owner is designated principal responsible'
);
reset role;
select results_eq(
  $$select id::text, is_primary_contact from public.unit_owners
    where id in ('c3150000-0000-4000-8000-000000000021', 'c3150000-0000-4000-8000-000000000022') order by id$$,
  $$values ('c3150000-0000-4000-8000-000000000021'::text, false), ('c3150000-0000-4000-8000-000000000022'::text, true)$$,
  'D6: there is exactly one principal responsible after the designation'
);
select is(
  (select count(*) from public.person_relationship_corrections
   where relationship_id in ('c3150000-0000-4000-8000-000000000021', 'c3150000-0000-4000-8000-000000000022')),
  2::bigint,
  'D6: both sides of the designation are audited'
);
select throws_ok(
  $$update public.unit_owners set is_primary_contact = false where id = 'c3150000-0000-4000-8000-000000000022'$$,
  'P0001', 'ownership history cannot be rewritten',
  'D6: the principal responsible changes only through the audited designation'
);

set local role authenticated;
select set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000002', true);
select throws_ok(
  $$select public.provision_building_billing_accounts('c3110000-0000-4000-8000-000000000002', array['Edificio 1'])$$,
  '42501', 'condominium structure administrator required',
  'P15: an assistant cannot set up building billing'
);
select set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000001', true);
select is(
  (public.provision_building_billing_accounts('c3110000-0000-4000-8000-000000000002', array['Edificio 1', 'Edificio 2', 'Edificio 3']) ->> 'created_accounts')::integer,
  3,
  'P15: whole-building billing creates one billable account per building'
);
select is(
  (public.provision_building_billing_accounts('c3110000-0000-4000-8000-000000000002', array['Edificio 1', 'Edificio 2', 'Edificio 3']) ->> 'created_accounts')::integer,
  0,
  'P15: provisioning again creates nothing twice'
);
reset role;
select results_eq(
  $$select c.charge_scope::text, count(u.id) filter (where u.type = 'building'), count(u.id) filter (where u.type <> 'building')
    from public.condominiums c left join public.units u on u.condominium_id = c.id
    where c.id = 'c3110000-0000-4000-8000-000000000002' group by c.charge_scope$$,
  $$values ('building'::text, 3::bigint, 0::bigint)$$,
  'P15/P16: whole-building billing, no fake apartments'
);
set local role authenticated;
select set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000001', true);
select throws_ok(
  $$select public.provision_building_billing_accounts('c3110000-0000-4000-8000-000000000001', array['Torre 2'])$$,
  '23514', 'charge scope cannot change after units exist',
  'P15: an existing per-apartment condominium is never converted'
);
reset role;

-- ------------------------------------------------------------------------------- P19 / D3
select throws_ok(
  $$insert into public.unit_occupancies (unit_id, person_id, occupancy_type, starts_at, created_by)
    values ('c3130000-0000-4000-8000-000000000001', 'c3140000-0000-4000-8000-000000000005', 'owner_occupant', current_date, 'c3000000-0000-4000-8000-000000000001')$$,
  '23514', 'owner_occupant_requires_ownership',
  'P19: an occupant without ownership cannot be recorded as owner-occupant'
);
select lives_ok(
  $$insert into public.unit_occupancies (unit_id, person_id, occupancy_type, starts_at, created_by)
    values ('c3130000-0000-4000-8000-000000000001', 'c3140000-0000-4000-8000-000000000003', 'owner_occupant', current_date, 'c3000000-0000-4000-8000-000000000001')$$,
  'P19: a current owner may live in the unit'
);
set local role authenticated;
select set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000001', true);
select results_eq(
  $$select owners, known_percentage, unknown_owners from public.get_unit_participation_status('c3110000-0000-4000-8000-000000000001')
    where unit_id = 'c3130000-0000-4000-8000-000000000001'$$,
  $$values (2::bigint, 60::numeric, 1::bigint)$$,
  'D3: incomplete participation is reported (60% known, one owner without percentage)'
);
reset role;
select throws_ok(
  $$insert into public.unit_owners (unit_id, person_id, ownership_percentage, starts_at, created_by)
    values ('c3130000-0000-4000-8000-000000000001', 'c3140000-0000-4000-8000-000000000008', 50, current_date, 'c3000000-0000-4000-8000-000000000001')$$,
  'P0001', null,
  'D3: participation above 100% is still refused'
);

-- ---------------------------------------------------------------------------------- D4 / P22
set local role authenticated;
select set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000005', true);
select is(public.can_read_financial_unit('c3130000-0000-4000-8000-000000000001'), false, 'D4: a family member has no unit finance access by default');

select set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000002', true);
select throws_ok(
  $$select public.grant_person_capability('c3110000-0000-4000-8000-000000000001', 'c3140000-0000-4000-8000-000000000005', 'unit.finance_read', 'c3130000-0000-4000-8000-000000000001')$$,
  '42501', 'capability_grant_requires_administrator',
  'D4: an assistant cannot grant capabilities'
);
select set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000001', true);
select throws_ok(
  $$select public.grant_person_capability('c3110000-0000-4000-8000-000000000001', 'c3140000-0000-4000-8000-000000000001', 'board.reports_read')$$,
  '42501', 'capability_self_grant_forbidden',
  'D4: nobody grants a capability to themselves'
);
select throws_ok(
  $$select public.grant_person_capability('c3110000-0000-4000-8000-000000000001', 'c3140000-0000-4000-8000-000000000005', 'payments.approve', 'c3130000-0000-4000-8000-000000000001')$$,
  '22023', 'unknown_capability',
  'D4: only catalog capabilities exist'
);
select throws_ok(
  $$select public.grant_person_capability('c3110000-0000-4000-8000-000000000001', 'c3140000-0000-4000-8000-000000000006', 'unit.finance_read', 'c3130000-0000-4000-8000-000000000001')$$,
  '23514', 'capability_requires_current_link',
  'D4: a unit capability needs a current link to that unit'
);
select throws_ok(
  $$select public.grant_person_capability('c3110000-0000-4000-8000-000000000001', 'c3140000-0000-4000-8000-000000000007', 'board.reports_read', 'c3130000-0000-4000-8000-000000000001')$$,
  '23514', 'capability_scope_mismatch',
  'D4: a condominium capability is not scoped to a unit'
);
create temporary table c3_grant as
select public.grant_person_capability(
  'c3110000-0000-4000-8000-000000000001', 'c3140000-0000-4000-8000-000000000005',
  'unit.finance_read', 'c3130000-0000-4000-8000-000000000001', null, null, 'Consulta del hogar'
) as g;
select throws_ok(
  $$select public.grant_person_capability('c3110000-0000-4000-8000-000000000001', 'c3140000-0000-4000-8000-000000000005', 'unit.finance_read', 'c3130000-0000-4000-8000-000000000001')$$,
  '23505', 'capability_already_granted',
  'D4: one effective grant per person, capability and scope'
);
select lives_ok(
  $$select public.grant_person_capability('c3110000-0000-4000-8000-000000000001', 'c3140000-0000-4000-8000-000000000005', 'unit.payments_submit', 'c3130000-0000-4000-8000-000000000001')$$,
  'D4: an administrator delegates payment submission for the unit'
);

select set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000005', true);
select is(public.can_read_financial_unit('c3130000-0000-4000-8000-000000000001'), true, 'D4: the granted unit finance capability is honoured');
select is(
  (select count(*) from public.get_resident_financial_units('c3110000-0000-4000-8000-000000000001') where unit_id = 'c3130000-0000-4000-8000-000000000001'),
  1::bigint,
  'D4: the unit appears in the resident finance workspace of the holder'
);
select is(public.can_submit_payment('c3130000-0000-4000-8000-000000000001'), true, 'D4: payment submission is honoured');
select is(public.can_read_financial_unit('c3130000-0000-4000-8000-000000000002'), false, 'D4: the capability is limited to its unit');
select is(public.can_review_payments('c3110000-0000-4000-8000-000000000001'), false, 'D4: delegation never includes approving payments');
select throws_ok(
  $$insert into public.person_capability_grants (condominium_id, person_id, capability_code, granted_by)
    values ('c3110000-0000-4000-8000-000000000001', 'c3140000-0000-4000-8000-000000000005', 'board.reports_read', 'c3000000-0000-4000-8000-000000000005')$$,
  '42501', null,
  'D4: grants are written only by the validated server function'
);

select set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000001', true);
select is(
  (public.revoke_person_capability('c3110000-0000-4000-8000-000000000001', (select (g).id from c3_grant), 'Fin de la delegación')).revoked_by,
  'c3000000-0000-4000-8000-000000000001'::uuid,
  'D4: revocation records who revoked'
);
select set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000005', true);
select is(public.can_read_financial_unit('c3130000-0000-4000-8000-000000000001'), false, 'D4/D1: revoking ends the capability at once');
select set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000001', true);
select lives_ok(
  $$select public.grant_person_capability('c3110000-0000-4000-8000-000000000001', 'c3140000-0000-4000-8000-000000000005', 'unit.finance_read', 'c3130000-0000-4000-8000-000000000001')$$,
  'D4: a revoked capability can be granted again'
);

create temporary table c3_rep_grant as
select public.grant_person_capability(
  'c3110000-0000-4000-8000-000000000001', 'c3140000-0000-4000-8000-000000000007',
  'unit.finance_read', 'c3130000-0000-4000-8000-000000000002'
) as g;
select set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000007', true);
select is(public.can_read_financial_unit('c3130000-0000-4000-8000-000000000002'), true, 'D4: the authorized occupant reads the unit with the capability');
select set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000001', true);
update public.unit_occupancies set ends_at = current_date where id = 'c3160000-0000-4000-8000-000000000007';
select set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000007', true);
select is(public.can_read_financial_unit('c3130000-0000-4000-8000-000000000002'), false, 'D1/D4: closing the link ends the unit capability without touching the grant');

select set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000001', true);
select lives_ok(
  $$select public.grant_person_capability('c3110000-0000-4000-8000-000000000001', 'c3140000-0000-4000-8000-000000000007', 'board.reports_read', null, now() + interval '1 day')$$,
  'D4: a capability can start later'
);
select set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000007', true);
select is(public.can_read_board_aggregates('c3110000-0000-4000-8000-000000000001'), false, 'D4: a capability is not effective before its period starts');
reset role;

select throws_ok(
  format($$update public.person_capability_grants set capability_code = 'board.reports_read' where id = %L$$, (select (g).id from c3_rep_grant)),
  '42501', 'capability grants are append-only',
  'D4: a grant is never rewritten'
);
select is(
  (select count(*) from public.person_capability_catalog
   where code ~ '(approv|review|revers|people|team|structure|capabilit|treasury|receivable|expense)'),
  0::bigint,
  'D4: the closed catalog contains no approval, management or delegation capability'
);

-- ------------------------------------------------------------------------------------- D2
set local role authenticated;
select set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000001', true);
create temporary table c3_proposal as
select public.create_governance_proposal(
  'c3110000-0000-4000-8000-000000000001',
  'Pintura C3', 'Voto por propietario', 'El voto es de la unidad.',
  'improvement', 'one_per_owner', 50, 1000, 'USD', null,
  now() + interval '7 days',
  '[{"label":"Aprobar","sortOrder":1},{"label":"Rechazar","sortOrder":2}]'::jsonb,
  '[]'::jsonb
) as proposal;
select is(
  (public.transition_governance_proposal('c3110000-0000-4000-8000-000000000001', (select (proposal).id from c3_proposal), 'open', 1)).eligibility_count,
  2,
  'D2: two owners form the electorate'
);
-- Olga sells her only unit (her share of T1-01) to Bruno while the vote is open.
update public.unit_owners set ends_at = current_date where id = 'c3150000-0000-4000-8000-000000000003';
reset role;
insert into public.unit_owners (unit_id, person_id, ownership_percentage, is_primary_contact, starts_at, created_by)
values ('c3130000-0000-4000-8000-000000000001', 'c3140000-0000-4000-8000-000000000008', null, false, current_date, 'c3000000-0000-4000-8000-000000000001');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000009', true);
select throws_ok(
  format('select public.cast_governance_vote(%L::uuid, %L::uuid, %L::uuid)', 'c3110000-0000-4000-8000-000000000001',
    (select (proposal).id from c3_proposal),
    (select id from public.governance_options where proposal_id = (select (proposal).id from c3_proposal) order by sort_order limit 1)),
  'P0001', 'governance membership required',
  'D2: the seller who no longer owns anything cannot vote'
);
select set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000008', true);
select is(
  (public.get_governance_eligibility('c3110000-0000-4000-8000-000000000001', (select (proposal).id from c3_proposal)) ->> 'eligible')::boolean,
  true,
  'D2: the buyer may cast the vote that came with the unit'
);
select is(
  (public.cast_governance_vote('c3110000-0000-4000-8000-000000000001', (select (proposal).id from c3_proposal),
    (select id from public.governance_options where proposal_id = (select (proposal).id from c3_proposal) order by sort_order limit 1))).represented_user_id,
  'c3000000-0000-4000-8000-000000000009'::uuid,
  'D2: the vote records whose seat it uses'
);
select throws_ok(
  format('select public.cast_governance_vote(%L::uuid, %L::uuid, %L::uuid)', 'c3110000-0000-4000-8000-000000000001',
    (select (proposal).id from c3_proposal),
    (select id from public.governance_options where proposal_id = (select (proposal).id from c3_proposal) order by sort_order desc limit 1)),
  'P0001', 'snapshotted ownership required',
  'D2: a transfer never creates a second vote'
);
select set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000003', true);
select lives_ok(
  format('select public.cast_governance_vote(%L::uuid, %L::uuid, %L::uuid)', 'c3110000-0000-4000-8000-000000000001',
    (select (proposal).id from c3_proposal),
    (select id from public.governance_options where proposal_id = (select (proposal).id from c3_proposal) order by sort_order desc limit 1)),
  'D2: the remaining elector votes normally'
);
select set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000001', true);
select results_eq(
  format($$select (r ->> 'eligible_count')::int, (r ->> 'votes_cast')::int from public.get_governance_results(%L, %L) r$$,
    'c3110000-0000-4000-8000-000000000001', (select (proposal).id from c3_proposal)),
  $$values (2, 2)$$,
  'D2: the quorum denominator and the vote count stay consistent after the transfer'
);
reset role;

-- ------------------------------------------------------------------------ tenant purge (HAB-322)
-- A tenant holding C3 data (capability grants, board seats, building representatives, revoked
-- links, unit votes) is still deleted completely through the product path.
set local role authenticated;
select set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000001', true);
select lives_ok(
  $$select * from public.request_condominium_deletion('c3110000-0000-4000-8000-000000000001', 'ELIMINAR C3 Torres')$$,
  'purge: the organization owner deletes a tenant that holds C3 data'
);
reset role;
select is(
  (select count(*) from public.person_capability_grants where condominium_id = 'c3110000-0000-4000-8000-000000000001')
  + (select count(*) from public.condominium_person_relationships where condominium_id = 'c3110000-0000-4000-8000-000000000001')
  + (select count(*) from public.unit_owners where unit_id in ('c3130000-0000-4000-8000-000000000001', 'c3130000-0000-4000-8000-000000000002'))
  + (select count(*) from public.governance_votes where condominium_id = 'c3110000-0000-4000-8000-000000000001'),
  0::bigint,
  'purge: no C3 row of the deleted tenant remains'
);

select * from finish();
rollback;
