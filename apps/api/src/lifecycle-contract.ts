/**
 * HAB-356: lifecycle completeness contract.
 *
 * A module can look finished — premium layout, responsive, correct RLS — and still trap the
 * administrator with an entity that can be created and never corrected. This file is the
 * machine-readable answer to "what is the safe correction path for X?", and the companion test
 * refuses to let a new create route ship without one.
 *
 * Classification (from #351):
 *   - `configuration`  mutable settings. Correction is an edit.
 *   - `lifecycle`      mutable until a state transition freezes it. Correction is an edit while
 *                      the object is still open, plus the transition itself.
 *   - `history`        immutable financial or legal record. Correction is a reverse, adjustment,
 *                      supersede or annulment that adds a record instead of rewriting one.
 *   - `derived`        produced by the system from other data. Nothing to correct directly.
 *
 * `correction` names the route (or explicit action) that closes the loop. `knownGap` marks an
 * entity that has no correction path yet; every gap must carry the issue tracking it, so the
 * omission is visible in code review instead of being discovered by an administrator.
 */

export type LifecycleClassification = 'configuration' | 'lifecycle' | 'history' | 'derived';

export type LifecycleEntity = {
  /** Router key from apps/web/src/navigation.ts, or `platform` for account-level objects. */
  module: string;
  entity: string;
  /** Route literal exactly as registered in the API source. */
  create: string;
  classification: LifecycleClassification;
  /**
   * How the entity is corrected. Three shapes exist, because not every correction is a Worker
   * route and scanning only the API surface produced false gaps in the first sweep:
   *   - `/route/literal`  a route registered in apps/api/src
   *   - `rpc:name`        a Supabase function the web app calls directly through supabase-js
   *   - `supersede:name`  re-running the create function supersedes the previous record
   */
  correction: string | null;
  /** Issue tracking a missing correction path. Required whenever `correction` is null. */
  knownGap?: string;
  note?: string;
};

export const LIFECYCLE_CONTRACT: readonly LifecycleEntity[] = [
  // ---------------------------------------------------------------- platform / tenancy
  {
    module: 'platform',
    entity: 'organization',
    create: '/v1/organizations',
    classification: 'configuration',
    correction: '/v1/organizations/:organizationId',
  },
  {
    module: 'settings',
    entity: 'condominium',
    create: '/v1/condominiums',
    classification: 'configuration',
    correction: '/v1/condominiums/:id',
    note: 'HAB-360: name, legal identity and address are correctable; topology stays owned by remediate_condominium_topology.',
  },
  {
    module: 'settings',
    entity: 'SaaS billing setup attempt',
    create: '/:id/billing/setup',
    classification: 'lifecycle',
    correction: '/:id/billing/setup',
    note: 'HAB-436: provider setup sessions are immutable. A failed, expired or abandoned session is corrected by starting a fresh idempotent setup attempt; an issued provider session is never rewritten.',
  },
  // Building and unit creation/correction are covered once, below, by the "structure (structure
  // router)" entries — HAB-483 removed the legacy duplicate routes in index.ts that this pair of
  // entries used to describe (they were dead code, shadowed by structure-routes.ts all along).

  // ---------------------------------------------------------------- people
  {
    module: 'people',
    entity: 'person',
    create: '/v1/condominiums/:id/people',
    classification: 'configuration',
    correction: '/v1/condominiums/:id/people/:personId',
  },
  {
    module: 'people',
    entity: 'unit-owner assignment',
    create: '/v1/condominiums/:id/units/:unitId/owners',
    classification: 'lifecycle',
    correction: '/v1/condominiums/:id/unit-owners/:assignmentId',
    note: 'Closed with an end date; the assignment history is preserved.',
  },
  {
    module: 'people',
    entity: 'unit-occupancy assignment',
    create: '/v1/condominiums/:id/units/:unitId/occupancies',
    classification: 'lifecycle',
    correction: '/v1/condominiums/:id/unit-occupancies/:assignmentId',
  },
  {
    module: 'people',
    entity: 'person admin note',
    create: '/:id/people/:personId/admin-notes',
    classification: 'lifecycle',
    correction: '/:id/people/:personId/admin-notes/clear',
  },
  {
    module: 'people',
    entity: 'resident invitation',
    create: '/:condominiumId/resident-invitations',
    classification: 'lifecycle',
    correction: 'rpc:revoke_resident_invitation',
    note: 'Called directly from PeoplePanelV3 through supabase-js, not through the Worker.',
  },
  {
    module: 'team',
    entity: 'administrator invitation',
    create: '/:condominiumId/admin-invitations',
    classification: 'lifecycle',
    correction: 'rpc:revoke_admin_invitation',
    note: 'Called directly from TeamAccessPage through supabase-js, not through the Worker.',
  },
  {
    module: 'onboarding',
    entity: 'customer invitation',
    create: '/customer-invitations',
    classification: 'lifecycle',
    correction: '/customer-invitations/:invitationId/revoke',
    note: 'Issued by the platform team before any condominium exists. Resending supersedes the previous token; revoking retires one sent to the wrong address.',
  },

  // ---------------------------------------------------------------- fees
  {
    module: 'fees',
    entity: 'charge concept',
    create: '/v1/condominiums/:id/charge-concepts',
    classification: 'configuration',
    correction: '/v1/condominiums/:id/charge-concepts/:conceptId',
    note: 'HAB-354: identity fields freeze once financial history exists.',
  },
  {
    module: 'fees',
    entity: 'financial scope',
    create: '/:id/financial-scopes',
    classification: 'configuration',
    correction: '/:id/financial-scopes/:scopeId',
    note: 'HAB-355: prospective edit, archive instead of delete.',
  },
  {
    module: 'fees',
    entity: 'recurring charge plan',
    create: '/:id/recurring-charge-plans',
    classification: 'configuration',
    correction: '/:id/recurring-charge-plans/:planId',
    note: 'HAB-352 edits the plan; HAB-359 stops it without deleting published periods.',
  },
  {
    module: 'fees',
    entity: 'receivable item',
    create: '/v1/condominiums/:id/receivables',
    classification: 'history',
    correction: '/v1/condominiums/:id/receivables/:receivableId/reverse',
  },
  {
    module: 'fees',
    entity: 'resident invitation link',
    create: '/v1/condominiums/:id/invitations',
    classification: 'lifecycle',
    correction: '/v1/invitations/:token/accept',
    note: 'Superseded by issuing a new invitation; tokens expire on their own.',
  },
  {
    module: 'fees',
    entity: 'payment agreement proposal',
    create: '/:id/payment-agreements',
    classification: 'lifecycle',
    correction: '/:id/payment-agreements/:agreementId/transition',
    note: 'A repayment schedule never edits a receivable, allocation or ledger. Pending proposals are countered, accepted, rejected or cancelled through an immutable event trail.',
  },

  // ---------------------------------------------------------------- payments
  {
    module: 'payments',
    entity: 'payment method',
    create: '/v1/condominiums/:id/payment-methods',
    classification: 'configuration',
    correction: '/v1/condominiums/:id/payment-methods/:methodId',
    note: 'PATCH edits or deactivates; DELETE (delete_payment_method) removes only a method no payment references.',
  },
  {
    module: 'payments',
    entity: 'payment',
    create: '/v1/condominiums/:id/payments',
    classification: 'lifecycle',
    correction: '/v1/condominiums/:id/payments/:paymentId',
    note: 'Editable while draft or correction_requested; reversible once approved.',
  },
  {
    module: 'payments',
    entity: 'collection provider connector',
    create: '/v1/condominiums/:id/collection-connectors',
    classification: 'configuration',
    correction: '/v1/condominiums/:id/collection-connectors/:connectionId/disable',
    note: 'HAB-PAYMENT-CONNECTOR-HUB-001: stores authorized, condominium-scoped metadata only; it remains PENDING and cannot process payments or hold credentials.',
  },
  {
    module: 'payments',
    entity: 'collection provider connector disablement',
    create: '/v1/condominiums/:id/collection-connectors/:connectionId/disable',
    classification: 'lifecycle',
    correction: '/v1/condominiums/:id/collection-connectors',
    note: 'Disabling is terminal for that metadata record. A mistake is corrected by creating a distinct PENDING connector, never by restoring or changing its status to CONNECTED.',
  },

  // ---------------------------------------------------------------- treasury
  {
    module: 'treasury',
    entity: 'treasury account',
    create: '/:id/treasury/accounts',
    classification: 'configuration',
    correction: '/:id/treasury/accounts/:accountId',
    note: 'HAB-360: descriptive fields always correctable; currency and type freeze once movements exist; archiving refused while a balance remains.',
  },
  {
    module: 'treasury',
    entity: 'treasury movement',
    create: '/:id/treasury/movements',
    classification: 'history',
    correction: '/:id/treasury/movements/:movementId/reverse',
  },
  {
    module: 'treasury',
    entity: 'treasury transfer',
    create: '/:id/treasury/transfers',
    classification: 'history',
    correction: '/:id/treasury/transfers/:transferId/reverse',
    note: 'HAB-360: compensates both legs in one statement, so the two accounts can never drift apart.',
  },
  {
    module: 'treasury',
    entity: 'treasury reconciliation',
    create: '/:id/treasury/reconciliations',
    classification: 'lifecycle',
    correction: '/:id/treasury/reconciliations/:reconciliationId/close',
  },
  {
    module: 'treasury',
    entity: 'overdraft authorization',
    create: '/:id/treasury/overdraft-authorizations',
    classification: 'derived',
    correction: null,
    note: 'Not a gap: the authorization is a token matched at movement time by request key, amount and author. Unused it authorizes nothing; once used, the correction is reversing the movement it allowed.',
  },

  // ---------------------------------------------------------------- receivables (Epic #515 C2)
  {
    module: 'receivables',
    entity: 'credit application',
    create: '/:id/receivables/credit-applications',
    classification: 'history',
    correction: '/:id/receivables/credit-applications/:proposalId/reverse',
    note: 'Pending proposals are declined without posting; applied ones are corrected with a compensating reversal of both ledger legs.',
  },
  {
    module: 'receivables',
    entity: 'resident credit application request',
    create: '/:id/receivables/credit-requests',
    classification: 'lifecycle',
    correction: '/:id/receivables/credit-requests/:requestId/dismiss',
    note: 'Resolved by applying the credit or dismissed with a documented reason; it moves no money.',
  },
  {
    module: 'receivables',
    entity: 'manual receivable reminder',
    create: '/:id/receivables/units/:unitId/reminders',
    classification: 'derived',
    correction: null,
    note: 'Not a gap: a reminder is a notification event about an existing charge, deduplicated per charge and day; there is nothing to correct.',
  },

  // ---------------------------------------------------------------- financial policy
  {
    module: 'settings',
    entity: 'currency policy',
    create: '/:id/currency-policy',
    classification: 'configuration',
    correction: '/:id/currency-policy',
    note: 'Idempotent PUT.',
  },
  {
    module: 'settings',
    entity: 'solvency policy',
    create: '/:id/solvency-policy',
    classification: 'configuration',
    correction: '/:id/solvency-policy',
  },
  {
    module: 'settings',
    entity: 'approved exchange rate',
    create: '/:id/exchange-rates',
    classification: 'history',
    correction: 'supersede:record_approved_exchange_rate',
    note: 'Re-recording the rate for the same day and source marks the previous one superseded, so a wrong rate is corrected additively and never edited.',
  },
  {
    module: 'fees',
    entity: 'solvency certificate',
    create: '/:id/units/:unitId/solvency-certificates',
    classification: 'history',
    correction: '/:id/units/:unitId/solvency-certificates/:certificateId/annul',
    note: 'HAB-360: the certificate stays frozen; annulment is written once and public verification stops vouching for it.',
  },
  {
    module: 'units',
    entity: 'ownership transfer',
    create: '/:id/units/:unitId/ownership-transfers',
    classification: 'history',
    correction: '/:id/units/:unitId/ownership-transfers/:transferId/revert',
    note: 'HAB-360: closes the rows the transfer opened and starts fresh ones for the previous owners; only the newest transfer can be reverted.',
  },

  // ---------------------------------------------------------------- operations
  {
    module: 'expenses',
    entity: 'expense',
    create: '/:id/expenses',
    classification: 'lifecycle',
    correction: '/:id/expenses/:expenseId',
  },
  {
    module: 'maintenance',
    entity: 'maintenance asset',
    create: '/:id/maintenance/assets',
    classification: 'configuration',
    correction: '/:id/maintenance/assets/:assetId',
  },
  {
    module: 'maintenance',
    entity: 'work order',
    create: '/:id/maintenance/work-orders',
    classification: 'lifecycle',
    correction: '/:id/maintenance/work-orders/:workOrderId',
  },
  {
    module: 'maintenance',
    entity: 'work order quote',
    create: '/:id/maintenance/work-orders/:workOrderId/quotes',
    classification: 'lifecycle',
    correction: '/:id/maintenance/work-orders/:workOrderId/quotes/:quoteId/decision',
  },
  {
    module: 'requests',
    entity: 'service request',
    create: '/v1/condominiums/:id/requests',
    classification: 'lifecycle',
    correction: '/v1/condominiums/:id/requests/:requestId',
  },
  {
    module: 'announcements',
    entity: 'announcement',
    create: '/v1/condominiums/:id/announcements',
    classification: 'lifecycle',
    correction: '/v1/condominiums/:id/announcements/:announcementId',
  },

  // ---------------------------------------------------------------- governance
  {
    module: 'governance',
    entity: 'governance proposal',
    create: '/:id/governance-proposals',
    classification: 'lifecycle',
    correction: '/:id/governance-proposals/:proposalId/voting-rules',
  },
  {
    module: 'governance',
    entity: 'assembly',
    create: '/:id/assemblies',
    classification: 'lifecycle',
    correction: '/:id/assemblies/:assemblyId',
    note: 'HAB-GOVERNANCE-ASSEMBLIES-AGREEMENTS-UX-EDIT-001: title, description, schedule and location stay editable through draft and scheduled; voting basis and quorum freeze once scheduled; every field locks once the meeting starts (transition route still drives the status itself).',
  },
  {
    module: 'governance',
    entity: 'assembly action item',
    create: '/:id/assemblies/:assemblyId/action-items',
    classification: 'lifecycle',
    correction: '/:id/assemblies/:assemblyId/action-items/:actionItemId',
  },
  {
    module: 'budgets',
    entity: 'budget period',
    create: '/:id/budgets',
    classification: 'lifecycle',
    correction: '/:id/budgets/:periodId/revisions',
    note: 'Corrected by opening a revision, never by rewriting an approved version.',
  },

  // ---------------------------------------------------------------- documents
  {
    module: 'documents',
    entity: 'community document',
    create: '/:condominiumId/community-documents',
    classification: 'lifecycle',
    correction: '/:condominiumId/community-documents/:documentId/versions',
    note: 'Corrected by publishing a new version.',
  },
  {
    module: 'documents',
    entity: 'community document category',
    create: '/:condominiumId/community-documents/categories',
    classification: 'configuration',
    correction: '/:condominiumId/community-documents/categories/:categoryId',
    note: 'HAB-360: archiving refused while active documents still file under it.',
  },
  {
    module: 'documents',
    entity: 'community document folder',
    create: '/:condominiumId/community-documents/folders',
    classification: 'configuration',
    correction: '/:condominiumId/community-documents/folders/:folderId',
    note: 'HAB-360: reparenting cannot create a cycle; archiving refused while documents or child folders remain.',
  },
  // ---------------------------------------------------------------- structure (structure-routes)
  {
    module: 'units',
    entity: 'building (structure router)',
    create: '/:condominiumId/buildings',
    classification: 'configuration',
    correction: '/:condominiumId/buildings/:buildingId',
  },
  {
    module: 'units',
    entity: 'unit (structure router)',
    create: '/:condominiumId/units',
    classification: 'configuration',
    correction: '/:condominiumId/units/:unitId',
  },

  // ---------------------------------------------------------------- roles (Epic #515 C3)
  {
    module: 'people',
    entity: 'additional capability grant',
    create: '/:id/people/:personId/capabilities',
    classification: 'history',
    correction: '/:id/capability-grants/:grantId/revoke',
    note: 'D4: append-only. Revoking records who and when and ends access at once; a new grant replaces it.',
  },
  {
    module: 'people',
    entity: 'principal responsible designation',
    create: '/:id/units/:unitId/primary-owner',
    classification: 'history',
    correction: 'supersede:designate_unit_primary_owner',
    note: 'D6: designating another current owner supersedes the previous one; both sides are audited in person_relationship_corrections.',
  },
  {
    module: 'units',
    entity: 'whole-building billing account',
    create: '/:id/building-billing-accounts',
    classification: 'configuration',
    correction: '/:condominiumId/units/:unitId',
    note: 'P15: each account is a unit of type building; its visible name is edited and it is archived like any unit, its fiscal identity is immutable.',
  },

  // ---------------------------------------------------------------- catalogs
  {
    module: 'expenses',
    entity: 'expense category',
    create: '/:id/expense-categories',
    classification: 'configuration',
    correction: '/:id/expense-categories/:categoryId',
  },
  {
    module: 'expenses',
    entity: 'vendor',
    create: '/:id/vendors',
    classification: 'configuration',
    correction: '/:id/vendors/:vendorId',
  },
  {
    module: 'maintenance',
    entity: 'maintenance plan',
    create: '/:id/maintenance/plans',
    classification: 'configuration',
    correction: '/:id/maintenance/plans/:planId',
  },
  {
    module: 'requests',
    entity: 'service request category',
    create: '/v1/condominiums/:id/request-categories',
    classification: 'configuration',
    correction: '/v1/condominiums/:id/request-categories/:categoryId',
  },  // Commercial Readiness (CR-B, CR-D, CR-P).
  {
    module: 'payments',
    entity: 'payment provider connection',
    create: '/:id/payment-providers/stripe/onboarding',
    classification: 'lifecycle',
    // Disabling or replacing keeps the connection and its charges as history (STR-01).
    correction: '/:id/payment-providers/:connectionId/disable',
  },
  {
    module: 'payments',
    entity: 'provider card payment method',
    create: '/:id/payment-providers/:connectionId/payment-methods',
    classification: 'configuration',
    correction: '/:id/payment-providers/:connectionId/disable',
  },
  {
    module: 'payments',
    entity: 'provider charge',
    create: '/:id/payments/:paymentId/provider-checkout',
    classification: 'history',
    // A confirmed charge is corrected by the provider refund plus the existing audited reversal.
    correction: '/v1/condominiums/:id/payments/:paymentId/reverse',
  },
  {
    module: 'platform',
    entity: 'legal acceptance',
    create: '/acceptances',
    classification: 'history',
    // Evidence is never edited; a new document version asks for a new acceptance.
    correction: 'supersede:accept_legal_documents',
  },
  {
    module: 'platform',
    entity: 'website demo request',
    create: '/v1/demo-requests',
    classification: 'lifecycle',
    correction: 'rpc:platform_update_support_request',
  },
];

/**
 * Entities an administrator can create today with no safe way to correct them.
 *
 * `derived` entries are excluded on purpose: they are produced by the system from other data, so
 * there is nothing to correct directly and demanding an issue for them would be noise.
 */
export const lifecycleGaps = () =>
  LIFECYCLE_CONTRACT.filter(
    (entry) => entry.correction === null && entry.classification !== 'derived',
  );
