-- Epic #515 point 13 (Release C2): a ledger entry type for applying a unit's existing credit to one
-- of its charges. It is its own migration because a new enum value cannot be used in the same
-- transaction that adds it.
alter type public.ledger_entry_type add value if not exists 'credit_application';
