-- Release C2 (Epic #515) emergency rollback. Run ONLY with the founder's authorization, after the
-- pre-migration backup was verified, and only while no credit application was ever approved:
-- an applied credit is financial history and is corrected with reverse_credit_application, never
-- by dropping its records. The script refuses to run otherwise.
--
-- What it does: restores the five functions C2 replaced to their exact previous bodies, removes
-- the C2 triggers, RPCs, read models, tables and the ledger column. What it cannot undo: the
-- enum value 'credit_application' (PostgreSQL cannot drop enum values; unused it is inert).
begin;

do $guard$
begin
  if exists (select 1 from public.receivable_ledger_entries where credit_application_id is not null) then
    raise exception 'C2 rollback refused: credit applications were posted; reverse them instead';
  end if;
end
$guard$;

-- 1. Previous function bodies (verbatim from the migrations that last defined them).
create or replace function public.reverse_payment(target uuid,target_payment uuid,reason text) returns jsonb language plpgsql security definer set search_path=public set row_security=off as $$ declare p public.payments; e public.receivable_ledger_entries; begin if not public.can_review_payments(target) then raise exception using errcode='42501', message='reversal denied'; end if; if coalesce(trim(reason),'')='' then raise exception 'reversal reason required'; end if; select * into p from public.payments where id=target_payment and condominium_id=target for update; if p.status<>'approved' then raise exception 'payment not reversible'; end if; for e in select * from public.receivable_ledger_entries where payment_id=p.id and entry_type='payment_credit' for update loop insert into public.receivable_ledger_entries(condominium_id,unit_id,receivable_item_id,entry_type,direction,amount,currency_code,effective_date,description,reversal_of_entry_id,payment_id,created_by) values(e.condominium_id,e.unit_id,e.receivable_item_id,'reversal','debit',e.amount,e.currency_code,current_date,trim(reason),e.id,p.id,auth.uid()); end loop; update public.payments set status='reversed',reversed_by=auth.uid(),reversed_at=now(),reversal_reason=trim(reason) where id=p.id; return jsonb_build_object('payment_id',p.id,'status','reversed'); end $$;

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
    and payment_row.payment_date - r.effective_on <= policy.max_rate_age_days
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

-- Treasury close without the C2 account lock.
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
begin
  if auth.uid() is null or not public.can_manage_treasury(target_condominium) then
    raise exception 'treasury management denied';
  end if;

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

-- 2. Treasury guards (point 25).
drop trigger if exists treasury_movements_closed_period_guard on public.treasury_movements;
drop trigger if exists treasury_reconciliation_items_closed_guard on public.treasury_reconciliation_items;
drop trigger if exists treasury_reconciliations_closed_guard on public.treasury_reconciliations;
drop function if exists public.treasury_closed_period_guard();
drop function if exists public.treasury_reconciliation_item_guard();
drop function if exists public.treasury_closed_reconciliation_guard();
drop function if exists public.get_treasury_account_ledger(uuid, uuid, date, date);

-- 3. Receivables workspace (point 30).
drop function if exists public.send_receivable_reminders(uuid, uuid);
drop function if exists public.get_receivables_overview(uuid);
drop function if exists public.get_receivables_portfolio_people(uuid);
drop function if exists public.get_receivables_portfolio(uuid);

-- 4. Credit application (point 13) and rate rules (M2).
drop function if exists public.reverse_credit_application(uuid, uuid, text);
drop function if exists public.decline_credit_application(uuid, uuid, text);
drop function if exists public.approve_credit_application(uuid, uuid);
drop function if exists public.propose_credit_application(uuid, uuid, text, jsonb, text, uuid);
drop function if exists public.suggest_credit_application(uuid, uuid, text);
drop function if exists public.dismiss_credit_application_request(uuid, uuid, text);
drop function if exists public.request_credit_application(uuid, uuid, text, text);
drop function if exists public.credit_application_block_reason(uuid, uuid, uuid, boolean, uuid);
drop function if exists public.can_request_unit_credit_application(uuid);
drop function if exists public.is_unit_financial_beneficiary(uuid, uuid);
drop function if exists public.receivable_item_outstanding(uuid);
drop function if exists public.unit_available_credit(uuid, text);
drop index if exists public.receivable_ledger_entries_credit_application;
alter table public.receivable_ledger_entries drop column if exists credit_application_id;
drop table if exists public.credit_application_events;
drop table if exists public.credit_applications;
drop table if exists public.credit_application_proposals;
drop table if exists public.credit_application_requests;
drop function if exists public.credit_application_events_append_only();
drop function if exists public.credit_application_guard();
drop function if exists public.configure_currency_rate_rule(uuid, text, text, smallint);
drop function if exists public.exchange_rate_max_age_days(uuid, text, text);
drop table if exists public.condominium_currency_rate_rules;
drop table if exists public.exchange_rate_sources;

-- 5. The migration history keeps its rows; mark them reverted so a later push re-applies them
-- deliberately instead of assuming they are present.
delete from supabase_migrations.schema_migrations
where version in ('20261208120000', '20261208120100', '20261208120200');

commit;
