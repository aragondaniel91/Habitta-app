import { Hono } from 'hono';
import type { Context } from 'hono';
import { z } from 'zod';
import { uuidSchema } from '@habitta/validation';
import { buildXlsx, type XlsxSheet } from './financial-xlsx';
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
type LedgerRow = {
  occurred_on: string;
  description: string;
  reference: string | null;
  movement_kind: string;
  source_type: string;
  debit: string | null;
  credit: string | null;
  running_balance: string;
  reconciliation_status: string | null;
  late_entry: boolean;
};
type Ledger = {
  account: { name: string; currency_code: string };
  opening_balance: string;
  closing_balance: string;
  rows: LedgerRow[];
};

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
  return { ledger: (await response.json()) as Ledger, period: period.data };
}

const movementKindLabels: Record<string, string> = {
  opening_balance: 'Saldo inicial',
  deposit: 'Depósito',
  withdrawal: 'Retiro',
  fee: 'Comisión',
  adjustment: 'Ajuste',
  transfer_in: 'Transferencia recibida',
  transfer_out: 'Transferencia enviada',
  reversal: 'Reverso',
};

const ledgerHeaders = [
  'Fecha',
  'Descripción',
  'Referencia',
  'Tipo',
  'Origen',
  'Débito',
  'Crédito',
  'Saldo',
  'Conciliación',
  'Registrado tras el cierre',
];

const ledgerRecord = (row: LedgerRow) => [
  row.occurred_on,
  row.description,
  row.reference ?? '',
  movementKindLabels[row.movement_kind] ?? row.movement_kind,
  row.source_type,
  row.debit ?? '',
  row.credit ?? '',
  row.running_balance,
  row.reconciliation_status === 'closed'
    ? 'Conciliado (cerrado)'
    : row.reconciliation_status === 'draft'
      ? 'En conciliación'
      : 'Pendiente',
  row.late_entry ? 'Sí' : '',
];

/** Lets spreadsheet tools detect UTF-8 (accents in descriptions). */
const UTF8_BOM = '\uFEFF';

/** CSV cell, protected against spreadsheet formula injection. */
export function csvCell(value: string) {
  const guarded =
    /^[=+\-@\t\r]/.test(value) && !/^-?\d+(\.\d+)?$/.test(value) ? `'${value}` : value;
  return /[",\n\r;]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
}

const fileName = (value: string) =>
  value
    .normalize('NFKD')
    .replace(/[^\w.-]+/g, '_')
    .replace(/^[_.]+|[_.]+$/g, '')
    .slice(0, 70) || 'libro-auxiliar';

receivablesC2Routes.get('/:id/treasury/accounts/:accountId/ledger', async (c) => {
  const loaded = await loadLedger(c);
  return loaded.response ?? c.json(loaded.ledger);
});

receivablesC2Routes.get('/:id/treasury/accounts/:accountId/ledger.csv', async (c) => {
  const loaded = await loadLedger(c);
  if (loaded.response) return loaded.response;
  const { ledger, period } = loaded;
  const lines = [
    ledgerHeaders,
    ['', 'Saldo inicial', '', '', '', '', '', ledger.opening_balance, '', ''],
    ...ledger.rows.map(ledgerRecord),
    ['', 'Saldo final', '', '', '', '', '', ledger.closing_balance, '', ''],
  ].map((record) => record.map((cell) => csvCell(String(cell))).join(','));
  return new Response(`${UTF8_BOM}${lines.join('\r\n')}\r\n`, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${fileName(`${ledger.account.name}-${period.from}-${period.to}`)}.csv"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
});

const cells = (record: Array<string | number>, headers: string[]) =>
  record.map((value, index) => {
    const header = headers[index] ?? '';
    if (header === 'Fecha' && /^\d{4}-\d{2}-\d{2}$/.test(String(value)))
      return { type: 'date' as const, value: String(value) };
    if (
      ['Débito', 'Crédito', 'Saldo', 'Importe', 'Importe aplicado', 'Saldo usado'].includes(
        header,
      ) &&
      value !== ''
    )
      return { type: 'number' as const, value: Number(value) };
    return { type: 'text' as const, value: String(value) };
  });

const sheet = (
  name: string,
  headers: string[],
  records: Array<Array<string | number>>,
  table: string,
): XlsxSheet => ({
  name: name.slice(0, 31),
  rows: [
    headers.map((value) => ({ type: 'text' as const, value })),
    ...records.map((record) => cells(record, headers)),
  ],
  tableName: table,
});

const xlsxResponse = (workbook: ReturnType<typeof buildXlsx>, name: string) =>
  new Response(workbook, {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${fileName(name)}.xlsx"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });

receivablesC2Routes.get('/:id/treasury/accounts/:accountId/ledger.xlsx', async (c) => {
  const loaded = await loadLedger(c);
  if (loaded.response) return loaded.response;
  const { ledger, period } = loaded;
  const workbook = buildXlsx([
    sheet(
      `Libro ${ledger.account.currency_code}`,
      ledgerHeaders,
      [
        ['', 'Saldo inicial', '', '', '', '', '', ledger.opening_balance, '', ''],
        ...ledger.rows.map(ledgerRecord),
        ['', 'Saldo final', '', '', '', '', '', ledger.closing_balance, '', ''],
      ],
      'LibroAuxiliar',
    ),
  ]);
  return xlsxResponse(workbook, `${ledger.account.name}-${period.from}-${period.to}`);
});

/*
 * T3: accounting export. Three separate sources -- receivables subledger, bank books and credit
 * applications -- each with the id of the document that originated it, so an accountant (or a
 * future journal) can post them without re-deriving anything. No balances are mixed across
 * currencies and nothing here is a general ledger.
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

receivablesC2Routes.get('/:id/reports/accounting-export.xlsx', async (c) => {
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
    const [units, entries, movements, accounts, applications] = await Promise.all([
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
    ]);
    const unitCode = new Map(units.map((row) => [text(row.id), text(row.code)]));
    const accountName = new Map(accounts.map((row) => [text(row.id), text(row.name)]));
    const subledgerHeaders = [
      'Fecha',
      'Unidad',
      'Tipo',
      'Dirección',
      'Importe',
      'Moneda',
      'Descripción',
      'Cargo',
      'Pago',
      'Aplicación de saldo',
      'Reverso de',
      'ID asiento',
    ];
    const bankHeaders = [
      'Fecha',
      'Cuenta',
      'Dirección',
      'Tipo',
      'Importe',
      'Moneda',
      'Descripción',
      'Referencia',
      'Origen',
      'Documento origen',
      'Reverso de',
      'ID movimiento',
    ];
    const applicationHeaders = [
      'Fecha',
      'Unidad',
      'Estado',
      'Saldo usado',
      'Moneda del saldo',
      'Importe aplicado',
      'Moneda del cargo',
      'Tasa',
      'Cargo',
      'Propuesta',
      'ID aplicación',
    ];
    const workbook = buildXlsx([
      sheet(
        'CxC auxiliar',
        subledgerHeaders,
        entries.map((row) => [
          text(row.effective_date),
          unitCode.get(text(row.unit_id)) ?? '',
          text(row.entry_type),
          text(row.direction) === 'debit' ? 'Débito' : 'Crédito',
          Number(row.amount),
          text(row.currency_code),
          text(row.description),
          text(row.receivable_item_id),
          text(row.payment_id),
          text(row.credit_application_id),
          text(row.reversal_of_entry_id),
          text(row.id),
        ]),
        'CxCAuxiliar',
      ),
      sheet(
        'Bancos',
        bankHeaders,
        movements.map((row) => [
          text(row.occurred_on),
          accountName.get(text(row.account_id)) ?? '',
          text(row.direction) === 'debit' ? 'Débito' : 'Crédito',
          movementKindLabels[text(row.movement_kind)] ?? text(row.movement_kind),
          Number(row.amount),
          text(row.currency_code),
          text(row.description),
          text(row.reference),
          text(row.source_type),
          text(row.source_id),
          text(row.reversal_of),
          text(row.id),
        ]),
        'Bancos',
      ),
      sheet(
        'Saldos aplicados',
        applicationHeaders,
        applications.map((row) => [
          text(row.decided_at).slice(0, 10),
          unitCode.get(text(row.unit_id)) ?? '',
          text(row.status) === 'reversed' ? 'Reversada' : 'Aplicada',
          Number(row.credit_amount),
          text(row.credit_currency_code),
          Number(row.receivable_amount),
          text(row.receivable_currency_code),
          text(row.receivable_per_credit_rate),
          text(row.receivable_item_id),
          text(row.proposal_id),
          text(row.id),
        ]),
        'SaldosAplicados',
      ),
    ]);
    return xlsxResponse(workbook, `exportacion-contable-${from}-${to}`);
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
});
