// The four panels of the web app's Reports page (collection by unit, monthly charges vs
// collections, aging and payment statuses) as documents. Same sources and the same rules as the
// screen (apps/web/src/lib/reports.ts and lib/dashboard.ts), computed with exact decimals for one
// currency and period, so the download shows what the administrator is looking at.
import { addDecimal, decimalText, formatDateEs, parseDecimal, ZERO, type Decimal } from './decimal';
import { label, paymentStatusLabels } from './labels';
import { row, type DocumentSpec, type TableSection } from './model';

export const REPORT_PANELS = ['units', 'monthly', 'aging', 'statuses'] as const;
export type ReportPanel = (typeof REPORT_PANELS)[number];
export type ReportMonths = 3 | 6 | 12;

export type PanelReceivable = {
  unit_id: string;
  currency_code: string;
  status: string;
  outstanding_amount?: string | number | null;
  original_amount?: string | number | null;
  amount?: string | number | null;
  issue_date?: string | null;
  due_date?: string | null;
  created_at?: string | null;
};
export type PanelPayment = {
  unit_id: string;
  status: string;
  original_amount: string | number;
  original_currency_code: string;
  payment_date?: string | null;
  created_at?: string | null;
};
export type PanelAging = {
  currency_code: string;
  current_amount: string;
  days_1_30: string;
  days_31_60: string;
  days_61_90: string;
  over_90: string;
};
export type PanelData = {
  units: Array<{ id: string; code: string }>;
  receivables: PanelReceivable[];
  payments: PanelPayment[];
  aging: PanelAging[];
};

const dec = (value: unknown) => parseDecimal(value) ?? ZERO;
const positive = (value: Decimal) => value.units > 0n;
const compare = (a: Decimal, b: Decimal) => {
  const scale = Math.max(a.scale, b.scale);
  const left = a.units * 10n ** BigInt(scale - a.scale);
  const right = b.units * 10n ** BigInt(scale - b.scale);
  return left === right ? 0 : left > right ? 1 : -1;
};

/** First day of the period (UTC) and the reference day, as the screen computes them. */
export function periodRange(months: ReportMonths, reference: Date) {
  const start = new Date(
    Date.UTC(reference.getUTCFullYear(), reference.getUTCMonth() - Math.max(0, months - 1), 1),
  );
  return { from: start.toISOString().slice(0, 10), to: reference.toISOString().slice(0, 10) };
}

const inside = (value: string | null | undefined, months: ReportMonths, reference: Date) => {
  if (!value) return false;
  const date = new Date(`${value.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return false;
  const { from } = periodRange(months, reference);
  return date >= new Date(`${from}T00:00:00Z`) && date <= reference;
};
const receivableDate = (item: PanelReceivable) =>
  item.issue_date ?? item.created_at ?? item.due_date;
const receivableAmount = (item: PanelReceivable) =>
  dec(item.original_amount ?? item.amount ?? item.outstanding_amount);
const paymentDate = (item: PanelPayment) => item.payment_date ?? item.created_at;

export function unitRows(data: PanelData, currency: string, months: ReportMonths, reference: Date) {
  const rows = new Map(
    data.units.map((unit) => [
      unit.id,
      {
        code: unit.code,
        charges: ZERO,
        collections: ZERO,
        outstanding: ZERO,
        overdue: ZERO,
        payments: 0,
        openItems: 0,
      },
    ]),
  );
  const today = reference.toISOString().slice(0, 10);
  for (const item of data.receivables) {
    if (item.currency_code !== currency || item.status === 'reversed') continue;
    const current = rows.get(item.unit_id);
    if (!current) continue;
    if (inside(receivableDate(item), months, reference))
      current.charges = addDecimal(current.charges, receivableAmount(item));
    const outstanding = dec(item.outstanding_amount);
    current.outstanding = addDecimal(current.outstanding, outstanding);
    if (positive(outstanding)) current.openItems += 1;
    if (positive(outstanding) && item.due_date && item.due_date < today)
      current.overdue = addDecimal(current.overdue, outstanding);
  }
  for (const payment of data.payments) {
    if (
      payment.status !== 'approved' ||
      payment.original_currency_code !== currency ||
      !inside(paymentDate(payment), months, reference)
    )
      continue;
    const current = rows.get(payment.unit_id);
    if (!current) continue;
    current.collections = addDecimal(current.collections, dec(payment.original_amount));
    current.payments += 1;
  }
  return [...rows.values()].sort(
    (a, b) =>
      compare(b.outstanding, a.outstanding) ||
      compare(b.overdue, a.overdue) ||
      a.code.localeCompare(b.code),
  );
}

const MONTHS = [
  'ene',
  'feb',
  'mar',
  'abr',
  'may',
  'jun',
  'jul',
  'ago',
  'sept',
  'oct',
  'nov',
  'dic',
];

export function monthlyRows(
  data: PanelData,
  currency: string,
  months: ReportMonths,
  reference: Date,
) {
  const keys = Array.from({ length: months }, (_, index) => {
    const date = new Date(
      Date.UTC(reference.getUTCFullYear(), reference.getUTCMonth() - (months - index - 1), 1),
    );
    return date.toISOString().slice(0, 7);
  });
  const points = new Map(keys.map((key) => [key, { charges: ZERO, collections: ZERO }]));
  for (const payment of data.payments) {
    if (payment.status !== 'approved' || payment.original_currency_code !== currency) continue;
    const point = points.get((paymentDate(payment) ?? '').slice(0, 7));
    if (point) point.collections = addDecimal(point.collections, dec(payment.original_amount));
  }
  for (const item of data.receivables) {
    if (item.status === 'reversed' || item.currency_code !== currency) continue;
    const point = points.get((receivableDate(item) ?? '').slice(0, 7));
    if (point) point.charges = addDecimal(point.charges, receivableAmount(item));
  }
  return keys.map((key) => ({
    key,
    label: `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`,
    ...points.get(key)!,
  }));
}

const AGING_BUCKETS = [
  ['current_amount', 'Al día'],
  ['days_1_30', '1–30 días'],
  ['days_31_60', '31–60 días'],
  ['days_61_90', '61–90 días'],
  ['over_90', 'Más de 90 días'],
] as const;

export function agingRows(data: PanelData, currency: string) {
  const aging = data.aging.find((item) => item.currency_code === currency);
  return aging ? AGING_BUCKETS.map(([key, name]) => ({ key, name, amount: dec(aging[key]) })) : [];
}

export function statusRows(
  data: PanelData,
  currency: string,
  months: ReportMonths,
  reference: Date,
) {
  const rows = new Map<string, { status: string; count: number; amount: Decimal }>();
  for (const payment of data.payments) {
    if (
      payment.original_currency_code !== currency ||
      !inside(paymentDate(payment), months, reference)
    )
      continue;
    const current = rows.get(payment.status) ?? { status: payment.status, count: 0, amount: ZERO };
    current.count += 1;
    current.amount = addDecimal(current.amount, dec(payment.original_amount));
    rows.set(payment.status, current);
  }
  return [...rows.values()].sort((a, b) => b.count - a.count || compare(b.amount, a.amount));
}

const TITLES: Record<ReportPanel, string> = {
  units: 'Desempeño de cobranza por unidad',
  monthly: 'Cargos y cobros por mes',
  aging: 'Antigüedad de saldos',
  statuses: 'Estados de pago del período',
};

export function reportPanelSpec(
  panel: ReportPanel,
  data: PanelData,
  input: { condominiumName: string; currency: string; months: ReportMonths },
  generatedAt: Date,
): DocumentSpec {
  const { currency, months } = input;
  const { from, to } = periodRange(months, generatedAt);
  const period = `Del ${formatDateEs(from)} al ${formatDateEs(to)} · últimos ${months} meses`;
  const money = (key: string, title: string) => ({
    key,
    label: title,
    kind: 'money' as const,
    currency,
  });
  let table: TableSection;
  if (panel === 'units') {
    table = {
      kind: 'table',
      title: TITLES.units,
      sheet: 'Unidades',
      columns: [
        { key: 'unit', label: 'Unidad' },
        money('charges', 'Cargos del período'),
        money('collections', 'Cobros aprobados'),
        money('outstanding', 'Saldo pendiente'),
        money('overdue', 'Saldo vencido'),
        { key: 'payments', label: 'Pagos', kind: 'integer' },
        { key: 'open', label: 'Cuotas abiertas', kind: 'integer' },
      ],
      rows: unitRows(data, currency, months, generatedAt).map((item) =>
        row({
          unit: item.code,
          charges: decimalText(item.charges),
          collections: decimalText(item.collections),
          outstanding: decimalText(item.outstanding),
          overdue: decimalText(item.overdue),
          payments: item.payments,
          open: item.openItems,
        }),
      ),
      totals: {
        labelKey: 'unit',
        sumKeys: ['charges', 'collections', 'outstanding', 'overdue', 'payments', 'open'],
      },
      emptyText: 'No hay unidades registradas.',
    };
  } else if (panel === 'monthly') {
    table = {
      kind: 'table',
      title: TITLES.monthly,
      sheet: 'Mensual',
      columns: [
        { key: 'month', label: 'Mes' },
        { key: 'key', label: 'Período (AAAA-MM)', pdf: false },
        money('charges', 'Cargos'),
        money('collections', 'Cobros aprobados'),
      ],
      rows: monthlyRows(data, currency, months, generatedAt).map((item) =>
        row({
          month: item.label,
          key: item.key,
          charges: decimalText(item.charges),
          collections: decimalText(item.collections),
        }),
      ),
      totals: { labelKey: 'month', sumKeys: ['charges', 'collections'] },
    };
  } else if (panel === 'aging') {
    table = {
      kind: 'table',
      title: TITLES.aging,
      sheet: 'Antigüedad',
      columns: [
        { key: 'bucket', label: 'Tramo' },
        { key: 'key', label: 'Código', pdf: false },
        money('amount', 'Saldo'),
      ],
      rows: agingRows(data, currency).map((item) =>
        row({ bucket: item.name, key: item.key, amount: decimalText(item.amount) }),
      ),
      totals: { labelKey: 'bucket', sumKeys: ['amount'] },
      emptyText: 'No hay saldos por cobrar en esta moneda.',
    };
  } else {
    table = {
      kind: 'table',
      title: TITLES.statuses,
      sheet: 'Estados',
      columns: [
        { key: 'status', label: 'Estado' },
        { key: 'code', label: 'Código', pdf: false },
        { key: 'count', label: 'Pagos', kind: 'integer' },
        money('amount', 'Importe'),
      ],
      rows: statusRows(data, currency, months, generatedAt).map((item) =>
        row({
          status: label(paymentStatusLabels, item.status),
          code: item.status,
          count: item.count,
          amount: decimalText(item.amount),
        }),
      ),
      totals: { labelKey: 'status', sumKeys: ['count', 'amount'] },
      emptyText: 'No hay pagos en este período.',
    };
  }
  return {
    title: TITLES[panel],
    issuer: input.condominiumName,
    subtitle: `${period} · Moneda ${currency}`,
    generatedAt,
    ...(panel === 'units' ? { orientation: 'landscape' as const } : {}),
    fileBase: `${input.condominiumName}-${TITLES[panel]}-${currency}-${months}m`,
    sections: [
      {
        kind: 'fields',
        items: [
          { label: 'Período', value: period },
          { label: 'Moneda', value: currency },
          { label: 'Fuente', value: 'Reportes y análisis de Habitta' },
        ],
      },
      table,
      {
        kind: 'note',
        text: `Importes en ${currency}, sin conversión ni mezcla con otras monedas. Los cobros cuentan solo pagos aprobados; los cargos excluyen cuotas reversadas.`,
      },
    ],
    footerNote: `${TITLES[panel]} · ${input.condominiumName} · ${currency} · ${period}.`,
  };
}
