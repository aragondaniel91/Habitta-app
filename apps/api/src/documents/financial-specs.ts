// DocumentSpecs for the financial documents people download one at a time: the unit account
// statement, the simple receivables statement, the payment receipt and the treasury auxiliary book.
// Each builder only reshapes what the authorizing RPC or table already returned.
import {
  addDecimal,
  formatDateEs,
  formatMoneyEs,
  parseDecimal,
  decimalText,
  ZERO,
  type Decimal,
} from './decimal';
import { label, statementEntryLabel, treasuryMovementKindLabels } from './labels';
import { row, type DocColumn, type DocumentSpec, type DocSection } from './model';

type Amount = string | number | null | undefined;
type Balance = { currency_code: string; amount: Amount };

const periodText = (from: string | null | undefined, to: string | null | undefined) =>
  from
    ? `Del ${formatDateEs(from)} al ${formatDateEs(to ?? '')}`
    : `Desde el inicio hasta el ${formatDateEs(to ?? '')}`;

const CURRENCY_NOTE =
  'Cada moneda se muestra por separado y en su moneda original: Habitta no convierte ni suma importes de monedas distintas.';

// ---- unit account statement (get_unit_account_statement) ---------------------------------------
export type AccountStatementData = {
  account: {
    condominium_id?: string;
    condominium_name: string;
    unit_id?: string;
    unit_code: string;
  };
  period: { from: string | null; to: string };
  owners: Array<{ name: string; ownership_percentage?: Amount }>;
  opening_balances: Balance[];
  movements: Array<{
    effective_date: string;
    description: string;
    entry_type: string;
    debit: Amount;
    credit: Amount;
    running_balance: Amount;
    currency_code: string;
    receivable_item_id?: string | null;
  }>;
  closing_balances: Balance[];
};

const movementColumns: DocColumn[] = [
  { key: 'unit', label: 'Unidad', pdf: false },
  { key: 'date', label: 'Fecha', kind: 'date' },
  { key: 'description', label: 'Descripción', weight: 1.5 },
  { key: 'type', label: 'Tipo' },
  { key: 'currency', label: 'Moneda', pdf: false },
  { key: 'debit', label: 'Débito', kind: 'money', currencyKey: 'currency' },
  { key: 'credit', label: 'Crédito', kind: 'money', currencyKey: 'currency' },
  { key: 'balance', label: 'Saldo', kind: 'money', currencyKey: 'currency' },
];

export function accountStatementSpec(
  data: AccountStatementData,
  generatedAt: Date,
  unitLabel?: string,
): DocumentSpec {
  const unit = unitLabel || data.account.unit_code;
  const period = periodText(data.period.from, data.period.to);
  const currencies = new Set<string>([
    ...data.opening_balances.map((item) => item.currency_code),
    ...data.closing_balances.map((item) => item.currency_code),
    ...data.movements.map((item) => item.currency_code),
  ]);
  const activity = new Map<string, { debit: Decimal; credit: Decimal }>();
  for (const movement of data.movements) {
    const current = activity.get(movement.currency_code) ?? { debit: ZERO, credit: ZERO };
    activity.set(movement.currency_code, {
      debit: addDecimal(current.debit, parseDecimal(movement.debit) ?? ZERO),
      credit: addDecimal(current.credit, parseDecimal(movement.credit) ?? ZERO),
    });
  }
  const balanceOf = (balances: Balance[], currency: string) =>
    balances.find((item) => item.currency_code === currency)?.amount ?? '0';
  const owners = data.owners.length
    ? data.owners
        .map((owner) => {
          const share = parseDecimal(owner.ownership_percentage);
          return share ? `${owner.name} (${decimalText(share, 0)} %)` : owner.name;
        })
        .join(', ')
    : 'Sin propietario registrado en el periodo';
  const sections: DocSection[] = [
    {
      kind: 'fields',
      items: [
        { label: 'Unidad', value: unit },
        { label: 'Periodo', value: period },
        { label: 'Propietarios', value: owners },
      ],
    },
    {
      kind: 'table',
      title: 'Resumen por moneda',
      sheet: 'Resumen por moneda',
      columns: [
        { key: 'currency', label: 'Moneda' },
        { key: 'opening', label: 'Saldo inicial', kind: 'money', currencyKey: 'currency' },
        { key: 'debit', label: 'Débitos del periodo', kind: 'money', currencyKey: 'currency' },
        { key: 'credit', label: 'Créditos del periodo', kind: 'money', currencyKey: 'currency' },
        { key: 'closing', label: 'Saldo final', kind: 'money', currencyKey: 'currency' },
      ],
      rows: [...currencies].sort().map((currency) =>
        row({
          currency,
          opening: balanceOf(data.opening_balances, currency),
          debit: decimalText(activity.get(currency)?.debit ?? ZERO),
          credit: decimalText(activity.get(currency)?.credit ?? ZERO),
          closing: balanceOf(data.closing_balances, currency),
        }),
      ),
      emptyText: 'La unidad no tiene saldos en este periodo.',
      csv: false,
    },
    {
      kind: 'table',
      title: 'Movimientos',
      columns: movementColumns,
      rows: data.movements.map((movement) =>
        row({
          unit,
          date: movement.effective_date,
          description: movement.description,
          type: statementEntryLabel(movement),
          currency: movement.currency_code,
          debit: movement.debit ?? null,
          credit: movement.credit ?? null,
          balance: movement.running_balance,
        }),
      ),
      totals: {
        labelKey: 'description',
        sumKeys: ['debit', 'credit'],
        currencyKey: 'currency',
        label: 'Total del periodo',
      },
      emptyText: 'Sin movimientos en este periodo.',
    },
    { kind: 'note', text: CURRENCY_NOTE },
  ];
  return {
    title: 'Estado de cuenta',
    issuer: data.account.condominium_name,
    subtitle: `Unidad ${unit} · ${period}`,
    generatedAt,
    fileBase: `estado-de-cuenta-${data.account.unit_code}-${data.period.to}`,
    sections,
    footerNote: `Estado de cuenta de la unidad ${unit}. ${CURRENCY_NOTE}`,
  };
}

// ---- simple receivables statement (get_unit_statement) -----------------------------------------
export type UnitStatementRow = {
  effective_date: string;
  description: string;
  debit?: Amount;
  credit?: Amount;
  running_balance: Amount;
  currency_code: string;
  entry_type: string;
  receivable_item_id?: string | null;
};

export function unitStatementSpec(
  input: { condominiumName: string; unitCode: string; rows: UnitStatementRow[] },
  generatedAt: Date,
): DocumentSpec {
  const today = generatedAt.toISOString().slice(0, 10);
  return {
    title: 'Estado de cuenta',
    issuer: input.condominiumName,
    subtitle: `Unidad ${input.unitCode} · Movimientos al ${formatDateEs(today)}`,
    generatedAt,
    fileBase: `estado-de-cuenta-${input.unitCode}-${today}`,
    sections: [
      {
        kind: 'table',
        title: 'Movimientos',
        columns: movementColumns,
        rows: input.rows.map((item) =>
          row({
            unit: input.unitCode,
            date: item.effective_date,
            description: item.description,
            type: statementEntryLabel({
              ...item,
              receivable_item_id: item.receivable_item_id ?? null,
            }),
            currency: item.currency_code,
            debit: item.debit ?? null,
            credit: item.credit ?? null,
            balance: item.running_balance,
          }),
        ),
        totals: { labelKey: 'description', sumKeys: ['debit', 'credit'], currencyKey: 'currency' },
        emptyText: 'Esta unidad todavía no tiene movimientos financieros.',
      },
      { kind: 'note', text: CURRENCY_NOTE },
    ],
  };
}

// ---- payment receipt (payment_receipts.snapshot) ------------------------------------------------
export type ReceiptData = {
  receipt_number: string;
  issued_at: string;
  snapshot: {
    condominium: { name: string };
    unit: { code: string };
    method: { display_name: string; currency_code?: string };
    payment: {
      payer: string | null;
      amount: string;
      currency_code: string;
      date: string;
      reference?: string | null;
      submitted_for_person?: { name: string } | null;
    };
    approval?: {
      approved_at?: string | null;
      allocations?: Array<{
        receivable_item_id: string;
        payment_amount: string;
        receivable_amount: string;
        payment_currency_code: string;
        receivable_currency_code: string;
        receivable_per_payment_rate?: string | null;
      }>;
      unapplied_credit?: string | null;
    };
  };
};

export function paymentReceiptSpec(
  receipt: ReceiptData,
  context: {
    paymentStatus: string | null;
    items: Map<string, { description: string; due_date?: string | null }>;
    /** Release F (#639): who registered and who approved, as recorded on the payment. */
    actors?: { registeredBy?: string | null; approvedBy?: string | null };
    /** Release F (#639): the condominium's current legal identity, printed under its name. */
    identity?: { legalName?: string | null; legalId?: string | null; address?: string | null };
    paper?: 'a4' | 'letter';
  },
  generatedAt: Date,
): DocumentSpec {
  const { snapshot } = receipt;
  const identity = [
    context.identity?.legalName
      ? { label: 'Razón social', value: context.identity.legalName }
      : null,
    context.identity?.legalId
      ? { label: 'Identificación fiscal', value: context.identity.legalId }
      : null,
    context.identity?.address ? { label: 'Dirección', value: context.identity.address } : null,
  ].filter((item): item is { label: string; value: string } => item !== null);
  const allocations = snapshot.approval?.allocations ?? [];
  const reversed = context.paymentStatus === 'reversed';
  const unapplied = parseDecimal(snapshot.approval?.unapplied_credit);
  const sections: DocSection[] = [
    {
      kind: 'fields',
      items: [
        { label: 'Recibo', value: receipt.receipt_number },
        {
          label: 'Monto confirmado',
          value: formatMoneyEs(snapshot.payment.amount, snapshot.payment.currency_code),
        },
        { label: 'Fecha del pago', value: formatDateEs(snapshot.payment.date) },
        { label: 'Unidad', value: snapshot.unit.code },
        {
          label: 'Pagador',
          value: snapshot.payment.payer || snapshot.payment.submitted_for_person?.name || '—',
        },
        { label: 'Método', value: snapshot.method.display_name },
        ...(snapshot.payment.reference
          ? [{ label: 'Referencia', value: snapshot.payment.reference }]
          : []),
        { label: 'Emitido', value: formatDateEs(receipt.issued_at) },
        ...(snapshot.approval?.approved_at
          ? [{ label: 'Aprobado', value: formatDateEs(snapshot.approval.approved_at) }]
          : []),
        ...(context.actors?.registeredBy
          ? [{ label: 'Registrado por', value: context.actors.registeredBy }]
          : []),
        ...(context.actors?.approvedBy
          ? [{ label: 'Aprobado por', value: context.actors.approvedBy }]
          : []),
      ],
    },
  ];
  if (identity.length) sections.unshift({ kind: 'fields', items: identity });
  if (reversed)
    sections.unshift({
      kind: 'note',
      title: 'Pago reversado',
      text: 'Este pago fue reversado después de emitir el recibo. El recibo se conserva como constancia, pero el pago ya no cuenta para el saldo de la unidad.',
    });
  sections.push({
    kind: 'table',
    title: 'Aplicación del pago',
    columns: [
      { key: 'receipt', label: 'Recibo', pdf: false },
      { key: 'item', label: 'Cuota', weight: 1.5 },
      { key: 'due', label: 'Vencimiento', kind: 'date' },
      { key: 'paymentCurrency', label: 'Moneda del pago', pdf: false },
      {
        key: 'paid',
        label: 'Importe del pago aplicado',
        kind: 'money',
        currencyKey: 'paymentCurrency',
      },
      { key: 'receivableCurrency', label: 'Moneda de la cuota', pdf: false },
      {
        key: 'covered',
        label: 'Importe cubierto de la cuota',
        kind: 'money',
        currencyKey: 'receivableCurrency',
      },
      { key: 'rate', label: 'Tasa aplicada', kind: 'number' },
    ],
    rows: allocations.map((allocation) => {
      const item = context.items.get(allocation.receivable_item_id);
      return row({
        receipt: receipt.receipt_number,
        item: item?.description ?? `Cuota ${allocation.receivable_item_id.slice(0, 8)}`,
        due: item?.due_date ?? null,
        paymentCurrency: allocation.payment_currency_code,
        paid: allocation.payment_amount,
        receivableCurrency: allocation.receivable_currency_code,
        covered: allocation.receivable_amount,
        rate:
          allocation.payment_currency_code === allocation.receivable_currency_code
            ? null
            : (allocation.receivable_per_payment_rate ?? null),
      });
    }),
    totals: {
      labelKey: 'item',
      sumKeys: ['paid'],
      currencyKey: 'paymentCurrency',
      label: 'Total aplicado',
    },
    emptyText: 'El pago quedó registrado como saldo a favor de la unidad, sin aplicarse a cuotas.',
  });
  if (unapplied && unapplied.units !== 0n)
    sections.push({
      kind: 'fields',
      items: [
        {
          label: 'Saldo a favor registrado',
          value: formatMoneyEs(decimalText(unapplied), snapshot.payment.currency_code),
        },
      ],
    });
  sections.push({
    kind: 'note',
    text: 'Recibo emitido por Habitta con los datos registrados al aprobar el pago. Los importes en otra moneda usan la tasa indicada en cada línea.',
  });
  return {
    title: reversed ? 'Recibo de pago (reversado)' : 'Recibo de pago',
    issuer: snapshot.condominium.name,
    subtitle: `Recibo ${receipt.receipt_number} · Unidad ${snapshot.unit.code}`,
    generatedAt,
    fileBase: `recibo-${receipt.receipt_number}`,
    paper: context.paper ?? 'a4',
    sections,
    footerNote: `Recibo ${receipt.receipt_number} de ${snapshot.condominium.name}.`,
  };
}

// ---- treasury auxiliary book (get_treasury_account_ledger) --------------------------------------
export type LedgerData = {
  account: { name: string; currency_code: string };
  opening_balance: string;
  closing_balance: string;
  rows: Array<{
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
  }>;
};

const reconciliationLabel = (status: string | null) =>
  status === 'closed'
    ? 'Conciliado (cerrado)'
    : status === 'draft'
      ? 'En conciliación'
      : 'Pendiente';

export function treasuryLedgerSpec(
  ledger: LedgerData,
  input: { condominiumName: string; from: string; to: string },
  generatedAt: Date,
): DocumentSpec {
  const currency = ledger.account.currency_code;
  const debit = ledger.rows.reduce(
    (sum, item) => addDecimal(sum, parseDecimal(item.debit) ?? ZERO),
    ZERO,
  );
  const credit = ledger.rows.reduce(
    (sum, item) => addDecimal(sum, parseDecimal(item.credit) ?? ZERO),
    ZERO,
  );
  return {
    title: 'Libro auxiliar de tesorería',
    issuer: input.condominiumName,
    subtitle: `${ledger.account.name} (${currency}) · ${periodText(input.from, input.to)}`,
    generatedAt,
    orientation: 'landscape',
    fileBase: `libro-auxiliar-${ledger.account.name}-${input.from}-${input.to}`,
    sections: [
      {
        kind: 'fields',
        items: [
          { label: 'Cuenta', value: `${ledger.account.name} (${currency})` },
          { label: 'Saldo inicial', value: formatMoneyEs(ledger.opening_balance, currency) },
          { label: 'Débitos', value: formatMoneyEs(decimalText(debit), currency) },
          { label: 'Créditos', value: formatMoneyEs(decimalText(credit), currency) },
          { label: 'Saldo final', value: formatMoneyEs(ledger.closing_balance, currency) },
          { label: 'Movimientos', value: String(ledger.rows.length) },
        ],
      },
      {
        kind: 'table',
        title: 'Movimientos',
        sheet: `Libro ${currency}`,
        columns: [
          { key: 'date', label: 'Fecha', kind: 'date' },
          { key: 'description', label: 'Descripción', weight: 1.5 },
          { key: 'reference', label: 'Referencia' },
          { key: 'kind', label: 'Tipo' },
          { key: 'source', label: 'Origen', pdf: false },
          { key: 'debit', label: 'Débito', kind: 'money', currency },
          { key: 'credit', label: 'Crédito', kind: 'money', currency },
          { key: 'balance', label: 'Saldo', kind: 'money', currency },
          { key: 'reconciliation', label: 'Conciliación' },
          { key: 'late', label: 'Registrado tras el cierre' },
        ],
        rows: [
          row({ description: 'Saldo inicial', balance: ledger.opening_balance }, 'emphasis'),
          ...ledger.rows.map((item) =>
            row({
              date: item.occurred_on,
              description: item.description,
              reference: item.reference ?? '',
              kind: label(treasuryMovementKindLabels, item.movement_kind),
              source: item.source_type,
              debit: item.debit,
              credit: item.credit,
              balance: item.running_balance,
              reconciliation: reconciliationLabel(item.reconciliation_status),
              late: item.late_entry ? 'Sí' : '',
            }),
          ),
          row(
            {
              description: 'Saldo final',
              debit: decimalText(debit),
              credit: decimalText(credit),
              balance: ledger.closing_balance,
            },
            'total',
          ),
        ],
      },
    ],
  };
}
