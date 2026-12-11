-- Commercial Readiness: data contract of the Stripe Connect balance transaction (Codex NO-GO on
-- 326d7f50, F4).
--
-- The Worker converted Stripe's fee and net from minor units without checking them first, so a
-- null fee became "0.00" and a missing one "NaN"; service_apply_provider_event only refused SQL
-- nulls and recorded 'NaN', 'Infinity' or inconsistent amounts as a definitive reconciliation
-- (proved by supabase/tests/cr_connect_balance_contract.sql against 20261211120100). The Worker now
-- validates Stripe's raw values (stripe-connect-adapter.ts); this is the database's own defense.
--
-- service_apply_provider_event is re-created from 20261211120100_cr_connect_reconciliation_recovery
-- with one change: charge.balance must carry a valid balance transaction id, the charge currency,
-- the charge gross, a fee that is zero or positive and net = gross - fee, all as plain decimal
-- strings no finer than the currency. Anything else raises (22023) and is not recorded, so the
-- reconciliation stays pending and Stripe's retry can complete it. Net may be negative if the fee
-- exceeds the gross; nothing is replaced by zero. Signature, grants, recovery, locking,
-- idempotency, isolation and financial rules are unchanged.

create or replace function public.service_apply_provider_event(
  p_provider text,
  p_environment text,
  p_livemode boolean,
  p_event_id text,
  p_event_type text,
  p_account_reference text,
  p_occurred_at timestamptz,
  p_payload_sha256 text,
  p_data jsonb
) returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  connection public.condominium_collection_provider_connections;
  charge public.provider_payment_charges;
  p public.payments;
  outcome text := 'processed';
  reason text;
  amount numeric;
  currency text;
  rank_old integer;
  rank_new integer;
  recorded public.payment_provider_events;
begin
  -- Deliveries of the same event are serialized: a concurrent retry waits for the first one and
  -- then sees what it recorded, so the event and its effects are applied once.
  perform pg_advisory_xact_lock(hashtextextended(p_provider || ':' || p_event_id, 0));

  select * into recorded from public.payment_provider_events e
    where e.provider_key = p_provider and e.provider_event_id = p_event_id;
  if recorded.id is not null then
    -- A confirmation already applied whose charge still lacks the provider's balance transaction
    -- (real fee and net) is not finished: the Worker failed after the first step. Only the
    -- original environment and connected account can resume it, and nothing of the confirmation
    -- is applied again.
    if recorded.event_type = 'payment.succeeded' and recorded.processing_status = 'processed'
       and recorded.environment = p_environment and recorded.provider_account_reference = p_account_reference
       and exists (
         select 1 from public.provider_payment_charges c
         where c.id = recorded.charge_id and c.connection_id = recorded.connection_id
           and c.environment = p_environment and c.succeeded_at is not null
           and c.provider_balance_transaction_id is null) then
      return 'reconciliation_pending';
    end if;
    -- A refused balance is not a completed reconciliation: its resend stays refused, so the
    -- Worker never acknowledges it as done.
    if recorded.event_type = 'charge.balance' and recorded.processing_status = 'rejected' then
      return 'rejected';
    end if;
    return 'duplicate';
  end if;
  if p_livemode is distinct from (p_environment = 'production') then
    outcome := 'rejected'; reason := 'mode does not match environment';
  end if;

  if outcome = 'processed' then
    select * into connection from public.condominium_collection_provider_connections c
      where c.provider_key = p_provider and c.environment = p_environment
        and c.provider_account_reference = p_account_reference
      order by (c.connection_status in ('disabled', 'replaced')), c.created_at desc
      limit 1;
    if connection.id is null then
      outcome := 'rejected'; reason := 'unknown connected account';
    end if;
  end if;

  if outcome = 'processed' and (p_event_type like 'charge.%' or p_event_type like 'payment.%') then
    begin
      select * into charge from public.provider_payment_charges c
        where c.id = nullif(p_data ->> 'charge_id', '')::uuid
          and c.connection_id = connection.id
        for update;
      if charge.id is null then
        select * into charge from public.provider_payment_charges c
          where c.provider_key = p_provider and c.environment = p_environment
            and c.provider_payment_intent_id = nullif(p_data ->> 'payment_intent_id', '')
            and c.connection_id = connection.id
          for update;
      end if;
      if charge.id is null then
        outcome := 'rejected'; reason := 'charge not found for this account';
      elsif charge.condominium_id <> connection.condominium_id then
        outcome := 'rejected'; reason := 'condominium mismatch';
      end if;
    end;
  end if;

  if outcome = 'processed' and p_event_type = 'charge.balance' then
    -- Incomplete data is an error, not a recorded event: recording it would mark the
    -- reconciliation done without its values, and a retry could never complete it.
    -- F4 data contract, checked on the raw values before any cast: plain decimal strings only
    -- (no NaN, Infinity, exponent, empty, boolean or JSON null), within numeric(18, 2), no finer
    -- than the currency allows; the charge currency and gross; fee zero or positive; net = gross -
    -- fee. Nothing is replaced by zero: invalid data raises and is not recorded.
    if coalesce(p_data ->> 'balance_transaction_id', '') !~ '^txn_[A-Za-z0-9_]{1,250}$' then
      raise exception 'charge.balance needs a valid balance transaction id' using errcode = '22023';
    end if;
    if upper(coalesce(p_data ->> 'currency', '')) is distinct from charge.currency then
      raise exception 'charge.balance currency differs from the charge' using errcode = '22023';
    end if;
    if jsonb_typeof(p_data -> 'amount') is distinct from 'string'
       or jsonb_typeof(p_data -> 'fee') is distinct from 'string'
       or jsonb_typeof(p_data -> 'net') is distinct from 'string'
       or (p_data ->> 'amount') !~ '^-?[0-9]{1,16}(\.[0-9]{1,2})?$'
       or (p_data ->> 'fee') !~ '^-?[0-9]{1,16}(\.[0-9]{1,2})?$'
       or (p_data ->> 'net') !~ '^-?[0-9]{1,16}(\.[0-9]{1,2})?$' then
      raise exception 'charge.balance needs gross, fee and net as decimal amounts' using errcode = '22023';
    end if;
    amount := (p_data ->> 'amount')::numeric;
    if (p_data ->> 'fee')::numeric <> round((p_data ->> 'fee')::numeric, public.currency_minor_units(charge.currency))
       or (p_data ->> 'net')::numeric <> round((p_data ->> 'net')::numeric, public.currency_minor_units(charge.currency))
       or amount <> round(amount, public.currency_minor_units(charge.currency)) then
      raise exception 'charge.balance amounts are finer than the currency allows' using errcode = '22023';
    end if;
    if amount is distinct from charge.gross_amount then
      raise exception 'charge.balance gross differs from the confirmed charge' using errcode = '22023';
    end if;
    if (p_data ->> 'fee')::numeric < 0
       or (p_data ->> 'net')::numeric <> amount - (p_data ->> 'fee')::numeric then
      raise exception 'charge.balance fee and net are inconsistent' using errcode = '22023';
    end if;
    -- Recorded once per charge: a different balance transaction never overwrites the first.
    if charge.provider_balance_transaction_id is not null
       and charge.provider_balance_transaction_id <> p_data ->> 'balance_transaction_id' then
      outcome := 'out_of_order'; reason := 'balance transaction already recorded';
    end if;
  end if;

  if outcome = 'processed' and p_event_type = 'payment.succeeded' then
    amount := (p_data ->> 'amount')::numeric;
    currency := upper(p_data ->> 'currency');
    if currency is distinct from charge.currency then
      outcome := 'rejected'; reason := 'currency mismatch';
      insert into public.payment_provider_alerts (condominium_id, charge_id, connection_id, kind, message)
      values (charge.condominium_id, charge.id, connection.id, 'currency_mismatch',
        'El proveedor confirmó un cobro en una moneda distinta a la esperada; no se registró.');
    elsif amount is distinct from charge.gross_amount then
      outcome := 'rejected'; reason := 'amount mismatch';
      insert into public.payment_provider_alerts (condominium_id, charge_id, connection_id, kind, message)
      values (charge.condominium_id, charge.id, connection.id, 'amount_mismatch',
        'El proveedor confirmó un importe distinto al esperado; el pago no avanzó.');
    elsif charge.status in ('initiated', 'processing') then
      update public.provider_payment_charges c set
        status = 'succeeded',
        provider_payment_intent_id = coalesce(c.provider_payment_intent_id, p_data ->> 'payment_intent_id'),
        provider_charge_id = coalesce(c.provider_charge_id, p_data ->> 'provider_charge_id'),
        succeeded_at = coalesce(c.succeeded_at, p_occurred_at),
        last_provider_event_at = greatest(coalesce(c.last_provider_event_at, p_occurred_at), p_occurred_at),
        updated_at = now()
      where c.id = charge.id returning * into charge;
      -- STR-02: the confirmed charge enters the existing review cycle as the resident's submission.
      select * into p from public.payments x where x.id = charge.payment_id for update;
      if p.status in ('draft', 'correction_requested') then
        update public.payments x set reference = coalesce(nullif(btrim(x.reference), ''), charge.provider_payment_intent_id),
          updated_at = now()
          where x.id = p.id;
        perform set_config('request.jwt.claim.sub', p.submitted_by_user_id::text, true);
        perform public.submit_payment(p.condominium_id, p.id);
        perform set_config('request.jwt.claim.sub', '', true);
      end if;
    else
      outcome := 'out_of_order';
    end if;
  elsif outcome = 'processed' and p_event_type = 'payment.failed' then
    if charge.status in ('initiated', 'processing') then
      update public.provider_payment_charges c set status = 'failed',
        failure_reason = left(p_data ->> 'failure_reason', 300), updated_at = now(),
        last_provider_event_at = p_occurred_at
      where c.id = charge.id;
    else
      outcome := 'out_of_order';
    end if;
  elsif outcome = 'processed' and p_event_type = 'charge.balance' then
    -- Real fee and net from the provider's balance transaction (F4).
    update public.provider_payment_charges c set
      provider_balance_transaction_id = p_data ->> 'balance_transaction_id',
      actual_provider_fee = (p_data ->> 'fee')::numeric,
      net_amount = (p_data ->> 'net')::numeric,
      payout_status = coalesce(c.payout_status, 'pending'),
      -- The difference is recorded and alerted, never charged to anyone automatically.
      -- Actual net against the net estimated when the charge was prepared.
      reconciliation_difference = (p_data ->> 'net')::numeric - (c.gross_amount - c.estimated_provider_fee),
      updated_at = now()
    where c.id = charge.id returning * into charge;
    if charge.reconciliation_difference is not null and charge.reconciliation_difference < 0 then
      insert into public.payment_provider_alerts (condominium_id, charge_id, connection_id, kind, message)
      values (charge.condominium_id, charge.id, connection.id, 'reconciliation_difference',
        'La comisión real del proveedor fue mayor que la estimada: diferencia de ' || charge.currency || ' ' || abs(charge.reconciliation_difference)::text || '.');
    end if;
  elsif outcome = 'processed' and p_event_type = 'charge.refunded' then
    update public.provider_payment_charges c set
      refunded_amount = greatest(c.refunded_amount, (p_data ->> 'amount_refunded')::numeric),
      status = case when (p_data ->> 'amount_refunded')::numeric >= c.gross_amount then 'refunded' else 'partially_refunded' end,
      last_provider_event_at = greatest(coalesce(c.last_provider_event_at, p_occurred_at), p_occurred_at),
      updated_at = now()
    where c.id = charge.id returning * into charge;
    select * into p from public.payments x where x.id = charge.payment_id;
    insert into public.payment_provider_alerts (condominium_id, charge_id, connection_id, kind, message)
    values (charge.condominium_id, charge.id, connection.id,
      case when p.status = 'approved' then 'approved_then_refunded' else 'refund' end,
      case when p.status = 'approved'
        then 'Se reembolsó un pago ya aprobado. Revíselo y, si corresponde, aplique el reverso auditado.'
        else 'Se reembolsó un cobro; el pago no podrá aprobarse.' end);
  elsif outcome = 'processed' and p_event_type = 'charge.dispute.created' then
    update public.provider_payment_charges c set status = 'disputed',
      disputed_amount = (p_data ->> 'amount')::numeric, updated_at = now(),
      last_provider_event_at = greatest(coalesce(c.last_provider_event_at, p_occurred_at), p_occurred_at)
    where c.id = charge.id returning * into charge;
    insert into public.payment_provider_alerts (condominium_id, charge_id, connection_id, kind, message)
    values (charge.condominium_id, charge.id, connection.id, 'dispute_opened',
      'El residente abrió una disputa sobre un cobro. El pago no podrá aprobarse mientras siga abierta.');
  elsif outcome = 'processed' and p_event_type = 'charge.dispute.closed' then
    update public.provider_payment_charges c set
      status = case when p_data ->> 'outcome' = 'won' then 'dispute_won' else 'dispute_lost' end,
      updated_at = now(), last_provider_event_at = p_occurred_at
    where c.id = charge.id and c.status = 'disputed' returning * into charge;
    insert into public.payment_provider_alerts (condominium_id, charge_id, connection_id, kind, message)
    values (charge.condominium_id, charge.id, connection.id, 'dispute_closed',
      'Se cerró la disputa de un cobro (' || coalesce(p_data ->> 'outcome', 'sin resultado') || ').');
  elsif outcome = 'processed' and p_event_type like 'payout.%' then
    -- Settlement is credited only when the provider reports the payout as paid.
    update public.provider_payment_charges c set
      payout_id = p_data ->> 'payout_id',
      payout_status = case p_event_type when 'payout.paid' then 'paid' when 'payout.failed' then 'failed'
                        when 'payout.canceled' then 'canceled' else 'in_transit' end,
      payout_arrival_date = (p_data ->> 'arrival_date')::date,
      updated_at = now()
    where c.connection_id = connection.id
      and c.provider_balance_transaction_id in (select jsonb_array_elements_text(coalesce(p_data -> 'balance_transaction_ids', '[]'::jsonb)));
    if p_event_type = 'payout.failed' then
      insert into public.payment_provider_alerts (condominium_id, connection_id, kind, message)
      values (connection.condominium_id, connection.id, 'payout_failed',
        'El proveedor informó que una liquidación al banco falló.');
    end if;
  elsif outcome = 'processed' then
    outcome := 'ignored';
  end if;

  insert into public.payment_provider_events (provider_key, environment, livemode, provider_event_id,
    event_type, provider_account_reference, occurred_at, payload_sha256, processing_status,
    rejection_reason, connection_id, charge_id)
  values (p_provider, p_environment, coalesce(p_livemode, false), p_event_id, p_event_type,
    p_account_reference, p_occurred_at, p_payload_sha256, outcome, reason, connection.id, charge.id);
  return outcome;
end;
$$;

revoke all on function public.service_apply_provider_event(text, text, boolean, text, text, text, timestamptz, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.service_apply_provider_event(text, text, boolean, text, text, text, timestamptz, text, jsonb)
  to service_role;
