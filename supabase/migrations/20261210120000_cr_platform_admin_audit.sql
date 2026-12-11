-- Commercial Readiness (CR-C): one append-only audit trail for every Super Admin action that does
-- not already have its own domain history (legal documents, plans, manual SaaS billing, support,
-- communications). Subscription changes keep writing public.subscription_events as before.
--
-- The writer lives in habitta_internal, which PostgREST does not expose: only SECURITY DEFINER
-- functions that have already authorized a Platform Admin call it.

create schema if not exists habitta_internal;

create table public.platform_admin_audit_events (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid references auth.users(id) on delete set null,
  action text not null check (action ~ '^[a-z][a-z0-9_.]{2,80}$'),
  target_type text not null check (target_type ~ '^[a-z][a-z0-9_]{1,60}$'),
  target_id text check (target_id is null or char_length(target_id) between 1 and 120),
  organization_id uuid references public.organizations(id) on delete set null,
  summary text check (summary is null or char_length(summary) <= 500),
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now()
);

create index platform_admin_audit_events_created_idx
  on public.platform_admin_audit_events (created_at desc);
create index platform_admin_audit_events_target_idx
  on public.platform_admin_audit_events (target_type, target_id);

alter table public.platform_admin_audit_events enable row level security;
revoke all on public.platform_admin_audit_events from public, anon, authenticated;
grant select on public.platform_admin_audit_events to authenticated;
create policy platform_admin_audit_events_read on public.platform_admin_audit_events
  for select to authenticated using (public.is_platform_admin());

create function habitta_internal.platform_audit_events_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- An actor account may be deleted later; the event keeps its content and loses only the link.
  if tg_op = 'UPDATE'
    and old.actor_user_id is not null
    and new.actor_user_id is null
    and (to_jsonb(new) - 'actor_user_id') = (to_jsonb(old) - 'actor_user_id') then
    return new;
  end if;
  if tg_op = 'UPDATE'
    and old.organization_id is not null
    and new.organization_id is null
    and (to_jsonb(new) - 'organization_id') = (to_jsonb(old) - 'organization_id') then
    return new;
  end if;
  raise exception 'platform audit events are append-only' using errcode = '42501';
end;
$$;

create trigger platform_admin_audit_events_append_only
  before update or delete on public.platform_admin_audit_events
  for each row execute function habitta_internal.platform_audit_events_append_only();

create function habitta_internal.record_platform_audit(
  p_action text,
  p_target_type text,
  p_target_id text,
  p_organization uuid,
  p_summary text,
  p_metadata jsonb default '{}'::jsonb
) returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.platform_admin_audit_events
    (actor_user_id, action, target_type, target_id, organization_id, summary, metadata)
  values
    (auth.uid(), p_action, p_target_type, p_target_id, p_organization, p_summary,
     coalesce(p_metadata, '{}'::jsonb));
$$;

revoke all on function habitta_internal.record_platform_audit(text, text, text, uuid, text, jsonb)
  from public, anon, authenticated;

-- Read model for the Super Admin history view: newest first, bounded page size.
create function public.platform_list_audit_events(
  p_target_type text default null,
  p_target_id text default null,
  p_limit integer default 50,
  p_before timestamptz default null
) returns setof public.platform_admin_audit_events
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
    select e.*
    from public.platform_admin_audit_events e
    where (p_target_type is null or e.target_type = p_target_type)
      and (p_target_id is null or e.target_id = p_target_id)
      and (p_before is null or e.created_at < p_before)
    order by e.created_at desc
    limit least(greatest(coalesce(p_limit, 50), 1), 200);
end;
$$;

revoke all on function public.platform_list_audit_events(text, text, integer, timestamptz)
  from public, anon;
grant execute on function public.platform_list_audit_events(text, text, integer, timestamptz)
  to authenticated;
