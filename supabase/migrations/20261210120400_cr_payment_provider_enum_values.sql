-- Commercial Readiness CR-P: a payment method processed by a connected provider (Stripe Connect
-- direct charges on the condominium's own account). Kept in its own migration because a new enum
-- value cannot be used in the same transaction that adds it.
alter type public.payment_method_type add value if not exists 'card_processor';
