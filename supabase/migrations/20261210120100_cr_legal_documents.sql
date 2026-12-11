-- Commercial Readiness CR-B: versioned legal documents and verifiable acceptance evidence.
--
-- Founder decisions applied (2026-12-09):
--   CR-D01 the company is not constituted yet: texts are drafts and nothing here names an entity.
--   CR-D03 acceptance stores only user id, document and version, integrity hash, UTC time,
--          context and, when justified, a truncated user agent. No fingerprinting.
--   CR-D04 minimal evidence may outlive a deleted account for a configurable period that is
--          pending legal review; with no period configured it is purged with the account.
-- Lifecycle: draft -> published (scheduled until effective_at, then current until a newer
-- version of the same kind and language takes effect, then superseded) -> retired.
-- A draft can never be accepted: the database refuses it, independently of any client.
-- The system ships switched off (acceptance_enforcement = 'off'); with 'off' or 'preview' the
-- database records no acceptance at all.

create table public.legal_documents (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('terms', 'privacy')),
  language text not null default 'es' check (language ~ '^[a-z]{2}$'),
  version text not null check (version ~ '^[0-9]{1,3}\.[0-9]{1,3}(\.[0-9]{1,3})?$'),
  title text not null check (char_length(btrim(title)) between 3 and 160),
  body_markdown text not null check (char_length(body_markdown) between 1 and 200000),
  change_summary text check (change_summary is null or char_length(change_summary) <= 1000),
  requires_reacceptance boolean not null default false,
  status text not null default 'draft' check (status in ('draft', 'published', 'retired')),
  content_sha256 text check (content_sha256 is null or content_sha256 ~ '^[0-9a-f]{64}$'),
  effective_at timestamptz,
  published_at timestamptz,
  published_by uuid references auth.users(id) on delete set null,
  retired_at timestamptz,
  retired_by uuid references auth.users(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (kind, language, version),
  constraint legal_documents_published_shape check (
    status = 'draft'
    or (content_sha256 is not null and effective_at is not null and published_at is not null)
  ),
  constraint legal_documents_retired_shape check (
    (status = 'retired') = (retired_at is not null)
  )
);

create index legal_documents_kind_effective_idx
  on public.legal_documents (kind, language, effective_at desc)
  where status = 'published';

-- The integrity hash covers exactly what a person reads and agrees to.
create function public.legal_document_hash(p_kind text, p_language text, p_version text,
  p_title text, p_body text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(extensions.digest(
    convert_to(p_kind || E'\n' || p_language || E'\n' || p_version || E'\n' || p_title || E'\n'
      || p_body, 'UTF8'), 'sha256'), 'hex');
$$;

create function habitta_internal.legal_documents_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then
      raise exception 'a published legal document cannot be deleted' using errcode = '42501';
    end if;
    return old;
  end if;
  if old.status = 'draft' then
    new.updated_at := now();
    return new;
  end if;
  -- Published or retired: the text, its hash and its dates are frozen. The only change allowed is
  -- published -> retired, or losing the link to a deleted account.
  if (to_jsonb(new) - array['status', 'retired_at', 'retired_by', 'updated_at', 'published_by', 'created_by'])
     is distinct from
     (to_jsonb(old) - array['status', 'retired_at', 'retired_by', 'updated_at', 'published_by', 'created_by']) then
    raise exception 'published legal documents are immutable' using errcode = '42501';
  end if;
  if new.published_by is distinct from old.published_by and new.published_by is not null then
    raise exception 'published legal documents are immutable' using errcode = '42501';
  end if;
  if new.created_by is distinct from old.created_by and new.created_by is not null then
    raise exception 'published legal documents are immutable' using errcode = '42501';
  end if;
  if old.status = 'retired' and new.status <> 'retired' then
    raise exception 'a retired legal document stays retired' using errcode = '42501';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

create trigger legal_documents_guard
  before update or delete on public.legal_documents
  for each row execute function habitta_internal.legal_documents_guard();

-- Effective state, computed rather than stored, so a scheduled version becomes current on time.
create view public.legal_document_states
with (security_invoker = true) as
select
  d.id,
  d.kind,
  d.language,
  d.version,
  case
    when d.status = 'draft' then 'draft'
    when d.status = 'retired' then 'retired'
    when d.effective_at > now() then 'scheduled'
    when exists (
      select 1 from public.legal_documents n
      where n.kind = d.kind and n.language = d.language and n.status = 'published'
        and n.effective_at <= now() and n.effective_at > d.effective_at
    ) then 'superseded'
    else 'current'
  end as lifecycle_state
from public.legal_documents d;

create table public.legal_settings (
  id boolean primary key default true check (id),
  acceptance_enforcement text not null default 'off'
    check (acceptance_enforcement in ('off', 'preview', 'enforced')),
  -- Null: no period approved yet, so evidence of a deleted account is purged with it (CR-D04).
  evidence_retention_days integer
    check (evidence_retention_days is null or evidence_retention_days between 1 and 3650),
  store_user_agent boolean not null default false,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into public.legal_settings (id) values (true);

create table public.legal_acceptances (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  -- Pseudonymous link that survives the account for the retention period only.
  subject_hash text not null check (subject_hash ~ '^[0-9a-f]{64}$'),
  document_id uuid not null references public.legal_documents(id) on delete restrict,
  document_kind text not null,
  document_version text not null,
  content_sha256 text not null check (content_sha256 ~ '^[0-9a-f]{64}$'),
  accepted_at timestamptz not null default now(),
  context text not null check (context in (
    'signup', 'admin_invitation', 'customer_invitation', 'resident_invitation', 'reacceptance'
  )),
  invitation_id uuid,
  user_agent text check (user_agent is null or char_length(user_agent) <= 300),
  subject_deleted_at timestamptz,
  retain_until timestamptz,
  constraint legal_acceptances_deleted_shape check (
    (user_id is null) = (subject_deleted_at is not null)
  )
);

create unique index legal_acceptances_once
  on public.legal_acceptances (user_id, document_id) where user_id is not null;
create index legal_acceptances_document_idx on public.legal_acceptances (document_id);
create index legal_acceptances_retention_idx
  on public.legal_acceptances (retain_until) where retain_until is not null;

create function habitta_internal.legal_acceptances_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  retention integer;
begin
  if tg_op = 'DELETE' then
    if coalesce(current_setting('habitta.legal_evidence_purge', true), '') = 'on'
      and old.retain_until is not null and old.retain_until <= now() then
      return old;
    end if;
    raise exception 'legal acceptance evidence is append-only' using errcode = '42501';
  end if;
  -- The only update: the account was deleted (FK ON DELETE SET NULL). Start the retention clock.
  if old.user_id is not null and new.user_id is null
    and (to_jsonb(new) - array['user_id', 'subject_deleted_at', 'retain_until'])
      = (to_jsonb(old) - array['user_id', 'subject_deleted_at', 'retain_until']) then
    select s.evidence_retention_days into retention from public.legal_settings s where s.id;
    new.subject_deleted_at := now();
    new.retain_until := now() + make_interval(days => coalesce(retention, 0));
    -- Keep nothing beyond the minimum once the person is gone.
    new.user_agent := null;
    new.invitation_id := null;
    return new;
  end if;
  raise exception 'legal acceptance evidence is append-only' using errcode = '42501';
end;
$$;

create trigger legal_acceptances_guard
  before update or delete on public.legal_acceptances
  for each row execute function habitta_internal.legal_acceptances_guard();

alter table public.legal_documents enable row level security;
alter table public.legal_settings enable row level security;
alter table public.legal_acceptances enable row level security;
revoke all on public.legal_documents, public.legal_settings, public.legal_acceptances
  from public, anon, authenticated;
revoke all on public.legal_document_states from public, anon, authenticated;
grant select on public.legal_documents, public.legal_settings, public.legal_acceptances
  to authenticated;
grant select on public.legal_document_states to authenticated;

create policy legal_documents_platform_read on public.legal_documents
  for select to authenticated using (public.is_platform_admin());
create policy legal_settings_platform_read on public.legal_settings
  for select to authenticated using (public.is_platform_admin());
create policy legal_acceptances_read on public.legal_acceptances
  for select to authenticated using (user_id = auth.uid() or public.is_platform_admin());

-- Public read: only documents that are current. Never drafts, scheduled or retired versions.
create function public.get_current_legal_documents(p_language text default 'es')
returns table (
  id uuid, kind text, language text, version text, title text, body_markdown text,
  content_sha256 text, effective_at timestamptz, requires_reacceptance boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select d.id, d.kind, d.language, d.version, d.title, d.body_markdown, d.content_sha256,
         d.effective_at, d.requires_reacceptance
  from public.legal_documents d
  join public.legal_document_states s on s.id = d.id
  where s.lifecycle_state = 'current'
    and d.language = coalesce(nullif(btrim(p_language), ''), 'es')
  order by d.kind;
$$;

create function public.get_legal_acceptance_mode()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select s.acceptance_enforcement from public.legal_settings s where s.id;
$$;

-- Records the caller's own acceptance. Refuses drafts, scheduled, superseded and retired versions,
-- and refuses everything while enforcement is not 'enforced'.
create function public.accept_legal_documents(
  p_document_ids uuid[],
  p_context text,
  p_user_agent text default null,
  p_invitation uuid default null
) returns setof public.legal_acceptances
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  settings public.legal_settings;
  doc record;
begin
  if caller is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select * into settings from public.legal_settings s where s.id;
  if settings.acceptance_enforcement <> 'enforced' then
    raise exception 'legal acceptance is not enabled' using errcode = '55000';
  end if;
  if p_document_ids is null or cardinality(p_document_ids) = 0 or cardinality(p_document_ids) > 4 then
    raise exception 'legal documents required' using errcode = '22023';
  end if;
  if p_context not in ('signup', 'admin_invitation', 'customer_invitation', 'resident_invitation', 'reacceptance') then
    raise exception 'unsupported acceptance context' using errcode = '22023';
  end if;
  for doc in
    select d.*, s.lifecycle_state
    from unnest(p_document_ids) requested(id)
    left join public.legal_documents d on d.id = requested.id
    left join public.legal_document_states s on s.id = d.id
  loop
    if doc.id is null or doc.lifecycle_state is distinct from 'current' then
      raise exception 'legal document is not acceptable' using errcode = '22023';
    end if;
  end loop;

  return query
  insert into public.legal_acceptances (
    user_id, subject_hash, document_id, document_kind, document_version, content_sha256,
    context, invitation_id, user_agent
  )
  select caller,
         encode(extensions.digest(convert_to(caller::text, 'UTF8'), 'sha256'), 'hex'),
         d.id, d.kind, d.version, d.content_sha256,
         p_context, p_invitation,
         case when settings.store_user_agent then left(nullif(btrim(p_user_agent), ''), 300) end
  from public.legal_documents d
  where d.id = any(p_document_ids)
  on conflict (user_id, document_id) where user_id is not null do nothing
  returning *;
end;
$$;

-- What the signed-in person still has to accept: current documents never accepted, or newer
-- versions that require re-acceptance of a kind accepted before.
create function public.get_my_legal_acceptance_status(p_language text default 'es')
returns table (
  document_id uuid, kind text, version text, title text, content_sha256 text,
  accepted boolean, accepted_at timestamptz, needs_acceptance boolean, enforcement text
)
language sql
stable
security definer
set search_path = ''
as $$
  with mode as (select s.acceptance_enforcement as enforcement from public.legal_settings s where s.id),
  current_docs as (
    select d.* from public.legal_documents d
    join public.legal_document_states st on st.id = d.id
    where st.lifecycle_state = 'current'
      and d.language = coalesce(nullif(btrim(p_language), ''), 'es')
  )
  select c.id, c.kind, c.version, c.title, c.content_sha256,
         a.id is not null,
         a.accepted_at,
         (select enforcement from mode) = 'enforced'
           and a.id is null
           and (
             c.requires_reacceptance
             or not exists (
               select 1 from public.legal_acceptances p
               where p.user_id = auth.uid() and p.document_kind = c.kind
             )
           ),
         (select enforcement from mode)
  from current_docs c
  left join public.legal_acceptances a on a.document_id = c.id and a.user_id = auth.uid()
  where auth.uid() is not null
  order by c.kind;
$$;

-- ---------------------------------------------------------------- Platform Admin management
create function public.platform_list_legal_documents()
returns table (
  id uuid, kind text, language text, version text, title text, status text, lifecycle_state text,
  content_sha256 text, effective_at timestamptz, published_at timestamptz, retired_at timestamptz,
  requires_reacceptance boolean, change_summary text, acceptance_count bigint,
  created_at timestamptz, updated_at timestamptz
)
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
    select d.id, d.kind, d.language, d.version, d.title, d.status, s.lifecycle_state,
           d.content_sha256, d.effective_at, d.published_at, d.retired_at,
           d.requires_reacceptance, d.change_summary,
           (select count(*) from public.legal_acceptances a where a.document_id = d.id),
           d.created_at, d.updated_at
    from public.legal_documents d
    join public.legal_document_states s on s.id = d.id
    order by d.kind, d.language, d.created_at desc;
end;
$$;

create function public.platform_get_legal_document(p_id uuid)
returns public.legal_documents
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  doc public.legal_documents;
begin
  if not public.is_platform_admin() then
    raise exception 'platform administrator required' using errcode = '42501';
  end if;
  select * into doc from public.legal_documents d where d.id = p_id;
  if doc.id is null then
    raise exception 'legal document not found' using errcode = 'P0002';
  end if;
  return doc;
end;
$$;

create function public.platform_save_legal_document_draft(
  p_id uuid,
  p_kind text,
  p_language text,
  p_version text,
  p_title text,
  p_body_markdown text,
  p_change_summary text default null,
  p_requires_reacceptance boolean default false
) returns public.legal_documents
language plpgsql
security definer
set search_path = ''
as $$
declare
  doc public.legal_documents;
begin
  if not public.is_platform_admin() then
    raise exception 'platform administrator required' using errcode = '42501';
  end if;
  if p_id is null then
    insert into public.legal_documents (kind, language, version, title, body_markdown,
      change_summary, requires_reacceptance, created_by)
    values (p_kind, coalesce(nullif(btrim(p_language), ''), 'es'), btrim(p_version), btrim(p_title),
      p_body_markdown, nullif(btrim(p_change_summary), ''), coalesce(p_requires_reacceptance, false),
      auth.uid())
    returning * into doc;
    perform habitta_internal.record_platform_audit('legal.draft_created', 'legal_document',
      doc.id::text, null, doc.kind || ' ' || doc.version,
      jsonb_build_object('kind', doc.kind, 'version', doc.version, 'language', doc.language));
  else
    update public.legal_documents d
      set kind = p_kind,
          language = coalesce(nullif(btrim(p_language), ''), 'es'),
          version = btrim(p_version),
          title = btrim(p_title),
          body_markdown = p_body_markdown,
          change_summary = nullif(btrim(p_change_summary), ''),
          requires_reacceptance = coalesce(p_requires_reacceptance, false)
      where d.id = p_id and d.status = 'draft'
      returning * into doc;
    if doc.id is null then
      raise exception 'only drafts can be edited' using errcode = '42501';
    end if;
    perform habitta_internal.record_platform_audit('legal.draft_updated', 'legal_document',
      doc.id::text, null, doc.kind || ' ' || doc.version, '{}'::jsonb);
  end if;
  return doc;
end;
$$;

create function public.platform_publish_legal_document(p_id uuid, p_effective_at timestamptz default null)
returns public.legal_documents
language plpgsql
security definer
set search_path = ''
as $$
declare
  doc public.legal_documents;
  effective timestamptz := coalesce(p_effective_at, now());
begin
  if not public.is_platform_admin() then
    raise exception 'platform administrator required' using errcode = '42501';
  end if;
  if effective < now() - interval '5 minutes' then
    raise exception 'a legal document cannot take effect in the past' using errcode = '22023';
  end if;
  update public.legal_documents d
    set status = 'published',
        content_sha256 = public.legal_document_hash(d.kind, d.language, d.version, d.title, d.body_markdown),
        effective_at = effective,
        published_at = now(),
        published_by = auth.uid()
    where d.id = p_id and d.status = 'draft'
    returning * into doc;
  if doc.id is null then
    raise exception 'only drafts can be published' using errcode = '42501';
  end if;
  perform habitta_internal.record_platform_audit('legal.published', 'legal_document',
    doc.id::text, null, doc.kind || ' ' || doc.version,
    jsonb_build_object('content_sha256', doc.content_sha256, 'effective_at', doc.effective_at));
  return doc;
end;
$$;

create function public.platform_retire_legal_document(p_id uuid)
returns public.legal_documents
language plpgsql
security definer
set search_path = ''
as $$
declare
  doc public.legal_documents;
begin
  if not public.is_platform_admin() then
    raise exception 'platform administrator required' using errcode = '42501';
  end if;
  update public.legal_documents d
    set status = 'retired', retired_at = now(), retired_by = auth.uid()
    where d.id = p_id and d.status = 'published'
    returning * into doc;
  if doc.id is null then
    raise exception 'only published documents can be retired' using errcode = '42501';
  end if;
  perform habitta_internal.record_platform_audit('legal.retired', 'legal_document',
    doc.id::text, null, doc.kind || ' ' || doc.version, '{}'::jsonb);
  return doc;
end;
$$;

create function public.platform_get_legal_settings()
returns public.legal_settings
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  settings public.legal_settings;
begin
  if not public.is_platform_admin() then
    raise exception 'platform administrator required' using errcode = '42501';
  end if;
  select * into settings from public.legal_settings s where s.id;
  return settings;
end;
$$;

create function public.platform_update_legal_settings(
  p_acceptance_enforcement text,
  p_evidence_retention_days integer,
  p_store_user_agent boolean
) returns public.legal_settings
language plpgsql
security definer
set search_path = ''
as $$
declare
  settings public.legal_settings;
begin
  if not public.is_platform_admin() then
    raise exception 'platform administrator required' using errcode = '42501';
  end if;
  if p_acceptance_enforcement = 'enforced' and (
    select count(distinct d.kind) from public.legal_documents d
    join public.legal_document_states s on s.id = d.id
    where s.lifecycle_state = 'current' and d.kind in ('terms', 'privacy')
  ) < 2 then
    raise exception 'enforcement requires current terms and privacy documents' using errcode = '55000';
  end if;
  update public.legal_settings s
    set acceptance_enforcement = p_acceptance_enforcement,
        evidence_retention_days = p_evidence_retention_days,
        store_user_agent = coalesce(p_store_user_agent, false),
        updated_by = auth.uid(),
        updated_at = now()
    where s.id
    returning * into settings;
  perform habitta_internal.record_platform_audit('legal.settings_updated', 'legal_settings',
    'singleton', null, 'enforcement ' || settings.acceptance_enforcement,
    jsonb_build_object('acceptance_enforcement', settings.acceptance_enforcement,
      'evidence_retention_days', settings.evidence_retention_days,
      'store_user_agent', settings.store_user_agent));
  return settings;
end;
$$;

-- Scheduled purge of evidence whose retention ended. Service role only.
create function public.purge_expired_legal_acceptances()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  removed integer;
begin
  perform set_config('habitta.legal_evidence_purge', 'on', true);
  delete from public.legal_acceptances a
    where a.retain_until is not null and a.retain_until <= now();
  get diagnostics removed = row_count;
  perform set_config('habitta.legal_evidence_purge', 'off', true);
  return removed;
end;
$$;

revoke all on function public.legal_document_hash(text, text, text, text, text) from public, anon;
grant execute on function public.legal_document_hash(text, text, text, text, text) to authenticated, service_role;

revoke all on function public.get_current_legal_documents(text) from public;
grant execute on function public.get_current_legal_documents(text) to anon, authenticated, service_role;
revoke all on function public.get_legal_acceptance_mode() from public;
grant execute on function public.get_legal_acceptance_mode() to anon, authenticated, service_role;

revoke all on function public.accept_legal_documents(uuid[], text, text, uuid) from public, anon;
grant execute on function public.accept_legal_documents(uuid[], text, text, uuid) to authenticated;
revoke all on function public.get_my_legal_acceptance_status(text) from public, anon;
grant execute on function public.get_my_legal_acceptance_status(text) to authenticated;

revoke all on function public.platform_list_legal_documents() from public, anon;
revoke all on function public.platform_get_legal_document(uuid) from public, anon;
revoke all on function public.platform_save_legal_document_draft(uuid, text, text, text, text, text, text, boolean) from public, anon;
revoke all on function public.platform_publish_legal_document(uuid, timestamptz) from public, anon;
revoke all on function public.platform_retire_legal_document(uuid) from public, anon;
revoke all on function public.platform_get_legal_settings() from public, anon;
revoke all on function public.platform_update_legal_settings(text, integer, boolean) from public, anon;
grant execute on function public.platform_list_legal_documents() to authenticated;
grant execute on function public.platform_get_legal_document(uuid) to authenticated;
grant execute on function public.platform_save_legal_document_draft(uuid, text, text, text, text, text, text, boolean) to authenticated;
grant execute on function public.platform_publish_legal_document(uuid, timestamptz) to authenticated;
grant execute on function public.platform_retire_legal_document(uuid) to authenticated;
grant execute on function public.platform_get_legal_settings() to authenticated;
grant execute on function public.platform_update_legal_settings(text, integer, boolean) to authenticated;

revoke all on function public.purge_expired_legal_acceptances() from public, anon, authenticated;
grant execute on function public.purge_expired_legal_acceptances() to service_role;
