-- Epic #515 Release C2, point 13: governed application of a unit's credit (saldo a favor).
--
-- Model
--   * A unit's available credit is the existing pool of ledger entries without a charge
--     (`receivable_item_id is null`): unapplied payment remainders, opening credits and their
--     reversals (HAB-519). This migration does not create a second balance.
--   * Applying credit is a reclassification inside the receivables subledger, never income: it
--     writes one debit on the pool and one credit on the charge, both `credit_application`, both
--     pointing at the application. No payment, receipt or treasury movement is created.
--   * An application is proposed by receivables staff, approved by an independent approver under
--     the same rules as payments (HAB-629), and nobody approves an application that benefits them.
--   * Correcting an applied credit is a compensating reversal of both legs; nothing is updated or
--     deleted. Reversing a payment whose remainder has been applied, or a charge that received
--     credit, is refused until the application is reversed first.
--   * Cross-currency application is possible only when the condominium enabled approved rates and
--     an approved, still valid rate exists (M1/M2); remainders stay in the credit's currency (M3).
--
-- Accounting readiness: every leg carries `credit_application_id`, so a future double-entry
-- journal can post the reclassification (customer advances -> receivables) from its source
-- document without inferring it. See docs/architecture/c2-financial-model.md.

-- ---------------------------------------------------------------------------------------------
-- M2: official rate sources by country (data, not code) and per-currency validity
-- ---------------------------------------------------------------------------------------------
create table public.exchange_rate_sources (
  code text primary key check (code ~ '^[A-Z0-9_]{2,32}$'),
  country_code text not null check (country_code ~ '^[A-Z]{2}$'),
  currency_code text not null check (currency_code ~ '^[A-Z]{3}$'),
  name text not null check (char_length(trim(name)) between 2 and 160),
  is_official boolean not null default true,
  default_max_age_days smallint not null check (default_max_age_days between 0 and 31),
  created_at timestamptz not null default now()
);

insert into public.exchange_rate_sources (
  code, country_code, currency_code, name, is_official, default_max_age_days
) values ('BCV', 'VE', 'VES', 'Banco Central de Venezuela', true, 1)
on conflict (code) do nothing;

alter table public.exchange_rate_sources enable row level security;
create policy exchange_rate_sources_read on public.exchange_rate_sources
  for select to authenticated using (true);
grant select on public.exchange_rate_sources to authenticated;

create table public.condominium_currency_rate_rules (
  condominium_id uuid not null references public.condominiums(id) on delete cascade,
  currency_code text not null check (currency_code ~ '^[A-Z]{3}$'),
  source_code text references public.exchange_rate_sources(code),
  max_age_days smallint not null check (max_age_days between 0 and 31),
  updated_by uuid not null references auth.users(id),
  updated_at timestamptz not null default now(),
  primary key (condominium_id, currency_code)
);

alter table public.condominium_currency_rate_rules enable row level security;
create policy currency_rate_rules_read on public.condominium_currency_rate_rules
  for select using (public.can_read_receivables(condominium_id));
grant select on public.condominium_currency_rate_rules to authenticated;

-- How old an approved rate between two currencies may be: the condominium's own rule for either
-- currency, else the official source's default for it, else the policy-wide limit.
create or replace function public.exchange_rate_max_age_days(target uuid, from_code text, to_code text)
returns smallint
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select coalesce(
    (select min(r.max_age_days) from public.condominium_currency_rate_rules r
      where r.condominium_id = target and r.currency_code in (from_code, to_code)),
    (select min(s.default_max_age_days)
      from public.condominium_currency_policies p
      join public.exchange_rate_sources s on s.code = upper(p.default_rate_source)
      where p.condominium_id = target and s.currency_code in (from_code, to_code)),
    (select p.max_rate_age_days from public.condominium_currency_policies p
      where p.condominium_id = target),
    0
  )::smallint;
$$;

create or replace function public.configure_currency_rate_rule(
  target uuid,
  target_currency text,
  target_source text,
  target_max_age_days smallint
)
returns public.condominium_currency_rate_rules
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_currency_code text := upper(trim(coalesce(target_currency, '')));
  v_source_code text := nullif(upper(trim(coalesce(target_source, ''))), '');
  saved public.condominium_currency_rate_rules;
begin
  if auth.uid() is null or not public.can_manage_receivables(target) then
    raise exception using errcode = '42501', message = 'permission denied';
  end if;
  if v_currency_code !~ '^[A-Z]{3}$' or target_max_age_days is null or target_max_age_days not between 0 and 31
    or (v_source_code is not null and not exists (
      select 1 from public.exchange_rate_sources s where s.code = v_source_code and s.currency_code = v_currency_code
    ))
  then
    raise exception using errcode = 'P0001', message = 'invalid currency rate rule';
  end if;

  insert into public.condominium_currency_rate_rules (
    condominium_id, currency_code, source_code, max_age_days, updated_by
  ) values (target, v_currency_code, v_source_code, target_max_age_days, auth.uid())
  on conflict (condominium_id, currency_code) do update
    set source_code = excluded.source_code,
        max_age_days = excluded.max_age_days,
        updated_by = excluded.updated_by,
        updated_at = now()
  returning * into saved;
  return saved;
end;
$$;

-- Payments follow the same validity rule as credit applications (HAB-186 body, one line changed).
create or replace function public.enforce_approved_payment_exchange_rate()
returns trigger
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  policy public.condominium_currency_policies;
  approved public.condominium_exchange_rates;
  payment_row public.payments;
begin
  if new.payment_currency_code = new.receivable_currency_code then
    new.exchange_rate_id := null;
    return new;
  end if;

  select * into policy
  from public.condominium_currency_policies
  where condominium_id = new.condominium_id;

  if policy.condominium_id is null or policy.conversion_mode <> 'approved_rates_only' then
    raise exception 'cross-currency allocation requires approved-rate policy';
  end if;
  if not new.payment_currency_code = any(policy.accepted_currency_codes)
    or not new.receivable_currency_code = any(policy.accepted_currency_codes)
  then
    raise exception 'allocation currency is not accepted by condominium policy';
  end if;

  select * into payment_row from public.payments where id = new.payment_id;

  select * into approved
  from public.condominium_exchange_rates r
  where r.condominium_id = new.condominium_id
    and r.from_currency_code = new.payment_currency_code
    and r.to_currency_code = new.receivable_currency_code
    and r.status = 'approved'
    and r.rate = new.receivable_per_payment_rate
    and r.source = coalesce(new.fx_rate_source, '')
    and r.rate_at = new.fx_rate_at
    and r.effective_on <= payment_row.payment_date
    and payment_row.payment_date - r.effective_on <= public.exchange_rate_max_age_days(
      new.condominium_id, new.payment_currency_code, new.receivable_currency_code
    )
    and (new.exchange_rate_id is null or r.id = new.exchange_rate_id)
  order by r.effective_on desc, r.created_at desc
  limit 1;

  if approved.id is null then
    raise exception 'cross-currency allocation must use an approved exchange-rate snapshot';
  end if;

  new.exchange_rate_id := approved.id;
  new.receivable_per_payment_rate := approved.rate;
  new.fx_rate_source := approved.source;
  new.fx_rate_at := approved.rate_at;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Point 13: requests, applications and their audit trail
-- ---------------------------------------------------------------------------------------------
create table public.credit_application_requests (
  id uuid primary key default gen_random_uuid(),
  condominium_id uuid not null references public.condominiums(id) on delete cascade,
  unit_id uuid not null,
  currency_code text not null check (currency_code ~ '^[A-Z]{3}$'),
  note text check (note is null or char_length(note) <= 500),
  status text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  requested_by uuid not null references auth.users(id),
  requested_at timestamptz not null default now(),
  resolved_by uuid references auth.users(id),
  resolved_at timestamptz,
  resolution_note text check (resolution_note is null or char_length(resolution_note) <= 500),
  unique (id, condominium_id),
  foreign key (unit_id, condominium_id) references public.units(id, condominium_id),
  check ((status = 'open') = (resolved_at is null))
);

create unique index credit_application_requests_one_open
  on public.credit_application_requests (unit_id, currency_code) where status = 'open';

-- One row per proposal. (condominium_id, idempotency_key) is unique, so the same key can never
-- create two proposals, even from concurrent sessions; the fingerprint of the request decides
-- whether a repeated key is the same request (return it) or a different one (refuse it).
create table public.credit_application_proposals (
  id uuid primary key,
  condominium_id uuid not null references public.condominiums(id) on delete cascade,
  unit_id uuid not null,
  credit_currency_code text not null check (credit_currency_code ~ '^[A-Z]{3}$'),
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 180),
  request_fingerprint text not null check (request_fingerprint ~ '^[0-9a-f]{32}$'),
  proposed_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique (condominium_id, idempotency_key),
  unique (id, condominium_id),
  foreign key (unit_id, condominium_id) references public.units(id, condominium_id)
);

create table public.credit_applications (
  id uuid primary key default gen_random_uuid(),
  condominium_id uuid not null references public.condominiums(id) on delete cascade,
  proposal_id uuid not null,
  unit_id uuid not null,
  receivable_item_id uuid not null,
  request_id uuid,
  credit_currency_code text not null check (credit_currency_code ~ '^[A-Z]{3}$'),
  credit_amount numeric(18, 2) not null check (credit_amount > 0),
  receivable_currency_code text not null check (receivable_currency_code ~ '^[A-Z]{3}$'),
  receivable_amount numeric(18, 2) not null check (receivable_amount > 0),
  exchange_rate_id uuid,
  receivable_per_credit_rate numeric(24, 10) check (receivable_per_credit_rate is null or receivable_per_credit_rate > 0),
  status text not null default 'pending_approval'
    check (status in ('pending_approval', 'applied', 'rejected', 'cancelled', 'reversed')),
  proposed_by uuid not null references auth.users(id),
  proposed_by_administrator boolean not null,
  proposed_at timestamptz not null default now(),
  decided_by uuid references auth.users(id),
  decided_at timestamptz,
  decision_reason text check (decision_reason is null or char_length(decision_reason) <= 1000),
  reversed_by uuid references auth.users(id),
  reversed_at timestamptz,
  reversal_reason text check (reversal_reason is null or char_length(reversal_reason) <= 1000),
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 180),
  unique (id, condominium_id),
  unique (proposal_id, receivable_item_id),
  foreign key (proposal_id, condominium_id)
    references public.credit_application_proposals(id, condominium_id),
  foreign key (unit_id, condominium_id) references public.units(id, condominium_id),
  foreign key (receivable_item_id, condominium_id, unit_id, receivable_currency_code)
    references public.receivable_items(id, condominium_id, unit_id, currency_code),
  foreign key (request_id, condominium_id)
    references public.credit_application_requests(id, condominium_id),
  foreign key (exchange_rate_id, condominium_id)
    references public.condominium_exchange_rates(id, condominium_id),
  check (
    (credit_currency_code = receivable_currency_code and exchange_rate_id is null
      and receivable_per_credit_rate is null and credit_amount = receivable_amount)
    or (credit_currency_code <> receivable_currency_code and exchange_rate_id is not null
      and receivable_per_credit_rate is not null)
  ),
  check ((status in ('applied', 'rejected', 'cancelled', 'reversed')) = (decided_at is not null)),
  check ((status = 'reversed') = (reversed_at is not null))
);

create index credit_applications_unit on public.credit_applications (unit_id, status);
create index credit_applications_proposal on public.credit_applications (proposal_id);

alter table public.receivable_ledger_entries
  add column if not exists credit_application_id uuid references public.credit_applications(id);
create index if not exists receivable_ledger_entries_credit_application
  on public.receivable_ledger_entries (credit_application_id)
  where credit_application_id is not null;

create table public.credit_application_events (
  id uuid primary key default gen_random_uuid(),
  condominium_id uuid not null references public.condominiums(id) on delete cascade,
  proposal_id uuid,
  request_id uuid,
  unit_id uuid not null,
  event_type text not null check (event_type in (
    'requested', 'request_dismissed', 'proposed', 'approved', 'rejected', 'cancelled', 'reversed'
  )),
  actor_user_id uuid not null references auth.users(id),
  reason text check (reason is null or char_length(reason) <= 1000),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index credit_application_events_unit on public.credit_application_events (unit_id, created_at);

-- Financial columns never change once proposed; the status only moves forward.
create or replace function public.credit_application_guard()
returns trigger
language plpgsql
as $$
begin
  -- A condominium purge (HAB-322) is the only deletion path.
  if tg_op = 'DELETE' and public.is_condominium_purge_authorized(old.condominium_id) then
    return old;
  end if;
  if tg_op = 'DELETE' then
    raise exception 'credit applications cannot be deleted';
  end if;
  if (new.condominium_id, new.proposal_id, new.unit_id, new.receivable_item_id, new.request_id,
      new.credit_currency_code, new.credit_amount, new.receivable_currency_code,
      new.receivable_amount, new.exchange_rate_id, new.receivable_per_credit_rate,
      new.proposed_by, new.proposed_by_administrator, new.proposed_at, new.idempotency_key)
    is distinct from
     (old.condominium_id, old.proposal_id, old.unit_id, old.receivable_item_id, old.request_id,
      old.credit_currency_code, old.credit_amount, old.receivable_currency_code,
      old.receivable_amount, old.exchange_rate_id, old.receivable_per_credit_rate,
      old.proposed_by, old.proposed_by_administrator, old.proposed_at, old.idempotency_key)
  then
    raise exception 'credit application financial data is immutable';
  end if;
  if not (
    (old.status = 'pending_approval' and new.status in ('applied', 'rejected', 'cancelled'))
    or (old.status = 'applied' and new.status = 'reversed')
  ) then
    raise exception 'invalid credit application transition';
  end if;
  return new;
end;
$$;

create trigger credit_applications_guard
  before update or delete on public.credit_applications
  for each row execute function public.credit_application_guard();

create or replace function public.credit_application_events_append_only()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' and public.is_condominium_purge_authorized(old.condominium_id) then
    return old;
  end if;
  raise exception '% records are append-only', tg_table_name;
end;
$$;

create trigger credit_application_events_append_only
  before update or delete on public.credit_application_events
  for each row execute function public.credit_application_events_append_only();

create trigger credit_application_proposals_append_only
  before update or delete on public.credit_application_proposals
  for each row execute function public.credit_application_events_append_only();

alter table public.credit_application_requests enable row level security;
alter table public.credit_applications enable row level security;
alter table public.credit_application_events enable row level security;
alter table public.credit_application_proposals enable row level security;
create policy credit_application_proposals_read on public.credit_application_proposals
  for select using (public.can_read_financial_unit(unit_id));

create policy credit_application_requests_read on public.credit_application_requests
  for select using (public.can_read_financial_unit(unit_id));
create policy credit_applications_read on public.credit_applications
  for select using (public.can_read_financial_unit(unit_id));
create policy credit_application_events_read on public.credit_application_events
  for select using (public.can_read_receivables(condominium_id));

revoke insert, update, delete on public.credit_application_requests, public.credit_applications,
  public.credit_application_events, public.credit_application_proposals from authenticated, anon;
grant select on public.credit_application_requests, public.credit_applications,
  public.credit_application_events, public.credit_application_proposals to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------------------------

-- The unit's credit pool in one currency: the same rows get_unit_credit_balances sums.
create or replace function public.unit_available_credit(target_unit uuid, target_currency text)
returns numeric
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select coalesce(sum(case e.direction when 'credit' then e.amount else -e.amount end), 0)::numeric(18, 2)
  from public.receivable_ledger_entries e
  where e.unit_id = target_unit
    and e.currency_code = target_currency
    and e.receivable_item_id is null;
$$;

create or replace function public.receivable_item_outstanding(target_item uuid)
returns numeric
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select coalesce(sum(case e.direction when 'debit' then e.amount else -e.amount end), 0)::numeric(18, 2)
  from public.receivable_ledger_entries e
  where e.receivable_item_id = target_item;
$$;

-- Whether a user benefits from a unit's balance: an active owner or occupant of it today.
create or replace function public.is_unit_financial_beneficiary(target_unit uuid, target_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select target_user is not null and (
    exists (
      select 1 from public.unit_owners o
      join public.people p on p.id = o.person_id
      where o.unit_id = target_unit
        and p.auth_user_id = target_user
        and o.starts_at <= current_date
        and (o.ends_at is null or o.ends_at >= current_date)
    )
    or exists (
      select 1 from public.unit_occupancies o
      join public.people p on p.id = o.person_id
      where o.unit_id = target_unit
        and p.auth_user_id = target_user
        and o.starts_at <= current_date
        and (o.ends_at is null or o.ends_at >= current_date)
    )
  );
$$;

-- A resident who can ask for their own unit's credit to be applied: an active owner, or an
-- owner-occupant, of the unit (a tenant does not act on the owner's money).
create or replace function public.can_request_unit_credit_application(target_unit uuid)
returns boolean
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select exists (
    select 1 from public.unit_owners o
    join public.people p on p.id = o.person_id
    where o.unit_id = target_unit
      and p.auth_user_id = auth.uid()
      and p.status = 'active'
      and o.starts_at <= current_date
      and (o.ends_at is null or o.ends_at >= current_date)
  ) or exists (
    select 1 from public.unit_occupancies o
    join public.people p on p.id = o.person_id
    where o.unit_id = target_unit
      and p.auth_user_id = auth.uid()
      and p.status = 'active'
      and o.occupancy_type = 'owner_occupant'
      and o.starts_at <= current_date
      and (o.ends_at is null or o.ends_at >= current_date)
  );
$$;

-- Approval rule: the payment rules (HAB-455/629) applied to the proposer, plus the self-benefit
-- prohibition. Returns null when the approver may approve.
create or replace function public.credit_application_block_reason(
  target uuid,
  target_unit uuid,
  proposer uuid,
  proposer_was_administrator boolean,
  approver uuid
)
returns text
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
begin
  if approver is null then
    return 'approval denied';
  end if;
  if public.is_unit_financial_beneficiary(target_unit, approver) then
    return 'self-benefit approval forbidden';
  end if;
  return public.payment_approval_block_reason(target, proposer, proposer_was_administrator, approver);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Resident request
-- ---------------------------------------------------------------------------------------------
create or replace function public.request_credit_application(
  target uuid,
  target_unit uuid,
  target_currency text,
  request_note text default null
)
returns public.credit_application_requests
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_currency_code text := upper(coalesce(target_currency, ''));
  created public.credit_application_requests;
begin
  if auth.uid() is null
    or not exists (select 1 from public.units u where u.id = target_unit and u.condominium_id = target and u.status = 'active')
    or not (public.can_request_unit_credit_application(target_unit) or public.can_manage_receivables(target))
  then
    raise exception using errcode = '42501', message = 'credit request denied';
  end if;
  if v_currency_code !~ '^[A-Z]{3}$' or char_length(coalesce(request_note, '')) > 500 then
    raise exception using errcode = 'P0001', message = 'invalid credit request';
  end if;
  if public.unit_available_credit(target_unit, v_currency_code) <= 0 then
    raise exception using errcode = 'P0001', message = 'no credit available';
  end if;

  select * into created from public.credit_application_requests r
  where r.unit_id = target_unit and r.currency_code = v_currency_code and r.status = 'open';
  if created.id is not null then
    return created;
  end if;

  insert into public.credit_application_requests (condominium_id, unit_id, currency_code, note, requested_by)
  values (target, target_unit, v_currency_code, nullif(trim(coalesce(request_note, '')), ''), auth.uid())
  returning * into created;

  insert into public.credit_application_events (condominium_id, request_id, unit_id, event_type, actor_user_id, reason)
  values (target, created.id, target_unit, 'requested', auth.uid(), created.note);
  return created;
end;
$$;

create or replace function public.dismiss_credit_application_request(
  target uuid,
  target_request uuid,
  reason text
)
returns public.credit_application_requests
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  request_row public.credit_application_requests;
begin
  if auth.uid() is null or not public.can_manage_receivables(target) then
    raise exception using errcode = '42501', message = 'credit request denied';
  end if;
  if coalesce(trim(reason), '') = '' or char_length(reason) > 500 then
    raise exception using errcode = 'P0001', message = 'reason required';
  end if;
  update public.credit_application_requests
  set status = 'dismissed', resolved_by = auth.uid(), resolved_at = now(), resolution_note = trim(reason)
  where id = target_request and condominium_id = target and status = 'open'
  returning * into request_row;
  if request_row.id is null then
    raise exception using errcode = 'P0001', message = 'credit request unavailable';
  end if;
  insert into public.credit_application_events (condominium_id, request_id, unit_id, event_type, actor_user_id, reason)
  values (target, request_row.id, request_row.unit_id, 'request_dismissed', auth.uid(), trim(reason));
  return request_row;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Suggestion: oldest debt first, same currency, never above the available credit (C1)
-- ---------------------------------------------------------------------------------------------
create or replace function public.suggest_credit_application(
  target uuid,
  target_unit uuid,
  target_currency text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  v_currency_code text := upper(coalesce(target_currency, ''));
  available numeric(18, 2);
  pending numeric(18, 2);
  remaining numeric(18, 2);
  row_data record;
  suggestion jsonb := '[]'::jsonb;
  v_suggested_amount numeric(18, 2);
begin
  if auth.uid() is null
    or not exists (select 1 from public.units u where u.id = target_unit and u.condominium_id = target)
    or not public.can_read_financial_unit(target_unit)
  then
    raise exception using errcode = '42501', message = 'credit access denied';
  end if;

  available := public.unit_available_credit(target_unit, v_currency_code);
  select coalesce(sum(a.credit_amount), 0) into pending
  from public.credit_applications a
  where a.unit_id = target_unit and a.credit_currency_code = v_currency_code and a.status = 'pending_approval';
  remaining := greatest(available - pending, 0);

  for row_data in
    select b.id, b.description, b.issue_date, b.due_date, b.currency_code,
      b.outstanding_amount::numeric as outstanding,
      public.receivable_aging_date(b.due_date, b.issue_date, i.item_type) as aging_date
    from public.receivable_balances b
    join public.receivable_items i on i.id = b.id
    where b.unit_id = target_unit
      and b.condominium_id = target
      and b.currency_code = v_currency_code
      and b.status not in ('settled', 'reversed')
      and b.outstanding_amount::numeric > 0
    order by public.receivable_aging_date(b.due_date, b.issue_date, i.item_type) asc nulls last,
      b.issue_date asc, b.created_at asc, b.id asc
  loop
    v_suggested_amount := least(row_data.outstanding, remaining);
    suggestion := suggestion || jsonb_build_array(jsonb_build_object(
      'receivable_item_id', row_data.id,
      'description', row_data.description,
      'issue_date', row_data.issue_date,
      'due_date', row_data.due_date,
      'currency_code', row_data.currency_code,
      'outstanding_amount', to_char(row_data.outstanding, 'FM999999999999990.00'),
      'overdue', row_data.aging_date is not null and row_data.aging_date < current_date,
      'suggested_amount', to_char(greatest(v_suggested_amount, 0), 'FM999999999999990.00')
    ));
    remaining := remaining - greatest(v_suggested_amount, 0);
  end loop;

  return jsonb_build_object(
    'unit_id', target_unit,
    'currency_code', v_currency_code,
    'available_credit', to_char(available, 'FM999999999999990.00'),
    'pending_credit', to_char(pending, 'FM999999999999990.00'),
    'items', suggestion
  );
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Proposal (manual, by receivables staff)
-- ---------------------------------------------------------------------------------------------
create or replace function public.propose_credit_application(
  target uuid,
  target_unit uuid,
  target_currency text,
  allocations jsonb,
  request_key text,
  target_request uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_currency_code text := upper(coalesce(target_currency, ''));
  proposal uuid := gen_random_uuid();
  existing_proposal public.credit_application_proposals;
  fingerprint text;
  allocation jsonb;
  item public.receivable_items;
  outstanding numeric(18, 2);
  receivable_value numeric(18, 2);
  credit_value numeric(18, 2);
  rate_row public.condominium_exchange_rates;
  policy public.condominium_currency_policies;
  requested_total numeric(18, 2) := 0;
  pending numeric(18, 2);
  request_row public.credit_application_requests;
begin
  if auth.uid() is null or not public.can_manage_receivables(target) then
    raise exception using errcode = '42501', message = 'credit application denied';
  end if;
  if v_currency_code !~ '^[A-Z]{3}$' or coalesce(char_length(request_key), 0) not between 8 and 180
    or jsonb_typeof(allocations) <> 'array' or jsonb_array_length(allocations) not between 1 and 100
  then
    raise exception using errcode = 'P0001', message = 'invalid credit application';
  end if;
  if not exists (select 1 from public.units u where u.id = target_unit and u.condominium_id = target and u.status = 'active') then
    raise exception using errcode = 'P0001', message = 'invalid credit application';
  end if;

  for allocation in select value from jsonb_array_elements(allocations) loop
    if jsonb_typeof(allocation) <> 'object'
      or coalesce(allocation->>'receivable_item_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(allocation->>'receivable_amount', '') !~ '^[0-9]+([.][0-9]{1,2})?$'
      or (allocation ? 'exchange_rate_id' and allocation->>'exchange_rate_id' is not null
        and allocation->>'exchange_rate_id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    then
      raise exception using errcode = 'P0001', message = 'invalid credit application';
    end if;
  end loop;
  if exists (
    select 1 from jsonb_array_elements(allocations) x
    group by lower(x->>'receivable_item_id') having count(*) > 1
  ) then
    raise exception using errcode = 'P0001', message = 'invalid credit application';
  end if;

  -- Serialize every decision about this unit's credit BEFORE reading anything that depends on
  -- it: the idempotency key, pending proposals and the available credit.
  perform 1 from public.units u where u.id = target_unit for update;

  fingerprint := md5(jsonb_build_object(
    'unit', target_unit,
    'currency', v_currency_code,
    'request', target_request,
    'allocations', (
      select jsonb_agg(jsonb_build_object(
          'item', lower(x->>'receivable_item_id'),
          'amount', to_char((x->>'receivable_amount')::numeric(18, 2), 'FM999999999999990.00'),
          'rate', lower(x->>'exchange_rate_id')
        ) order by lower(x->>'receivable_item_id'))
      from jsonb_array_elements(allocations) x
    )
  )::text);

  insert into public.credit_application_proposals (
    id, condominium_id, unit_id, credit_currency_code, idempotency_key, request_fingerprint, proposed_by
  ) values (proposal, target, target_unit, v_currency_code, request_key, fingerprint, auth.uid())
  on conflict (condominium_id, idempotency_key) do nothing;
  if not found then
    select * into existing_proposal from public.credit_application_proposals p
    where p.condominium_id = target and p.idempotency_key = request_key;
    if existing_proposal.request_fingerprint <> fingerprint then
      raise exception using errcode = 'P0001', message = 'idempotency key reused with different request';
    end if;
    return jsonb_build_object(
      'proposal_id', existing_proposal.id,
      'idempotent', true,
      'status', (select a.status from public.credit_applications a where a.proposal_id = existing_proposal.id order by a.id limit 1)
    );
  end if;

  if target_request is not null then
    select * into request_row from public.credit_application_requests r
    where r.id = target_request and r.condominium_id = target and r.unit_id = target_unit
      and r.currency_code = v_currency_code and r.status = 'open';
    if request_row.id is null then
      raise exception using errcode = 'P0001', message = 'credit request unavailable';
    end if;
  end if;

  for allocation in select value from jsonb_array_elements(allocations) loop
    select * into item from public.receivable_items i
    where i.id = (allocation->>'receivable_item_id')::uuid
      and i.condominium_id = target and i.unit_id = target_unit and i.lifecycle_status = 'active';
    if item.id is null then
      raise exception using errcode = 'P0001', message = 'receivable unavailable';
    end if;

    receivable_value := (allocation->>'receivable_amount')::numeric(18, 2);
    outstanding := public.receivable_item_outstanding(item.id) - coalesce((
      select sum(a.receivable_amount) from public.credit_applications a
      where a.receivable_item_id = item.id and a.status = 'pending_approval'
    ), 0);
    if receivable_value <= 0 or receivable_value > outstanding then
      raise exception using errcode = 'P0001', message = 'credit exceeds receivable balance';
    end if;

    rate_row := null;
    if item.currency_code = v_currency_code then
      credit_value := receivable_value;
    else
      select * into policy from public.condominium_currency_policies p where p.condominium_id = target;
      if policy.condominium_id is null or policy.conversion_mode <> 'approved_rates_only'
        or not v_currency_code = any(policy.accepted_currency_codes)
        or not item.currency_code = any(policy.accepted_currency_codes)
      then
        raise exception using errcode = 'P0001', message = 'currency conversion disabled';
      end if;
      select * into rate_row from public.condominium_exchange_rates r
      where r.condominium_id = target
        and r.from_currency_code = v_currency_code
        and r.to_currency_code = item.currency_code
        and r.status = 'approved'
        and r.effective_on <= current_date
        and current_date - r.effective_on <= public.exchange_rate_max_age_days(target, v_currency_code, item.currency_code)
        and (allocation->>'exchange_rate_id' is null or r.id = (allocation->>'exchange_rate_id')::uuid)
      order by r.effective_on desc, r.created_at desc
      limit 1;
      if rate_row.id is null then
        raise exception using errcode = 'P0001', message = 'approved exchange rate required';
      end if;
      credit_value := round(receivable_value / rate_row.rate, 2);
      if credit_value <= 0 then
        raise exception using errcode = 'P0001', message = 'invalid credit application';
      end if;
    end if;

    insert into public.credit_applications (
      condominium_id, proposal_id, unit_id, receivable_item_id, request_id,
      credit_currency_code, credit_amount, receivable_currency_code, receivable_amount,
      exchange_rate_id, receivable_per_credit_rate, proposed_by, proposed_by_administrator,
      idempotency_key
    ) values (
      target, proposal, target_unit, item.id, target_request,
      v_currency_code, credit_value, item.currency_code, receivable_value,
      rate_row.id, rate_row.rate, auth.uid(), public.is_condominium_administrator(target, auth.uid()),
      request_key
    );
    requested_total := requested_total + credit_value;
  end loop;

  select coalesce(sum(a.credit_amount), 0) into pending
  from public.credit_applications a
  where a.unit_id = target_unit and a.credit_currency_code = v_currency_code and a.status = 'pending_approval';
  if pending > public.unit_available_credit(target_unit, v_currency_code) then
    raise exception using errcode = 'P0001', message = 'credit exceeds available balance';
  end if;

  insert into public.credit_application_events (condominium_id, proposal_id, request_id, unit_id, event_type, actor_user_id, metadata)
  values (target, proposal, target_request, target_unit, 'proposed', auth.uid(),
    jsonb_build_object('currency_code', v_currency_code, 'credit_amount', to_char(requested_total, 'FM999999999999990.00'),
      'items', jsonb_array_length(allocations)));

  return jsonb_build_object(
    'proposal_id', proposal,
    'credit_amount', to_char(requested_total, 'FM999999999999990.00'),
    'currency_code', v_currency_code,
    'status', 'pending_approval',
    'approval_requirement', public.credit_application_block_reason(
      target, target_unit, auth.uid(), public.is_condominium_administrator(target, auth.uid()), auth.uid()
    )
  );
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Approval: the only place credit leaves the pool (C3/C4)
-- ---------------------------------------------------------------------------------------------
create or replace function public.approve_credit_application(target uuid, target_proposal uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  first_row public.credit_applications;
  application public.credit_applications;
  v_block_reason text;
  outstanding numeric(18, 2);
  rate_row public.condominium_exchange_rates;
  policy public.condominium_currency_policies;
  applied_total numeric(18, 2) := 0;
  currency_row record;
begin
  if auth.uid() is null or not public.can_review_payments(target) then
    raise exception using errcode = '42501', message = 'approval denied';
  end if;

  select * into first_row from public.credit_applications a
  where a.proposal_id = target_proposal and a.condominium_id = target
  order by a.id limit 1;
  if first_row.id is null then
    raise exception using errcode = 'P0001', message = 'credit application not found';
  end if;

  perform 1 from public.units u where u.id = first_row.unit_id for update;
  perform 1 from public.credit_applications a where a.proposal_id = target_proposal for update;

  if not exists (select 1 from public.credit_applications a where a.proposal_id = target_proposal and a.status = 'pending_approval') then
    if exists (select 1 from public.credit_applications a where a.proposal_id = target_proposal and a.status = 'applied') then
      return jsonb_build_object('proposal_id', target_proposal, 'status', 'applied', 'idempotent', true);
    end if;
    raise exception using errcode = 'P0001', message = 'invalid credit application status';
  end if;

  v_block_reason := public.credit_application_block_reason(
    target, first_row.unit_id, first_row.proposed_by, first_row.proposed_by_administrator, auth.uid()
  );
  if v_block_reason is not null then
    raise exception using errcode = '42501', message = v_block_reason;
  end if;

  -- The pool must still cover the whole proposal at the moment it is applied.
  for currency_row in
    select a.credit_currency_code as code, sum(a.credit_amount) as total
    from public.credit_applications a
    where a.proposal_id = target_proposal and a.status = 'pending_approval'
    group by a.credit_currency_code
  loop
    if currency_row.total > public.unit_available_credit(first_row.unit_id, currency_row.code) then
      raise exception using errcode = 'P0001', message = 'credit exceeds available balance';
    end if;
  end loop;

  for application in
    select * from public.credit_applications a
    where a.proposal_id = target_proposal and a.status = 'pending_approval'
    order by a.id
  loop
    perform 1 from public.receivable_items i where i.id = application.receivable_item_id for update;
    if not exists (select 1 from public.receivable_items i where i.id = application.receivable_item_id and i.lifecycle_status = 'active') then
      raise exception using errcode = 'P0001', message = 'receivable unavailable';
    end if;
    outstanding := public.receivable_item_outstanding(application.receivable_item_id);
    if application.receivable_amount > outstanding then
      raise exception using errcode = 'P0001', message = 'credit exceeds receivable balance';
    end if;
    -- Precision: both legs are whole cents.
    if application.credit_amount <> round(application.credit_amount, 2)
      or application.receivable_amount <> round(application.receivable_amount, 2)
    then
      raise exception using errcode = 'P0001', message = 'invalid credit application';
    end if;
    if application.credit_currency_code <> application.receivable_currency_code then
      -- A proposal that was valid when made is approved only if today's policy still allows it.
      select * into policy from public.condominium_currency_policies p where p.condominium_id = target;
      if policy.condominium_id is null or policy.conversion_mode <> 'approved_rates_only'
        or not application.credit_currency_code = any(policy.accepted_currency_codes)
        or not application.receivable_currency_code = any(policy.accepted_currency_codes)
      then
        raise exception using errcode = 'P0001', message = 'currency conversion disabled';
      end if;
      select * into rate_row from public.condominium_exchange_rates r
      where r.id = application.exchange_rate_id
        and r.condominium_id = target
        and r.status = 'approved'
        and r.from_currency_code = application.credit_currency_code
        and r.to_currency_code = application.receivable_currency_code
        and r.rate = application.receivable_per_credit_rate
        and r.effective_on <= current_date
        and current_date - r.effective_on <= public.exchange_rate_max_age_days(
          target, application.credit_currency_code, application.receivable_currency_code
        );
      if rate_row.id is null then
        raise exception using errcode = 'P0001', message = 'approved exchange rate expired';
      end if;
      if round(application.receivable_amount / rate_row.rate, 2) <> application.credit_amount then
        raise exception using errcode = 'P0001', message = 'invalid credit application';
      end if;
    elsif application.exchange_rate_id is not null or application.credit_amount <> application.receivable_amount then
      raise exception using errcode = 'P0001', message = 'invalid credit application';
    end if;

    insert into public.receivable_ledger_entries (
      condominium_id, unit_id, receivable_item_id, entry_type, direction, amount, currency_code,
      effective_date, description, source_id, credit_application_id, created_by
    ) values (
      target, application.unit_id, null, 'credit_application', 'debit', application.credit_amount,
      application.credit_currency_code, current_date, 'Aplicación de saldo a favor',
      application.proposal_id, application.id, auth.uid()
    ), (
      target, application.unit_id, application.receivable_item_id, 'credit_application', 'credit',
      application.receivable_amount, application.receivable_currency_code, current_date,
      'Saldo a favor aplicado', application.proposal_id, application.id, auth.uid()
    );

    update public.credit_applications
    set status = 'applied', decided_by = auth.uid(), decided_at = now()
    where id = application.id;
    applied_total := applied_total + application.credit_amount;
  end loop;

  update public.credit_application_requests
  set status = 'resolved', resolved_by = auth.uid(), resolved_at = now(),
      resolution_note = 'Saldo a favor aplicado'
  where id = first_row.request_id and status = 'open';

  insert into public.credit_application_events (condominium_id, proposal_id, request_id, unit_id, event_type, actor_user_id, metadata)
  values (target, target_proposal, first_row.request_id, first_row.unit_id, 'approved', auth.uid(),
    jsonb_build_object('credit_amount', to_char(applied_total, 'FM999999999999990.00')));

  return jsonb_build_object('proposal_id', target_proposal, 'status', 'applied',
    'credit_amount', to_char(applied_total, 'FM999999999999990.00'));
end;
$$;

-- Reject (another approver) or cancel (the proposer) a pending proposal. Nothing was posted.
create or replace function public.decline_credit_application(
  target uuid,
  target_proposal uuid,
  reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  first_row public.credit_applications;
  next_status text;
begin
  if auth.uid() is null or not public.can_review_payments(target) then
    raise exception using errcode = '42501', message = 'approval denied';
  end if;
  if coalesce(trim(reason), '') = '' or char_length(reason) > 1000 then
    raise exception using errcode = 'P0001', message = 'reason required';
  end if;
  select * into first_row from public.credit_applications a
  where a.proposal_id = target_proposal and a.condominium_id = target and a.status = 'pending_approval'
  order by a.id limit 1 for update;
  if first_row.id is null then
    raise exception using errcode = 'P0001', message = 'invalid credit application status';
  end if;
  next_status := case when first_row.proposed_by = auth.uid() then 'cancelled' else 'rejected' end;
  update public.credit_applications
  set status = next_status, decided_by = auth.uid(), decided_at = now(), decision_reason = trim(reason)
  where proposal_id = target_proposal and status = 'pending_approval';
  insert into public.credit_application_events (condominium_id, proposal_id, request_id, unit_id, event_type, actor_user_id, reason)
  values (target, target_proposal, first_row.request_id, first_row.unit_id, next_status, auth.uid(), trim(reason));
  return jsonb_build_object('proposal_id', target_proposal, 'status', next_status);
end;
$$;

-- Compensating reversal of an applied proposal: both legs are reversed, the credit returns.
create or replace function public.reverse_credit_application(
  target uuid,
  target_proposal uuid,
  reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  first_row public.credit_applications;
  entry public.receivable_ledger_entries;
begin
  if auth.uid() is null or not public.can_review_payments(target) then
    raise exception using errcode = '42501', message = 'reversal denied';
  end if;
  if coalesce(trim(reason), '') = '' or char_length(reason) > 1000 then
    raise exception using errcode = 'P0001', message = 'reason required';
  end if;
  select * into first_row from public.credit_applications a
  where a.proposal_id = target_proposal and a.condominium_id = target
  order by a.id limit 1;
  if first_row.id is null then
    raise exception using errcode = 'P0001', message = 'credit application not found';
  end if;
  perform 1 from public.units u where u.id = first_row.unit_id for update;
  perform 1 from public.credit_applications a where a.proposal_id = target_proposal for update;
  if not exists (select 1 from public.credit_applications a where a.proposal_id = target_proposal and a.status = 'applied') then
    if exists (select 1 from public.credit_applications a where a.proposal_id = target_proposal and a.status = 'reversed') then
      return jsonb_build_object('proposal_id', target_proposal, 'status', 'reversed', 'idempotent', true);
    end if;
    raise exception using errcode = 'P0001', message = 'invalid credit application status';
  end if;

  for entry in
    select e.* from public.receivable_ledger_entries e
    join public.credit_applications a on a.id = e.credit_application_id
    where a.proposal_id = target_proposal
      and a.status = 'applied'
      and e.entry_type = 'credit_application'
      and not exists (select 1 from public.receivable_ledger_entries r where r.reversal_of_entry_id = e.id)
    order by e.id
    for update of e
  loop
    insert into public.receivable_ledger_entries (
      condominium_id, unit_id, receivable_item_id, entry_type, direction, amount, currency_code,
      effective_date, description, reversal_of_entry_id, source_id, credit_application_id, created_by
    ) values (
      entry.condominium_id, entry.unit_id, entry.receivable_item_id, 'reversal',
      case entry.direction when 'debit' then 'credit'::public.ledger_direction else 'debit'::public.ledger_direction end,
      entry.amount, entry.currency_code, current_date, 'Reverso de aplicación: ' || trim(reason),
      entry.id, entry.source_id, entry.credit_application_id, auth.uid()
    );
  end loop;

  update public.credit_applications
  set status = 'reversed', reversed_by = auth.uid(), reversed_at = now(), reversal_reason = trim(reason)
  where proposal_id = target_proposal and status = 'applied';

  insert into public.credit_application_events (condominium_id, proposal_id, unit_id, event_type, actor_user_id, reason)
  values (target, target_proposal, first_row.unit_id, 'reversed', auth.uid(), trim(reason));
  return jsonb_build_object('proposal_id', target_proposal, 'status', 'reversed');
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Guards on the existing reversal flows (C3)
-- ---------------------------------------------------------------------------------------------

-- HAB-243 body plus: a charge that received applied credit is reversed only after that
-- application is reversed, so the credit returns to the pool instead of disappearing.
create or replace function public.reverse_receivable_item(target uuid,target_item uuid,reason text) returns jsonb language plpgsql security definer set search_path=public set row_security=off as $$
declare
  item public.receivable_items;
  entry public.receivable_ledger_entries;
begin
  if auth.uid() is null or not public.can_manage_receivables(target) or coalesce(trim(reason),'')='' then
    raise exception 'invalid reversal';
  end if;

  select * into item
  from public.receivable_items
  where id=target_item and condominium_id=target
  for update;

  if item.id is null or item.lifecycle_status<>'active' then
    raise exception 'receivable unavailable';
  end if;

  if exists (
    select 1
    from public.receivable_ledger_entries e
    where e.receivable_item_id=item.id
      and e.entry_type='payment_credit'
      and not exists (
        select 1
        from public.receivable_ledger_entries r
        where r.reversal_of_entry_id=e.id
      )
  ) then
    raise exception using errcode='P0001', message='receivable_has_active_payment_credit';
  end if;

  if exists (
    select 1 from public.credit_applications a
    where a.receivable_item_id=item.id and a.status in ('applied','pending_approval')
  ) then
    raise exception using errcode='P0001', message='receivable_has_active_credit_application';
  end if;

  for entry in
    select e.*
    from public.receivable_ledger_entries e
    where e.receivable_item_id=item.id
      and e.entry_type<>'reversal'
      and not exists (
        select 1 from public.receivable_ledger_entries r where r.reversal_of_entry_id=e.id
      )
    for update
  loop
    insert into public.receivable_ledger_entries(
      condominium_id,unit_id,receivable_item_id,entry_type,direction,amount,currency_code,
      effective_date,description,reversal_of_entry_id,created_by
    ) values (
      entry.condominium_id,entry.unit_id,entry.receivable_item_id,'reversal',
      case entry.direction when 'debit' then 'credit'::public.ledger_direction else 'debit'::public.ledger_direction end,
      entry.amount,entry.currency_code,current_date,trim(reason),entry.id,auth.uid()
    );
  end loop;

  update public.receivable_items
  set lifecycle_status='reversed',reversed_at=now(),reversed_by=auth.uid(),reversal_reason=trim(reason)
  where id=item.id;
  return jsonb_build_object('id',item.id,'status','reversed');
end $$;

-- Payment reversal body unchanged, plus: if the payment's unapplied remainder has already been
-- applied to charges (or is held by a pending proposal), reverse those applications first.
create or replace function public.reverse_payment(target uuid,target_payment uuid,reason text) returns jsonb language plpgsql security definer set search_path=public set row_security=off as $$
declare
  p public.payments;
  e public.receivable_ledger_entries;
  pool_release numeric(18,2);
  pending numeric(18,2);
begin
  if not public.can_review_payments(target) then raise exception using errcode='42501', message='reversal denied'; end if;
  if coalesce(trim(reason),'')='' then raise exception 'reversal reason required'; end if;
  select * into p from public.payments where id=target_payment and condominium_id=target for update;
  if p.status<>'approved' then raise exception 'payment not reversible'; end if;

  perform 1 from public.units u where u.id=p.unit_id for update;
  select coalesce(sum(x.amount),0) into pool_release
  from public.receivable_ledger_entries x
  where x.payment_id=p.id and x.entry_type='payment_credit' and x.receivable_item_id is null
    and not exists (select 1 from public.receivable_ledger_entries r where r.reversal_of_entry_id=x.id);
  if pool_release>0 then
    select coalesce(sum(a.credit_amount),0) into pending
    from public.credit_applications a
    where a.unit_id=p.unit_id and a.credit_currency_code=p.original_currency_code and a.status='pending_approval';
    if public.unit_available_credit(p.unit_id,p.original_currency_code)-pool_release-pending<0 then
      raise exception using errcode='P0001', message='payment_credit_already_applied';
    end if;
  end if;

  for e in select * from public.receivable_ledger_entries where payment_id=p.id and entry_type='payment_credit' for update loop
    insert into public.receivable_ledger_entries(condominium_id,unit_id,receivable_item_id,entry_type,direction,amount,currency_code,effective_date,description,reversal_of_entry_id,payment_id,created_by)
    values(e.condominium_id,e.unit_id,e.receivable_item_id,'reversal','debit',e.amount,e.currency_code,current_date,trim(reason),e.id,p.id,auth.uid());
  end loop;
  update public.payments set status='reversed',reversed_by=auth.uid(),reversed_at=now(),reversal_reason=trim(reason) where id=p.id;
  return jsonb_build_object('payment_id',p.id,'status','reversed');
end $$;

-- ---------------------------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------------------------
revoke all on function
  public.exchange_rate_max_age_days(uuid, text, text),
  public.configure_currency_rate_rule(uuid, text, text, smallint),
  public.unit_available_credit(uuid, text),
  public.receivable_item_outstanding(uuid),
  public.is_unit_financial_beneficiary(uuid, uuid),
  public.can_request_unit_credit_application(uuid),
  public.credit_application_block_reason(uuid, uuid, uuid, boolean, uuid),
  public.request_credit_application(uuid, uuid, text, text),
  public.dismiss_credit_application_request(uuid, uuid, text),
  public.suggest_credit_application(uuid, uuid, text),
  public.propose_credit_application(uuid, uuid, text, jsonb, text, uuid),
  public.approve_credit_application(uuid, uuid),
  public.decline_credit_application(uuid, uuid, text),
  public.reverse_credit_application(uuid, uuid, text)
  from public, anon;

-- Internal building blocks: only the RPCs above call them.
revoke all on function
  public.unit_available_credit(uuid, text),
  public.receivable_item_outstanding(uuid),
  public.is_unit_financial_beneficiary(uuid, uuid),
  public.credit_application_block_reason(uuid, uuid, uuid, boolean, uuid),
  public.exchange_rate_max_age_days(uuid, text, text)
  from authenticated;

grant execute on function
  public.configure_currency_rate_rule(uuid, text, text, smallint),
  public.can_request_unit_credit_application(uuid),
  public.request_credit_application(uuid, uuid, text, text),
  public.dismiss_credit_application_request(uuid, uuid, text),
  public.suggest_credit_application(uuid, uuid, text),
  public.propose_credit_application(uuid, uuid, text, jsonb, text, uuid),
  public.approve_credit_application(uuid, uuid),
  public.decline_credit_application(uuid, uuid, text),
  public.reverse_credit_application(uuid, uuid, text)
  to authenticated, service_role;

grant execute on function
  public.unit_available_credit(uuid, text),
  public.receivable_item_outstanding(uuid),
  public.is_unit_financial_beneficiary(uuid, uuid),
  public.credit_application_block_reason(uuid, uuid, uuid, boolean, uuid),
  public.exchange_rate_max_age_days(uuid, text, text)
  to service_role;
