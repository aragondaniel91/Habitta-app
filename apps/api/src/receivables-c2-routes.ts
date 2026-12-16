import { Hono } from 'hono';
import type { Context } from 'hono';
import { z } from 'zod';
import { uuidSchema } from '@habitta/validation';
import { formatDateEs } from './documents/decimal';
import { treasuryLedgerSpec, type LedgerData } from './documents/financial-specs';
import { label, statementEntryLabel, treasuryMovementKindLabels } from './documents/labels';
import { row, type DocumentFormat, type DocumentSpec } from './documents/model';
import { documentResponse, parseDocumentFormat } from './documents/render';
import type { NotificationBindings } from './notifications/types';

/*
 * Epic #515 Release C2: credit application (point 13), the receivables workspace (point 30) and the
 * treasury auxiliary book with accounting export (point 25). Every rule lives in Postgres; these
 * routes validate input shape, call the RPC with the caller's token (RLS and grants apply) and turn
 * domain errors into messages an operator can act on.
 *
 * Writes live under /receivables and /treasury so the existing financial-write rate limiter
 * covers them.
 */
type Variables = { token: string; userId: string };
type Environment = { Bindings: NotificationBindings; Variables: Variables };
type AppContext = Context<Environment>;
type DomainFailure = { status: 403 | 409 | 422; error: string; publicMessage: string };

export const receivablesC2Routes = new Hono<Environment>();

const money = z.string().regex(/^(0|[1-9][0-9]{0,15})(\.[0-9]{1,2})?$/);
const currency = z.string().regex(/^[A-Z]{3}$/);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const reasonSchema = z.object({ reason: z.string().trim().min(3).max(1000) });
const proposalSchema = z.object({
  unitId: uuidSchema,
  currencyCode: currency,
  requestId: uuidSchema.optional(),
  idempotencyKey: z.string().min(8).max(180),
  allocations: z
    .array(
      z.object({
        receivableItemId: uuidSchema,
        receivableAmount: money.refine((value) => Number(value) > 0),
        exchangeRateId: uuidSchema.optional(),
      }),
    )
    .min(1)
    .max(100),
});
const requestSchema = z.object({
  unitId: uuidSchema,
  currencyCode: currency,
  note: z.string().trim().max(500).optional(),
});
const rateRuleSchema = z.object({
  currencyCode: currency,
  sourceCode: z
    .string()
    .regex(/^[A-Z0-9_]{2,32}$/)
    .nullable(),
  maxAgeDays: z.number().int().min(0).max(31),
});
const periodSchema = z
  .object({ from: isoDate, to: isoDate })
  .refine((value) => value.from <= value.to, { message: 'from must not follow to' });

const failures: Record<string, DomainFailure> = {
  'credit application denied': {
    status: 403,
    error: 'credit_application_forbidden',
    publicMessage: 'Solo administración o contabilidad pueden proponer la aplicación de saldos.',
  },
  'credit request denied': {
    status: 403,
    error: 'credit_request_forbidden',
    publicMessage: 'Solo un propietario de la unidad o la administración puede solicitarlo.',
  },
  'credit access denied': {
    status: 403,
    error: 'credit_forbidden',
    publicMessage: 'No tienes acceso a los saldos de esta unidad.',
  },
  'approval denied': {
    status: 403,
    error: 'credit_approval_forbidden',
    publicMessage: 'No tienes permisos para aprobar aplicaciones de saldo.',
  },
  'reversal denied': {
    status: 403,
    error: 'credit_reversal_forbidden',
    publicMessage: 'No tienes permisos para reversar aplicaciones de saldo.',
  },
  'independent payment approval required': {
    status: 403,
    error: 'independent_approval_required',
    publicMessage:
      'Otra persona autorizada debe aprobar esta aplicación: quien la propone no la aprueba.',
  },
  'designated payment approver required': {
    status: 403,
    error: 'designated_approver_required',
    publicMessage: 'Debe aprobarla un administrador designado para aprobar pagos.',
  },
  'self-benefit approval forbidden': {
    status: 403,
    error: 'self_benefit_forbidden',
    publicMessage:
      'No puedes aprobar una aplicación sobre una unidad de la que eres propietario u ocupante.',
  },
  'invalid credit application': {
    status: 422,
    error: 'credit_application_invalid',
    publicMessage: 'Revisa los cargos y los importes de la aplicación.',
  },
  'invalid credit request': {
    status: 422,
    error: 'credit_request_invalid',
    publicMessage: 'Revisa la moneda y la nota de la solicitud.',
  },
  'no credit available': {
    status: 409,
    error: 'no_credit_available',
    publicMessage: 'La unidad no tiene saldo a favor en esa moneda.',
  },
  'credit exceeds available balance': {
    status: 409,
    error: 'credit_exceeds_available',
    publicMessage:
      'El importe supera el saldo a favor disponible (incluidas las aplicaciones pendientes).',
  },
  'idempotency key reused with different request': {
    status: 409,
    error: 'idempotency_key_conflict',
    publicMessage:
      'Esa solicitud ya se registró con otros datos. Actualiza la página antes de proponer de nuevo.',
  },
  'credit exceeds receivable balance': {
    status: 409,
    error: 'credit_exceeds_receivable',
    publicMessage: 'El importe supera lo pendiente del cargo.',
  },
  'receivable unavailable': {
    status: 409,
    error: 'receivable_unavailable',
    publicMessage: 'El cargo ya no está disponible. Actualiza la información.',
  },
  'currency conversion disabled': {
    status: 422,
    error: 'currency_conversion_disabled',
    publicMessage: 'Este condominio no permite aplicar saldos entre monedas distintas.',
  },
  'approved exchange rate required': {
    status: 422,
    error: 'exchange_rate_required',
    publicMessage: 'Registra una tasa aprobada y vigente antes de aplicar el saldo en otra moneda.',
  },
  'approved exchange rate expired': {
    status: 409,
    error: 'exchange_rate_expired',
    publicMessage: 'La tasa de cambio de la propuesta venció. Prepara una nueva propuesta.',
  },
  'credit application not found': {
    status: 409,
    error: 'credit_application_not_found',
    publicMessage: 'La aplicación ya no existe en este condominio.',
  },
  'invalid credit application status': {
    status: 409,
    error: 'credit_application_status',
    publicMessage: 'La aplicación ya fue decidida. Actualiza la información.',
  },
  'credit request unavailable': {
    status: 409,
    error: 'credit_request_unavailable',
    publicMessage: 'La solicitud ya fue atendida.',
  },
  'reason required': {
    status: 422,
    error: 'reason_required',
    publicMessage: 'Documenta el motivo.',
  },
  'reminder denied': {
    status: 403,
    error: 'reminder_forbidden',
    publicMessage: 'Solo administración o contabilidad pueden enviar recordatorios.',
  },
  'unit unavailable': {
    status: 409,
    error: 'unit_unavailable',
    publicMessage: 'La unidad ya no está disponible.',
  },
  'receivables access denied': {
    status: 403,
    error: 'receivables_forbidden',
    publicMessage: 'No tienes acceso a la cartera de este condominio.',
  },
  'treasury access denied': {
    status: 403,
    error: 'treasury_forbidden',
    publicMessage: 'No tienes acceso a la tesorería de este condominio.',
  },
  'invalid ledger period': {
    status: 422,
    error: 'ledger_period_invalid',
    publicMessage: 'Elige un período válido de hasta cinco años.',
  },
  'treasury account unavailable': {
    status: 409,
    error: 'treasury_account_unavailable',
    publicMessage: 'La cuenta de tesorería ya no está disponible.',
  },
  'permission denied': {
    status: 403,
    error: 'forbidden',
    publicMessage: 'No tienes permisos para realizar esta acción.',
  },
  'invalid currency rate rule': {
    status: 422,
    error: 'currency_rate_rule_invalid',
    publicMessage:
      'La fuente debe corresponder a la moneda y la vigencia debe estar entre 0 y 31 días.',
  },
};

export function c2FailureFromPostgrest(payload: unknown): DomainFailure | null {
  if (!payload || typeof payload !== 'object') return null;
  const message = (payload as { message?: unknown }).message;
  return typeof message === 'string' ? (failures[message] ?? null) : null;
}

const condominium = (c: AppContext) => uuidSchema.parse(c.req.param('id'));

function rest(c: AppContext, path: string, init: RequestInit = {}) {
  return fetch(`${c.env.SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: c.env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${c.get('token')}`,
      Prefer: 'return=representation',
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
}

const rpc = (c: AppContext, name: string, payload: Record<string, unknown>) =>
  rest(c, `rpc/${name}`, { method: 'POST', body: JSON.stringify(payload) });

async function result(c: AppContext, response: Response, status: 200 | 201 = 200) {
  const payload = await response
    .clone()
    .json()
    .catch(() => null);
  if (response.ok) return c.json(payload, status);
  const failure = c2FailureFromPostgrest(payload);
  if (failure)
    return c.json({ error: failure.error, publicMessage: failure.publicMessage }, failure.status);
  if (response.status === 401 || response.status === 403)
    return c.json(
      { error: 'forbidden', publicMessage: 'No tienes permisos para realizar esta acción.' },
      403,
    );
  if (response.status >= 500) return c.json({ error: 'upstream_failure' }, 502);
  return c.json({ error: 'operation_failed' }, 400);
}

async function parse<T extends z.ZodTypeAny>(c: AppContext, schema: T) {
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  return parsed.success
    ? (parsed.data as z.infer<T>)
    : c.json({ error: parsed.error.flatten() }, 400);
}

// ---- Point 30: receivables workspace -----------------------------------------------------------
receivablesC2Routes.get('/:id/receivables/portfolio', async (c) =>
  result(c, await rpc(c, 'get_receivables_portfolio', { target: condominium(c) })),
);
receivablesC2Routes.get('/:id/receivables/portfolio/people', async (c) =>
  result(c, await rpc(c, 'get_receivables_portfolio_people', { target: condominium(c) })),
);
receivablesC2Routes.get('/:id/receivables/overview', async (c) =>
  result(c, await rpc(c, 'get_receivables_overview', { target: condominium(c) })),
);
receivablesC2Routes.post('/:id/receivables/units/:unitId/reminders', async (c) =>
  result(
    c,
    await rpc(c, 'send_receivable_reminders', {
      target: condominium(c),
      target_unit: uuidSchema.parse(c.req.param('unitId')),
    }),
  ),
);

// ---- Point 13: credit application ---------------------------------------------------------------
receivablesC2Routes.get('/:id/receivables/units/:unitId/credit-suggestion', async (c) => {
  const code = currency.safeParse(c.req.query('currency'));
  if (!code.success) return c.json({ error: 'currency_required' }, 400);
  return result(
    c,
    await rpc(c, 'suggest_credit_application', {
      target: condominium(c),
      target_unit: uuidSchema.parse(c.req.param('unitId')),
      target_currency: code.data,
    }),
  );
});

receivablesC2Routes.get('/:id/receivables/credit-applications', async (c) => {
  const status = z
    .enum(['pending_approval', 'applied', 'rejected', 'cancelled', 'reversed'])
    .optional()
    .safeParse(c.req.query('status') || undefined);
  const unit = uuidSchema.optional().safeParse(c.req.query('unitId') || undefined);
  if (!status.success || !unit.success) return c.json({ error: 'invalid_filters' }, 400);
  const filters = [
    `condominium_id=eq.${condominium(c)}`,
    status.data ? `status=eq.${status.data}` : '',
    unit.data ? `unit_id=eq.${unit.data}` : '',
    'select=*',
    'order=proposed_at.desc,id.asc',
    'limit=500',
  ].filter(Boolean);
  return result(c, await rest(c, `credit_applications?${filters.join('&')}`));
});

receivablesC2Routes.post('/:id/receivables/credit-applications', async (c) => {
  const body = await parse(c, proposalSchema);
  if (body instanceof Response) return body;
  return result(
    c,
    await rpc(c, 'propose_credit_application', {
      target: condominium(c),
      target_unit: body.unitId,
      target_currency: body.currencyCode,
      allocations: body.allocations.map((allocation) => ({
        receivable_item_id: allocation.receivableItemId,
        receivable_amount: allocation.receivableAmount,
        ...(allocation.exchangeRateId ? { exchange_rate_id: allocation.exchangeRateId } : {}),
      })),
      request_key: body.idempotencyKey,
      target_request: body.requestId ?? null,
    }),
    201,
  );
});

receivablesC2Routes.post('/:id/receivables/credit-applications/:proposalId/approve', async (c) =>
  result(
    c,
    await rpc(c, 'approve_credit_application', {
      target: condominium(c),
      target_proposal: uuidSchema.parse(c.req.param('proposalId')),
    }),
  ),
);

async function decideWithReason(c: AppContext, fn: string) {
  const body = await parse(c, reasonSchema);
  if (body instanceof Response) return body;
  return result(
    c,
    await rpc(c, fn, {
      target: condominium(c),
      target_proposal: uuidSchema.parse(c.req.param('proposalId')),
      reason: body.reason,
    }),
  );
}

// Reject (another approver) or cancel (the proposer) a pending proposal; nothing was posted.
receivablesC2Routes.post('/:id/receivables/credit-applications/:proposalId/decline', (c) =>
  decideWithReason(c, 'decline_credit_application'),
);
// Compensating reversal of an applied proposal.
receivablesC2Routes.post('/:id/receivables/credit-applications/:proposalId/reverse', (c) =>
  decideWithReason(c, 'reverse_credit_application'),
);

receivablesC2Routes.get('/:id/receivables/credit-requests', async (c) => {
  const status = z
    .enum(['open', 'resolved', 'dismissed'])
    .optional()
    .safeParse(c.req.query('status') || undefined);
  if (!status.success) return c.json({ error: 'invalid_filters' }, 400);
  const filters = [
    `condominium_id=eq.${condominium(c)}`,
    status.data ? `status=eq.${status.data}` : '',
    'select=*',
    'order=requested_at.desc,id.asc',
    'limit=200',
  ].filter(Boolean);
  return result(c, await rest(c, `credit_application_requests?${filters.join('&')}`));
});

receivablesC2Routes.post('/:id/receivables/credit-requests', async (c) => {
  const body = await parse(c, requestSchema);
  if (body instanceof Response) return body;
  return result(
    c,
    await rpc(c, 'request_credit_application', {
      target: condominium(c),
      target_unit: body.unitId,
      target_currency: body.currencyCode,
      request_note: body.note ?? null,
    }),
    201,
  );
});

receivablesC2Routes.post('/:id/receivables/credit-requests/:requestId/dismiss', async (c) => {
  const body = await parse(c, reasonSchema);
  if (body instanceof Response) return body;
  return result(
    c,
    await rpc(c, 'dismiss_credit_application_request', {
      target: condominium(c),
      target_request: uuidSchema.parse(c.req.param('requestId')),
      reason: body.reason,
    }),
  );
});

// ---- M2: official sources and per-currency validity ---------------------------------------------
receivablesC2Routes.get('/:id/receivables/rate-sources', async (c) =>
  result(c, await rest(c, 'exchange_rate_sources?select=*&order=country_code,code')),
);
receivablesC2Routes.get('/:id/receivables/currency-rate-rules', async (c) =>
  result(
    c,
    await rest(
      c,
      `condominium_currency_rate_rules?condominium_id=eq.${condominium(c)}&select=*&order=currency_code`,
    ),
  ),
);
receivablesC2Routes.put('/:id/receivables/currency-rate-rules', async (c) => {
  const body = await parse(c, rateRuleSchema);
  if (body instanceof Response) return body;
  return result(
    c,
    await rpc(c, 'configure_currency_rate_rule', {
      target: condominium(c),
      target_currency: body.currencyCode,
      target_source: body.sourceCode,
      target_max_age_days: body.maxAgeDays,
    }),
  );
});

// ---- Point 25: treasury auxiliary book and exports ----------------------------------------------
async function loadLedger(c: AppContext) {
  const period = periodSchema.safeParse({ from: c.req.query('from'), to: c.req.query('to') });
  if (!period.success) return { response: c.json({ error: 'invalid_period' }, 400) };
  const response = await rpc(c, 'get_treasury_account_ledger', {
    target_condominium: condominium(c),
    target_account: uuidSchema.parse(c.req.param('accountId')),
    from_date: period.data.from,
    to_date: period.data.to,
  });
  if (!response.ok) return { response: await result(c, response) };
  return { ledger: (await response.json()) as LedgerData, period: period.data };
}

/** CSV cell, protected against spreadsheet formula injection. */
export function csvCell(value: string) {
  const guarded =
    /^[=+\-@\t\r]/.test(value) && !/^-?\d+(\.\d+)?$/.test(value) ? `'${value}` : value;
  return /[",\n\r;]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
}

async function condominiumName(c: AppContext) {
  const response = await rest(c, `condominiums?id=eq.${condominium(c)}&select=name`);
  const rows = response.ok ? ((await response.json()) as Array<{ name?: string }>) : [];
  return rows[0]?.name || 'Condominio';
}

receivablesC2Routes.get('/:id/treasury/accounts/:accountId/ledger', async (c) => {
  const loaded = await loadLedger(c);
  return loaded.response ?? c.json(loaded.ledger);
});

// Point 25 exports, now through the shared document engine: one spec, three formats. The .csv and
// .xlsx paths stay for existing links; /ledger/export?format=pdf|xlsx|csv is the common entry.
async function ledgerDocument(c: AppContext, format: DocumentFormat) {
  const loaded = await loadLedger(c);
  if (loaded.response) return loaded.response;
  const spec = treasuryLedgerSpec(
    loaded.ledger,
    { condominiumName: await condominiumName(c), ...loaded.period },
    new Date(),
  );
  return documentResponse(spec, format);
}

receivablesC2Routes.get('/:id/treasury/accounts/:accountId/ledger/export', async (c) => {
  const format = parseDocumentFormat(c.req.query('format'));
  if (!format) return c.json({ error: 'invalid_format' }, 400);
  return ledgerDocument(c, format);
});
receivablesC2Routes.get('/:id/treasury/accounts/:accountId/ledger.csv', (c) =>
  ledgerDocument(c, 'csv'),
);
receivablesC2Routes.get('/:id/treasury/accounts/:accountId/ledger.xlsx', (c) =>
  ledgerDocument(c, 'xlsx'),
);

/*
 * T3: accounting export. Three separate sources -- receivables subledger, bank books and credit
 * applications -- each with the id of the document that originated it, so an accountant (or a
 * future journal) can post them without re-deriving anything. No balances are mixed across
 * currencies and nothing here is a general ledger. Amounts travel as exact decimal text.
 */
const MAX_EXPORT_ROWS = 20_000;
async function readRows(c: AppContext, path: string) {
  const response = await rest(c, `${path}&limit=${MAX_EXPORT_ROWS + 1}`);
  if (!response.ok)
    throw new Error(
      response.status === 401 || response.status === 403 ? 'Forbidden' : 'Source unavailable',
    );
  const rows = (await response.json()) as Record<string, unknown>[];
  if (rows.length > MAX_EXPORT_ROWS) throw new Error('Export too large');
  return rows;
}
const text = (value: unknown) => (value == null ? '' : String(value));
const amount = (value: unknown) =>
  typeof value === 'string' || typeof value === 'number' ? value : null;

async function accountingDocument(c: AppContext, format: DocumentFormat) {
  const period = periodSchema.safeParse({ from: c.req.query('from'), to: c.req.query('to') });
  if (!period.success) return c.json({ error: 'invalid_period' }, 400);
  const target = condominium(c);
  const capability = await rpc(c, 'can_manage_receivables', { target });
  if (!capability.ok || (await capability.json()) !== true)
    return c.json(
      { error: 'forbidden', publicMessage: 'Solo administración o contabilidad pueden exportar.' },
      403,
    );
  const { from, to } = period.data;
  try {
    const [units, entries, movements, accounts, applications, name] = await Promise.all([
      readRows(c, `units?condominium_id=eq.${target}&select=id,code&order=id`),
      readRows(
        c,
        `receivable_ledger_entries?condominium_id=eq.${target}&effective_date=gte.${from}&effective_date=lte.${to}&select=id,effective_date,unit_id,receivable_item_id,entry_type,direction,amount,currency_code,description,payment_id,credit_application_id,reversal_of_entry_id,created_at&order=effective_date.asc,created_at.asc,id.asc`,
      ),
      readRows(
        c,
        `treasury_movements?condominium_id=eq.${target}&occurred_on=gte.${from}&occurred_on=lte.${to}&select=id,occurred_on,account_id,direction,movement_kind,amount,currency_code,description,reference,source_type,source_id,reversal_of,created_at&order=occurred_on.asc,created_at.asc,id.asc`,
      ),
      readRows(c, `treasury_accounts?condominium_id=eq.${target}&select=id,name&order=id`),
      readRows(
        c,
        `credit_applications?condominium_id=eq.${target}&status=in.(applied,reversed)&decided_at=gte.${from}&decided_at=lt.${to}T23:59:59.999Z&select=id,proposal_id,unit_id,receivable_item_id,credit_currency_code,credit_amount,receivable_currency_code,receivable_amount,receivable_per_credit_rate,status,decided_at,reversed_at&order=decided_at.asc,id.asc`,
      ),
      condominiumName(c),
    ]);
    const unitCode = new Map(units.map((item) => [text(item.id), text(item.code)]));
    const accountName = new Map(accounts.map((item) => [text(item.id), text(item.name)]));
    const spec: DocumentSpec = {
      title: 'Exportación contable',
      issuer: name,
      subtitle: `Del ${formatDateEs(from)} al ${formatDateEs(to)}`,
      generatedAt: new Date(),
      orientation: 'landscape',
      fileBase: `exportacion-contable-${from}-${to}`,
      sections: [
        {
          kind: 'table',
          title: 'Auxiliar de cuentas por cobrar',
          sheet: 'CxC auxiliar',
          columns: [
            { key: 'date', label: 'Fecha', kind: 'date' },
            { key: 'unit', label: 'Unidad' },
            { key: 'type', label: 'Tipo' },
            { key: 'direction', label: 'Dirección' },
            { key: 'amount', label: 'Importe', kind: 'money', currencyKey: 'currency' },
            { key: 'currency', label: 'Moneda' },
            { key: 'description', label: 'Descripción', weight: 1.5 },
            { key: 'item', label: 'Cargo', pdf: false },
            { key: 'payment', label: 'Pago', pdf: false },
            { key: 'application', label: 'Aplicación de saldo', pdf: false },
            { key: 'reversal', label: 'Reverso de', pdf: false },
            { key: 'id', label: 'ID asiento', pdf: false },
          ],
          rows: entries.map((item) =>
            row({
              date: text(item.effective_date),
              unit: unitCode.get(text(item.unit_id)) ?? '',
              type: statementEntryLabel({
                entry_type: text(item.entry_type),
                receivable_item_id: (item.receivable_item_id as string | null) ?? null,
                debit: text(item.direction) === 'debit' ? item.amount : null,
              }),
              direction: text(item.direction) === 'debit' ? 'Débito' : 'Crédito',
              amount: amount(item.amount),
              currency: text(item.currency_code),
              description: text(item.description),
              item: text(item.receivable_item_id),
              payment: text(item.payment_id),
              application: text(item.credit_application_id),
              reversal: text(item.reversal_of_entry_id),
              id: text(item.id),
            }),
          ),
          emptyText: 'Sin asientos de cuentas por cobrar en el periodo.',
        },
        {
          kind: 'table',
          title: 'Bancos',
          columns: [
            { key: 'date', label: 'Fecha', kind: 'date' },
            { key: 'account', label: 'Cuenta' },
            { key: 'direction', label: 'Dirección' },
            { key: 'kind', label: 'Tipo' },
            { key: 'amount', label: 'Importe', kind: 'money', currencyKey: 'currency' },
            { key: 'currency', label: 'Moneda' },
            { key: 'description', label: 'Descripción', weight: 1.5 },
            { key: 'reference', label: 'Referencia' },
            { key: 'source', label: 'Origen', pdf: false },
            { key: 'sourceId', label: 'Documento origen', pdf: false },
            { key: 'reversal', label: 'Reverso de', pdf: false },
            { key: 'id', label: 'ID movimiento', pdf: false },
          ],
          rows: movements.map((item) =>
            row({
              date: text(item.occurred_on),
              account: accountName.get(text(item.account_id)) ?? '',
              direction: text(item.direction) === 'debit' ? 'Débito' : 'Crédito',
              kind: label(treasuryMovementKindLabels, item.movement_kind),
              amount: amount(item.amount),
              currency: text(item.currency_code),
              description: text(item.description),
              reference: text(item.reference),
              source: text(item.source_type),
              sourceId: text(item.source_id),
              reversal: text(item.reversal_of),
              id: text(item.id),
            }),
          ),
          emptyText: 'Sin movimientos bancarios en el periodo.',
        },
        {
          kind: 'table',
          title: 'Saldos a favor aplicados',
          sheet: 'Saldos aplicados',
          columns: [
            { key: 'date', label: 'Fecha', kind: 'date' },
            { key: 'unit', label: 'Unidad' },
            { key: 'status', label: 'Estado' },
            { key: 'credit', label: 'Saldo usado', kind: 'money', currencyKey: 'creditCurrency' },
            { key: 'creditCurrency', label: 'Moneda del saldo' },
            {
              key: 'applied',
              label: 'Importe aplicado',
              kind: 'money',
              currencyKey: 'receivableCurrency',
            },
            { key: 'receivableCurrency', label: 'Moneda del cargo' },
            { key: 'rate', label: 'Tasa', kind: 'number' },
            { key: 'item', label: 'Cargo', pdf: false },
            { key: 'proposal', label: 'Propuesta', pdf: false },
            { key: 'id', label: 'ID aplicación', pdf: false },
          ],
          rows: applications.map((item) =>
            row({
              date: text(item.decided_at).slice(0, 10),
              unit: unitCode.get(text(item.unit_id)) ?? '',
              status: text(item.status) === 'reversed' ? 'Reversada' : 'Aplicada',
              credit: amount(item.credit_amount),
              creditCurrency: text(item.credit_currency_code),
              applied: amount(item.receivable_amount),
              receivableCurrency: text(item.receivable_currency_code),
              rate: amount(item.receivable_per_credit_rate),
              item: text(item.receivable_item_id),
              proposal: text(item.proposal_id),
              id: text(item.id),
            }),
          ),
          emptyText: 'Sin saldos a favor aplicados en el periodo.',
        },
      ],
    };
    return await documentResponse(spec, format);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (message === 'Forbidden') return c.json({ error: 'forbidden' }, 403);
    if (message === 'Export too large')
      return c.json(
        { error: 'export_too_large', publicMessage: 'Reduce el período: supera 20.000 filas.' },
        413,
      );
    return c.json({ error: 'export_unavailable' }, 502);
  }
}

receivablesC2Routes.get('/:id/reports/accounting-export/export', async (c) => {
  const format = parseDocumentFormat(c.req.query('format'));
  if (!format) return c.json({ error: 'invalid_format' }, 400);
  return accountingDocument(c, format);
});
receivablesC2Routes.get('/:id/reports/accounting-export.xlsx', (c) =>
  accountingDocument(c, 'xlsx'),
);
