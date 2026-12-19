begin;
select plan(19);

/*
 * HAB-SEC-009 class guard, rebuilt for Release A #571 / #569.
 *
 * The same grant mistake surfaced repeatedly (HAB-SEC-001/008/009, #617, pilot9): EXECUTE left to
 * anon or authenticated on a SECURITY DEFINER function. The previous guard had two blind spots:
 *   1. it matched authorization tokens against pg_get_functiondef(), whose header contains the
 *      function's own name, so any function called can_* or is_organization_owner* exempted itself;
 *   2. it only looked at functions declaring row_security=off, although every SECURITY DEFINER
 *      function here runs as the owner of the tables, which bypasses their RLS anyway.
 * And the mere presence of auth.uid() or of a helper call never proved authorization.
 *
 * The guard is now a reviewed registry, not a heuristic. Every SECURITY DEFINER function in public
 * that anon or authenticated can execute must be listed by name with its number of client-reachable
 * overloads, whether anon may reach it, and the reviewed basis of its authorization. A new function,
 * a new overload or a new anon grant fails until someone reviews it and writes the reason down.
 * Categories:
 *   gate            raises or denies before acting unless the caller is authorized
 *   caller_scoped   rows and answers restricted to auth.uid() / caller permission predicates
 *   delegated       only calls SECURITY DEFINER functions that authorize the caller themselves
 *   token           gated by a secret token or public verification id handed to the caller
 *   self_service    authenticated caller acts only on what it creates for itself
 *   predicate       boolean over supplied ids, returns no row data
 *   purge_session   true only inside this backend's authorized purge transaction
 *   public_catalog  public by design
 * The registry was generated from the candidate catalog and every non-pattern case was reviewed
 * by hand (docs/release/RELEASE-A-569-SECURITY-DEFINER.md).
 */

create temporary table hab571_sd_registry (
  proname name primary key,
  overloads integer not null check (overloads > 0),
  anon_allowed boolean not null,
  category text not null check (category in (
    'gate', 'caller_scoped', 'delegated', 'token', 'self_service', 'predicate', 'purge_session',
    'public_catalog'
  )),
  reason text not null check (length(reason) > 10)
) on commit drop;

insert into hab571_sd_registry (proname, overloads, anon_allowed, category, reason) values
  ('accept_admin_invitation', 1, true, 'token', 'token hash plus authenticated caller'),
  ('accept_customer_invitation', 1, false, 'token', 'token hash plus caller email must match the invitation'),
  ('accept_customer_invitation_v2', 1, false, 'token', 'token hash plus caller email must match the invitation'),
  ('accept_invitation', 1, false, 'token', 'token hash plus authenticated caller'),
  ('acknowledge_announcement', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('add_assembly_agenda_item', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('add_maintenance_service_log', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('add_service_request_comment', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('announcement_audience_valid', 1, true, 'predicate', 'boolean over supplied ids; returns no row data'),
  ('annul_solvency_certificate', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('apply_late_fees', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('approve_budget_version', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('approve_payment', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('archive_announcement', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('archive_community_document', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('archive_notification', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('authorize_treasury_overdraft', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('begin_customer_billing_setup_v1', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('can_access_announcement', 1, false, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_access_service_request', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_approve_budgets', 1, true, 'delegated', 'returns can_approve_expenses(target) for the caller'),
  ('can_approve_expenses', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_approve_maintenance', 1, false, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_approve_payment', 1, false, 'delegated', 'payment_approval_requirement() denies callers without can_review_payments'),
  ('can_create_service_request', 1, false, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_manage_announcements', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_manage_budgets', 1, true, 'delegated', 'returns can_manage_expenses(target) for the caller'),
  ('can_manage_collection_provider_connections', 1, false, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_manage_community_documents', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_manage_condominium_structure', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_manage_expenses', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_manage_governance', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_manage_maintenance', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_manage_payment_draft_by_id', 1, false, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_manage_people', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_manage_receivables', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_manage_service_requests', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_manage_treasury', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_propose_payment_agreement', 1, false, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_read_admin_audit_log', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_read_board_aggregates', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_read_budgets', 1, true, 'delegated', 'returns can_read_expenses(target) for the caller'),
  ('can_read_collection_provider_connections', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_read_community_document', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_read_community_document_scope', 1, false, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_read_condominium', 1, false, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_read_expenses', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_read_financial_unit', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_read_governance', 1, false, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_read_internal_service_requests', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_read_late_fee_settings', 1, false, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_read_maintenance', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_read_organization', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_read_payment_methods', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_read_people', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_read_receivables', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_read_treasury', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_read_unit', 1, false, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_register_payment_for', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_review_announcements', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_review_payments', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_submit_payment', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('can_upload_payment_proof', 1, false, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('cancel_recurring_charge_run', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('cancel_service_request', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('cast_governance_vote', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('close_treasury_reconciliation', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('configure_condominium_currency_policy', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('configure_governance_voting_rules', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('configure_solvency_policy', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('correct_community_person_relationship', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('correct_unit_occupancy_type', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('correct_unit_owner_percentage', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('create_admin_invitation', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('create_admin_workspace', 1, true, 'self_service', 'authenticated caller creates its own workspace; rejects a caller that already has one'),
  ('create_admin_workspace_v2', 1, true, 'self_service', 'authenticated caller creates its own workspace; rejects a caller that already has one'),
  ('create_announcement', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('create_assembly', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('create_assembly_action_item', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('create_assembly_resolution', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('create_budget_period', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('create_budget_revision', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('create_collection_provider_connection', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('create_community_document', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('create_community_document_category', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('create_community_document_folder', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('create_condominium', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('create_condominium_with_profile', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('create_condominium_with_profile_v2', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('create_customer_invitation', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('create_customer_invitation_v2', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('create_customer_invitation_v3', 1, false, 'gate', 'raises unless is_platform_admin(), then delegates to create_customer_invitation_v2 (Release F free pilot)'),
  ('create_customer_invitation_workspace_v1', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('create_expense', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('create_financial_scope', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('create_governance_proposal', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('create_governance_proposal_v2', 1, true, 'delegated', 'create_governance_proposal() and configure_governance_voting_rules() authorize the caller'),
  ('create_maintenance_asset', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('create_maintenance_plan', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('create_maintenance_quote', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('create_maintenance_work_order', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('create_organization_with_condominium', 1, true, 'self_service', 'authenticated caller becomes owner of the organization it creates'),
  ('create_payment_agreement', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('create_payment_draft', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('create_person_with_initial_context', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('create_receivable_item', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('create_recurring_charge_plan', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('create_resident_invitation', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('create_self_service_trial_workspace_v1', 1, false, 'self_service', 'authenticated caller creates only its own first workspace; idempotency per caller; refuses a caller holding a free pilot invitation, then delegates to habitta_internal (Release F)'),
  ('create_service_request', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('create_treasury_account', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('create_treasury_reconciliation', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('create_treasury_transfer', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('decide_maintenance_quote', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('delete_assembly_agenda_item', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('delete_payment_method', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('disable_collection_provider_connection', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('evaluate_unit_solvency', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('finish_condominium_deletion_storage_cleanup', 1, false, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('generate_due_maintenance_work_orders', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('get_admin_invitation_preview', 1, true, 'token', 'token-gated preview read before an account exists'),
  ('get_assembly_quorum', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('get_budget_actual_vs_budget', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('get_condominium_deletion_storage_keys', 1, false, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('get_condominium_notification_settings', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('get_customer_commercial_checkout_preview_v1', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('get_customer_invitation_preview', 1, true, 'token', 'token-gated preview read before an account exists'),
  ('get_customer_invitation_preview_v2', 1, true, 'token', 'token-gated preview read before an account exists'),
  ('get_expense_summary', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('get_governance_decision', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('get_governance_eligibility', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('get_governance_results', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('get_late_fee_settings', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('get_my_customer_onboarding_invitation', 1, false, 'caller_scoped', 'only invitations accepted by auth.uid()'),
  ('get_my_notification_preferences', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('get_my_notifications', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('get_my_unread_notification_count', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('get_payment_allocation_intent', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('get_payment_approval_policy', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('get_platform_commercial_overview', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('get_platform_condominium_overview', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('get_platform_customer_360', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('get_platform_operations_overview', 1, false, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('get_public_plan_catalog', 1, true, 'public_catalog', 'public by design: non-customer catalogue fields only'),
  ('get_receivables_aging', 1, false, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('get_receivables_summary', 1, false, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('get_resident_financial_units', 1, false, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('get_resident_invitation_preview', 1, true, 'token', 'token-gated preview read before an account exists'),
  ('get_treasury_accounts', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('get_treasury_reconciliation_workspace', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('get_unit_account_statement', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('get_unit_credit_balances', 1, false, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('get_unit_statement', 1, false, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('has_active_owner_relationship', 1, false, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('has_active_resident_relation', 1, false, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('has_active_tenant_occupancy', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('has_condominium_purge_authorization', 1, false, 'purge_session', 'true only inside the purge transaction of this backend'),
  ('import_opening_balances', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('import_people_csv', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('import_structure_csv', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('is_active_tenant_for_unit', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('is_condominium_admin', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('is_condominium_purge_authorized', 1, false, 'purge_session', 'true only inside the purge transaction of this backend'),
  ('is_organization_owner', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('is_organization_owner_for_condominium', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('is_platform_admin', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('is_restricted_resident_only_for_condominium', 1, false, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('is_tenant_only_for_condominium', 1, false, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('is_unit_condominium_purge_authorized', 1, false, 'purge_session', 'true only inside the purge transaction of this backend'),
  ('is_valid_assembly_action_assignee', 1, true, 'predicate', 'boolean over supplied ids; returns no row data'),
  ('is_valid_maintenance_assignee', 1, true, 'predicate', 'boolean over supplied ids; returns no row data'),
  ('is_valid_service_request_assignee', 1, true, 'predicate', 'boolean over supplied ids; returns no row data'),
  ('issue_solvency_certificate', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('link_community_document', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('link_maintenance_expense', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('list_admin_audit_events', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('list_assembly_action_assignees', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('list_assembly_action_item_assignee_labels', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('list_condominium_team', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('list_condominium_team_access', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('list_customer_invitations_for_platform', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('list_payment_actor_names', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('maintenance_work_order_has_completion_evidence', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('manage_condominium_team_member', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('mark_all_notifications_read', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('mark_announcement_read', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('mark_notification_read', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('match_treasury_movement', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('move_assembly_agenda_item', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('my_commercial_summary', 1, false, 'gate', 'raises unless caller is owner/admin of the condominium'),
  ('my_entitlements', 1, false, 'caller_scoped', 'memberships of auth.uid() only'),
  ('override_governance_proposal_decision', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('payment_agreement_actor_kind', 1, false, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('payment_approval_requirement', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('payment_transition', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('platform_activate_subscription', 1, false, 'gate', 'hab424_require_platform_admin() raises for non platform admins'),
  ('platform_apply_commercial_offer', 1, false, 'gate', 'hab424_require_platform_admin() raises for non platform admins'),
  ('platform_change_plan', 1, false, 'gate', 'hab424_require_platform_admin() raises for non platform admins'),
  ('platform_create_commercial_offer', 1, false, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  ('platform_disable_commercial_offer', 1, false, 'gate', 'hab424_require_platform_admin() raises for non platform admins'),
  ('platform_gift_months', 1, false, 'gate', 'hab424_require_platform_admin() raises for non platform admins'),
  ('platform_start_free_pilot', 1, false, 'gate', 'habitta_internal.require_platform_admin() raises for non platform admins (Release F)'),
  ('platform_extend_free_pilot', 1, false, 'gate', 'habitta_internal.require_platform_admin() raises for non platform admins (Release F)'),
  ('platform_convert_free_pilot', 1, false, 'gate', 'habitta_internal.require_platform_admin() raises for non platform admins (Release F)'),
  ('platform_close_free_pilot', 1, false, 'gate', 'habitta_internal.require_platform_admin() raises for non platform admins (Release F)'),
  ('platform_request_condominium_deletion', 1, false, 'gate', 'habitta_internal.require_platform_admin() raises for non platform admins; typed confirmation; audited (HAB-418)'),
  ('platform_list_commercial_offers', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('platform_reactivate_subscription', 1, false, 'gate', 'hab424_require_platform_admin() raises for non platform admins'),
  ('platform_request_subscription_cancellation', 1, false, 'gate', 'hab424_require_platform_admin() raises for non platform admins'),
  ('platform_start_30_day_trial', 1, false, 'gate', 'hab424_require_platform_admin() raises for non platform admins'),
  ('platform_undo_scheduled_cancellation', 1, false, 'gate', 'hab424_require_platform_admin() raises for non platform admins'),
  ('post_charge_batch', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('post_charge_installment_plans', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('post_recurring_charge_run', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('prepare_recurring_charge_run', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('preview_charge_batch', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('preview_charge_installment_plans', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('preview_late_fees', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('preview_opening_balances', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('preview_payment_allocation', 1, false, 'delegated', 'validate_payment_allocations() authorizes the caller'),
  ('preview_structure_import', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('publish_announcement', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('publish_assembly_minutes', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('publish_assembly_resolution', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('record_admin_invitation_delivery', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('record_announcement_attachment', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('record_approved_exchange_rate', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('record_assembly_attendance', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('record_community_document_download', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('record_community_document_version', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('record_customer_commercial_consent_v1', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('record_customer_invitation_delivery', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('record_expense_attachment', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('record_governance_attachment', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('record_maintenance_attachment', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('record_payment_proof', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('record_resident_invitation_delivery', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('record_service_request_attachment', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('record_treasury_movement', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('reject_budget_version', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('remediate_condominium_topology', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('rename_organization', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('request_condominium_deletion', 1, false, 'gate', 'raises unless caller is organization_owner of the condominium; typed confirmation'),
  ('return_recurring_charge_run_for_correction', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('reverse_payment', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('reverse_receivable_item', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('reverse_treasury_movement', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('reverse_treasury_transfer', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('revert_unit_ownership_transfer', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('revoke_admin_invitation', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('revoke_customer_invitation', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('revoke_resident_invitation', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('save_assembly_minutes', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('save_payment_allocation_intent', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('schedule_announcement', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('schedule_recurring_charge_run', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('select_expense_treasury_account', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('select_payment_treasury_account', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('set_condominium_charge_scope', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('set_payment_approval_designation', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('set_recurring_charge_plan_status', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('set_unit_communication_assignment', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('submit_budget_version', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('submit_payment', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('transfer_unit_ownership', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('transition_assembly', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('transition_assembly_action_item', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('transition_expense', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('transition_governance_proposal', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('transition_maintenance_work_order', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('transition_payment_agreement', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('unschedule_announcement', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('update_announcement', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('update_assembly', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('update_assembly_action_item', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('update_assembly_agenda_item', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('update_community_document_category', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('update_community_document_folder', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('update_condominium_notification_settings', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('update_condominium_profile', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('update_expense', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('update_financial_scope', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('update_late_fee_settings', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('update_maintenance_asset', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('update_maintenance_plan', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('update_maintenance_work_order', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('update_my_notification_preferences', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('update_payment_draft', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('update_recurring_charge_plan', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('update_service_request', 1, true, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('update_treasury_account', 1, false, 'gate', 'raises or denies before acting unless the caller is authorized (IF ... THEN RAISE)'),
  ('user_can_access_service_request_unit', 1, true, 'caller_scoped', 'rows and answers restricted to auth.uid() or caller permission predicates in WHERE'),
  -- Epic #515 Release C2 (credit application, receivables workspace, treasury book).
  ('approve_credit_application', 1, false, 'gate', 'denies without can_review_payments, then the HAB-629 independence rule and the self-benefit prohibition'),
  ('can_request_unit_credit_application', 1, false, 'predicate', 'boolean about the caller''s own active ownership of the supplied unit'),
  ('configure_currency_rate_rule', 1, false, 'gate', 'raises unless auth.uid() and can_manage_receivables for the condominium'),
  ('decline_credit_application', 1, false, 'gate', 'raises unless can_review_payments; posts nothing'),
  ('dismiss_credit_application_request', 1, false, 'gate', 'raises unless can_manage_receivables for the condominium'),
  ('get_receivables_overview', 1, false, 'gate', 'raises unless can_read_board_aggregates; returns aggregates only'),
  ('get_receivables_portfolio', 1, false, 'caller_scoped', 'rows only when can_read_receivables for the condominium (WHERE)'),
  ('get_receivables_portfolio_people', 1, false, 'caller_scoped', 'rows only when can_read_receivables for the condominium (WHERE)'),
  ('get_treasury_account_ledger', 1, false, 'gate', 'raises unless auth.uid() and can_read_treasury; account must belong to the condominium'),
  ('propose_credit_application', 1, false, 'gate', 'raises unless can_manage_receivables; unit, charges and rates must belong to the condominium'),
  ('request_credit_application', 1, false, 'gate', 'raises unless the caller owns the unit or manages receivables'),
  ('reverse_credit_application', 1, false, 'gate', 'raises unless can_review_payments; compensating reversal only'),
  ('send_receivable_reminders', 1, false, 'gate', 'raises unless can_manage_receivables; unit must belong to the condominium'),
  ('suggest_credit_application', 1, false, 'gate', 'raises unless can_read_financial_unit for a unit of the condominium'),
  -- Epic #515 Release C3 (roles, capabilities, board, topology).
  ('designate_unit_primary_owner', 1, false, 'gate', 'raises unless can_manage_people; ownership must be current and in the unit; audited in person_relationship_corrections'),
  ('get_unit_participation_status', 1, false, 'caller_scoped', 'rows only when can_read_people for the condominium (WHERE)'),
  ('grant_person_capability', 1, false, 'gate', 'raises unless can_manage_condominium_structure; closed catalog, no self-grant, unit scope needs a current link'),
  ('has_person_capability', 1, false, 'predicate', 'boolean about the caller''s own capability grants (auth.uid())'),
  ('provision_building_billing_accounts', 1, false, 'gate', 'raises unless can_manage_condominium_structure; multi-building topology only'),
  ('revoke_person_capability', 1, false, 'gate', 'raises unless can_manage_condominium_structure; grant must belong to the condominium'),
  ('verify_solvency_certificate', 1, true, 'token', 'public by design: verification id handed to the verifier'),
  -- Commercial Readiness (2026-12-10): reviewed with the CR-B/CR-C/CR-P migrations.
  ('accept_legal_documents', 1, false, 'self_service', 'caller records only its own acceptance; refuses non-current documents and enforcement off (CR-B)'),
  ('acknowledge_payment_provider_alert', 1, false, 'gate', 'raises unless can_review_payments for the alert condominium (CR-P)'),
  ('activate_provider_payment_method', 1, false, 'gate', 'raises unless can_manage_collection_provider_connections for the condominium (CR-P)'),
  ('add_support_request_message', 1, false, 'gate', 'raises unless requester of the request or platform admin; internal notes platform only (CR-C)'),
  ('begin_provider_connection', 1, false, 'gate', 'raises unless can_manage_collection_provider_connections for the condominium (CR-P)'),
  ('create_support_request', 1, false, 'gate', 'raises unless organization owner or condominium staff of the condominium (CR-C)'),
  ('disable_provider_connection', 1, false, 'gate', 'raises unless can_manage_collection_provider_connections for the condominium (CR-P)'),
  ('get_current_legal_documents', 1, true, 'public_catalog', 'public by design: only current published legal texts, never drafts (CR-B)'),
  ('get_legal_acceptance_mode', 1, true, 'public_catalog', 'public by design: returns the enforcement mode string only (CR-B)'),
  ('get_my_legal_acceptance_status', 1, false, 'caller_scoped', 'rows restricted to auth.uid() acceptances (CR-B)'),
  ('get_my_platform_announcements', 1, false, 'caller_scoped', 'only announcements whose recipients include auth.uid() (CR-C)'),
  ('get_support_request_thread', 1, false, 'gate', 'raises unless requester or platform admin; internal notes hidden from customers (CR-C)'),
  ('list_condominium_payment_providers', 1, false, 'gate', 'raises unless can_review_payments; account id masked (CR-P)'),
  ('list_my_support_requests', 1, false, 'caller_scoped', 'rows restricted to requester_user_id = auth.uid() (CR-C)'),
  ('list_payment_provider_alerts', 1, false, 'gate', 'raises unless can_review_payments for the condominium (CR-P)'),
  ('list_provider_charges', 1, false, 'gate', 'raises unless can_review_payments for the condominium (CR-P)'),
  ('mark_platform_announcement_read', 1, false, 'self_service', 'caller marks only announcements addressed to itself (CR-C)'),
  ('platform_authorize_user_action', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin)'),
  ('platform_billing_summary', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin)'),
  ('platform_get_business_settings', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin)'),
  ('platform_get_health', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin)'),
  ('platform_get_legal_document', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin)'),
  ('platform_get_legal_settings', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin)'),
  ('platform_get_support_request', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin)'),
  ('platform_issue_saas_invoice', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin)'),
  ('platform_list_announcements', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin)'),
  ('platform_list_audit_events', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin)'),
  ('platform_list_message_templates', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin)'),
  ('platform_list_collection_accounts', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin)'),
  ('platform_list_capabilities', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin)'),
  ('platform_list_legal_documents', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin)'),
  ('platform_list_plans', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin)'),
  ('platform_list_saas_invoices', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin)'),
  ('platform_list_saas_payments', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin)'),
  ('platform_list_support_requests', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin)'),
  ('platform_list_users', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin)'),
  ('platform_dashboard_summary', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin V2)'),
  ('platform_generate_subscription_invoices', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin V2)'),
  ('platform_get_customer_workspace', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin V2)'),
  ('platform_get_operations_health', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin V2)'),
  ('platform_set_trial_days', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin V2)'),
  ('platform_publish_announcement', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin)'),
  ('platform_publish_legal_document', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin)'),
  ('platform_record_saas_payment', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin)'),
  ('platform_retire_legal_document', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin)'),
  ('platform_reverse_saas_payment', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin)'),
  ('platform_save_announcement', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin)'),
  ('platform_save_collection_account', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin)'),
  ('platform_save_legal_document_draft', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin)'),
  ('platform_save_message_template', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin)'),
  ('platform_save_plan', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin)'),
  ('platform_update_business_settings', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin)'),
  ('platform_update_legal_settings', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin)'),
  ('platform_update_support_request', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin)'),
  ('platform_void_saas_invoice', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin)'),
  ('platform_withdraw_announcement', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Commercial Readiness Super Admin)'),
  ('prepare_provider_charge', 1, false, 'gate', 'raises unless can_manage_payment_draft for the payment; amounts computed server-side (CR-P)'),
  ('preview_provider_charge', 1, false, 'gate', 'raises unless can_submit_payment or can_review_payments for the payment (CR-P)'),
  ('save_processing_fee_policy', 1, false, 'gate', 'raises unless can_manage_collection_provider_connections for the condominium (CR-P)'),
  ('submit_demo_request', 1, true, 'self_service', 'public website form: creates only a website sales_demo request, bounded per email (CR-D)'),
  -- Website & Marketing (20261212120000_wm_website_marketing.sql)
  ('get_public_commercial_catalog_v1', 1, true, 'public_catalog', 'public by design: public plans, trial length and promotions marked for the website only'),
  ('get_published_website_content_v1', 1, true, 'public_catalog', 'public by design: only the website content version live now, never drafts or scheduled versions'),
  ('platform_cancel_website_schedule_v1', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Website & Marketing)'),
  ('platform_discard_website_draft_v1', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Website & Marketing)'),
  ('platform_get_website_overview_v1', 1, false, 'gate', 'raises before reading unless is_platform_admin() (Website & Marketing)'),
  ('platform_get_website_version_v1', 1, false, 'gate', 'raises before reading unless is_platform_admin() (Website & Marketing)'),
  ('platform_list_promotions_v1', 1, false, 'gate', 'raises before reading unless is_platform_admin() (Website & Marketing)'),
  ('platform_list_website_prospects_v1', 1, false, 'gate', 'raises before reading unless is_platform_admin() (Website & Marketing)'),
  ('platform_publish_website_draft_v1', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Website & Marketing)'),
  ('platform_restore_website_version_v1', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Website & Marketing)'),
  ('platform_save_promotion_v1', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Website & Marketing)'),
  ('platform_save_website_draft_v1', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Website & Marketing)'),
  ('platform_set_promotion_active_v1', 1, false, 'gate', 'raises before acting unless is_platform_admin() (Website & Marketing)'),
  ('can_export_condominium_data', 1, false, 'caller_scoped', 'boolean for auth.uid() only: condominium_admin of the condominium or organization_owner of its organization (BDR)'),
  ('get_condominium_data_export_overview_v1', 1, false, 'gate', 'raises 42501 before reading unless can_export_condominium_data(p_condominium) (BDR)'),
  ('request_condominium_data_export_v1', 1, false, 'gate', 'raises 42501 before acting unless can_export_condominium_data(p_condominium) (BDR)'),
  ('cancel_condominium_data_export_v1', 1, false, 'gate', 'raises 42501 unless can_export_condominium_data() for the condominium of the job (BDR)'),
  ('save_condominium_data_export_schedule_v1', 1, false, 'gate', 'raises 42501 before acting unless can_export_condominium_data(p_condominium) (BDR)'),
  ('authorize_condominium_data_export_download_v1', 1, false, 'gate', 'raises 42501 unless can_export_condominium_data() for the condominium of the job; returns no storage key (BDR)'),
  ('platform_advance_recovery_request_v1', 1, false, 'gate', 'raises before acting unless is_platform_admin() (BDR)'),
  ('platform_create_recovery_request_v1', 1, false, 'gate', 'raises before acting unless is_platform_admin() (BDR)'),
  ('platform_get_backup_overview_v1', 1, false, 'gate', 'raises before reading unless is_platform_admin() (BDR)'),
  ('platform_list_backup_runs_v1', 1, false, 'gate', 'raises before reading unless is_platform_admin() (BDR)'),
  ('platform_list_data_exports_v1', 1, false, 'gate', 'raises before reading unless is_platform_admin() (BDR)'),
  ('platform_list_recovery_requests_v1', 1, false, 'gate', 'raises before reading unless is_platform_admin() (BDR)'),
  ('platform_authorize_object_restore_v1', 1, false, 'gate', 'raises before reading unless is_platform_admin(); checks request status, validity, scope and the object record (BDR)'),
  ('platform_record_object_restore_v1', 1, false, 'gate', 'raises before acting unless is_platform_admin() and the request is authorized (BDR)'),
  ('platform_update_backup_policy_v1', 1, false, 'gate', 'raises before acting unless is_platform_admin() (BDR)'),
  ('get_my_profile_v1', 1, false, 'self_service', 'reads only the row of auth.uid(); raises without a session (Release E)'),
  ('update_my_profile_v1', 1, false, 'self_service', 'writes only the row of auth.uid() with server-side validation; raises without a session (Release E)');

-- Findings for the whole public schema: unregistered, new overload, or anon reach not approved.
create function pg_temp.hab571_findings()
returns setof text
language sql
stable
as $$
  with exposed as (
    select p.proname,
           has_function_privilege('anon', p.oid, 'EXECUTE') as anon_exec
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prokind = 'f'
      and p.prosecdef
      and p.prorettype <> 'trigger'::regtype
      and (has_function_privilege('anon', p.oid, 'EXECUTE')
        or has_function_privilege('authenticated', p.oid, 'EXECUTE'))
  ), by_name as (
    select proname, count(*)::integer as overloads, bool_or(anon_exec) as anon_exec
    from exposed group by proname
  )
  select format('unregistered:%s', b.proname)
  from by_name b left join hab571_sd_registry r using (proname)
  where r.proname is null
  union all
  select format('new_overload:%s(%s>%s)', b.proname, b.overloads, r.overloads)
  from by_name b join hab571_sd_registry r using (proname)
  where b.overloads > r.overloads
  union all
  select format('anon_not_allowed:%s', b.proname)
  from by_name b join hab571_sd_registry r using (proname)
  where b.anon_exec and not r.anon_allowed
  order by 1
$$;

-- Registry entries labelled gate or caller_scoped must at least show caller-dependent logic in
-- their BODY (prosrc, never the header with the function's own name). This catches a mislabelled
-- entry; it does not by itself prove authorization, which is what the review and the behavioural
-- tests are for.
create function pg_temp.hab571_tokenless_claims()
returns setof text
language sql
stable
as $$
  select distinct format('tokenless_%s:%s', r.category, p.proname)
  from hab571_sd_registry r
  join pg_proc p on p.proname = r.proname
  join pg_namespace n on n.oid = p.pronamespace and n.nspname = 'public'
  where r.category in ('gate', 'caller_scoped')
    and p.prosecdef
    and p.prosrc !~* '(auth\.uid\(\)|auth\.role\(\)|auth\.jwt\(\)|(can|is|has)_[a-z0-9_]+\s*\(|require_[a-z0-9_]+\s*\()'
  order by 1
$$;

-- 1. The live catalog has no unreviewed client-reachable SECURITY DEFINER function.
select is(
  array(select pg_temp.hab571_findings()),
  '{}'::text[],
  'every client-reachable SECURITY DEFINER function is reviewed, with no extra overload or anon grant'
);

-- 2. No registry entry labelled gate/caller_scoped has a body without caller-dependent logic.
select is(
  array(select pg_temp.hab571_tokenless_claims()),
  '{}'::text[],
  'gate and caller_scoped registry entries all show caller-dependent logic in their body'
);

-- 3. The registry cannot hide anything: every entry names a real public function.
select is(
  array(
    select r.proname::text from hab571_sd_registry r
    where not exists (
      select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = r.proname
    )
    order by 1
  ),
  '{}'::text[],
  'every registry entry still names an existing public function'
);

-- 4. Every SECURITY DEFINER function in public pins search_path.
select is(
  array(
    select p.oid::regprocedure::text
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef
      and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')
    order by 1
  ),
  '{}'::text[],
  'every SECURITY DEFINER function in public sets search_path'
);

-- 5. Why row_security=off is not the criterion: the owner of the SECURITY DEFINER functions also
-- owns RLS-protected tables without FORCE ROW LEVEL SECURITY (or bypasses RLS), so every such
-- function bypasses RLS whether it declares row_security=off or not.
select is(
  (
    select count(*)
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    join pg_roles owner_role on owner_role.oid = p.proowner
    where n.nspname = 'public' and p.prosecdef
      and not (
        owner_role.rolsuper or owner_role.rolbypassrls
        or exists (
          select 1 from pg_class c join pg_namespace cn on cn.oid = c.relnamespace
          where cn.nspname = 'public' and c.relowner = p.proowner
            and c.relrowsecurity and not c.relforcerowsecurity
        )
      )
  ),
  0::bigint,
  'every SECURITY DEFINER function owner bypasses RLS on public tables, so all are treated as privileged'
);

-- 6. Preserved from the previous guard: the documented public and token-gated exemptions exist
-- and stay reachable as designed.
select is(
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname='public' and p.proname in (
     'verify_solvency_certificate','get_public_plan_catalog','get_admin_invitation_preview',
     'get_resident_invitation_preview','get_customer_invitation_preview',
     'announcement_audience_valid','is_valid_assembly_action_assignee','is_valid_maintenance_assignee',
     'is_valid_service_request_assignee','create_governance_proposal_v2','preview_payment_allocation')),
  11::bigint,
  'every previously documented exemption still names a real function'
);
select ok(
  has_function_privilege('anon', 'public.get_public_plan_catalog()'::regprocedure, 'EXECUTE')
  and has_function_privilege('anon', 'public.verify_solvency_certificate(uuid)'::regprocedure, 'EXECUTE'),
  'public-by-design functions remain reachable by anon'
);

-- 7. capture_assembly_eligibility (#617) is internal: no client role can execute it.
select ok(
  not has_function_privilege('anon', 'public.capture_assembly_eligibility(uuid,uuid)'::regprocedure, 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.capture_assembly_eligibility(uuid,uuid)'::regprocedure, 'EXECUTE')
  and not exists (select 1 from hab571_sd_registry where proname = 'capture_assembly_eligibility'),
  'capture_assembly_eligibility is unreachable by anon and authenticated and is not registered as a client function'
);

/*
 * Negative regression probes. Each one reproduces a false negative of the old guard or a false
 * positive of "authorization by presence", and must be reported. They are created inside this
 * transaction and rolled back.
 */

-- 8. A function named can_* no longer exempts itself.
create function public.can_probe_571_selfname(target uuid)
returns boolean language sql stable security definer set search_path = public as $$ select true $$;
grant execute on function public.can_probe_571_selfname(uuid) to authenticated;
select ok(
  'unregistered:can_probe_571_selfname' = any(array(select pg_temp.hab571_findings())),
  'a SECURITY DEFINER function named can_* without review is reported'
);

-- 9. auth.uid() and a helper call that gate nothing do not count as authorization.
create function public.probe_571_presence_only(target uuid)
returns uuid language plpgsql security definer set search_path = public set row_security = off as $$
declare
  who uuid := auth.uid();
  admin boolean := public.is_platform_admin();
begin
  return target;
end $$;
grant execute on function public.probe_571_presence_only(uuid) to authenticated;
select ok(
  'unregistered:probe_571_presence_only' = any(array(select pg_temp.hab571_findings())),
  'mentioning auth.uid() and calling a helper without gating is still reported'
);

-- 10. A SECURITY DEFINER function without row_security=off is covered.
create function public.probe_571_without_row_security()
returns bigint language sql stable security definer set search_path = public as $$
  select count(*) from public.payments
$$;
grant execute on function public.probe_571_without_row_security() to authenticated;
select ok(
  'unregistered:probe_571_without_row_security' = any(array(select pg_temp.hab571_findings())),
  'a privileged function that does not declare row_security=off is reported'
);

-- 11. A new overload of a reviewed function needs its own review.
create function public.can_approve_payment(target uuid)
returns boolean language sql stable security definer set search_path = public as $$ select true $$;
grant execute on function public.can_approve_payment(uuid) to authenticated;
select ok(
  'new_overload:can_approve_payment(2>1)' = any(array(select pg_temp.hab571_findings())),
  'a new client-reachable overload of a registered function is reported'
);

-- 12. A new anon grant on a function reviewed as authenticated-only is reported.
grant execute on function public.payment_approval_requirement(uuid, uuid) to anon;
select ok(
  'anon_not_allowed:payment_approval_requirement' = any(array(select pg_temp.hab571_findings())),
  'anon EXECUTE on an authenticated-only function is reported'
);
revoke execute on function public.payment_approval_requirement(uuid, uuid) from anon;

-- 13. A registry entry claiming a gate whose body has no caller-dependent logic is reported.
create function public.probe_571_mislabelled(target uuid)
returns uuid language sql stable security definer set search_path = public as $$ select target $$;
grant execute on function public.probe_571_mislabelled(uuid) to authenticated;
insert into hab571_sd_registry values
  ('probe_571_mislabelled', 1, false, 'gate', 'deliberately mislabelled probe for this test');
select ok(
  'tokenless_gate:probe_571_mislabelled' = any(array(select pg_temp.hab571_tokenless_claims())),
  'a gate label on a body without caller-dependent logic is reported'
);

-- 14. The registry existence check reports an entry whose function is gone.
insert into hab571_sd_registry values
  ('probe_571_missing_function', 1, false, 'gate', 'entry for a function that does not exist');
select ok(
  exists (
    select 1 from hab571_sd_registry r
    where r.proname = 'probe_571_missing_function'
      and not exists (select 1 from pg_proc p where p.proname = r.proname)
  ),
  'a registry entry without a function is detectable'
);

/* Positive probes: what must NOT be reported. */

-- 15. An internal SECURITY DEFINER function with no client EXECUTE.
create function public.probe_571_internal()
returns boolean language sql stable security definer set search_path = public as $$ select true $$;
revoke all on function public.probe_571_internal() from public, anon, authenticated;
select ok(
  not exists (select 1 from pg_temp.hab571_findings() f where f like '%probe_571_internal%'),
  'an internal SECURITY DEFINER function without client EXECUTE is not reported'
);

-- 16. A SECURITY INVOKER function runs under the caller's RLS and is out of scope.
create function public.probe_571_invoker()
returns boolean language sql stable security invoker set search_path = public as $$ select true $$;
grant execute on function public.probe_571_invoker() to authenticated;
select ok(
  not exists (select 1 from pg_temp.hab571_findings() f where f like '%probe_571_invoker%'),
  'a SECURITY INVOKER function is not reported'
);

-- 17. A reviewed function with a real gate is accepted once registered.
create function public.probe_571_reviewed_gate(target uuid)
returns uuid language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.is_platform_admin() then
    raise exception using errcode = '42501', message = 'platform admin required';
  end if;
  return target;
end $$;
-- Granted the way every reviewed migration grants (revoke from public and anon first): the local
-- Supabase default privileges give anon EXECUTE on any new public function, and an entry reviewed
-- as authenticated-only must not carry that grant. The guard reports it (probe 12), so the probe
-- has to reproduce the reviewed state, not the default one.
revoke all on function public.probe_571_reviewed_gate(uuid) from public, anon;
grant execute on function public.probe_571_reviewed_gate(uuid) to authenticated;
insert into hab571_sd_registry values
  ('probe_571_reviewed_gate', 1, false, 'gate', 'raises unless the caller is a platform admin');
select ok(
  not has_function_privilege('anon', 'public.probe_571_reviewed_gate(uuid)'::regprocedure, 'EXECUTE')
  and has_function_privilege('authenticated', 'public.probe_571_reviewed_gate(uuid)'::regprocedure, 'EXECUTE')
  and not exists (select 1 from pg_temp.hab571_findings() f where f like '%probe_571_reviewed_gate%')
  and not exists (select 1 from pg_temp.hab571_tokenless_claims() f where f like '%probe_571_reviewed_gate%'),
  'a registered function with a real gate is accepted'
);

-- 18. ...and its gate is effective, not just present: a non-admin caller is refused.
set local role authenticated;
select set_config('request.jwt.claim.sub', '57100000-0000-0000-0000-0000000000ff', true);
select throws_ok(
  $$select public.probe_571_reviewed_gate('57100000-0000-0000-0000-0000000000aa')$$,
  '42501', 'platform admin required',
  'the reviewed gate rejects an authenticated caller who is not authorized'
);
reset role;

select * from finish();
rollback;
