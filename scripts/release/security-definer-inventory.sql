-- Release A #569 / #571: read-only per-signature inventory of privileged functions.
--
-- Run it, unchanged, against the candidate catalog (local Supabase after all migrations) and,
-- through an authorized read-only operator session, against production. Compare the two outputs
-- with scripts/release/compare-security-definer-inventory.mjs. The production output stays outside
-- the repository and CI artifacts.
--
--   psql "$DATABASE_URL" -X -q -At -v ON_ERROR_STOP=1 \
--     -f scripts/release/security-definer-inventory.sql > inventory.json
--
-- It reads catalogs only, inside a READ ONLY transaction that is rolled back. It prints no function
-- bodies and no raw proconfig beyond search_path and row_security.

begin transaction read only;

with target_functions as (
  select p.oid, n.nspname, p.proname, p.proowner, p.prosecdef, p.prokind, p.prorettype, p.proacl,
         p.proconfig
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'habitta_internal')
    -- Functions that belong to an extension are not Habitta's to classify.
    and not exists (
      select 1 from pg_depend d
      where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e'
    )
), functions as (
  select
    f.oid::regprocedure::text as signature,
    f.nspname as schema,
    f.proname::text as name,
    pg_get_function_identity_arguments(f.oid) as identity_arguments,
    owner_role.rolname::text as owner,
    (owner_role.rolsuper or owner_role.rolbypassrls) as owner_bypasses_rls,
    f.prosecdef as security_definer,
    f.prokind::text as kind,
    (f.prorettype = 'trigger'::regtype) as returns_trigger,
    (select substring(c from 'search_path=(.*)') from unnest(coalesce(f.proconfig, '{}')) c
      where c like 'search_path=%' limit 1) as search_path,
    (select substring(c from 'row_security=(.*)') from unnest(coalesce(f.proconfig, '{}')) c
      where c like 'row_security=%' limit 1) as row_security,
    coalesce(f.proacl::text, '<default>') as acl,
    -- PUBLIC holds EXECUTE when the ACL is the default (NULL) or names grantee 0.
    (f.proacl is null or exists (
      select 1 from aclexplode(f.proacl) a where a.grantee = 0 and a.privilege_type = 'EXECUTE'
    )) as public_execute,
    has_function_privilege('anon', f.oid, 'EXECUTE') as anon_execute,
    has_function_privilege('authenticated', f.oid, 'EXECUTE') as authenticated_execute,
    has_function_privilege('service_role', f.oid, 'EXECUTE') as service_role_execute
  from target_functions f
  join pg_roles owner_role on owner_role.oid = f.proowner
), default_privileges as (
  select
    pg_get_userbyid(d.defaclrole)::text as for_role,
    coalesce(n.nspname, '<all schemas>') as schema,
    d.defaclobjtype::text as object_type,
    d.defaclacl::text as acl
  from pg_default_acl d
  left join pg_namespace n on n.oid = d.defaclnamespace
  where d.defaclobjtype = 'f'
)
select json_build_object(
  'schema_version', 1,
  'generated_at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  'server_version', current_setting('server_version'),
  'functions', coalesce(
    (select json_agg(row_to_json(f) order by f.signature) from functions f), '[]'::json),
  'default_privileges', coalesce(
    (select json_agg(row_to_json(d) order by d.for_role, d.schema) from default_privileges d),
    '[]'::json)
);

rollback;
