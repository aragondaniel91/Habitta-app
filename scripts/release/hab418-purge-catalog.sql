-- Run on the disposable restored database before the HAB-418 execution.
-- Schema metadata only. Incoming FK edges are followed across schemas and cycles.
begin read only;

with recursive reachable(relation) as (
  select unnest(array[
    'public.condominiums'::regclass, 'public.organizations'::regclass,
    'public.customer_invitations'::regclass, 'public.profiles'::regclass,
    'auth.users'::regclass
  ])::oid
  union
  select fk.conrelid
  from reachable parent
  join pg_constraint fk on fk.contype = 'f' and fk.confrelid = parent.relation
), metadata as (
  select 'constraint' as kind, c.conrelid::regclass::text as relation,
         c.conname::text as name,
         case when c.contype = 'f' then c.confrelid::regclass::text end as related,
         concat_ws(' ', pg_get_constraintdef(c.oid), 'validated=' || c.convalidated) as definition
  from pg_constraint c
  where c.conrelid in (select relation from reachable)
  union all
  select 'trigger', t.tgrelid::regclass::text, t.tgname::text,
         t.tgfoid::regprocedure::text,
         concat_ws(' ', pg_get_triggerdef(t.oid), 'enabled=' || t.tgenabled::text)
  from pg_trigger t
  where not t.tgisinternal and t.tgrelid in (select relation from reachable)
  union all
  select 'function', null, p.oid::regprocedure::text, null, pg_get_functiondef(p.oid)
  from pg_proc p
  where p.oid in (
    select t.tgfoid from pg_trigger t
    where not t.tgisinternal and t.tgrelid in (select relation from reachable)
  ) or p.oid in (
    'public.request_condominium_deletion(uuid,text)'::regprocedure,
    'public.is_condominium_purge_authorized(uuid)'::regprocedure
  )
)
select kind, relation, name, related, definition
from metadata
order by kind, relation, name;

rollback;
