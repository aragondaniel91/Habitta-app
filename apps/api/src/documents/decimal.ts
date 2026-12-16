// Exact decimal arithmetic for money in generated documents. Amounts arrive from PostgreSQL as
// decimal text; they are summed as scaled integers and printed from that text, never through a
// binary float, so a document can never show a cent the database does not have.

const DECIMAL = /^(-?)(\d+)(?:\.(\d+))?$/;

export type Decimal = { units: bigint; scale: number };

export const isDecimalText = (value: unknown): value is string | number =>
  (typeof value === 'string' && DECIMAL.test(value.trim())) ||
  (typeof value === 'number' && Number.isFinite(value));

/** Parses decimal text (or a finite number, via its shortest exact text). */
export function parseDecimal(value: unknown): Decimal | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    // toString can produce exponent notation for very small or large magnitudes.
    const text = Math.abs(value) < 1e21 && Math.abs(value) >= 1e-6 ? String(value) : '';
    return text ? parseDecimal(text) : value === 0 ? { units: 0n, scale: 0 } : null;
  }
  if (typeof value !== 'string') return null;
  const match = DECIMAL.exec(value.trim());
  if (!match) return null;
  const fraction = match[3] ?? '';
  const units = BigInt(`${match[2]}${fraction}` || '0');
  return { units: match[1] ? -units : units, scale: fraction.length };
}

const rescale = (value: Decimal, scale: number) => value.units * 10n ** BigInt(scale - value.scale);

export function addDecimal(a: Decimal, b: Decimal): Decimal {
  const scale = Math.max(a.scale, b.scale);
  return { units: rescale(a, scale) + rescale(b, scale), scale };
}

export const ZERO: Decimal = { units: 0n, scale: 0 };

export const sumDecimals = (values: Iterable<unknown>) => {
  let total = ZERO;
  for (const value of values) {
    const parsed = parseDecimal(value);
    if (parsed) total = addDecimal(total, parsed);
  }
  return total;
};

/**
 * Canonical decimal text ("-1234.50"). At least `minScale` decimals are kept; extra digits only
 * when they are not zero, so nothing is rounded away.
 */
export function decimalText(value: Decimal, minScale = 2): string {
  const negative = value.units < 0n;
  const digits = (negative ? -value.units : value.units).toString().padStart(value.scale + 1, '0');
  const whole = digits.slice(0, digits.length - value.scale);
  let fraction = digits.slice(digits.length - value.scale).replace(/0+$/, '');
  if (fraction.length < minScale) fraction = fraction.padEnd(minScale, '0');
  const text = fraction ? `${whole}.${fraction}` : whole;
  return negative ? `-${text}` : text;
}

/** Spanish (Venezuela) grouping: 1.234.567,89. */
export function formatDecimalEs(value: unknown, minScale = 2): string {
  const parsed = parseDecimal(value);
  if (!parsed) return value == null ? '' : String(value);
  const text = decimalText(parsed, minScale);
  const negative = text.startsWith('-');
  const [whole = '0', fraction] = (negative ? text.slice(1) : text).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${negative ? '-' : ''}${grouped}${fraction ? `,${fraction}` : ''}`;
}

/** "USD 1.234,56"; the code goes first, as in the rest of Habitta. */
export const formatMoneyEs = (value: unknown, currency?: string | null) => {
  const amount = formatDecimalEs(value);
  return amount && currency ? `${currency} ${amount}` : amount;
};

/** dd/mm/aaaa from an ISO date or timestamp; other text is returned unchanged. */
export function formatDateEs(value: unknown): string {
  if (typeof value !== 'string') return value == null ? '' : String(value);
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : value;
}

/** dd/mm/aaaa hh:mm UTC from an ISO timestamp. */
export function formatDateTimeEs(value: unknown): string {
  if (typeof value !== 'string' && !(value instanceof Date))
    return value == null ? '' : String(value);
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  const iso = date.toISOString();
  return `${formatDateEs(iso)} ${iso.slice(11, 16)} UTC`;
}
