// How each exported dataset reads in the Excel workbook: headings in the chosen language, the
// name of a unit, person or concept instead of its identifier, statuses, roles and categories in
// words, and amounts, percentages and dates as real numbers. One standard for the 57 datasets of
// the 12 modules. The CSV files stay technical (identifiers, codes, exact values) and the
// manifest and the "Diccionario" sheet tie both together.
//
// Names come from the database, resolved inside the export's condominium only
// (habitta_internal.data_export_label): this file only says which column points to what.
import type { XlsxKind, XlsxValue } from '../documents/xlsx';
import type { ExportColumn, ExportRow } from './format';

export type ExportLanguage = 'es' | 'en';
type Text = readonly [es: string, en: string];
const T = (es: string, en: string): Text => [es, en];
export const say = (text: Text, language: ExportLanguage) => text[language === 'en' ? 1 : 0];

// ---- references ---------------------------------------------------------------------------------
export type ReferenceKind =
  | 'organization'
  | 'building'
  | 'unit'
  | 'scope'
  | 'person'
  | 'user'
  | 'concept'
  | 'charge_batch'
  | 'receivable'
  | 'ledger_entry'
  | 'payment'
  | 'allocation'
  | 'credit_application'
  | 'payment_method'
  | 'agreement'
  | 'proof'
  | 'expense_category'
  | 'vendor'
  | 'expense'
  | 'account'
  | 'movement'
  | 'transfer'
  | 'reconciliation'
  | 'exchange_rate'
  | 'budget'
  | 'budget_version'
  | 'announcement'
  | 'request_category'
  | 'request'
  | 'request_comment'
  | 'document_category'
  | 'folder'
  | 'document'
  | 'work_order'
  | 'quote'
  | 'proposal'
  | 'option';
/** A column whose kind depends on another column of the row (a movement's source, say). */
export type PolymorphicReference = { by: string; map: Record<string, ReferenceKind> };
export type Reference = ReferenceKind | PolymorphicReference;

const USER_COLUMNS = [
  'created_by',
  'updated_by',
  'approved_by',
  'reviewed_by',
  'rejected_by',
  'reversed_by',
  'revoked_by',
  'annulled_by',
  'archived_by',
  'closed_by',
  'certified_by',
  'decided_by',
  'issued_by',
  'matched_by',
  'posted_by',
  'proposed_by',
  'proposed_by_user_id',
  'submitted_by',
  'submitted_by_user_id',
  'uploaded_by',
  'user_id',
  'actor_user_id',
  'author_user_id',
  'assigned_to_user_id',
  'auth_user_id',
  'represented_user_id',
  'minutes_published_by',
  'payment_approval_designated_by',
];

const REFERENCES: Record<string, Reference> = {
  ...Object.fromEntries(USER_COLUMNS.map((column) => [column, 'user' as const])),
  organization_id: 'organization',
  building_id: 'building',
  unit_id: 'unit',
  scope_id: 'scope',
  financial_scope_id: 'scope',
  person_id: 'person',
  legal_obligor_person_id: 'person',
  requester_person_id: 'person',
  submitted_for_person_id: 'person',
  concept_id: 'concept',
  charge_batch_id: 'charge_batch',
  receivable_item_id: 'receivable',
  source_item_id: 'receivable',
  late_fee_item_id: 'receivable',
  reversal_of_entry_id: 'ledger_entry',
  payment_id: 'payment',
  payment_allocation_id: 'allocation',
  credit_application_id: 'credit_application',
  payment_method_id: 'payment_method',
  agreement_id: 'agreement',
  superseded_by_proof_id: 'proof',
  vendor_id: 'vendor',
  expense_id: 'expense',
  account_id: 'account',
  treasury_account_id: 'account',
  from_account_id: 'account',
  to_account_id: 'account',
  movement_id: 'movement',
  reversal_of: 'movement',
  transfer_id: 'transfer',
  reconciliation_id: 'reconciliation',
  exchange_rate_id: 'exchange_rate',
  budget_period_id: 'budget',
  budget_version_id: 'budget_version',
  approved_version_id: 'budget_version',
  announcement_id: 'announcement',
  comment_id: 'request_comment',
  request_id: 'request',
  folder_id: 'folder',
  parent_folder_id: 'folder',
  document_id: 'document',
  work_order_id: 'work_order',
  quote_id: 'quote',
  proposal_id: 'proposal',
  option_id: 'option',
};

// What a column means in one dataset when the generic reading would be wrong.
const DATASET_REFERENCES: Record<string, Record<string, Reference | null>> = {
  gastos: { category_id: 'expense_category' },
  presupuestos_partidas: { category_id: 'expense_category' },
  solicitudes: { category_id: 'request_category' },
  documentos: { category_id: 'document_category' },
  // A credit application's proposal groups applications made together; it is not a vote.
  aplicaciones_credito: { proposal_id: null },
  movimientos_tesoreria: {
    source_id: {
      by: 'source_type',
      map: { payment: 'payment', expense: 'expense', transfer: 'transfer', reversal: 'movement' },
    },
  },
  auditoria_tesoreria: {
    entity_id: {
      by: 'entity_type',
      map: {
        account: 'account',
        movement: 'movement',
        transfer: 'transfer',
        reconciliation: 'reconciliation',
      },
    },
  },
  auditoria_estructura: {
    entity_id: { by: 'entity_type', map: { unit: 'unit', building: 'building' } },
  },
};

// Technical in a workbook (kept in the CSV): the record's own identifier, the condominium (it is
// in the title), integrity and concurrency fields, and links with no readable counterpart.
const HIDDEN = new Set([
  'id',
  'condominium_id',
  'verification_id',
  'sha256',
  'version',
  'sequence_year',
  'sequence_number',
  'sort_order',
]);
const DATASET_HIDDEN: Record<string, string[]> = {
  aplicaciones_credito: ['proposal_id'],
  libro_cuentas_por_cobrar: ['source_id'],
  traspasos_propiedad: ['reverts_transfer_id'],
};

// ---- headings -----------------------------------------------------------------------------------
const HEADINGS: Record<string, Text> = {
  id: T('Identificador', 'Identifier'),
  condominium_id: T('Condominio', 'Condominium'),
  reverts_transfer_id: T('Revierte el traspaso', 'Reverts transfer'),
  verification_id: T('Código de verificación', 'Verification code'),
  sequence_year: T('Año de la numeración', 'Numbering year'),
  sequence_number: T('Número correlativo', 'Sequence number'),
  sha256: T('Huella SHA-256', 'SHA-256 checksum'),
  version: T('Versión del registro', 'Record version'),
  sort_order: T('Orden', 'Order'),
  // records and people
  organization_id: T('Organización', 'Organization'),
  building_id: T('Edificio', 'Building'),
  unit_id: T('Unidad', 'Unit'),
  scope_id: T('Ámbito financiero', 'Financial scope'),
  financial_scope_id: T('Ámbito financiero', 'Financial scope'),
  person_id: T('Persona', 'Person'),
  legal_obligor_person_id: T('Obligado legal', 'Legal obligor'),
  requester_person_id: T('Solicitante', 'Requester'),
  submitted_for_person_id: T('Pagado en nombre de', 'Paid on behalf of'),
  concept_id: T('Concepto', 'Concept'),
  charge_batch_id: T('Emisión de cuotas', 'Charge batch'),
  receivable_item_id: T('Cuota', 'Receivable'),
  source_item_id: T('Cuota de origen', 'Source receivable'),
  late_fee_item_id: T('Cuota del recargo', 'Late fee receivable'),
  reversal_of_entry_id: T('Reverso de', 'Reversal of'),
  payment_id: T('Pago', 'Payment'),
  payment_allocation_id: T('Aplicación de pago', 'Payment allocation'),
  credit_application_id: T('Aplicación de saldo a favor', 'Credit application'),
  payment_method_id: T('Método de pago', 'Payment method'),
  agreement_id: T('Convenio', 'Agreement'),
  superseded_by_proof_id: T('Reemplazado por', 'Superseded by'),
  vendor_id: T('Proveedor', 'Vendor'),
  expense_id: T('Gasto', 'Expense'),
  category_id: T('Categoría', 'Category'),
  account_id: T('Cuenta', 'Account'),
  treasury_account_id: T('Cuenta de tesorería', 'Treasury account'),
  from_account_id: T('Cuenta de origen', 'From account'),
  to_account_id: T('Cuenta de destino', 'To account'),
  movement_id: T('Movimiento', 'Movement'),
  reversal_of: T('Reverso de', 'Reversal of'),
  transfer_id: T('Transferencia', 'Transfer'),
  reconciliation_id: T('Conciliación', 'Reconciliation'),
  exchange_rate_id: T('Tasa de cambio', 'Exchange rate'),
  budget_period_id: T('Presupuesto', 'Budget'),
  budget_version_id: T('Versión de presupuesto', 'Budget version'),
  approved_version_id: T('Versión aprobada', 'Approved version'),
  announcement_id: T('Anuncio', 'Announcement'),
  comment_id: T('Comentario', 'Comment'),
  request_id: T('Solicitud', 'Request'),
  folder_id: T('Carpeta', 'Folder'),
  parent_folder_id: T('Carpeta superior', 'Parent folder'),
  document_id: T('Documento', 'Document'),
  work_order_id: T('Orden de trabajo', 'Work order'),
  quote_id: T('Cotización', 'Quote'),
  proposal_id: T('Propuesta', 'Proposal'),
  option_id: T('Opción', 'Option'),
  source_id: T('Origen', 'Source'),
  entity_id: T('Registro', 'Record'),
  // accounts
  created_by: T('Creado por', 'Created by'),
  updated_by: T('Actualizado por', 'Updated by'),
  approved_by: T('Aprobado por', 'Approved by'),
  reviewed_by: T('Revisado por', 'Reviewed by'),
  rejected_by: T('Rechazado por', 'Rejected by'),
  reversed_by: T('Reversado por', 'Reversed by'),
  revoked_by: T('Revocado por', 'Revoked by'),
  annulled_by: T('Anulado por', 'Annulled by'),
  archived_by: T('Archivado por', 'Archived by'),
  closed_by: T('Cerrado por', 'Closed by'),
  certified_by: T('Certificado por', 'Certified by'),
  decided_by: T('Decidido por', 'Decided by'),
  issued_by: T('Emitido por', 'Issued by'),
  matched_by: T('Conciliado por', 'Matched by'),
  posted_by: T('Contabilizado por', 'Posted by'),
  proposed_by: T('Propuesto por', 'Proposed by'),
  proposed_by_user_id: T('Propuesto por', 'Proposed by'),
  submitted_by: T('Enviado por', 'Submitted by'),
  submitted_by_user_id: T('Registrado por', 'Submitted by'),
  uploaded_by: T('Subido por', 'Uploaded by'),
  user_id: T('Usuario', 'User'),
  actor_user_id: T('Realizado por', 'Done by'),
  author_user_id: T('Autor', 'Author'),
  assigned_to_user_id: T('Asignado a', 'Assigned to'),
  auth_user_id: T('Cuenta de Habitta', 'Habitta account'),
  represented_user_id: T('En representación de', 'On behalf of'),
  minutes_published_by: T('Acta publicada por', 'Minutes published by'),
  payment_approval_designated_by: T(
    'Designado aprobador de pagos por',
    'Payment approver designated by',
  ),
  // names and descriptions
  name: T('Nombre', 'Name'),
  code: T('Código', 'Code'),
  title: T('Título', 'Title'),
  label: T('Opción', 'Option'),
  description: T('Descripción', 'Description'),
  summary: T('Resumen', 'Summary'),
  body: T('Texto', 'Text'),
  notes: T('Notas', 'Notes'),
  note: T('Nota', 'Note'),
  reason: T('Motivo', 'Reason'),
  reference: T('Referencia', 'Reference'),
  first_name: T('Nombres', 'First name'),
  last_name: T('Apellidos', 'Last name'),
  document_type: T('Tipo de documento', 'Document type'),
  document_number: T('Número de documento', 'Document number'),
  email: T('Correo electrónico', 'Email'),
  phone: T('Teléfono', 'Phone'),
  payer_name: T('Pagador', 'Payer'),
  legal_name: T('Razón social', 'Legal name'),
  legal_id_type: T('Tipo de identificación fiscal', 'Tax ID type'),
  legal_id_number: T('Identificación fiscal', 'Tax ID'),
  tax_identifier: T('Identificación fiscal', 'Tax ID'),
  address_line1: T('Dirección', 'Address'),
  address_line2: T('Dirección (complemento)', 'Address (line 2)'),
  city: T('Ciudad', 'City'),
  state_region: T('Estado o región', 'State or region'),
  municipality: T('Municipio', 'Municipality'),
  parish: T('Parroquia', 'Parish'),
  postal_code: T('Código postal', 'Postal code'),
  country_code: T('País', 'Country'),
  timezone: T('Zona horaria', 'Time zone'),
  primary_currency_code: T('Moneda principal', 'Primary currency'),
  secondary_currency_code: T('Moneda secundaria', 'Secondary currency'),
  approximate_units: T('Unidades aproximadas', 'Approximate units'),
  declared_unit_count: T('Unidades declaradas', 'Declared units'),
  declared_building_count: T('Edificios declarados', 'Declared buildings'),
  property_topology: T('Tipo de desarrollo', 'Property layout'),
  charge_scope: T('Base de cobro', 'Charging basis'),
  onboarding_completed_at: T('Configuración completada', 'Setup completed'),
  floor: T('Piso', 'Floor'),
  type: T('Tipo', 'Type'),
  kind: T('Tipo', 'Kind'),
  status: T('Estado', 'Status'),
  role: T('Rol', 'Role'),
  relationship_type: T('Relación', 'Relationship'),
  occupancy_type: T('Tipo de ocupación', 'Occupancy'),
  is_primary_contact: T('Contacto principal', 'Primary contact'),
  is_active: T('Activo', 'Active'),
  category: T('Categoría', 'Category'),
  priority: T('Prioridad', 'Priority'),
  audience: T('Audiencia', 'Audience'),
  default_audience: T('Audiencia predeterminada', 'Default audience'),
  visibility: T('Visibilidad', 'Visibility'),
  // amounts
  amount: T('Importe', 'Amount'),
  original_amount: T('Importe', 'Amount'),
  default_amount: T('Importe predeterminado', 'Default amount'),
  fee_amount: T('Importe del recargo', 'Fee amount'),
  outstanding_amount_at_charge: T('Saldo vencido al calcular', 'Overdue balance at charge'),
  credit_amount: T('Saldo a favor aplicado', 'Credit applied'),
  receivable_amount: T('Importe aplicado a la cuota', 'Amount applied to receivable'),
  payment_amount: T('Importe del pago aplicado', 'Payment amount applied'),
  budget_amount: T('Importe presupuestado', 'Budgeted amount'),
  statement_opening_balance: T('Saldo inicial del extracto', 'Statement opening balance'),
  statement_closing_balance: T('Saldo final del extracto', 'Statement closing balance'),
  book_closing_balance: T('Saldo final en libros', 'Book closing balance'),
  difference: T('Diferencia', 'Difference'),
  currency_code: T('Moneda', 'Currency'),
  original_currency_code: T('Moneda', 'Currency'),
  default_currency_code: T('Moneda predeterminada', 'Default currency'),
  credit_currency_code: T('Moneda del saldo a favor', 'Credit currency'),
  receivable_currency_code: T('Moneda de la cuota', 'Receivable currency'),
  payment_currency_code: T('Moneda del pago', 'Payment currency'),
  from_currency_code: T('Moneda de origen', 'From currency'),
  to_currency_code: T('Moneda de destino', 'To currency'),
  rate: T('Tasa', 'Rate'),
  rate_percent: T('Tasa de recargo', 'Late fee rate'),
  receivable_per_payment_rate: T('Tasa aplicada (cuota por pago)', 'Rate (receivable per payment)'),
  receivable_per_credit_rate: T(
    'Tasa aplicada (cuota por saldo a favor)',
    'Rate (receivable per credit)',
  ),
  fx_rate_source: T('Fuente de la tasa', 'Rate source'),
  fx_rate_at: T('Fecha de la tasa', 'Rate date'),
  ownership_percentage: T('Alícuota', 'Ownership share'),
  quorum_percentage: T('Quórum', 'Quorum'),
  approval_threshold_percentage: T('Umbral de aprobación', 'Approval threshold'),
  // charges and receivables
  item_type: T('Tipo de cuota', 'Receivable type'),
  lifecycle_status: T('Estado', 'Status'),
  entry_type: T('Tipo de movimiento', 'Entry type'),
  direction: T('Débito o crédito', 'Debit or credit'),
  distribution: T('Distribución', 'Distribution'),
  distribution_method: T('Distribución', 'Distribution'),
  frequency: T('Frecuencia', 'Frequency'),
  issue_day: T('Día de emisión', 'Issue day'),
  due_day: T('Día de vencimiento', 'Due day'),
  period: T('Periodo', 'Period'),
  result: T('Resultado', 'Result'),
  reversal_reason: T('Motivo del reverso', 'Reversal reason'),
  decision_reason: T('Motivo de la decisión', 'Decision reason'),
  proposed_by_administrator: T('Propuesto por la administración', 'Proposed by management'),
  criteria_snapshot: T('Criterios', 'Criteria'),
  balance_snapshot: T('Saldo certificado', 'Certified balance'),
  owner_snapshot: T('Propietarios certificados', 'Certified owners'),
  annulment_reason: T('Motivo de la anulación', 'Annulment reason'),
  condominium_name_snapshot: T('Condominio (al emitir)', 'Condominium (when issued)'),
  unit_code_snapshot: T('Unidad (al emitir)', 'Unit (when issued)'),
  // payments
  rejection_reason: T('Motivo del rechazo', 'Rejection reason'),
  correction_reason: T('Corrección solicitada', 'Correction requested'),
  submitted_by_administrator: T('Registrado por la administración', 'Recorded by management'),
  receipt_number: T('Número de recibo', 'Receipt number'),
  snapshot: T('Contenido del recibo', 'Receipt content'),
  original_filename: T('Archivo', 'File'),
  file_name: T('Archivo', 'File'),
  content_type: T('Tipo de archivo', 'File type'),
  size_bytes: T('Tamaño (bytes)', 'Size (bytes)'),
  initiated_by: T('Iniciado por', 'Initiated by'),
  proposing_actor_kind: T('Propuesto por', 'Proposed by'),
  revision_count: T('Revisiones', 'Revisions'),
  schedule: T('Calendario de pagos', 'Payment schedule'),
  // expenses and treasury
  invoice_number: T('Número de factura', 'Invoice number'),
  payment_method: T('Forma de pago', 'Payment method'),
  payment_reference: T('Referencia del pago', 'Payment reference'),
  account_type: T('Tipo de cuenta', 'Account type'),
  bank_name: T('Banco', 'Bank'),
  account_reference: T('Referencia de la cuenta', 'Account reference'),
  movement_kind: T('Tipo de movimiento', 'Movement kind'),
  source_type: T('Origen', 'Source'),
  source: T('Fuente', 'Source'),
  source_reference: T('Referencia de la fuente', 'Source reference'),
  period_start: T('Desde', 'From'),
  period_end: T('Hasta', 'To'),
  // budgets, communications, documents, governance
  current_version_number: T('Versión vigente', 'Current version'),
  version_number: T('Versión', 'Version'),
  revision_note: T('Nota de revisión', 'Revision note'),
  latest_version_number: T('Última versión', 'Latest version'),
  change_note: T('Nota del cambio', 'Change note'),
  retention_days: T('Conservación (días)', 'Retention (days)'),
  default_retention_days: T('Conservación predeterminada (días)', 'Default retention (days)'),
  requires_acknowledgement: T('Requiere confirmación de lectura', 'Requires acknowledgement'),
  request_number: T('Número de solicitud', 'Request number'),
  resolution_summary: T('Resolución', 'Resolution'),
  voting_basis: T('Base de votación', 'Voting basis'),
  eligibility_count: T('Votantes habilitados', 'Eligible voters'),
  eligibility_snapshot_source: T('Origen del padrón', 'Voter roll source'),
  decision_snapshot: T('Resultado certificado', 'Certified result'),
  location: T('Lugar', 'Location'),
  minutes_body: T('Acta', 'Minutes'),
  supporting_document_reference: T('Documento de soporte', 'Supporting document'),
  previous_owners_snapshot: T('Propietarios anteriores', 'Previous owners'),
  new_owners_snapshot: T('Propietarios nuevos', 'New owners'),
  // audit
  event_type: T('Evento', 'Event'),
  entity_type: T('Tipo de registro', 'Record type'),
  previous_status: T('Estado anterior', 'Previous status'),
  new_status: T('Estado nuevo', 'New status'),
  metadata: T('Detalle', 'Details'),
  // dates
  issue_date: T('Fecha de emisión', 'Issue date'),
  due_date: T('Fecha de vencimiento', 'Due date'),
  payment_date: T('Fecha de pago', 'Payment date'),
  expense_date: T('Fecha del gasto', 'Expense date'),
  effective_date: T('Fecha efectiva', 'Effective date'),
  effective_on: T('Vigente desde', 'Effective from'),
  occurred_on: T('Fecha', 'Date'),
  occurred_at: T('Fecha y hora', 'Date and time'),
  starts_at: T('Desde', 'From'),
  ends_at: T('Hasta', 'To'),
  starts_on: T('Desde', 'From'),
  ends_on: T('Hasta', 'To'),
  term_ends_on: T('Fin del periodo', 'Term ends'),
  as_of_date: T('Saldo al', 'Balance as of'),
  valid_until: T('Válido hasta', 'Valid until'),
  created_at: T('Creado el', 'Created on'),
  updated_at: T('Actualizado el', 'Updated on'),
  approved_at: T('Aprobado el', 'Approved on'),
  reviewed_at: T('Revisado el', 'Reviewed on'),
  rejected_at: T('Rechazado el', 'Rejected on'),
  reversed_at: T('Reversado el', 'Reversed on'),
  revoked_at: T('Revocado el', 'Revoked on'),
  submitted_at: T('Enviado el', 'Submitted on'),
  posted_at: T('Contabilizado el', 'Posted on'),
  proposed_at: T('Propuesto el', 'Proposed on'),
  decided_at: T('Decidido el', 'Decided on'),
  issued_at: T('Emitido el', 'Issued on'),
  annulled_at: T('Anulado el', 'Annulled on'),
  accepted_at: T('Aceptado el', 'Accepted on'),
  cancelled_at: T('Cancelado el', 'Cancelled on'),
  paid_at: T('Pagado el', 'Paid on'),
  voided_at: T('Anulado el', 'Voided on'),
  closed_at: T('Cerrado el', 'Closed on'),
  matched_at: T('Conciliado el', 'Matched on'),
  superseded_at: T('Reemplazado el', 'Superseded on'),
  publish_at: T('Publicación programada', 'Scheduled for'),
  published_at: T('Publicado el', 'Published on'),
  expires_at: T('Vence el', 'Expires on'),
  archived_at: T('Archivado el', 'Archived on'),
  acknowledged_at: T('Recibido el', 'Acknowledged on'),
  started_at: T('Iniciado el', 'Started on'),
  resolved_at: T('Resuelto el', 'Resolved on'),
  completed_at: T('Completado el', 'Completed on'),
  due_at: T('Fecha límite', 'Due'),
  opens_at: T('Abre el', 'Opens on'),
  closes_at: T('Cierra el', 'Closes on'),
  certified_at: T('Certificado el', 'Certified on'),
  cast_at: T('Votado el', 'Voted on'),
  scheduled_at: T('Programada para', 'Scheduled for'),
  eligibility_captured_at: T('Padrón tomado el', 'Voter roll taken on'),
  minutes_published_at: T('Acta publicada el', 'Minutes published on'),
  rate_at: T('Fecha y hora de la tasa', 'Rate time'),
  payment_approval_designated_at: T(
    'Designado aprobador de pagos el',
    'Designated payment approver on',
  ),
};

const DATASET_HEADINGS: Record<string, Record<string, Text>> = {
  condominio: { name: T('Condominio', 'Condominium') },
  unidades: { type: T('Tipo de unidad', 'Unit type'), code: T('Unidad', 'Unit') },
  ambitos_financieros: { kind: T('Alcance', 'Coverage') },
  personas: { document_type: T('Tipo de documento', 'ID type') },
  equipo_accesos: { user_id: T('Persona del equipo', 'Team member') },
  movimientos_tesoreria: { source_id: T('Origen (registro)', 'Source record') },
  gobernanza_votos: { user_id: T('Votante', 'Voter') },
  libro_cuentas_por_cobrar: { description: T('Concepto', 'Description') },
};

const humanize = (name: string) =>
  name
    .replace(/_id$/, '')
    .split('_')
    .filter(Boolean)
    .map((part, index) => (index === 0 ? part.charAt(0).toUpperCase() + part.slice(1) : part))
    .join(' ');

/** Whether a column has a written heading (anything else falls back to its technical name). */
export const hasHeading = (dataset: string, column: string) =>
  Boolean(DATASET_HEADINGS[dataset]?.[column] ?? HEADINGS[column]);

export const columnHeading = (dataset: string, column: string, language: ExportLanguage) => {
  const text = DATASET_HEADINGS[dataset]?.[column] ?? HEADINGS[column];
  return text ? say(text, language) : humanize(column);
};

// ---- values -------------------------------------------------------------------------------------
// Codes that mean the same wherever they appear (statuses, events, document kinds).
const CODES: Record<string, Text> = {
  active: T('Activo', 'Active'),
  inactive: T('Inactivo', 'Inactive'),
  draft: T('Borrador', 'Draft'),
  posted: T('Contabilizado', 'Posted'),
  reversed: T('Reversado', 'Reversed'),
  submitted: T('Enviado', 'Submitted'),
  under_review: T('En revisión', 'Under review'),
  correction_requested: T('Corrección solicitada', 'Correction requested'),
  approved: T('Aprobado', 'Approved'),
  rejected: T('Rechazado', 'Rejected'),
  pending: T('Pendiente', 'Pending'),
  accepted: T('Aceptado', 'Accepted'),
  cancelled: T('Cancelado', 'Cancelled'),
  pending_approval: T('Pendiente de aprobación', 'Pending approval'),
  paid: T('Pagado', 'Paid'),
  void: T('Anulado', 'Void'),
  voided: T('Anulado', 'Voided'),
  closed: T('Cerrado', 'Closed'),
  superseded: T('Reemplazado', 'Superseded'),
  scheduled: T('Programado', 'Scheduled'),
  published: T('Publicado', 'Published'),
  archived: T('Archivado', 'Archived'),
  acknowledged: T('Recibido', 'Acknowledged'),
  in_progress: T('En curso', 'In progress'),
  waiting_resident: T('Esperando al residente', 'Waiting for resident'),
  waiting_vendor: T('Esperando al proveedor', 'Waiting for vendor'),
  resolved: T('Resuelto', 'Resolved'),
  open: T('Abierto', 'Open'),
  completed: T('Completado', 'Completed'),
  applied: T('Aplicado', 'Applied'),
  issued: T('Emitido', 'Issued'),
  created: T('Creado', 'Created'),
  updated: T('Actualizado', 'Updated'),
  reactivated: T('Reactivado', 'Reactivated'),
  movement_recorded: T('Movimiento registrado', 'Movement recorded'),
  movement_reversed: T('Movimiento reversado', 'Movement reversed'),
  transfer_recorded: T('Transferencia registrada', 'Transfer recorded'),
  reconciliation_created: T('Conciliación creada', 'Reconciliation created'),
  movement_matched: T('Movimiento conciliado', 'Movement matched'),
  reconciliation_closed: T('Conciliación cerrada', 'Reconciliation closed'),
  invoice: T('Factura', 'Invoice'),
  receipt: T('Recibo', 'Receipt'),
  quote: T('Cotización', 'Quote'),
  support: T('Soporte', 'Supporting document'),
  minutes: T('Acta', 'Minutes'),
  budget: T('Presupuesto', 'Budget'),
  completion_photo: T('Foto del trabajo terminado', 'Completion photo'),
  completion_document: T('Documento de cierre', 'Completion document'),
  other: T('Otro', 'Other'),
  unit: T('Unidad', 'Unit'),
  building: T('Edificio', 'Building'),
  account: T('Cuenta', 'Account'),
  movement: T('Movimiento', 'Movement'),
  transfer: T('Transferencia', 'Transfer'),
  reconciliation: T('Conciliación', 'Reconciliation'),
  manual: T('Manual', 'Manual'),
  opening_balance: T('Saldo inicial', 'Opening balance'),
  payment: T('Pago', 'Payment'),
  expense: T('Gasto', 'Expense'),
  reversal: T('Reverso', 'Reversal'),
  adjustment: T('Ajuste', 'Adjustment'),
  monthly: T('Mensual', 'Monthly'),
  weekly: T('Semanal', 'Weekly'),
  low: T('Baja', 'Low'),
  normal: T('Normal', 'Normal'),
  high: T('Alta', 'High'),
  important: T('Importante', 'Important'),
  urgent: T('Urgente', 'Urgent'),
  debit: T('Débito', 'Debit'),
  credit: T('Crédito', 'Credit'),
};

const ROLES: Record<string, Text> = {
  condominium_admin: T('Administración del condominio', 'Condominium administrator'),
  accountant: T('Contabilidad', 'Accountant'),
  assistant: T('Asistente', 'Assistant'),
  payment_reviewer: T('Revisor de pagos', 'Payment reviewer'),
  board_member: T('Junta de condominio', 'Board member'),
  owner: T('Propietario', 'Owner'),
  tenant: T('Inquilino', 'Tenant'),
  family_member: T('Familiar', 'Family member'),
  authorized_occupant: T('Ocupante autorizado', 'Authorized occupant'),
};
const AUDIENCE: Record<string, Text> = {
  everyone: T('Toda la comunidad', 'Everyone'),
  owners: T('Propietarios', 'Owners'),
  tenants: T('Inquilinos', 'Tenants'),
  residents: T('Residentes', 'Residents'),
  management: T('Administración', 'Management'),
  board: T('Junta de condominio', 'Board'),
  building: T('Un edificio', 'One building'),
  unit: T('Una unidad', 'One unit'),
};
const DISTRIBUTION: Record<string, Text> = {
  fixed_per_unit: T('Monto fijo por unidad', 'Fixed amount per unit'),
  custom_per_unit: T('Monto distinto por unidad', 'Custom amount per unit'),
  participation_percentage: T('Según alícuota', 'By ownership share'),
};
const PAYMENT_METHODS: Record<string, Text> = {
  transfer: T('Transferencia', 'Transfer'),
  bank_transfer: T('Transferencia bancaria', 'Bank transfer'),
  mobile_payment: T('Pago móvil', 'Mobile payment'),
  cash: T('Efectivo', 'Cash'),
  check: T('Cheque', 'Check'),
  card: T('Tarjeta', 'Card'),
  deposit: T('Depósito', 'Deposit'),
  zelle: T('Zelle', 'Zelle'),
  other: T('Otro', 'Other'),
};

// Codes whose meaning depends on the column.
const COLUMN_CODES: Record<string, Record<string, Text>> = {
  role: ROLES,
  audience: AUDIENCE,
  default_audience: AUDIENCE,
  distribution: DISTRIBUTION,
  distribution_method: DISTRIBUTION,
  payment_method: PAYMENT_METHODS,
  charge_scope: { unit: T('Por unidad', 'Per unit'), building: T('Por edificio', 'Per building') },
  kind: {
    condominium: T('Todo el condominio', 'Whole condominium'),
    building: T('Un edificio', 'One building'),
    custom: T('Unidades elegidas', 'Selected units'),
  },
  type: {
    apartment: T('Apartamento', 'Apartment'),
    house: T('Casa', 'House'),
    commercial: T('Local comercial', 'Commercial unit'),
    parking: T('Estacionamiento', 'Parking'),
    storage: T('Depósito', 'Storage'),
    building: T('Edificio', 'Building'),
  },
  property_topology: {
    unspecified: T('Sin especificar', 'Not specified'),
    house_community: T('Comunidad de casas', 'Community of houses'),
    single_building: T('Un edificio', 'Single building'),
    multi_building_complex: T('Conjunto de varios edificios', 'Multi-building complex'),
    mixed: T('Mixto', 'Mixed'),
    single_home: T('Vivienda única', 'Single home'),
  },
  relationship_type: {
    board_member: T('Junta de condominio', 'Board member'),
    administrator_contact: T('Contacto de la administración', 'Management contact'),
    representative: T('Representante', 'Representative'),
    emergency_contact: T('Contacto de emergencia', 'Emergency contact'),
    household_responsible: T('Responsable del hogar', 'Head of household'),
    other: T('Otra', 'Other'),
  },
  occupancy_type: {
    owner_occupant: T('Propietario residente', 'Owner occupant'),
    tenant: T('Inquilino', 'Tenant'),
    family_member: T('Familiar', 'Family member'),
    authorized_occupant: T('Ocupante autorizado', 'Authorized occupant'),
  },
  category: {
    regular_dues: T('Cuota ordinaria', 'Regular dues'),
    extraordinary_dues: T('Cuota extraordinaria', 'Extraordinary dues'),
    service: T('Servicio', 'Service'),
    penalty: T('Penalización', 'Penalty'),
    adjustment: T('Ajuste', 'Adjustment'),
    opening_balance: T('Saldo inicial', 'Opening balance'),
    budget: T('Presupuesto', 'Budget'),
    maintenance: T('Mantenimiento', 'Maintenance'),
    improvement: T('Mejora', 'Improvement'),
    community: T('Convivencia', 'Community'),
    policy: T('Normas', 'Policy'),
    other: T('Otra', 'Other'),
  },
  item_type: {
    charge: T('Cargo', 'Charge'),
    opening_balance: T('Saldo inicial', 'Opening balance'),
    adjustment: T('Ajuste', 'Adjustment'),
    late_fee: T('Recargo por mora', 'Late fee'),
  },
  entry_type: {
    charge: T('Cargo', 'Charge'),
    opening_debit: T('Saldo inicial deudor', 'Opening debit'),
    opening_credit: T('Saldo inicial a favor', 'Opening credit'),
    adjustment_debit: T('Ajuste (débito)', 'Adjustment (debit)'),
    adjustment_credit: T('Ajuste (crédito)', 'Adjustment (credit)'),
    reversal: T('Reverso', 'Reversal'),
    payment_credit: T('Abono por pago', 'Payment credit'),
    late_fee_charge: T('Recargo por mora', 'Late fee'),
    credit_application: T('Aplicación de saldo a favor', 'Credit application'),
  },
  movement_kind: {
    opening_balance: T('Saldo inicial', 'Opening balance'),
    deposit: T('Depósito', 'Deposit'),
    withdrawal: T('Retiro', 'Withdrawal'),
    fee: T('Comisión', 'Fee'),
    adjustment: T('Ajuste', 'Adjustment'),
    transfer_in: T('Transferencia recibida', 'Transfer in'),
    transfer_out: T('Transferencia enviada', 'Transfer out'),
    reversal: T('Reverso', 'Reversal'),
  },
  account_type: { bank: T('Banco', 'Bank'), cash: T('Caja', 'Cash') },
  voting_basis: {
    one_per_owner: T('Un voto por propietario', 'One vote per owner'),
    one_per_unit: T('Un voto por unidad', 'One vote per unit'),
  },
  initiated_by: {
    resident: T('Residente', 'Resident'),
    administrator: T('Administración', 'Management'),
  },
  proposing_actor_kind: {
    resident: T('Residente', 'Resident'),
    administrator: T('Administración', 'Management'),
  },
  visibility: {
    public: T('Visible para el residente', 'Visible to the resident'),
    internal: T('Solo administración', 'Management only'),
  },
};

// Text columns whose values are codes. Only known codes are translated: anything else (a bank's
// own rate source, a document type typed by hand) is shown as it was entered.
const CODE_TEXT_COLUMNS = new Set([
  'status',
  'event_type',
  'entity_type',
  'document_type',
  'fx_rate_source',
  'payment_method',
  'eligibility_snapshot_source',
  'previous_status',
  'new_status',
  'source',
]);
// Hand-typed document types of people are not codes (V, E, J, P...): never translated.
const DATASET_FREE_TEXT: Record<string, string[]> = {
  personas: ['document_type'],
  tasas_cambio: ['source'],
};

const PERCENT_COLUMNS = new Set([
  'ownership_percentage',
  'rate_percent',
  'quorum_percentage',
  'approval_threshold_percentage',
]);
// Amount column -> the column of the row that holds its currency.
const MONEY_CURRENCY: Record<string, string[]> = {
  amount: ['currency_code'],
  original_amount: ['original_currency_code', 'currency_code'],
  default_amount: ['default_currency_code'],
  fee_amount: ['currency_code'],
  outstanding_amount_at_charge: ['currency_code'],
  credit_amount: ['credit_currency_code'],
  receivable_amount: ['receivable_currency_code'],
  payment_amount: ['payment_currency_code'],
  budget_amount: ['currency_code'],
  statement_opening_balance: [],
  statement_closing_balance: [],
  book_closing_balance: [],
  difference: [],
};

// ---- the view of one dataset --------------------------------------------------------------------
export type ViewColumn = {
  /** Technical column (the CSV header). */
  source: string;
  header: string;
  kind: XlsxKind;
  /** What the Diccionario says the workbook shows for this column. */
  shows: string;
  value: (row: ExportRow, labels: Record<string, string>) => XlsxValue;
  currency?: (row: ExportRow) => string | null;
};
export type DatasetView = {
  columns: ViewColumn[];
  /** Columns the database resolves to a display label (sent with each page request). */
  references: Record<string, Reference>;
};

const isEnumType = (type: string) => type.startsWith('public.') || type.startsWith('"');

export const codeText = (
  column: string,
  value: string,
  language: ExportLanguage,
  isEnum = true,
) => {
  const text = COLUMN_CODES[column]?.[value] ?? CODES[value];
  if (text) return say(text, language);
  return isEnum ? humanize(value) : value;
};

/** Wall-clock time in the condominium's time zone, as an ISO text the workbook reads as UTC. */
export function localWallClock(iso: string, timeZone: string | null): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime()) || !timeZone) return iso;
  try {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-CA', {
        timeZone,
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
        .formatToParts(date)
        .map((part) => [part.type, part.value]),
    );
    return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}Z`;
  } catch {
    return iso;
  }
}

const JSON_LIMIT = 2_000;
/** JSON as readable "key: value" lines, never as raw JSON. */
export function readableJson(value: unknown, language: ExportLanguage): string {
  const yes = language === 'en' ? 'Yes' : 'Sí';
  const no = 'No';
  const scalar = (item: unknown): string =>
    item === null || item === undefined
      ? ''
      : typeof item === 'boolean'
        ? item
          ? yes
          : no
        : typeof item === 'object'
          ? readableJson(item, language)
          : String(item);
  let text: string;
  if (Array.isArray(value)) text = value.map(scalar).filter(Boolean).join('; ');
  else if (value && typeof value === 'object')
    text = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== null && item !== undefined && item !== '')
      .map(([key, item]) => {
        const heading = HEADINGS[key] ? say(HEADINGS[key], language) : humanize(key);
        const shown = typeof item === 'object' ? `(${scalar(item)})` : scalar(item);
        return `${heading}: ${shown}`;
      })
      .join('; ');
  else text = scalar(value);
  return text.length > JSON_LIMIT ? `${text.slice(0, JSON_LIMIT)}…` : text;
}

const SHOWS = {
  reference: T(
    'Nombre del registro relacionado; el CSV conserva su identificador.',
    'Name of the related record; the CSV keeps its identifier.',
  ),
  user: T(
    'Nombre de la persona; el CSV conserva el identificador de la cuenta.',
    "Person's name; the CSV keeps the account identifier.",
  ),
  code: T('En palabras; el CSV conserva el código.', 'In words; the CSV keeps the code.'),
  money: T(
    'Importe exacto con su moneda; nunca se mezclan monedas.',
    'Exact amount with its currency; currencies are never mixed.',
  ),
  percent: T('Porcentaje exacto.', 'Exact percentage.'),
  date: T('Fecha.', 'Date.'),
  datetime: T('Fecha y hora local del condominio.', "Condominium's local date and time."),
  datetimeUtc: T('Fecha y hora en UTC.', 'Date and time in UTC.'),
  json: T(
    'Detalle legible; el CSV conserva el JSON original.',
    'Readable details; the CSV keeps the original JSON.',
  ),
  boolean: T('Sí o No.', 'Yes or No.'),
  value: T('Valor tal como está registrado.', 'Value as recorded.'),
};
const UNRESOLVED = {
  user: T('Cuenta sin vínculo actual con el condominio', 'Account no longer linked'),
  record: T('Registro no disponible', 'Record not available'),
};

export function datasetView(
  dataset: string,
  columns: ExportColumn[],
  language: ExportLanguage,
  timeZone: string | null,
): DatasetView {
  const hidden = new Set([...HIDDEN, ...(DATASET_HIDDEN[dataset] ?? [])]);
  const overrides = DATASET_REFERENCES[dataset] ?? {};
  const freeText = new Set(DATASET_FREE_TEXT[dataset] ?? []);
  const present = new Set(columns.map((column) => column.name));
  const references: Record<string, Reference> = {};
  const view: ViewColumn[] = [];
  const yes = language === 'en' ? 'Yes' : 'Sí';

  for (const column of columns) {
    const name = column.name;
    if (hidden.has(name)) continue;
    const header = columnHeading(dataset, name, language);
    const reference = name in overrides ? overrides[name] : REFERENCES[name];
    if (reference === null) continue;
    if (reference) {
      if (typeof reference === 'object' && !present.has(reference.by)) continue;
      references[name] = reference;
      const unresolved = say(reference === 'user' ? UNRESOLVED.user : UNRESOLVED.record, language);
      view.push({
        source: name,
        header,
        kind: 'text',
        shows: say(reference === 'user' ? SHOWS.user : SHOWS.reference, language),
        value: (row, labels) => {
          const raw = row[name];
          if (raw === null || raw === undefined || raw === '') return null;
          return labels[name] ?? unresolved;
        },
      });
      continue;
    }
    const type = column.type;
    if (/^(numeric|real|double precision)/.test(type)) {
      if (name in MONEY_CURRENCY) {
        const currencyColumns = MONEY_CURRENCY[name]!.filter((item) => present.has(item));
        view.push({
          source: name,
          header,
          kind: 'money',
          shows: say(SHOWS.money, language),
          value: (row) => row[name] as XlsxValue,
          currency: (row) => {
            for (const item of currencyColumns) {
              const value = row[item];
              if (typeof value === 'string' && value) return value;
            }
            return null;
          },
        });
      } else if (PERCENT_COLUMNS.has(name)) {
        view.push({
          source: name,
          header,
          kind: 'percent',
          shows: say(SHOWS.percent, language),
          value: (row) => row[name] as XlsxValue,
        });
      } else {
        view.push({
          source: name,
          header,
          kind: 'number',
          shows: say(SHOWS.value, language),
          value: (row) => row[name] as XlsxValue,
        });
      }
      continue;
    }
    if (/^(integer|bigint|smallint)/.test(type)) {
      view.push({
        source: name,
        header,
        kind: 'integer',
        shows: say(SHOWS.value, language),
        value: (row) => row[name] as XlsxValue,
      });
      continue;
    }
    if (type === 'date') {
      view.push({
        source: name,
        header,
        kind: 'date',
        shows: say(SHOWS.date, language),
        value: (row) => row[name] as XlsxValue,
      });
      continue;
    }
    if (/^timestamp/.test(type)) {
      view.push({
        source: name,
        header: timeZone ? header : `${header} (UTC)`,
        kind: 'datetime',
        shows: say(timeZone ? SHOWS.datetime : SHOWS.datetimeUtc, language),
        value: (row) => {
          const raw = row[name];
          return typeof raw === 'string' ? localWallClock(raw, timeZone) : (raw as XlsxValue);
        },
      });
      continue;
    }
    if (type === 'boolean') {
      view.push({
        source: name,
        header,
        kind: 'text',
        shows: say(SHOWS.boolean, language),
        value: (row) => {
          const raw = row[name];
          return raw === true ? yes : raw === false ? 'No' : null;
        },
      });
      continue;
    }
    if (/^jsonb?$/.test(type)) {
      view.push({
        source: name,
        header,
        kind: 'text',
        shows: say(SHOWS.json, language),
        value: (row) => {
          const raw = row[name];
          return raw === null || raw === undefined ? null : readableJson(raw, language);
        },
      });
      continue;
    }
    const enumType = isEnumType(type);
    if (enumType || (CODE_TEXT_COLUMNS.has(name) && !freeText.has(name))) {
      view.push({
        source: name,
        header,
        kind: 'text',
        shows: say(SHOWS.code, language),
        value: (row) => {
          const raw = row[name];
          return typeof raw === 'string' ? codeText(name, raw, language, enumType) : null;
        },
      });
      continue;
    }
    if (name === 'content_type') {
      view.push({
        source: name,
        header,
        kind: 'text',
        shows: say(SHOWS.value, language),
        value: (row) => {
          const raw = row[name];
          if (typeof raw !== 'string') return null;
          const subtype = raw.split('/')[1] ?? raw;
          return subtype.replace(/^vnd\.[^.]+\./, '').toUpperCase();
        },
      });
      continue;
    }
    view.push({
      source: name,
      header,
      kind: 'text',
      shows: say(SHOWS.value, language),
      value: (row) => {
        const raw = row[name];
        return raw === null || raw === undefined
          ? null
          : typeof raw === 'object'
            ? readableJson(raw, language)
            : (raw as XlsxValue);
      },
    });
  }
  return { columns: view, references };
}

// ---- datasets -----------------------------------------------------------------------------------
// English descriptions (the catalogue in the database holds the Spanish ones and both titles).
export const DATASET_DESCRIPTIONS_EN: Record<string, string> = {
  condominio: 'General and tax details of the condominium.',
  edificios: 'Buildings or towers of the condominium.',
  unidades: 'Apartments, houses, commercial units and other units with their ownership share.',
  ambitos_financieros: 'Groups of units used for charges.',
  ambitos_unidades: 'Which units belong to each financial scope.',
  personas: 'Owners, residents, tenants and contacts on record.',
  relaciones_personas: "Each person's positions and relationships with the condominium.",
  propietarios_unidades: 'Ownership of each unit, with share and dates.',
  ocupantes_unidades: 'Residents and tenants of each unit, with dates.',
  equipo_accesos: 'Access roles to the condominium in Habitta.',
  traspasos_propiedad: 'Recorded changes of owners.',
  conceptos_cobro: 'Concepts used in dues and charges.',
  lotes_cobro: 'Each issue of dues and its result.',
  cobros_recurrentes: 'Recurring dues plans.',
  cuotas_obligaciones: 'Each due, charge or obligation issued per unit.',
  libro_cuentas_por_cobrar: 'Debit and credit entries that make up the account statements.',
  recargos_mora: 'Late fees calculated on overdue balances.',
  aplicaciones_credito: 'Credits applied to pending dues.',
  certificados_solvencia: 'Solvency certificates issued and their status.',
  pagos: 'Payments recorded or reported, with their review status.',
  aplicaciones_pago: 'Which dues each payment covered, with the exchange rate when applicable.',
  recibos: 'Receipts issued for approved payments.',
  comprobantes_pago: 'Proofs attached to payments (the files are in the archivos folder).',
  convenios_pago: 'Payment agreements with owners and their schedule.',
  convenios_cuotas: 'Which dues each agreement covers.',
  categorias_gasto: 'Categories used to classify expenses.',
  proveedores: 'Registered vendors.',
  gastos: 'Expenses with their status, vendor and payment method.',
  soportes_gasto: 'Invoices and supporting documents attached to expenses.',
  cuentas_tesoreria: 'Bank accounts and cash boxes of the condominium.',
  movimientos_tesoreria: 'Money in and out of each account.',
  transferencias_tesoreria: 'Transfers of funds between own accounts.',
  conciliaciones: 'Reconciliations per account and period.',
  conciliaciones_partidas: 'Movements included in each reconciliation.',
  tasas_cambio: 'Exchange rates used by the condominium.',
  presupuestos: 'Budget periods.',
  presupuestos_versiones: 'Versions, approvals and rejections.',
  presupuestos_partidas: 'Budgeted amounts per category.',
  anuncios: 'Announcements published or scheduled.',
  anuncios_adjuntos: 'Files attached to announcements.',
  solicitudes: 'Requests from residents and how they were handled.',
  solicitudes_comentarios: 'Conversation of each request.',
  solicitudes_adjuntos: 'Files attached to requests.',
  documentos_categorias: 'Categories of the document archive.',
  documentos_carpetas: 'Folder structure.',
  documentos: 'Community documents and their audience.',
  documentos_versiones: 'Each uploaded version of each document.',
  mantenimiento_adjuntos: 'Maintenance quotes, reports and photos.',
  gobernanza_propuestas: 'Proposals put to a vote.',
  gobernanza_opciones: 'Options of each proposal.',
  gobernanza_votos: 'Votes cast.',
  gobernanza_adjuntos: 'Files attached to proposals.',
  asambleas: 'Assemblies, their status and minutes.',
  auditoria_pagos: 'Who recorded, reviewed, approved or reversed each payment.',
  auditoria_gastos: 'Change history of expenses.',
  auditoria_tesoreria: 'History of accounts, movements and reconciliations.',
  auditoria_estructura: 'Changes to buildings and units.',
};

/** Fixed workbook wording in both languages. */
export const WORDING = {
  summarySheet: T('Resumen', 'Summary'),
  summaryTitle: T('Resumen de la exportación', 'Export summary'),
  dictionarySheet: T('Diccionario', 'Dictionary'),
  dictionaryTitle: T('Diccionario de columnas', 'Column dictionary'),
  information: T('Información', 'Information'),
  description: T('Descripción', 'Description'),
  records: T('Registros', 'Records'),
  sheet: T('Hoja', 'Sheet'),
  total: T('Total', 'Total'),
  column: T('Columna', 'Column'),
  technical: T('Nombre técnico (CSV)', 'Technical name (CSV)'),
  type: T('Tipo de dato', 'Data type'),
  shows: T('Qué muestra el Excel', 'What the workbook shows'),
  generated: T('Generado el', 'Generated on'),
  byHabitta: T('por Habitta', 'by Habitta'),
  timeZone: T('Horas en la zona horaria del condominio', "Times in the condominium's time zone"),
  utc: T('Horas en UTC', 'Times in UTC'),
  period: T('Periodo', 'Period'),
  fullHistory: T('Todo el historial', 'Full history'),
  workbookTitle: T('Datos de', 'Data of'),
  condominium: T('Condominio', 'Condominium'),
};
