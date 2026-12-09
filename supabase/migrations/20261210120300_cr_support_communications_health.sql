-- Commercial Readiness CR-C: support, platform communications, platform health and users.
--
-- Support: customers (organization owners and condominium staff) open requests from the app;
-- website demo requests land in the same queue as source = 'website'. Platform Admin classifies,
-- prioritizes, answers and resolves them.
-- Communications: a dedicated in-app channel for Habitta -> customer administrators. It never
-- reaches residents and never goes through the condominium notification pipeline. Email delivery
-- for these announcements is not built yet; the UI says so instead of pretending.
-- Health: real database-side signals only. Anything Postgres cannot observe (R2, queues on the
-- Cloudflare side, Worker uptime) is reported as unavailable here and read elsewhere.
-- Users: Platform Admin sees accounts, their organizations and role names. It never sees
-- condominium financial data, people records or documents through these functions.

-- ------------------------------------------------------------------------------- support
create table public.support_requests (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique default ('SR-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))),
  source text not null check (source in ('app', 'website', 'admin')),
  category text not null check (category in (
    'billing', 'technical', 'account', 'onboarding', 'feature_request', 'sales_demo', 'other')),
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  status text not null default 'open' check (status in (
    'open', 'in_progress', 'waiting_customer', 'resolved', 'closed')),
  subject text not null check (char_length(btrim(subject)) between 3 and 160),
  description text not null check (char_length(btrim(description)) between 3 and 5000),
  organization_id uuid references public.organizations(id) on delete cascade,
  condominium_id uuid references public.condominiums(id) on delete set null,
  requester_user_id uuid references auth.users(id) on delete set null,
  contact_name text check (contact_name is null or char_length(btrim(contact_name)) between 2 and 120),
  contact_email text check (contact_email is null or contact_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  contact_phone text check (contact_phone is null or char_length(btrim(contact_phone)) between 5 and 40),
  company_name text check (company_name is null or char_length(btrim(company_name)) between 2 and 160),
  unit_count_estimate integer check (unit_count_estimate is null or unit_count_estimate between 1 and 100000),
  assigned_to uuid references auth.users(id) on delete set null,
  resolution text check (resolution is null or char_length(resolution) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz,
  constraint support_requests_contact_shape check (
    requester_user_id is not null or contact_email is not null or source = 'admin'
  )
);
create index support_requests_status_idx on public.support_requests (status, priority, created_at desc);
create index support_requests_requester_idx on public.support_requests (requester_user_id);

create table public.support_request_messages (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.support_requests(id) on delete cascade,
  author_user_id uuid references auth.users(id) on delete set null,
  author_kind text not null check (author_kind in ('customer', 'platform')),
  body text not null check (char_length(btrim(body)) between 1 and 5000),
  internal_note boolean not null default false,
  created_at timestamptz not null default now(),
  constraint support_messages_internal_platform_only check (not internal_note or author_kind = 'platform')
);
create index support_request_messages_request_idx on public.support_request_messages (request_id, created_at);

create function habitta_internal.support_messages_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and old.author_user_id is not null and new.author_user_id is null
     and (to_jsonb(new) - 'author_user_id') = (to_jsonb(old) - 'author_user_id') then
    return new;
  end if;
  if tg_op = 'DELETE' and not exists (select 1 from public.support_requests r where r.id = old.request_id) then
    return old;
  end if;
  raise exception 'support messages are append-only' using errcode = '42501';
end;
$$;
create trigger support_request_messages_append_only
  before update or delete on public.support_request_messages
  for each row execute function habitta_internal.support_messages_append_only();

alter table public.support_requests enable row level security;
alter table public.support_request_messages enable row level security;
revoke all on public.support_requests, public.support_request_messages from public, anon, authenticated;
grant select on public.support_requests, public.support_request_messages to authenticated;
create policy support_requests_read on public.support_requests for select to authenticated
  using (requester_user_id = auth.uid() or public.is_platform_admin());
create policy support_request_messages_read on public.support_request_messages for select to authenticated
  using (
    public.is_platform_admin()
    or (not internal_note and exists (
      select 1 from public.support_requests r where r.id = request_id and r.requester_user_id = auth.uid()))
  );

-- Who may open a request for a condominium: its organization owner or its staff.
create function habitta_internal.is_customer_staff(p_condominium uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null and (
    exists (
      select 1 from public.condominium_memberships cm
      where cm.condominium_id = p_condominium and cm.user_id = auth.uid()
        and cm.role in ('condominium_admin', 'accountant', 'assistant', 'payment_reviewer', 'board_member')
    )
    or exists (
      select 1 from public.condominiums c
      join public.organization_memberships om on om.organization_id = c.organization_id
      where c.id = p_condominium and om.user_id = auth.uid() and om.role = 'organization_owner'
    )
  );
$$;
revoke all on function habitta_internal.is_customer_staff(uuid) from public, anon, authenticated;

create function public.create_support_request(
  p_condominium uuid,
  p_category text,
  p_subject text,
  p_description text
) returns public.support_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
  request public.support_requests;
begin
  if not habitta_internal.is_customer_staff(p_condominium) then
    raise exception 'customer staff required' using errcode = '42501';
  end if;
  if p_category = 'sales_demo' then
    raise exception 'unsupported category' using errcode = '22023';
  end if;
  if (select count(*) from public.support_requests r
      where r.requester_user_id = auth.uid() and r.created_at > now() - interval '1 hour') >= 10 then
    raise exception 'too many support requests' using errcode = '54000';
  end if;
  insert into public.support_requests (source, category, subject, description, organization_id,
    condominium_id, requester_user_id, contact_email)
  select 'app', p_category, btrim(p_subject), btrim(p_description), c.organization_id, c.id,
         auth.uid(), (select lower(u.email) from auth.users u where u.id = auth.uid())
  from public.condominiums c where c.id = p_condominium
  returning * into request;
  return request;
end;
$$;

create function public.list_my_support_requests()
returns table (
  id uuid, reference text, category text, priority text, status text, subject text,
  condominium_id uuid, created_at timestamptz, updated_at timestamptz, resolved_at timestamptz,
  last_message_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select r.id, r.reference, r.category, r.priority, r.status, r.subject, r.condominium_id,
         r.created_at, r.updated_at, r.resolved_at,
         (select max(m.created_at) from public.support_request_messages m
          where m.request_id = r.id and not m.internal_note)
  from public.support_requests r
  where r.requester_user_id = auth.uid()
  order by r.updated_at desc
  limit 100;
$$;

create function public.get_support_request_thread(p_request uuid)
returns table (
  id uuid, author_kind text, body text, internal_note boolean, created_at timestamptz, is_mine boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  admin boolean := public.is_platform_admin();
begin
  if not admin and not exists (
    select 1 from public.support_requests r where r.id = p_request and r.requester_user_id = auth.uid()) then
    raise exception 'support request not found' using errcode = 'P0002';
  end if;
  return query
    select m.id, m.author_kind, m.body, m.internal_note, m.created_at, m.author_user_id = auth.uid()
    from public.support_request_messages m
    where m.request_id = p_request and (admin or not m.internal_note)
    order by m.created_at;
end;
$$;

create function public.add_support_request_message(p_request uuid, p_body text, p_internal boolean default false)
returns public.support_request_messages
language plpgsql
security definer
set search_path = ''
as $$
declare
  request public.support_requests;
  admin boolean := public.is_platform_admin();
  message public.support_request_messages;
begin
  select * into request from public.support_requests r where r.id = p_request for update;
  if request.id is null or (not admin and request.requester_user_id is distinct from auth.uid()) then
    raise exception 'support request not found' using errcode = 'P0002';
  end if;
  if coalesce(p_internal, false) and not admin then
    raise exception 'internal notes are for Habitta staff only' using errcode = '42501';
  end if;
  if not admin and request.status = 'closed' then
    raise exception 'the request is closed' using errcode = '55000';
  end if;
  insert into public.support_request_messages (request_id, author_user_id, author_kind, body, internal_note)
  values (request.id, auth.uid(), case when admin then 'platform' else 'customer' end, btrim(p_body), coalesce(p_internal, false))
  returning * into message;
  update public.support_requests r set
    updated_at = now(),
    status = case
      when admin and not coalesce(p_internal, false) and r.status = 'open' then 'in_progress'
      when not admin and r.status in ('waiting_customer', 'resolved') then 'open'
      else r.status end,
    resolved_at = case when not admin and r.status = 'resolved' then null else r.resolved_at end
  where r.id = request.id;
  return message;
end;
$$;

-- Public website demo request. The Worker rate-limits it per IP; this function validates shape and
-- bounds volume per email.
create function public.submit_demo_request(
  p_contact_name text,
  p_contact_email text,
  p_contact_phone text,
  p_company_name text,
  p_unit_count_estimate integer,
  p_message text
) returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  request public.support_requests;
  email text := lower(btrim(p_contact_email));
begin
  if (select count(*) from public.support_requests r
      where r.source = 'website' and r.contact_email = email and r.created_at > now() - interval '1 day') >= 3 then
    raise exception 'too many requests' using errcode = '54000';
  end if;
  insert into public.support_requests (source, category, subject, description, contact_name,
    contact_email, contact_phone, company_name, unit_count_estimate)
  values ('website', 'sales_demo',
    'Solicitud de demostración' || coalesce(' · ' || nullif(btrim(p_company_name), ''), ''),
    coalesce(nullif(btrim(p_message), ''), 'Sin mensaje adicional.'),
    btrim(p_contact_name), email, nullif(btrim(p_contact_phone), ''), nullif(btrim(p_company_name), ''),
    p_unit_count_estimate)
  returning * into request;
  return request.reference;
end;
$$;

create function public.platform_list_support_requests(
  p_status text default null,
  p_category text default null,
  p_limit integer default 100
) returns table (
  id uuid, reference text, source text, category text, priority text, status text, subject text,
  organization_id uuid, organization_name text, condominium_id uuid, condominium_name text,
  requester_email text, contact_name text, company_name text, assigned_to uuid,
  created_at timestamptz, updated_at timestamptz, resolved_at timestamptz, message_count bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform habitta_internal.require_platform_admin();
  return query
    select r.id, r.reference, r.source, r.category, r.priority, r.status, r.subject,
           r.organization_id, o.name, r.condominium_id, c.name, r.contact_email, r.contact_name,
           r.company_name, r.assigned_to, r.created_at, r.updated_at, r.resolved_at,
           (select count(*) from public.support_request_messages m where m.request_id = r.id)
    from public.support_requests r
    left join public.organizations o on o.id = r.organization_id
    left join public.condominiums c on c.id = r.condominium_id
    where (p_status is null or r.status = p_status)
      and (p_category is null or r.category = p_category)
    order by case r.priority when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end,
             r.updated_at desc
    limit least(greatest(coalesce(p_limit, 100), 1), 500);
end;
$$;

create function public.platform_get_support_request(p_request uuid)
returns public.support_requests
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  request public.support_requests;
begin
  perform habitta_internal.require_platform_admin();
  select * into request from public.support_requests r where r.id = p_request;
  if request.id is null then
    raise exception 'support request not found' using errcode = 'P0002';
  end if;
  return request;
end;
$$;

create function public.platform_update_support_request(
  p_request uuid,
  p_status text,
  p_priority text,
  p_category text,
  p_assign_to_me boolean default false,
  p_resolution text default null
) returns public.support_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
  request public.support_requests;
begin
  perform habitta_internal.require_platform_admin();
  update public.support_requests r set
    status = coalesce(p_status, r.status),
    priority = coalesce(p_priority, r.priority),
    category = coalesce(p_category, r.category),
    assigned_to = case when coalesce(p_assign_to_me, false) then auth.uid() else r.assigned_to end,
    resolution = coalesce(nullif(btrim(p_resolution), ''), r.resolution),
    resolved_at = case
      when coalesce(p_status, r.status) in ('resolved', 'closed') then coalesce(r.resolved_at, now())
      else null end,
    updated_at = now()
  where r.id = p_request
  returning * into request;
  if request.id is null then
    raise exception 'support request not found' using errcode = 'P0002';
  end if;
  perform habitta_internal.record_platform_audit('support.updated', 'support_request', request.id::text,
    request.organization_id, request.reference,
    jsonb_build_object('status', request.status, 'priority', request.priority, 'category', request.category));
  return request;
end;
$$;

-- -------------------------------------------------------------------------- communications
create table public.platform_message_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (char_length(btrim(name)) between 3 and 80),
  title text not null check (char_length(btrim(title)) between 3 and 140),
  body text not null check (char_length(btrim(body)) between 3 and 4000),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.platform_announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 3 and 140),
  body text not null check (char_length(btrim(body)) between 3 and 4000),
  kind text not null default 'informational' check (kind in ('informational', 'maintenance', 'commercial', 'billing')),
  audience text not null check (audience in ('all_customers', 'organization')),
  organization_id uuid references public.organizations(id) on delete cascade,
  template_id uuid references public.platform_message_templates(id) on delete set null,
  status text not null default 'draft' check (status in ('draft', 'published', 'withdrawn')),
  published_at timestamptz,
  expires_at timestamptz,
  withdrawn_at timestamptz,
  recipient_count integer,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint platform_announcements_audience_shape check ((audience = 'organization') = (organization_id is not null)),
  constraint platform_announcements_published_shape check ((status = 'draft') = (published_at is null))
);

create table public.platform_announcement_reads (
  announcement_id uuid not null references public.platform_announcements(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (announcement_id, user_id)
);

alter table public.platform_message_templates enable row level security;
alter table public.platform_announcements enable row level security;
alter table public.platform_announcement_reads enable row level security;
revoke all on public.platform_message_templates, public.platform_announcements,
  public.platform_announcement_reads from public, anon, authenticated;
grant select on public.platform_message_templates, public.platform_announcements to authenticated;
create policy platform_message_templates_read on public.platform_message_templates
  for select to authenticated using (public.is_platform_admin());
create policy platform_announcements_read on public.platform_announcements
  for select to authenticated using (public.is_platform_admin());

-- Recipients: customer administrators (organization owners and condominium staff) of customer
-- organizations, never residents.
create function habitta_internal.announcement_recipients(p_audience text, p_organization uuid)
returns table (user_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct om.user_id
  from public.organization_memberships om
  join public.organizations o on o.id = om.organization_id
  where om.role = 'organization_owner' and o.account_type = 'customer'
    and (p_audience = 'all_customers' or o.id = p_organization)
  union
  select distinct cm.user_id
  from public.condominium_memberships cm
  join public.condominiums c on c.id = cm.condominium_id
  join public.organizations o on o.id = c.organization_id
  where cm.role in ('condominium_admin', 'accountant', 'assistant', 'payment_reviewer')
    and o.account_type = 'customer'
    and (p_audience = 'all_customers' or o.id = p_organization);
$$;
revoke all on function habitta_internal.announcement_recipients(text, uuid) from public, anon, authenticated;

create function public.platform_save_message_template(p_id uuid, p_name text, p_title text, p_body text)
returns public.platform_message_templates
language plpgsql
security definer
set search_path = ''
as $$
declare
  template public.platform_message_templates;
begin
  perform habitta_internal.require_platform_admin();
  if p_id is null then
    insert into public.platform_message_templates (name, title, body, created_by)
    values (btrim(p_name), btrim(p_title), btrim(p_body), auth.uid()) returning * into template;
  else
    update public.platform_message_templates t set name = btrim(p_name), title = btrim(p_title),
      body = btrim(p_body), updated_at = now() where t.id = p_id returning * into template;
    if template.id is null then
      raise exception 'template not found' using errcode = 'P0002';
    end if;
  end if;
  perform habitta_internal.record_platform_audit('communications.template_saved', 'message_template',
    template.id::text, null, template.name, '{}'::jsonb);
  return template;
end;
$$;

create function public.platform_list_message_templates()
returns setof public.platform_message_templates
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform habitta_internal.require_platform_admin();
  return query select m.* from public.platform_message_templates m order by m.name;
end;
$$;

create function public.platform_save_announcement(
  p_id uuid, p_title text, p_body text, p_kind text, p_audience text, p_organization uuid,
  p_template uuid default null, p_expires_at timestamptz default null
) returns public.platform_announcements
language plpgsql
security definer
set search_path = ''
as $$
declare
  announcement public.platform_announcements;
begin
  perform habitta_internal.require_platform_admin();
  if p_id is null then
    insert into public.platform_announcements (title, body, kind, audience, organization_id,
      template_id, expires_at, created_by)
    values (btrim(p_title), btrim(p_body), coalesce(p_kind, 'informational'), p_audience,
      case when p_audience = 'organization' then p_organization end, p_template, p_expires_at, auth.uid())
    returning * into announcement;
  else
    update public.platform_announcements a set title = btrim(p_title), body = btrim(p_body),
      kind = coalesce(p_kind, a.kind), audience = p_audience,
      organization_id = case when p_audience = 'organization' then p_organization end,
      template_id = p_template, expires_at = p_expires_at
    where a.id = p_id and a.status = 'draft'
    returning * into announcement;
    if announcement.id is null then
      raise exception 'only drafts can be edited' using errcode = '42501';
    end if;
  end if;
  return announcement;
end;
$$;

create function public.platform_publish_announcement(p_id uuid)
returns public.platform_announcements
language plpgsql
security definer
set search_path = ''
as $$
declare
  announcement public.platform_announcements;
  recipients integer;
begin
  perform habitta_internal.require_platform_admin();
  select count(*) into recipients from public.platform_announcements a,
    lateral habitta_internal.announcement_recipients(a.audience, a.organization_id) r
    where a.id = p_id;
  update public.platform_announcements a set status = 'published', published_at = now(),
    recipient_count = recipients
  where a.id = p_id and a.status = 'draft'
  returning * into announcement;
  if announcement.id is null then
    raise exception 'only drafts can be published' using errcode = '42501';
  end if;
  perform habitta_internal.record_platform_audit('communications.announcement_published',
    'platform_announcement', announcement.id::text, announcement.organization_id, announcement.title,
    jsonb_build_object('audience', announcement.audience, 'recipient_count', recipients));
  return announcement;
end;
$$;

create function public.platform_withdraw_announcement(p_id uuid)
returns public.platform_announcements
language plpgsql
security definer
set search_path = ''
as $$
declare
  announcement public.platform_announcements;
begin
  perform habitta_internal.require_platform_admin();
  update public.platform_announcements a set status = 'withdrawn', withdrawn_at = now()
  where a.id = p_id and a.status = 'published' returning * into announcement;
  if announcement.id is null then
    raise exception 'only published announcements can be withdrawn' using errcode = '42501';
  end if;
  perform habitta_internal.record_platform_audit('communications.announcement_withdrawn',
    'platform_announcement', announcement.id::text, announcement.organization_id, announcement.title, '{}'::jsonb);
  return announcement;
end;
$$;

create function public.platform_list_announcements()
returns table (
  id uuid, title text, kind text, audience text, organization_id uuid, organization_name text,
  status text, published_at timestamptz, expires_at timestamptz, recipient_count integer,
  read_count bigint, created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform habitta_internal.require_platform_admin();
  return query
    select a.id, a.title, a.kind, a.audience, a.organization_id, o.name, a.status, a.published_at,
           a.expires_at, a.recipient_count,
           (select count(*) from public.platform_announcement_reads r where r.announcement_id = a.id),
           a.created_at
    from public.platform_announcements a
    left join public.organizations o on o.id = a.organization_id
    order by a.created_at desc
    limit 200;
end;
$$;

create function public.get_my_platform_announcements()
returns table (id uuid, title text, body text, kind text, published_at timestamptz, read boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select a.id, a.title, a.body, a.kind, a.published_at,
         exists (select 1 from public.platform_announcement_reads r where r.announcement_id = a.id and r.user_id = auth.uid())
  from public.platform_announcements a
  where a.status = 'published'
    and (a.expires_at is null or a.expires_at > now())
    and auth.uid() in (select r.user_id from habitta_internal.announcement_recipients(a.audience, a.organization_id) r)
  order by a.published_at desc
  limit 20;
$$;

create function public.mark_platform_announcement_read(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.get_my_platform_announcements() a where a.id = p_id) then
    raise exception 'announcement not found' using errcode = 'P0002';
  end if;
  insert into public.platform_announcement_reads (announcement_id, user_id) values (p_id, auth.uid())
  on conflict do nothing;
end;
$$;

-- ---------------------------------------------------------------------------- health
create function public.platform_get_health()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  result jsonb;
  migrations_applied bigint;
  latest_migration text;
begin
  perform habitta_internal.require_platform_admin();
  -- The migrations table exists on Supabase, not in every local database: read it dynamically.
  if to_regclass('supabase_migrations.schema_migrations') is not null then
    execute 'select count(*), max(version)::text from supabase_migrations.schema_migrations'
      into migrations_applied, latest_migration;
  end if;
  select jsonb_build_object(
    'observed_at', now(),
    'database', jsonb_build_object(
      'reachable', true,
      'size_bytes', pg_database_size(current_database()),
      'migrations_applied', migrations_applied,
      'latest_migration', latest_migration),
    'email', jsonb_build_object(
      'pending', (select count(*) from public.notification_deliveries d where d.status in ('pending', 'queued', 'retry')),
      'processing', (select count(*) from public.notification_deliveries d where d.status = 'processing'),
      'sent_24h', (select count(*) from public.notification_deliveries d where d.status = 'sent' and d.sent_at > now() - interval '24 hours'),
      'dead_24h', (select count(*) from public.notification_deliveries d where d.status = 'dead' and d.updated_at > now() - interval '24 hours'),
      'oldest_pending_at', (select min(d.created_at) from public.notification_deliveries d where d.status in ('pending', 'queued', 'retry'))),
    'notification_events', jsonb_build_object(
      'pending', (select count(*) from public.notification_events e where e.status = 'pending'),
      'failed', (select count(*) from public.notification_events e where e.status = 'failed'),
      'last_processed_at', (select max(e.processed_at) from public.notification_events e)),
    'integration_outbox', (select coalesce(jsonb_object_agg(s.status, s.n), '{}'::jsonb)
      from (select o.status::text as status, count(*) as n from public.integration_outbox o group by o.status) s),
    'saas_billing', jsonb_build_object(
      'provider_events_24h', (select count(*) from habitta_internal.billing_provider_events b where b.received_at > now() - interval '24 hours'),
      'provider_events_rejected_24h', (select count(*) from habitta_internal.billing_provider_events b
        where b.received_at > now() - interval '24 hours' and b.processing_status = 'rejected'),
      'last_provider_event_at', (select max(b.received_at) from habitta_internal.billing_provider_events b)),
    'support', jsonb_build_object(
      'open', (select count(*) from public.support_requests r where r.status in ('open', 'in_progress', 'waiting_customer')),
      'urgent_open', (select count(*) from public.support_requests r where r.priority = 'urgent' and r.status in ('open', 'in_progress'))),
    'not_observable_here', jsonb_build_array('r2_storage', 'cloudflare_queues', 'worker_uptime', 'cron_trigger_schedule')
  ) into result;
  return result;
end;
$$;

-- ----------------------------------------------------------------------------- users
create function public.platform_list_users(p_search text default null, p_limit integer default 100)
returns table (
  user_id uuid, email text, created_at timestamptz, last_sign_in_at timestamptz,
  email_confirmed boolean, banned_until timestamptz, is_platform_admin boolean,
  organizations jsonb, condominium_roles jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  needle text := lower(nullif(btrim(p_search), ''));
begin
  perform habitta_internal.require_platform_admin();
  return query
    select u.id, lower(u.email)::text, u.created_at, u.last_sign_in_at, u.email_confirmed_at is not null,
           u.banned_until,
           exists (select 1 from public.platform_admins pa where pa.user_id = u.id),
           coalesce((select jsonb_agg(jsonb_build_object('organization_id', o.id, 'name', o.name,
                       'role', om.role, 'account_type', o.account_type) order by o.name)
                     from public.organization_memberships om join public.organizations o on o.id = om.organization_id
                     where om.user_id = u.id), '[]'::jsonb),
           coalesce((select jsonb_agg(jsonb_build_object('condominium_id', c.id, 'name', c.name,
                       'organization_id', c.organization_id, 'role', cm.role) order by c.name)
                     from public.condominium_memberships cm join public.condominiums c on c.id = cm.condominium_id
                     where cm.user_id = u.id), '[]'::jsonb)
    from auth.users u
    where needle is null
       or lower(u.email) like '%' || needle || '%'
       or exists (select 1 from public.organization_memberships om join public.organizations o on o.id = om.organization_id
                  where om.user_id = u.id and lower(o.name) like '%' || needle || '%')
    order by u.created_at desc
    limit least(greatest(coalesce(p_limit, 100), 1), 500);
end;
$$;

-- Server-side helper the Worker calls before an account action; records the action in the audit.
create function public.platform_authorize_user_action(p_user uuid, p_action text, p_reason text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_email text;
begin
  perform habitta_internal.require_platform_admin();
  if p_action not in ('password_recovery', 'suspend', 'reactivate') then
    raise exception 'unsupported user action' using errcode = '22023';
  end if;
  if p_user = auth.uid() and p_action = 'suspend' then
    raise exception 'you cannot suspend your own account' using errcode = '42501';
  end if;
  if p_action = 'suspend' and exists (select 1 from public.platform_admins pa where pa.user_id = p_user) then
    raise exception 'platform administrators cannot be suspended here' using errcode = '42501';
  end if;
  select lower(u.email) into target_email from auth.users u where u.id = p_user;
  if target_email is null then
    raise exception 'user not found' using errcode = 'P0002';
  end if;
  perform habitta_internal.record_platform_audit('users.' || p_action, 'user', p_user::text, null,
    target_email, jsonb_build_object('reason', nullif(btrim(p_reason), '')));
  return target_email;
end;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.create_support_request(uuid, text, text, text)',
    'public.list_my_support_requests()',
    'public.get_support_request_thread(uuid)',
    'public.add_support_request_message(uuid, text, boolean)',
    'public.platform_list_support_requests(text, text, integer)',
    'public.platform_get_support_request(uuid)',
    'public.platform_update_support_request(uuid, text, text, text, boolean, text)',
    'public.platform_save_message_template(uuid, text, text, text)',
    'public.platform_list_message_templates()',
    'public.platform_save_announcement(uuid, text, text, text, text, uuid, uuid, timestamptz)',
    'public.platform_publish_announcement(uuid)',
    'public.platform_withdraw_announcement(uuid)',
    'public.platform_list_announcements()',
    'public.get_my_platform_announcements()',
    'public.mark_platform_announcement_read(uuid)',
    'public.platform_get_health()',
    'public.platform_list_users(text, integer)',
    'public.platform_authorize_user_action(uuid, text, text)'
  ] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end;
$$;

-- The website form is the only anonymous entry point; the Worker calls it with the anon key.
revoke all on function public.submit_demo_request(text, text, text, text, integer, text) from public;
grant execute on function public.submit_demo_request(text, text, text, text, integer, text) to anon, service_role;
