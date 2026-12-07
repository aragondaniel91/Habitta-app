-- Release A #571 / #569: can_manage_payment_draft must answer FALSE, never NULL, without a subject.
--
-- With auth.uid() NULL the former body evaluated `owner = NULL` (NULL) OR a staff branch that is
-- false for a NULL caller, so the helper returned NULL. Inside a WHERE or EXISTS that fails closed,
-- but five callers gate with `if ... not public.can_manage_payment_draft(...) then raise`, and
-- `not NULL` is NULL, so the RAISE was skipped:
--   update_payment_draft, submit_payment     -> reached their UPDATE of public.payments
--   save_payment_allocation_intent          -> reached its upsert (stopped only by NOT NULL created_by)
--   record_payment_proof                    -> reached its insert (stopped only by NOT NULL uploaded_by)
--   get_payment_allocation_intent           -> returned the draft's allocation intent
-- payments.submitted_by_user_id is NOT NULL, so a NULL caller is the only source of the NULL.
--
-- Only the body changes. CREATE OR REPLACE keeps the signature, owner and ACL (EXECUTE for
-- service_role only, set by 20261028221000); search_path, row_security, STABLE and SECURITY
-- DEFINER are declared exactly as before. For any non-NULL caller the result is unchanged.

create or replace function public.can_manage_payment_draft(target uuid, owner uuid)
returns boolean
language sql stable security definer set search_path=public set row_security=off as $$
  select coalesce(
    auth.uid() is not null
    and (
      owner = auth.uid()
      or (public.can_register_payment_for(target) and public.is_payment_staff_owner(target, owner))
    ),
    false
  )
$$;

comment on function public.can_manage_payment_draft(uuid, uuid) is
  'Draft author, or payment staff on a staff-registered draft. Strictly boolean: false without a subject (#571).';
