import { Hono } from 'hono';
import type { Context } from 'hono';
import { z } from 'zod';
import { uuidSchema } from '@habitta/validation';
import { decimalText, formatDateEs, formatDateTimeEs, sumDecimals } from './documents/decimal';
import {
  expenseStatusLabels,
  label,
  movementDirectionLabels,
  paymentStatusLabels,
  receivableStatusLabels,
  treasuryMovementKindLabels,
} from './documents/labels';
import { DOCUMENT_FORMATS, row, type DocumentFormat, type DocumentSpec } from './documents/model';
import {
  REPORT_PANELS,
  reportPanelSpec,
  type PanelData,
  type ReportMonths,
} from './documents/report-panels';
import { documentResponse, parseDocumentFormat } from './documents/render';
import type { NotificationBindings } from './notifications/types';

type Variables = { token: string; userId: string };
type Environment = { Bindings: NotificationBindings; Variables: Variables };
type AppContext = Context<Environment>;
type Row = Record<string, unknown>;

const PAGE_SIZE = 500;
const MAX_ROWS = 20_000;
const currency = z.string().regex(/^[A-Z]{3}$/);
const querySchema = z.object({
  months: z.coerce
    .number()
    .int()
    .refine((value) => [3, 6, 12].includes(value))
    .default(6),
});

const rest = (c: AppContext, path: string, init: RequestInit = {}) =>
  fetch(`${c.env.SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: c.env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${c.get('token')}`,
      ...(init.headers ?? {}),
    },
  });
const totalFrom = (response: Response) =>
  Number.parseInt(response.headers.get('content-range')?.match(/\/(\d+)$/)?.[1] ?? '', 10);
const dateBeforeMonths = (date: Date, months: number) => {
  const result = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - months + 1, 1));
  return result.toISOString().slice(0, 10);
};
const dateOnly = (value: unknown) =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : '';
const amount = (value: unknown) =>
  typeof value === 'string' || typeof value === 'number' ? value : null;
const text = (value: unknown) =>
  typeof value === 'string' ? value : value == null ? '' : String(value);
async function requireReportAccess(c: AppContext, condominiumId: string) {
  const capability = await Promise.all(
    ['can_read_receivables', 'can_read_expenses', 'can_read_treasury'].map((name) =>
      rest(c, `rpc/${name}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target: condominiumId }),
      }),
    ),
  );
  if (capability.some((response) => !response.ok)) return false;
  return (await Promise.all(capability.map((response) => response.json()))).every(
    (value) => value === true,
  );
}

async function readAll(c: AppContext, path: string, maxRows = MAX_ROWS) {
  const rows: Row[] = [];
  let expectedTotal: number | undefined;
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const response = await rest(c, `${path}&limit=${PAGE_SIZE}&offset=${offset}`, {
      headers: { Prefer: 'count=exact' },
    });
    if (!response.ok)
      throw new Error(
        response.status === 401 || response.status === 403 ? 'Forbidden' : 'Source unavailable',
      );
    const total = totalFrom(response);
    const page = await response.json();
    if (!Array.isArray(page) || !Number.isSafeInteger(total))
      throw new Error('Pagination metadata unavailable');
    expectedTotal ??= total;
    if (total !== expectedTotal) throw new Error('Financial data changed while preparing export');
    if (total > maxRows || rows.length + page.length > maxRows)
      throw new Error(`Export exceeds ${maxRows} rows per report source`);
    rows.push(...(page as Row[]));
    if (rows.length === total) return rows;
    if (!page.length) throw new Error('Financial history ended before exact count');
  }
}

export const financialExportRoutes = new Hono<Environment>();

async function financialDocument(c: AppContext, format: DocumentFormat) {
  const condominiumId = uuidSchema.parse(c.req.param('id'));
  const parsed = querySchema.safeParse({ months: c.req.query('months') ?? undefined });
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);
  if (!(await requireReportAccess(c, condominiumId))) return c.json({ error: 'Forbidden' }, 403);

  // This timestamp is also passed to each source query, preventing records created after the
  // report began from appearing in a later page. The workbook records it as its filter snapshot.
  const generatedAt = new Date();
  const createdBefore = generatedAt.toISOString();
  const from = dateBeforeMonths(generatedAt, parsed.data.months);
  const [condominiums, units, receivables, payments, expenses, movements] = await Promise.all([
    readAll(c, `condominiums?id=eq.${condominiumId}&select=name`),
    readAll(c, `units?condominium_id=eq.${condominiumId}&select=id,code&order=code.asc,id.asc`),
    readAll(
      c,
      `receivable_balances?condominium_id=eq.${condominiumId}&issue_date=gte.${from}&created_at=lte.${createdBefore}&select=id,unit_id,description,issue_date,due_date,original_amount,outstanding_amount,currency_code,status&order=issue_date.asc,id.asc`,
    ),
    readAll(
      c,
      `payments?condominium_id=eq.${condominiumId}&payment_date=gte.${from}&created_at=lte.${createdBefore}&select=id,unit_id,payment_date,original_amount,original_currency_code,status&order=payment_date.asc,id.asc`,
    ),
    readAll(
      c,
      `expenses?condominium_id=eq.${condominiumId}&expense_date=gte.${from}&created_at=lte.${createdBefore}&select=id,expense_date,due_date,amount,currency_code,status,description&order=expense_date.asc,id.asc`,
    ),
    readAll(
      c,
      `treasury_movements?condominium_id=eq.${condominiumId}&occurred_on=gte.${from}&created_at=lte.${createdBefore}&select=id,occurred_on,direction,movement_kind,amount,currency_code,description,source_type&order=occurred_on.asc,id.asc`,
    ),
  ]);
  const condominiumName = text(condominiums[0]?.name) || 'Condominio';
  const unitCodes = new Map(units.map((unit) => [text(unit.id), text(unit.code)]));
  const to = generatedAt.toISOString().slice(0, 10);
  const currencyOf = (row: Row, key: string) => {
    const code = currency.safeParse(row[key]);
    return code.success ? code.data : null;
  };
  const currencies = new Set<string>();
  for (const [rows, key] of [
    [receivables, 'currency_code'],
    [payments, 'original_currency_code'],
    [expenses, 'currency_code'],
    [movements, 'currency_code'],
  ] as const)
    for (const item of rows) {
      const code = currencyOf(item, key);
      if (code) currencies.add(code);
    }
  const sumWhere = (
    rows: Row[],
    key: string,
    amountKey: string,
    code: string,
    keep: (row: Row) => boolean = () => true,
  ) =>
    decimalText(
      sumDecimals(
        rows
          .filter((item) => currencyOf(item, key) === code && keep(item))
          .map((item) => item[amountKey]),
      ),
    );
  const withCurrency = (rows: Row[], key: string) =>
    rows.filter((item) => currencyOf(item, key) !== null);

  const spec: DocumentSpec = {
    title: 'Reporte financiero',
    issuer: condominiumName,
    subtitle: `Del ${formatDateEs(from)} al ${formatDateEs(to)} · últimos ${parsed.data.months} meses`,
    generatedAt,
    orientation: 'landscape',
    fileBase: `${condominiumName}-reporte-financiero-${from}`,
    footerNote: `Registros creados hasta ${formatDateTimeEs(createdBefore)}. Las sumas se mantienen separadas por moneda. No incluye referencias bancarias, pagador, proveedor, facturas, notas ni soportes.`,
    sections: [
      {
        kind: 'table',
        title: 'Resumen por moneda',
        sheet: 'Resumen',
        columns: [
          { key: 'currency', label: 'Moneda' },
          {
            key: 'receivables',
            label: 'Cuentas por cobrar (saldo)',
            kind: 'money',
            currencyKey: 'currency',
          },
          { key: 'payments', label: 'Pagos', kind: 'money', currencyKey: 'currency' },
          { key: 'expenses', label: 'Gastos', kind: 'money', currencyKey: 'currency' },
          { key: 'debits', label: 'Movimientos débito', kind: 'money', currencyKey: 'currency' },
          { key: 'credits', label: 'Movimientos crédito', kind: 'money', currencyKey: 'currency' },
        ],
        rows: [...currencies].sort().map((code) =>
          row({
            currency: code,
            receivables: sumWhere(receivables, 'currency_code', 'outstanding_amount', code),
            payments: sumWhere(payments, 'original_currency_code', 'original_amount', code),
            expenses: sumWhere(expenses, 'currency_code', 'amount', code),
            debits: sumWhere(
              movements,
              'currency_code',
              'amount',
              code,
              (item) => item.direction === 'debit',
            ),
            credits: sumWhere(
              movements,
              'currency_code',
              'amount',
              code,
              (item) => item.direction === 'credit',
            ),
          }),
        ),
        emptyText: 'No hay movimientos financieros para los filtros seleccionados.',
        csv: false,
      },
      {
        kind: 'table',
        title: 'Cuentas por cobrar',
        sheet: 'Cobrar',
        columns: [
          { key: 'id', label: 'ID', pdf: false },
          { key: 'unit', label: 'Unidad' },
          { key: 'description', label: 'Descripción', weight: 1.5 },
          { key: 'issue', label: 'Emisión', kind: 'date' },
          { key: 'due', label: 'Vencimiento', kind: 'date' },
          { key: 'currency', label: 'Moneda', pdf: false },
          { key: 'original', label: 'Importe', kind: 'money', currencyKey: 'currency' },
          { key: 'outstanding', label: 'Saldo', kind: 'money', currencyKey: 'currency' },
          { key: 'status', label: 'Estado' },
        ],
        rows: withCurrency(receivables, 'currency_code').map((item) =>
          row({
            id: text(item.id),
            unit: unitCodes.get(text(item.unit_id)) ?? '',
            description: text(item.description),
            issue: dateOnly(item.issue_date),
            due: dateOnly(item.due_date),
            currency: text(item.currency_code),
            original: amount(item.original_amount),
            outstanding: amount(item.outstanding_amount),
            status: label(receivableStatusLabels, item.status),
          }),
        ),
        totals: {
          labelKey: 'description',
          sumKeys: ['original', 'outstanding'],
          currencyKey: 'currency',
        },
      },
      {
        kind: 'table',
        title: 'Pagos',
        columns: [
          { key: 'id', label: 'ID', pdf: false },
          { key: 'unit', label: 'Unidad' },
          { key: 'date', label: 'Fecha de pago', kind: 'date' },
          { key: 'currency', label: 'Moneda', pdf: false },
          { key: 'amount', label: 'Importe', kind: 'money', currencyKey: 'currency' },
          { key: 'status', label: 'Estado' },
        ],
        rows: withCurrency(payments, 'original_currency_code').map((item) =>
          row({
            id: text(item.id),
            unit: unitCodes.get(text(item.unit_id)) ?? '',
            date: dateOnly(item.payment_date),
            currency: text(item.original_currency_code),
            amount: amount(item.original_amount),
            status: label(paymentStatusLabels, item.status),
          }),
        ),
        totals: { labelKey: 'unit', sumKeys: ['amount'], currencyKey: 'currency' },
      },
      {
        kind: 'table',
        title: 'Gastos',
        columns: [
          { key: 'id', label: 'ID', pdf: false },
          { key: 'date', label: 'Fecha del gasto', kind: 'date' },
          { key: 'due', label: 'Vencimiento', kind: 'date' },
          { key: 'description', label: 'Descripción', weight: 1.5 },
          { key: 'currency', label: 'Moneda', pdf: false },
          { key: 'amount', label: 'Importe', kind: 'money', currencyKey: 'currency' },
          { key: 'status', label: 'Estado' },
        ],
        rows: withCurrency(expenses, 'currency_code').map((item) =>
          row({
            id: text(item.id),
            date: dateOnly(item.expense_date),
            due: dateOnly(item.due_date),
            description: text(item.description),
            currency: text(item.currency_code),
            amount: amount(item.amount),
            status: label(expenseStatusLabels, item.status),
          }),
        ),
        totals: { labelKey: 'description', sumKeys: ['amount'], currencyKey: 'currency' },
      },
      {
        kind: 'table',
        title: 'Movimientos de tesorería',
        sheet: 'Movimientos',
        columns: [
          { key: 'id', label: 'ID', pdf: false },
          { key: 'date', label: 'Fecha', kind: 'date' },
          { key: 'direction', label: 'Dirección' },
          { key: 'kind', label: 'Tipo' },
          { key: 'currency', label: 'Moneda', pdf: false },
          { key: 'amount', label: 'Importe', kind: 'money', currencyKey: 'currency' },
          { key: 'description', label: 'Descripción', weight: 1.5 },
          { key: 'source', label: 'Origen', pdf: false },
        ],
        rows: withCurrency(movements, 'currency_code').map((item) =>
          row({
            id: text(item.id),
            date: dateOnly(item.occurred_on),
            direction: label(movementDirectionLabels, item.direction),
            kind: label(treasuryMovementKindLabels, item.movement_kind),
            currency: text(item.currency_code),
            amount: amount(item.amount),
            description: text(item.description),
            source: text(item.source_type),
          }),
        ),
      },
    ],
  };
  return documentResponse(spec, format);
}

financialExportRoutes.get('/:id/reports/financial/export', async (c) => {
  const format = parseDocumentFormat(c.req.query('format'));
  if (!format) return c.json({ error: 'invalid_format' }, 400);
  return financialDocument(c, format);
});
financialExportRoutes.get('/:id/reports/financial.xlsx', (c) => financialDocument(c, 'xlsx'));

// The Reports page panels (by unit, monthly, aging, payment statuses) for the currency and period
// on screen. Same sources as the page -- units, receivable balances, every payment and the aging
// RPC, read with the caller's token so RLS decides what comes back -- and the same 50,000-row
// ceiling as its complete reads.
const SCREEN_MAX_ROWS = 50_000;
const panelQuerySchema = z.object({
  panel: z.enum(REPORT_PANELS),
  format: z.enum(DOCUMENT_FORMATS),
  currency,
  months: z.coerce
    .number()
    .int()
    .refine((value): value is ReportMonths => [3, 6, 12].includes(value)),
});

financialExportRoutes.get('/:id/reports/panels/export', async (c) => {
  const condominiumId = uuidSchema.parse(c.req.param('id'));
  const parsed = panelQuerySchema.safeParse(c.req.query());
  if (!parsed.success) return c.json({ error: 'invalid_report_filters' }, 400);
  const { panel, format, months } = parsed.data;
  try {
    const [condominiums, units, receivables, payments, aging] = await Promise.all([
      readAll(c, `condominiums?id=eq.${condominiumId}&select=name`),
      readAll(
        c,
        `units?condominium_id=eq.${condominiumId}&select=id,code&order=code.asc,id.asc`,
        SCREEN_MAX_ROWS,
      ),
      readAll(
        c,
        `receivable_balances?condominium_id=eq.${condominiumId}&select=unit_id,currency_code,status,outstanding_amount,original_amount,issue_date,due_date,created_at&order=issue_date.desc,id.desc`,
        SCREEN_MAX_ROWS,
      ),
      readAll(
        c,
        `payments?condominium_id=eq.${condominiumId}&select=unit_id,status,original_amount,original_currency_code,payment_date,created_at&order=created_at.desc,id.desc`,
        SCREEN_MAX_ROWS,
      ),
      rest(c, 'rpc/get_receivables_aging', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target: condominiumId }),
      }),
    ]);
    if (!aging.ok) return c.json({ error: 'Forbidden' }, aging.status === 403 ? 403 : 502);
    const spec = reportPanelSpec(
      panel,
      {
        units: units as PanelData['units'],
        receivables: receivables as PanelData['receivables'],
        payments: payments as PanelData['payments'],
        aging: (await aging.json()) as PanelData['aging'],
      },
      {
        condominiumName: text(condominiums[0]?.name) || 'Condominio',
        currency: parsed.data.currency,
        months: months as ReportMonths,
      },
      new Date(),
    );
    return await documentResponse(spec, format);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    if (message.startsWith('Export exceeds'))
      return c.json(
        { error: 'export_too_large', publicMessage: 'Hay demasiados registros para este reporte.' },
        413,
      );
    return c.json({ error: 'report_unavailable' }, 502);
  }
});
