begin transaction isolation level repeatable read read only;
-- Compare exact row contents and counts without exporting individual rows or amounts.
SET LOCAL TIME ZONE 'UTC';
select 'payments', count(*),
       md5(coalesce(string_agg(md5(to_jsonb(row)::text), '' order by row.id), ''))
  from public.payments as row;
select 'payment_proofs', count(*),
       md5(coalesce(string_agg(md5(to_jsonb(row)::text), '' order by row.id), ''))
  from public.payment_proofs as row;
select 'payment_allocations', count(*),
       md5(coalesce(string_agg(md5(to_jsonb(row)::text), '' order by row.id), ''))
  from public.payment_allocations as row;
select 'payment_receipts', count(*),
       md5(coalesce(string_agg(md5(to_jsonb(row)::text), '' order by row.id), ''))
  from public.payment_receipts as row;
select 'receivable_items', count(*),
       md5(coalesce(string_agg(md5(to_jsonb(row)::text), '' order by row.id), ''))
  from public.receivable_items as row;
select 'receivable_ledger_entries', count(*),
       md5(coalesce(string_agg(md5(to_jsonb(row)::text), '' order by row.id), ''))
  from public.receivable_ledger_entries as row;
commit;
