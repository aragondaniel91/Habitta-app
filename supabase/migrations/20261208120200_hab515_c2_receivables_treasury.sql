-- Epic #515 Release C2, points 30 and 25: the receivables (CxC) workspace read models, manual
-- reminders, and the treasury auxiliary book with closed-period protection.
--
-- Definitions shown by the CxC workspace, per unit and currency:
--   gross_debt        sum of the original amount of every charge that was not reversed
--   applied           what payments, credits and adjustments already settled of that debt
--   outstanding       what is still owed (gross_debt - applied)
--   available_credit  the unit's credit pool (unapplied payments, opening credits)
--   net_position      outstanding - available_credit (negative: the unit is in credit)
-- Aging uses the shared HAB-365 rule (receivable_aging_date) and the existing buckets.

-- ---------------------------------------------------------------------------------------------
-- Summary: an applied credit is a reclassification, not new debt or new income
-- ---------------------------------------------------------------------------------------------
-- HAB-365 body, except that the gross debit/credit totals leave out both legs of a same-currency
-- credit application (they cancel out and would otherwise inflate "débitos acumulados").
create or replace function public.get_receivables_summary(target uuid)
returns table(
  currency_code text,
  total_debits text,
  total_credits text,
  net_outstanding text,
  units_with_debit_balance bigint,
  units_with_credit_balance bigint,
  overdue_amount text,
  upcoming_amount text
)
language sql
stable
security definer
set search_path=public
set row_security=off
as $$
  with allowed_entries as (
    select e.*
    from public.receivable_ledger_entries e
    where e.condominium_id = target
      and (
        public.can_read_board_aggregates(target)
        or public.can_read_financial_unit(e.unit_id)
      )
  ), unit_totals as (
    select e.currency_code, e.unit_id,
      sum(case e.direction when 'debit' then e.amount else -e.amount end) balance
    from allowed_entries e
    group by e.currency_code, e.unit_id
  ), totals as (
    select e.currency_code,
      sum(e.amount) filter(where e.direction='debit') debits,
      sum(e.amount) filter(where e.direction='credit') credits
    from allowed_entries e
    where not exists (
      select 1 from public.credit_applications ca
      where ca.id = e.credit_application_id
        and ca.credit_currency_code = ca.receivable_currency_code
    )
    group by e.currency_code
  ), allowed_balances as (
    select b.*, public.receivable_aging_date(b.due_date, b.issue_date, i.item_type) as aging_date
    from public.receivable_balances b
    join public.receivable_items i on i.id = b.id
    where b.condominium_id = target
      and (
        public.can_read_board_aggregates(target)
        or public.can_read_financial_unit(b.unit_id)
      )
  ), due as (
    select currency_code,
      sum(outstanding_amount::numeric)
        filter(where aging_date < current_date and status not in ('settled','reversed')) overdue,
      sum(outstanding_amount::numeric)
        filter(where (aging_date is null or aging_date >= current_date)
          and status not in ('settled','reversed')) upcoming
    from allowed_balances
    group by currency_code
  )
  select t.currency_code,
    to_char(coalesce(t.debits,0),'FM999999999999990.00'),
    to_char(coalesce(t.credits,0),'FM999999999999990.00'),
    to_char(coalesce(t.debits,0)-coalesce(t.credits,0),'FM999999999999990.00'),
    count(*) filter(where u.balance>0),
    count(*) filter(where u.balance<0),
    to_char(coalesce(d.overdue,0),'FM999999999999990.00'),
    to_char(coalesce(d.upcoming,0),'FM999999999999990.00')
  from totals t
  left join unit_totals u using(currency_code)
  left join due d using(currency_code)
  group by t.currency_code,t.debits,t.credits,d.overdue,d.upcoming
$$;

-- ---------------------------------------------------------------------------------------------
-- Point 30: portfolio per unit (administration and accounting only, X1)
-- ---------------------------------------------------------------------------------------------
create or replace function public.get_receivables_portfolio(target uuid)
returns table(
  unit_id uuid,
  unit_code text,
  building_name text,
  currency_code text,
  gross_debt text,
  applied text,
  outstanding text,
  overdue text,
  available_credit text,
  net_position text,
  current_amount text,
  days_1_30 text,
  days_31_60 text,
  days_61_90 text,
  over_90 text,
  open_items bigint,
  oldest_aging_date date,
  max_days_overdue integer,
  last_payment_date date,
  pending_credit_proposals bigint,
  open_credit_requests bigint,
  active_agreements bigint
)
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  with items as (
    select b.unit_id, b.currency_code,
      b.original_amount::numeric as original_amount,
      b.outstanding_amount::numeric as outstanding_amount,
      b.status,
      public.receivable_aging_date(b.due_date, b.issue_date, i.item_type) as aging_date
    from public.receivable_balances b
    join public.receivable_items i on i.id = b.id
    where b.condominium_id = target
      and b.status <> 'reversed'
  ), item_totals as (
    select it.unit_id, it.currency_code,
      sum(it.original_amount) as gross,
      sum(greatest(it.outstanding_amount, 0)) as outstanding,
      sum(it.outstanding_amount) filter (where it.status <> 'settled' and it.aging_date < current_date) as overdue,
      sum(it.outstanding_amount) filter (where it.status <> 'settled' and (it.aging_date is null or it.aging_date >= current_date)) as current_amount,
      sum(it.outstanding_amount) filter (where it.status <> 'settled' and current_date - it.aging_date between 1 and 30) as d1,
      sum(it.outstanding_amount) filter (where it.status <> 'settled' and current_date - it.aging_date between 31 and 60) as d31,
      sum(it.outstanding_amount) filter (where it.status <> 'settled' and current_date - it.aging_date between 61 and 90) as d61,
      sum(it.outstanding_amount) filter (where it.status <> 'settled' and current_date - it.aging_date > 90) as d90,
      count(*) filter (where it.status <> 'settled' and it.outstanding_amount > 0) as open_items,
      min(it.aging_date) filter (where it.status <> 'settled' and it.outstanding_amount > 0) as oldest
    from items it
    group by it.unit_id, it.currency_code
  ), pools as (
    select e.unit_id, e.currency_code,
      sum(case e.direction when 'credit' then e.amount else -e.amount end) as credit
    from public.receivable_ledger_entries e
    where e.condominium_id = target and e.receivable_item_id is null
    group by e.unit_id, e.currency_code
  ), keys as (
    select t.unit_id, t.currency_code from item_totals t
    union
    select p.unit_id, p.currency_code from pools p where p.credit <> 0
  )
  select k.unit_id,
    u.code,
    b.name,
    k.currency_code,
    to_char(coalesce(t.gross, 0), 'FM999999999999990.00'),
    to_char(coalesce(t.gross, 0) - coalesce(t.outstanding, 0), 'FM999999999999990.00'),
    to_char(coalesce(t.outstanding, 0), 'FM999999999999990.00'),
    to_char(coalesce(t.overdue, 0), 'FM999999999999990.00'),
    to_char(greatest(coalesce(p.credit, 0), 0), 'FM999999999999990.00'),
    to_char(coalesce(t.outstanding, 0) - greatest(coalesce(p.credit, 0), 0), 'FM999999999999990.00'),
    to_char(coalesce(t.current_amount, 0), 'FM999999999999990.00'),
    to_char(coalesce(t.d1, 0), 'FM999999999999990.00'),
    to_char(coalesce(t.d31, 0), 'FM999999999999990.00'),
    to_char(coalesce(t.d61, 0), 'FM999999999999990.00'),
    to_char(coalesce(t.d90, 0), 'FM999999999999990.00'),
    coalesce(t.open_items, 0),
    t.oldest,
    case when t.oldest is not null and t.oldest < current_date then (current_date - t.oldest)::integer else 0 end,
    (select max(pay.payment_date) from public.payments pay
      where pay.unit_id = k.unit_id and pay.status = 'approved'
        and pay.original_currency_code = k.currency_code),
    (select count(distinct ca.proposal_id) from public.credit_applications ca
      where ca.unit_id = k.unit_id and ca.credit_currency_code = k.currency_code
        and ca.status = 'pending_approval'),
    (select count(*) from public.credit_application_requests r
      where r.unit_id = k.unit_id and r.currency_code = k.currency_code and r.status = 'open'),
    (select count(*) from public.payment_agreements ag
      where ag.unit_id = k.unit_id and ag.condominium_id = target and ag.status = 'accepted')
  from keys k
  join public.units u on u.id = k.unit_id and u.condominium_id = target
  left join public.buildings b on b.id = u.building_id
  left join item_totals t on t.unit_id = k.unit_id and t.currency_code = k.currency_code
  left join pools p on p.unit_id = k.unit_id and p.currency_code = k.currency_code
  where public.can_read_receivables(target)
  order by coalesce(t.overdue, 0) desc, u.code asc, k.currency_code asc
$$;

-- Per authorized person: active owners of each unit (X1). A unit with several owners appears
-- under each of them with the unit's full balance; the workspace says so.
create or replace function public.get_receivables_portfolio_people(target uuid)
returns table(
  person_id uuid,
  full_name text,
  currency_code text,
  units bigint,
  unit_ids uuid[],
  gross_debt text,
  outstanding text,
  overdue text,
  available_credit text,
  net_position text
)
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  with portfolio as (
    select * from public.get_receivables_portfolio(target)
  ), owners as (
    select distinct o.person_id, o.unit_id
    from public.unit_owners o
    join public.people p on p.id = o.person_id
    where p.condominium_id = target
      and o.starts_at <= current_date
      and (o.ends_at is null or o.ends_at >= current_date)
  )
  select o.person_id,
    trim(p.first_name || ' ' || coalesce(p.last_name, '')),
    f.currency_code,
    count(distinct f.unit_id),
    array_agg(distinct f.unit_id),
    to_char(sum(f.gross_debt::numeric), 'FM999999999999990.00'),
    to_char(sum(f.outstanding::numeric), 'FM999999999999990.00'),
    to_char(sum(f.overdue::numeric), 'FM999999999999990.00'),
    to_char(sum(f.available_credit::numeric), 'FM999999999999990.00'),
    to_char(sum(f.net_position::numeric), 'FM999999999999990.00')
  from owners o
  join portfolio f on f.unit_id = o.unit_id
  join public.people p on p.id = o.person_id
  where public.can_read_receivables(target)
  group by o.person_id, p.first_name, p.last_name, f.currency_code
  order by sum(f.overdue::numeric) desc, 2 asc
$$;

-- Aggregates per currency: the only CxC view the board receives (X1).
create or replace function public.get_receivables_overview(target uuid)
returns table(
  currency_code text,
  gross_debt text,
  applied text,
  outstanding text,
  overdue text,
  available_credit text,
  current_amount text,
  days_1_30 text,
  days_31_60 text,
  days_61_90 text,
  over_90 text,
  units_with_debt bigint,
  units_overdue bigint,
  units_with_credit bigint,
  pending_credit_proposals bigint,
  open_credit_requests bigint
)
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
begin
  if auth.uid() is null or not public.can_read_board_aggregates(target) then
    raise exception using errcode = '42501', message = 'receivables access denied';
  end if;
  return query
  with items as (
    select b.unit_id, b.currency_code,
      b.original_amount::numeric as original_amount,
      b.outstanding_amount::numeric as outstanding_amount,
      b.status,
      public.receivable_aging_date(b.due_date, b.issue_date, i.item_type) as aging_date
    from public.receivable_balances b
    join public.receivable_items i on i.id = b.id
    where b.condominium_id = target and b.status <> 'reversed'
  ), pools as (
    select e.unit_id, e.currency_code,
      sum(case e.direction when 'credit' then e.amount else -e.amount end) as credit
    from public.receivable_ledger_entries e
    where e.condominium_id = target and e.receivable_item_id is null
    group by e.unit_id, e.currency_code
  ), per_currency as (
    select it.currency_code,
      sum(it.original_amount) as gross,
      sum(greatest(it.outstanding_amount, 0)) as outstanding,
      sum(it.outstanding_amount) filter (where it.status <> 'settled' and it.aging_date < current_date) as overdue,
      sum(it.outstanding_amount) filter (where it.status <> 'settled' and (it.aging_date is null or it.aging_date >= current_date)) as current_amount,
      sum(it.outstanding_amount) filter (where it.status <> 'settled' and current_date - it.aging_date between 1 and 30) as d1,
      sum(it.outstanding_amount) filter (where it.status <> 'settled' and current_date - it.aging_date between 31 and 60) as d31,
      sum(it.outstanding_amount) filter (where it.status <> 'settled' and current_date - it.aging_date between 61 and 90) as d61,
      sum(it.outstanding_amount) filter (where it.status <> 'settled' and current_date - it.aging_date > 90) as d90,
      count(distinct it.unit_id) filter (where it.status <> 'settled' and it.outstanding_amount > 0) as with_debt,
      count(distinct it.unit_id) filter (where it.status <> 'settled' and it.outstanding_amount > 0 and it.aging_date < current_date) as overdue_units
    from items it
    group by it.currency_code
  ), credit_currency as (
    select p.currency_code, sum(greatest(p.credit, 0)) as credit,
      count(*) filter (where p.credit > 0) as units_with_credit
    from pools p
    group by p.currency_code
  ), currencies as (
    select pc.currency_code from per_currency pc
    union
    select cc.currency_code from credit_currency cc where cc.credit > 0
  )
  select c.currency_code,
    to_char(coalesce(pc.gross, 0), 'FM999999999999990.00'),
    to_char(coalesce(pc.gross, 0) - coalesce(pc.outstanding, 0), 'FM999999999999990.00'),
    to_char(coalesce(pc.outstanding, 0), 'FM999999999999990.00'),
    to_char(coalesce(pc.overdue, 0), 'FM999999999999990.00'),
    to_char(coalesce(cc.credit, 0), 'FM999999999999990.00'),
    to_char(coalesce(pc.current_amount, 0), 'FM999999999999990.00'),
    to_char(coalesce(pc.d1, 0), 'FM999999999999990.00'),
    to_char(coalesce(pc.d31, 0), 'FM999999999999990.00'),
    to_char(coalesce(pc.d61, 0), 'FM999999999999990.00'),
    to_char(coalesce(pc.d90, 0), 'FM999999999999990.00'),
    coalesce(pc.with_debt, 0),
    coalesce(pc.overdue_units, 0),
    coalesce(cc.units_with_credit, 0),
    (select count(distinct ca.proposal_id) from public.credit_applications ca
      where ca.condominium_id = target and ca.credit_currency_code = c.currency_code
        and ca.status = 'pending_approval'),
    (select count(*) from public.credit_application_requests r
      where r.condominium_id = target and r.currency_code = c.currency_code and r.status = 'open')
  from currencies c
  left join per_currency pc on pc.currency_code = c.currency_code
  left join credit_currency cc on cc.currency_code = c.currency_code
  order by c.currency_code;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- X3: manual reminder through the existing notification pipeline (one per charge and day)
-- ---------------------------------------------------------------------------------------------
create or replace function public.send_receivable_reminders(target uuid, target_unit uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  r record;
  sent integer := 0;
  inserted integer;
  v_event_kind public.notification_event_type;
begin
  if auth.uid() is null or not public.can_manage_receivables(target) then
    raise exception using errcode = '42501', message = 'reminder denied';
  end if;
  if not exists (select 1 from public.units u where u.id = target_unit and u.condominium_id = target) then
    raise exception using errcode = 'P0001', message = 'unit unavailable';
  end if;

  for r in
    select b.id, b.description, b.due_date, b.issue_date, b.currency_code,
      b.outstanding_amount, c.name as condo_name, u.code as unit_code,
      public.receivable_aging_date(b.due_date, b.issue_date, i.item_type) as aging_date
    from public.receivable_balances b
    join public.receivable_items i on i.id = b.id
    join public.condominiums c on c.id = b.condominium_id
    join public.units u on u.id = b.unit_id
    where b.condominium_id = target
      and b.unit_id = target_unit
      and b.status not in ('settled', 'reversed')
      and b.outstanding_amount::numeric > 0
  loop
    v_event_kind := case when r.aging_date is not null and r.aging_date < current_date
      then 'receivable_overdue'::public.notification_event_type
      else 'receivable_due_soon'::public.notification_event_type end;
    insert into public.notification_events (
      condominium_id, event_type, aggregate_type, aggregate_id, unit_id, actor_user_id, payload, deduplication_key
    ) values (
      target, v_event_kind, 'receivable', r.id, target_unit, auth.uid(),
      jsonb_build_object(
        'condominium_id', target, 'condominium_name', r.condo_name, 'unit_id', target_unit,
        'unit_code', r.unit_code, 'receivable_item_id', r.id, 'description', r.description,
        'due_date', r.due_date, 'amount', r.outstanding_amount, 'currency_code', r.currency_code,
        'manual_reminder', true
      ),
      format('manual-reminder:%s:%s', r.id, current_date)
    ) on conflict (deduplication_key) do nothing;
    get diagnostics inserted = row_count;
    sent := sent + inserted;
  end loop;

  return jsonb_build_object('unit_id', target_unit, 'reminders', sent);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Point 25: closed reconciliations are immutable; corrections go to later periods (T1)
-- ---------------------------------------------------------------------------------------------
create or replace function public.treasury_closed_reconciliation_guard()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' and public.is_condominium_purge_authorized(old.condominium_id) then
    return old;
  end if;
  if old.status = 'closed' then
    raise exception 'closed reconciliation is immutable';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create trigger treasury_reconciliations_closed_guard
  before update or delete on public.treasury_reconciliations
  for each row execute function public.treasury_closed_reconciliation_guard();

create or replace function public.treasury_reconciliation_item_guard()
returns trigger
language plpgsql
as $$
begin
  if exists (
    select 1 from public.treasury_reconciliations r
    where r.id = new.reconciliation_id and r.status = 'closed'
  ) then
    raise exception 'reconciliation is closed';
  end if;
  return new;
end;
$$;

create trigger treasury_reconciliation_items_closed_guard
  before insert on public.treasury_reconciliation_items
  for each row execute function public.treasury_reconciliation_item_guard();

-- A manual movement or adjustment cannot be dated inside a closed period of its account: the
-- correction is recorded in a later period. Payments, expenses, transfers and reversals keep
-- their existing dating rules; if one lands in a closed period it is reported as a late entry.
--
-- Concurrency: closing a reconciliation and recording a manual movement both take the account
-- row lock (the same lock the HAB-126 overdraft guard takes) before reading the other side, and
-- always in the order account -> reconciliation. Whichever commits first wins deterministically:
-- a movement committed before the close is part of its book balance; a movement attempted after
-- the close, dated inside the closed period, is refused.
create or replace function public.treasury_closed_period_guard()
returns trigger
language plpgsql
as $$
begin
  if new.source_type in ('manual', 'opening_balance') then
    perform 1 from public.treasury_accounts a where a.id = new.account_id for update;
    -- A new statement: it sees a close committed while this transaction waited for the lock.
    if exists (
      select 1 from public.treasury_reconciliations r
      where r.account_id = new.account_id
        and r.status = 'closed'
        and new.occurred_on <= r.period_end
    ) then
      raise exception 'treasury period is closed';
    end if;
  end if;
  return new;
end;
$$;

-- HAB treasury foundation body, with the account lock taken first (see above).
create or replace function public.close_treasury_reconciliation(
  target_condominium uuid,
  target_reconciliation uuid
)
returns public.treasury_reconciliations
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  current_record public.treasury_reconciliations;
  resolved_book_balance numeric(18, 2);
  closed_record public.treasury_reconciliations;
  target_account uuid;
begin
  if auth.uid() is null or not public.can_manage_treasury(target_condominium) then
    raise exception 'treasury management denied';
  end if;

  select r.account_id into target_account
  from public.treasury_reconciliations r
  where r.id = target_reconciliation
    and r.condominium_id = target_condominium;
  if target_account is null then raise exception 'reconciliation not found'; end if;

  perform 1 from public.treasury_accounts a where a.id = target_account for update;

  select * into current_record
  from public.treasury_reconciliations r
  where r.id = target_reconciliation
    and r.condominium_id = target_condominium
  for update;
  if current_record.id is null then raise exception 'reconciliation not found'; end if;
  if current_record.status = 'closed' then return current_record; end if;

  select coalesce(sum(
    case m.direction when 'credit' then m.amount else -m.amount end
  ), 0)::numeric(18, 2)
  into resolved_book_balance
  from public.treasury_movements m
  where m.account_id = current_record.account_id
    and m.occurred_on <= current_record.period_end;

  update public.treasury_reconciliations
  set status = 'closed',
      book_closing_balance = resolved_book_balance,
      difference = round(statement_closing_balance - resolved_book_balance, 2),
      closed_by = auth.uid(),
      closed_at = now()
  where id = current_record.id
  returning * into closed_record;

  insert into public.treasury_events (
    condominium_id, entity_type, entity_id, event_type, actor_user_id, metadata
  ) values (
    closed_record.condominium_id,
    'reconciliation',
    closed_record.id,
    'reconciliation_closed',
    auth.uid(),
    jsonb_build_object(
      'book_closing_balance', closed_record.book_closing_balance,
      'statement_closing_balance', closed_record.statement_closing_balance,
      'difference', closed_record.difference
    )
  );

  return closed_record;
end;
$$;

create trigger treasury_movements_closed_period_guard
  before insert on public.treasury_movements
  for each row execute function public.treasury_closed_period_guard();

-- Auxiliary book of one account in statement format (T2): opening balance, every movement with
-- its running balance, its source document, and whether it is reconciled.
create or replace function public.get_treasury_account_ledger(
  target_condominium uuid,
  target_account uuid,
  from_date date,
  to_date date
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  account_row public.treasury_accounts;
  opening numeric(18, 2);
  rows_value jsonb;
  movement_count bigint;
  credits_total numeric(18, 2);
  debits_total numeric(18, 2);
  last_closed date;
begin
  if auth.uid() is null or not public.can_read_treasury(target_condominium) then
    raise exception using errcode = '42501', message = 'treasury access denied';
  end if;
  if from_date is null or to_date is null or to_date < from_date or to_date - from_date > 1830 then
    raise exception using errcode = 'P0001', message = 'invalid ledger period';
  end if;
  select * into account_row from public.treasury_accounts a
  where a.id = target_account and a.condominium_id = target_condominium;
  if account_row.id is null then
    raise exception using errcode = 'P0001', message = 'treasury account unavailable';
  end if;

  select coalesce(sum(case m.direction when 'credit' then m.amount else -m.amount end), 0)
  into opening
  from public.treasury_movements m
  where m.account_id = target_account and m.occurred_on < from_date;

  select max(r.period_end) into last_closed
  from public.treasury_reconciliations r
  where r.account_id = target_account and r.status = 'closed';

  with period as (
    select m.*,
      opening + sum(case m.direction when 'credit' then m.amount else -m.amount end)
        over (order by m.occurred_on, m.created_at, m.id) as running_balance
    from public.treasury_movements m
    where m.account_id = target_account
      and m.occurred_on between from_date and to_date
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id,
      'occurred_on', p.occurred_on,
      'description', p.description,
      'reference', p.reference,
      'movement_kind', p.movement_kind,
      'source_type', p.source_type,
      'source_id', p.source_id,
      'reversal_of', p.reversal_of,
      'debit', case when p.direction = 'debit' then to_char(p.amount, 'FM999999999999990.00') end,
      'credit', case when p.direction = 'credit' then to_char(p.amount, 'FM999999999999990.00') end,
      'running_balance', to_char(p.running_balance, 'FM999999999999990.00'),
      'reconciliation_id', ri.reconciliation_id,
      'reconciliation_status', rec.status,
      -- Dated inside a period that had already been closed when it was recorded.
      'late_entry', exists (
          select 1 from public.treasury_reconciliations r2
          where r2.account_id = target_account and r2.status = 'closed'
            and p.occurred_on between r2.period_start and r2.period_end
            and p.created_at > r2.closed_at
        )
    ) order by p.occurred_on, p.created_at, p.id), '[]'::jsonb),
    count(*),
    coalesce(sum(p.amount) filter (where p.direction = 'credit'), 0),
    coalesce(sum(p.amount) filter (where p.direction = 'debit'), 0)
  into rows_value, movement_count, credits_total, debits_total
  from period p
  left join public.treasury_reconciliation_items ri on ri.movement_id = p.id
  left join public.treasury_reconciliations rec on rec.id = ri.reconciliation_id;

  return jsonb_build_object(
    'account', jsonb_build_object(
      'id', account_row.id, 'name', account_row.name, 'account_type', account_row.account_type,
      'currency_code', account_row.currency_code, 'bank_name', account_row.bank_name,
      'account_reference', account_row.account_reference
    ),
    'from_date', from_date,
    'to_date', to_date,
    'last_closed_period_end', last_closed,
    'opening_balance', to_char(opening, 'FM999999999999990.00'),
    'total_credits', to_char(credits_total, 'FM999999999999990.00'),
    'total_debits', to_char(debits_total, 'FM999999999999990.00'),
    'closing_balance', to_char(opening + credits_total - debits_total, 'FM999999999999990.00'),
    'movement_count', movement_count,
    'rows', rows_value
  );
end;
$$;

revoke all on function
  public.get_receivables_portfolio(uuid),
  public.get_receivables_portfolio_people(uuid),
  public.get_receivables_overview(uuid),
  public.send_receivable_reminders(uuid, uuid),
  public.get_treasury_account_ledger(uuid, uuid, date, date)
  from public, anon;
grant execute on function
  public.get_receivables_portfolio(uuid),
  public.get_receivables_portfolio_people(uuid),
  public.get_receivables_overview(uuid),
  public.send_receivable_reminders(uuid, uuid),
  public.get_treasury_account_ledger(uuid, uuid, date, date)
  to authenticated, service_role;
