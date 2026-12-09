-- Epic #515 Release C3 (P15, P16, P21, D6): enum values used by the following C3 migrations.
-- Kept in their own migration because a value added by ALTER TYPE cannot be used in the same
-- transaction that adds it.
--
-- single_home            an individual house: one billable house unit, no towers and no board.
-- household_responsible  a person the owner names to help run a single home; carries no access
--                        by itself, only the capabilities explicitly granted to them.
alter type public.condominium_property_topology add value if not exists 'single_home';
alter type public.condominium_person_relationship_type add value if not exists 'household_responsible';
