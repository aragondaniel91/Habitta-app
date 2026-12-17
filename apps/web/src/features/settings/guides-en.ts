import type { AppRoute } from '../../navigation';

/**
 * Release E — the module guides of Configuración → Ayuda y soporte in English. They mirror what
 * the guides show in Spanish (the module help's purpose, steps and troubleshooting). The modules
 * themselves are still labelled in Spanish, so each on-screen name is quoted exactly as the person
 * will see it, in “quotes”. A test keeps the number of steps in step with the Spanish help.
 */
export type GuideCopy = {
  label: string;
  purpose: string;
  steps: string[];
  troubleshooting: string[];
};

export type GuideRouteKey = Exclude<AppRoute['key'], 'board-groups-preview'>;

export const GUIDES_EN: Record<GuideRouteKey, GuideCopy> = {
  dashboard: {
    label: 'Dashboard',
    purpose:
      'Gives you a quick reading of collections, payments, arrears, units and recent activity in the condominium, without replacing the modules where operations are carried out.',
    steps: [
      'Check at the top that you are working in the right condominium.',
      'Start with the cards “Saldo total pendiente”, “Cobrado este mes”, “Unidades activas” and “Morosidad”.',
      'If there are several currencies, use the currency buttons and review each one separately; Habitta neither adds nor converts them.',
      'In “Prioridades”, first open any payment awaiting review or collection alert that needs action.',
      'Review “Pagos recientes” and “Últimos movimientos” to confirm what happened recently.',
      'Use “Crear cuota”, “Registrar pago”, “Enviar anuncio” or “Generar reporte” to go to the module where the operation is completed.',
      'Press “Actualizar datos” after an important operation if you want to refresh the summary right away.',
    ],
    troubleshooting: [
      'If a block shows a refresh warning, press “Actualizar datos”; the other blocks can remain available.',
      'If a figure does not match what you expected, open the corresponding financial module and check the currency, status and period before assuming an error.',
    ],
  },
  units: {
    label: 'Units',
    purpose:
      'Manages the condominium’s physical inventory: houses, apartments, shops, storage rooms, parking spaces and, where it applies, their structure by buildings or towers.',
    steps: [
      'Check the selected condominium and look at the top button: if it says “Definir tipo de propiedad”, press it before creating units.',
      'In a community of houses you do not need to create towers: after defining the topology use “Nueva casa”. In structures with buildings use “Configurar estructura” when appropriate.',
      'To create a unit press “Nueva unidad” or “Nueva casa”, depending on the type of property.',
      'Fill in the code, type and other details of the form; if the topology uses buildings, choose the right building.',
      'Save and check for the message “Unidad creada” or “Unidad actualizada correctamente”.',
      'Use “Buscar unidades” and the status, type and building filters to find an existing record.',
      'Open a unit to review its details. If it stops operating, archive it instead of deleting historical information; it can be reactivated later.',
    ],
    troubleshooting: [
      'If “Nueva unidad” is disabled, check whether “Definir tipo de propiedad” is missing or, in a single building, whether exactly one building has been set up.',
      'If you cannot find a unit, press “Limpiar filtros” and search again by code, person or location.',
    ],
  },
  people: {
    label: 'People',
    purpose:
      'Keeps a single identity per person and organizes, separately, their relationships with units, community roles, invitations and internal notes.',
    steps: [
      'First search for the person by name, email or phone to avoid creating a duplicate.',
      'If they do not exist, create the person and save their basic details; add an email if they will need access to Habitta later.',
      'Select the person and press “Vincular unidad” to record the right relationship with an existing unit.',
      'Within each relationship, manage ownership, occupancy and communication responsibilities as independent cycles; use “Historial” to review earlier relationships.',
      'If the person has an institutional role, open “Roles en la comunidad”, fill in “Relación” and “Cargo o detalle”, and press “Agregar relación”.',
      'To send an invitation open “Invitaciones”, choose “Rol que recibirá” and “Unidad vinculada”, and press “Crear invitación”. A compatible active relationship and a valid email are required.',
      'Use “Notas internas” only for authorized administrative context; “Guardar nota” creates a new revision and “Limpiar nota” does not delete the earlier history.',
    ],
    troubleshooting: [
      'If “Crear invitación” is disabled, add an email and check that there is active ownership or active tenant occupancy in the chosen unit.',
      'If a unit does not appear when linking, first check that it is active in Units.',
    ],
  },
  maintenance: {
    label: 'Maintenance',
    purpose:
      'Controls physical assets, preventive maintenance, inspections, work orders and evidence/costs without losing technical traceability.',
    steps: [
      'First choose the “Operaciones” space for assets, plans and orders, or “Finanzas y evidencias” to review the financial side and supporting documents of maintenance.',
      'In “Operaciones” open “Activos” and create the equipment with “Código”, “Nombre”, “Categoría” and “Tipo de ubicación”; in communities of houses the “Edificio o torre” option is not shown.',
      'Press “Crear activo” and check that it appears in the inventory with the right location.',
      'For recurring work create a plan, choosing the asset, type, instructions, frequency and next date.',
      'Create or open a work order to schedule and carry out the task; update its status as the work actually progresses.',
      'Before closing an order, document the service performed, the vendor and the available evidence.',
      'If you need to review related costs or documents, switch to “Finanzas y evidencias” and always check the record’s currency.',
    ],
    troubleshooting: [
      'If “Edificio o torre” does not appear, that may be correct for the condominium’s topology; use “Área común” or “Unidad” when appropriate.',
      'If an asset is not available for a plan, check that it has not been retired.',
    ],
  },
  fees: {
    label: 'Charges',
    purpose:
      'Manages charges and receivables: recurring ordinary charges, special assessments, one-off charges, late fees, opening balances, account statements and other collection tools.',
    steps: [
      'First check the active currency in “Vista financiera”; every figure in that view belongs to that currency.',
      'To create a charge press “Nueva cuota” and choose the right type: ordinary/recurring, bulk special assessment or one-off charge, according to the real reason.',
      'For a recurring ordinary charge, use the “Cuotas ordinarias” space to set up concept, amount, currency, frequency and scope before generating obligations.',
      'For a special or one-off charge fill in concept, units/scope, amount, currency, issue date and due date; use the preview when the flow offers it.',
      'For late fees press “Recargos por mora”, review the policy and save only when the rule reflects what the administration agreed.',
      'To review a unit or balance use the portfolio filters and open the corresponding charge; use “Estado de cuenta” to generate the detailed reading.',
      'If you are migrating from another administration, use “Importar datos” for opening balances and preview the file before confirming a single import.',
    ],
    troubleshooting: [
      'If “Nueva cuota” does not offer the option you expect, check whether you are trying to create an ordinary, special or one-off obligation and use the matching flow.',
      'If a total looks wrong, first check the currency, filters, the obligation’s status and the payments applied.',
    ],
  },
  payments: {
    label: 'Payments',
    purpose:
      'Records proofs of payment, validates payments, applies funds to obligations and keeps receipts/reversals traceable by currency.',
    steps: [
      'Choose the currency you want to review and check that at least one active method exists; if not, open “Métodos” or “Configurar” and create the collection channel.',
      'Press “Registrar pago” and choose unit, method, amount, currency, date, reference and proof when the method requires it.',
      'Save the payment and complete the supporting step if the flow asks for it; a draft is not yet approved or applied.',
      'If your role can review payments, open “Bandeja de revisión” and select a submitted payment.',
      'Compare amount, currency, date, reference, payer and proof before approving or asking for a correction.',
      'After approving, review how it was applied to obligations or available credit and open the receipt when you need the final evidence.',
      'If an approved payment was wrong, use the permitted reversal flow; do not try to offset it by deleting history.',
    ],
    troubleshooting: [
      'If “Bandeja de revisión” says “Acceso restringido”, your role cannot review payments.',
      'If “Registrar pago” does not offer a method, open “Métodos” and check that one is active for the selected currency.',
    ],
  },
  receivables: {
    label: 'Receivables',
    purpose:
      'Manages the receivables portfolio: gross debt, applications, outstanding debt, aging and credit balances by unit and by person, with collection and controlled application of balances.',
    steps: [
      'Choose the currency at the top; every figure in the view belongs to that currency.',
      'In “Resumen” press “Deuda vencida” to see units in arrears, or “Créditos disponibles” to go to credit balances.',
      'In “Por unidad” use “Ver detalle” to review a unit’s position and its links to charges and payments.',
      'To apply a balance press “Aplicar saldo a favor”: Habitta suggests starting with the oldest overdue charge and you can adjust the amounts.',
      'The proposal stays awaiting approval; another authorized person approves it in “Saldos a favor”.',
      'If an application was a mistake, press “Reversar” and record the reason: the balance becomes available again.',
    ],
    troubleshooting: [
      'If you cannot propose an amount, check that it does not exceed the available balance minus what is committed in pending proposals.',
      'If a payment cannot be reversed because its balance was already applied, reverse that application first.',
    ],
  },
  treasury: {
    label: 'Treasury',
    purpose:
      'Controls bank accounts and cash through immutable movements, internal transfers and reconciliations against bank statements.',
    steps: [
      'The first time, press “Nueva cuenta” and record name, type, currency and opening balance as the form asks.',
      'For an inflow, outflow, fee or adjustment press “Registrar movimiento” and choose the account and the right type.',
      'To move money between two accounts use “Transferencia”, not two separate movements; choose the right source and destination.',
      'Review “Movimientos recientes” to confirm the balance comes from the recorded rows.',
      'When you receive the bank statement press “Nueva conciliación”, choose the account and period and record the requested balances.',
      'Compare the difference shown with the bank statement and fix missing records with new movements or appropriate reversals.',
      'Press “Cerrar” only when the reconciliation is ready to stay as a closed period.',
    ],
    troubleshooting: [
      'If “Transferencia” is disabled, you need at least two configured accounts.',
      'If “Nueva conciliación” is disabled, create an account first.',
    ],
  },
  expenses: {
    label: 'Expenses',
    purpose:
      'Records operating expenses with category, vendor, supporting document, approval, payment, voiding and traceability by currency.',
    steps: [
      'If a classification is missing, press “Categorías” and create or manage the matching category.',
      'If a vendor is missing, press “Directorio de proveedores” and then “Nuevo proveedor”. Fill in the trade or legal name and, where relevant, tax ID, phone, email or notes; save the form.',
      'In the directory use “Editar” to correct a vendor’s details. To prevent its use in new expenses use “Archivar” and confirm; its historical expenses stay linked. Use “Reactivar” if it operates again.',
      'Press “Registrar gasto” and fill in description, category, vendor, amount, currency, date and the other applicable fields.',
      'Save the draft and attach the receipt when the flow asks for it; do not close the process thinking a draft is already approved.',
      'Open the expense from the list and review its status, events and attachments.',
      'When appropriate, send it for approval; the authorized administrator must review amount, currency, vendor and supporting document before approving.',
      'Mark the expense as paid only when the payment has actually been made and the evidence is consistent.',
      'If you must void it, use the void action and record the reason; the history and events must remain visible.',
    ],
    troubleshooting: [
      'If you cannot choose a category, open “Categorías” and check that it exists. If you cannot choose a vendor, open “Directorio de proveedores” and check that it is active; archived vendors are not available for new expenses.',
      'If an action does not appear, check the expense’s current status and your permissions; the allowed transitions depend on both.',
    ],
  },
  budgets: {
    label: 'Budgets',
    purpose:
      'Plans expenses by period, category and currency, keeps approved versions and compares the budget with actual execution.',
    steps: [
      'Press “Crear primer presupuesto” or the action to create a budget and set name, start and end.',
      'In “Líneas presupuestarias” press “Agregar línea” when you need another category; fill in category, currency, amount and note.',
      'Press “Crear borrador” and review the new period before sending it.',
      'If you need to change a draft, press “Revisar” and create the matching version; an approved version is changed with “Crear revisión”, not by overwriting it.',
      'When the content is ready press “Enviar a aprobación”.',
      'The authorized role must review period, lines and currencies and then press “Aprobar”.',
      'Once an approved version exists, press “Ver ejecución” to compare budget, actual and available amounts by category and currency.',
    ],
    troubleshooting: [
      'If you cannot save, check the dates and that every line has a category, currency and valid amount.',
      'If “Ver ejecución” does not appear, the period does not have an approved version yet.',
    ],
  },
  reports: {
    label: 'Reports',
    purpose:
      'Turns charges, collections and portfolio into a financial reading by period, currency and unit, without inventing expenses or conversions.',
    steps: [
      'Choose the right condominium and, in “Período del reporte”, choose the last 3, 6 or 12 months.',
      'In “Moneda del informe” press USD, VES or another available currency to analyze only that ledger.',
      'First review charges for the period, approved collections, recovery rate and outstanding portfolio.',
      'Read “Cargos vs cobros” and “Antigüedad de saldos” to understand the trend and the portfolio risk.',
      'Review “Estados del período” and “Señales principales” to spot payments under validation or overdue balances.',
      'Drill down to the unit detail to identify which units concentrate the outstanding balance.',
      'In “Reporte financiero” press PDF, Excel or CSV to download the selected period; each panel has its own PDF, Excel and CSV buttons, and administration or accounting find the accounting export with its date range at the end.',
    ],
    troubleshooting: [
      'If there is no financial information, check that charges or payments exist in the selected condominium and currency.',
      'If a chart is empty, check the period and currency before assuming a loading problem.',
    ],
  },
  community: {
    label: 'Community',
    purpose:
      'Summarizes the community’s composition, the quality of the directory and the residential structure, using terms that match the real type of property.',
    steps: [
      'Check the condominium and review active units, active people, contact coverage and people without complete contact details.',
      'Read the structure panel: in a community of houses, houses are managed directly as units; Habitta should not require towers.',
      'Press “Ver unidades” to review or correct inventory and structure from Units.',
      'In “Salud de los contactos” review people with email, with phone and with no contact at all.',
      'Press “Completar directorio” or “Abrir directorio” to correct people with incomplete information.',
      'Use “Ver solicitudes” to go to the service flow when there are requests from the community.',
      'Review the registered people and the quick links to confirm the operational information makes sense before communicating it.',
    ],
    troubleshooting: [
      'If the structure appears as pending or neutral, check the type of property from Units.',
      'If coverage is low, open People and complete email/phone in the matching records.',
    ],
  },
  documents: {
    label: 'Documents',
    purpose:
      'Organizes private files in folders and categories, controls audience and retention, keeps versions and records downloads.',
    steps: [
      'If you need some organization first, press “Nueva carpeta” and set name, parent folder and description; or “Nueva categoría” to set default visibility and retention.',
      'Press “Nuevo documento” and fill in title, folder, category, visibility, retention and description as needed.',
      'If you attach the initial file, use only PDF, JPG or PNG up to 10 MB and press “Crear documento”.',
      'Select the document you created to open its detail and review audience, versions and related records.',
      'To correct or update the file use “Nueva versión”; add the file and a version note instead of replacing the history.',
      'To get a copy use “Descargar”; Habitta records the authorized download before delivering the file.',
      'When the document is no longer current use “Archivar” and confirm the dialog; the history and versions remain intact.',
    ],
    troubleshooting: [
      'If a file is rejected, check that it is PDF/JPG/PNG and does not exceed 10 MB.',
      'If the link fails, check that the UUID has the full format xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx.',
    ],
  },
  governance: {
    label: 'Voting',
    purpose:
      'Manages formal decisions through proposals, votes, rules, assemblies, minutes and agreements with quorum and history.',
    steps: [
      'Choose the right section at the top: “Propuestas y votaciones”, “Asambleas y actas” or “Acuerdos y seguimiento”.',
      'For a new decision go to “Propuestas y votaciones” and press “Crear propuesta”.',
      'Fill in title, description, category, voting basis, required quorum, voting close and estimated budget if it applies.',
      'In the voting options use “Agregar opción” until you have every alternative and press “Crear propuesta en borrador”.',
      'Open the draft, attach supporting documents and review eligibility, rules and dates before changing its status to accept votes.',
      'During a vote, each user must choose an option and, if the rule is per unit, the matching eligible unit; check the vote-recorded message.',
      'After closing, review results, quorum and decision; use the assembly/agreements sections when you need to document the formal follow-up.',
    ],
    troubleshooting: [
      'If “Crear propuesta” is not available, your role may be participation/consultation without management rights.',
      'If you cannot vote, check the eligibility shown for your user/unit and the status of the vote.',
    ],
  },
  requests: {
    label: 'Requests',
    purpose:
      'Follows requests from residents or common areas from creation to resolution/closing, with priority, assignee, comments, files and history.',
    steps: [
      'If a classification is missing, press “Categorías”, fill in name, code and description and use “Agregar categoría”.',
      'Press “Nueva solicitud” and fill in title, description, category, priority and unit or location; the requester can stay as the current user.',
      'Use “Urgente” only for safety risks or active damage and press “Crear solicitud”.',
      'Find the case with “Buscar solicitudes”, the filters and the flow or list view; open the card/row to see the detail.',
      'In the detail update status, priority, category, assignee, target date or resolution and save the available changes.',
      'Add a comment for information visible according to the visibility setting, or an internal note when you need private administrative coordination.',
      'If the case must be cancelled, write a cancellation reason and press “Cancelar solicitud”; the history and reason remain recorded.',
    ],
    troubleshooting: [
      'If you cannot find a request, clear or change the status, priority, category and assignment filters.',
      'If you cannot assign someone, check that the person has a linked user and is active.',
    ],
  },
  announcements: {
    label: 'Announcements',
    purpose:
      'Creates segmented, scheduled or published communications with audience, priority, attachments, reads and traceability.',
    steps: [
      'Press “Nuevo anuncio” and write a clear title and content.',
      'Choose priority and audience; when the topology is a community of houses, a building audience that does not apply should not appear.',
      'If you choose units or structure, review the recipients carefully before saving the draft.',
      'Attach private documents before publishing when they are part of the announcement.',
      'If you want to publish later, use “Programación”, choose date/time and press “Programar”; use “Retirar programación” if you need to edit the schedule again.',
      'Before publishing, review audience, priority, content and the read-confirmation requirement once more.',
      'After publishing review reach, reads and confirmations; when it is no longer current use “Archivar anuncio”, which keeps the history.',
    ],
    troubleshooting: [
      'If building or unit options are missing, check the condominium’s topology and inventory; some options are correctly hidden when they do not apply.',
      'If the future publication is wrong, use “Retirar programación” before scheduling again.',
    ],
  },
  team: {
    label: 'Team and access',
    purpose:
      'Controls who can manage the condominium, which role they have and which administrative invitations are still pending.',
    steps: [
      'In New invitation, go to Invite an administrator and type the person’s exact email.',
      'Choose the minimum administrative role they need and read the role description before continuing.',
      'Choose an expiration date between tomorrow and 90 days and press Create and send invitation.',
      'Check the delivery message. If the email could not be sent, Habitta shows a secure backup link; use Copy link or Open in my email to deliver it in a controlled way.',
      'In Team members find the person; to change permissions choose the new role and press Save role.',
      'To stop access temporarily use Suspend and confirm the dialog; to restore it use Reactivate when appropriate.',
      'To remove access to the condominium for good use Remove access and confirm; the global account and the action history are kept.',
    ],
    troubleshooting: [
      'If the email fails, do not create repeated invitations right away: use the secure backup link of the invitation already created.',
      'If an invitation expired or was revoked, create a new one only when it is really needed.',
    ],
  },
  audit: {
    label: 'Audit',
    purpose:
      'Lets you investigate consolidated administrative activity without changing the original history; it is a read-only space.',
    steps: [
      'Check the condominium in the top bar and open “Sistema” → “Auditoría”.',
      'If you are looking for something specific, choose module and/or severity; use entity type when you know the record’s technical type.',
      'To filter by person/user paste the full UUID in “Actor ID”; you can also press an actor’s short ID in a row to prepare it as a filter.',
      'Set start and end dates only if you need to narrow the period and press “Aplicar filtros”.',
      'Open “Ver” in the safe metadata when you need the sanitized detail the server allows to show.',
      'Press “Actualizar” to refresh the current page without changing the filters.',
      'Use “Anterior” and “Siguiente” to move through blocks of events; press “Limpiar” to go back to all events.',
    ],
    troubleshooting: [
      'If “Actor ID” is rejected, copy the full UUID instead of the shortened identifier shown in the table.',
      'If no events appear, press “Limpiar” and apply the filters again one at a time to find which one excludes the results.',
    ],
  },
  settings: {
    label: 'Settings',
    purpose:
      'Brings together your personal account, the administration of the condominium and the services contracted with Habitta, keeping your details apart from the condominium’s and showing each role only what it can use.',
    steps: [
      'Choose the section in the grouped menu: Personal account, Condominium administration or Habitta services. On a phone, press Change section.',
      'Edit the fields you need; the Save changes button appears only when something is pending.',
      'In Notifications check whether the condominium’s reminders say Manageable or Read only before changing them.',
      'Press Save changes and wait for the confirmation message before switching section or condominium.',
      'If you try to leave with unsaved changes, Habitta asks before discarding them.',
    ],
    troubleshooting: [
      'If you do not see a section, your role does not include it in this condominium.',
      'If you expect an email and it does not arrive, check that the condominium’s email channel and the event preference are active before writing to support.',
      'If you forgot your password, use Security → Send recovery link.',
    ],
  },
};
