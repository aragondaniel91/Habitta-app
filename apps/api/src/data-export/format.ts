// Turning exported rows into files a non-technical administrator can open, without changing a
// single value: amounts keep their exact decimal text, dates stay dates, identifiers stay intact so
// the sheets can be related again, and nothing a spreadsheet would execute survives as a formula.

export type ExportColumn = { name: string; type: string };
export type ExportRow = Record<string, unknown>;

export const FORMAT_VERSION = 'habitta-export/1';

const NUMERIC_TYPE = /^(numeric|integer|bigint|smallint|real|double precision)/;
const DATE_TYPE = /^date$/;
const DECIMAL = /^-?\d{1,18}(\.\d{1,12})?$/;

export const isNumericColumn = (column: ExportColumn) => NUMERIC_TYPE.test(column.type);
export const isDateColumn = (column: ExportColumn) => DATE_TYPE.test(column.type);

/**
 * Spreadsheet formula injection: a text value starting with = + - @ (or a tab / carriage return
 * that some tools strip first) is executed by Excel, LibreOffice and Google Sheets. Text gets a
 * leading apostrophe; numeric columns are never touched, so a negative amount stays a number.
 */
export const neutralizeFormula = (value: string) =>
  /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;

/** Exact text of a cell; JSON objects and arrays are kept as JSON. */
export const cellText = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
};

// Excel reads a CSV as UTF-8 only when it starts with a byte order mark.
const BOM = String.fromCharCode(0xfeff);
const csvField = (value: string) => `"${value.replace(/"/g, '""')}"`;

export const csvValue = (column: ExportColumn, value: unknown) => {
  const text = cellText(value);
  if (isNumericColumn(column) && (text === '' || DECIMAL.test(text))) return csvField(text);
  return csvField(neutralizeFormula(text));
};

export const csvHeader = (columns: ExportColumn[]) =>
  `${BOM}${columns.map((column) => csvField(column.name)).join(',')}\r\n`;

export const csvLine = (columns: ExportColumn[], row: ExportRow) =>
  `${columns.map((column) => csvValue(column, row[column.name])).join(',')}\r\n`;

// Friendly Spanish names for the columns administrators meet most often. Anything else falls back
// to a readable version of the technical name; the "Diccionario" sheet lists both.
const LABELS: Record<string, string> = {
  id: 'ID',
  condominium_id: 'ID condominio',
  organization_id: 'ID organización',
  building_id: 'ID edificio',
  unit_id: 'ID unidad',
  person_id: 'ID persona',
  payment_id: 'ID pago',
  receivable_item_id: 'ID cuota',
  expense_id: 'ID gasto',
  vendor_id: 'ID proveedor',
  category_id: 'ID categoría',
  account_id: 'ID cuenta',
  concept_id: 'ID concepto',
  agreement_id: 'ID convenio',
  document_id: 'ID documento',
  request_number: 'Número de solicitud',
  name: 'Nombre',
  code: 'Código',
  title: 'Título',
  description: 'Descripción',
  status: 'Estado',
  type: 'Tipo',
  amount: 'Importe',
  original_amount: 'Importe original',
  outstanding_amount: 'Saldo pendiente',
  payment_amount: 'Importe del pago',
  receivable_amount: 'Importe aplicado a la cuota',
  fee_amount: 'Importe del recargo',
  currency_code: 'Moneda',
  original_currency_code: 'Moneda',
  payment_currency_code: 'Moneda del pago',
  receivable_currency_code: 'Moneda de la cuota',
  ownership_percentage: 'Alícuota (%)',
  issue_date: 'Fecha de emisión',
  due_date: 'Fecha de vencimiento',
  payment_date: 'Fecha de pago',
  expense_date: 'Fecha del gasto',
  effective_date: 'Fecha efectiva',
  occurred_on: 'Fecha del movimiento',
  occurred_at: 'Fecha y hora',
  starts_at: 'Desde',
  ends_at: 'Hasta',
  starts_on: 'Desde',
  ends_on: 'Hasta',
  created_at: 'Creado el',
  updated_at: 'Actualizado el',
  created_by: 'Creado por (ID usuario)',
  approved_at: 'Aprobado el',
  approved_by: 'Aprobado por (ID usuario)',
  first_name: 'Nombres',
  last_name: 'Apellidos',
  document_type: 'Tipo de documento',
  document_number: 'Número de documento',
  email: 'Correo electrónico',
  phone: 'Teléfono',
  payer_name: 'Pagador',
  reference: 'Referencia',
  notes: 'Notas',
  direction: 'Dirección (débito/crédito)',
  entry_type: 'Tipo de asiento',
  receipt_number: 'Número de recibo',
  original_filename: 'Nombre del archivo',
  file_name: 'Nombre del archivo',
  content_type: 'Tipo de archivo',
  size_bytes: 'Tamaño (bytes)',
  sha256: 'Huella SHA-256',
  role: 'Rol',
  floor: 'Piso',
  bank_name: 'Banco',
  account_reference: 'Referencia de la cuenta',
  rate: 'Tasa',
  period: 'Periodo',
};

export const columnLabel = (name: string) =>
  LABELS[name] ??
  name
    .split('_')
    .filter(Boolean)
    .map((part, index) => (index === 0 ? part.charAt(0).toUpperCase() + part.slice(1) : part))
    .join(' ');

/** Excel sheet names: at most 31 characters, none of []:*?/\ and unique in the workbook. */
export const uniqueSheetName = (label: string, used: Set<string>) => {
  const base =
    label
      .replace(/[[\]:*?/\\]/g, ' ')
      .trim()
      .slice(0, 31) || 'Datos';
  let name = base;
  for (let suffix = 2; used.has(name.toLowerCase()); suffix += 1)
    name = `${base.slice(0, 31 - String(suffix).length - 1)} ${suffix}`;
  used.add(name.toLowerCase());
  return name;
};

export const safeDownloadName = (value: string) =>
  value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\w.-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 80) || 'condominio';

export type DatasetResult = {
  dataset: string;
  module: string;
  label: string;
  description: string;
  columns: ExportColumn[];
  records: number;
  expected: number;
  csv_path: string | null;
  sheet: string | null;
  files: { listed: number; included: number; missing: number; mismatched: number; removed: number };
};

export const readme = (input: {
  condominiumName: string;
  generatedAt: string;
  periodFrom: string | null;
  periodTo: string | null;
  formats: string[];
  includeFiles: boolean;
  xlsxOmitted: boolean;
  xlsxPath: string | null;
  datasets: DatasetResult[];
}) =>
  [
    `COPIA DE DATOS DE ${input.condominiumName.toUpperCase()}`,
    '',
    `Generada por Habitta el ${input.generatedAt} (UTC).`,
    input.periodFrom
      ? `Periodo: del ${input.periodFrom} al ${input.periodTo} (los catálogos, como unidades y personas, van completos).`
      : 'Periodo: todo el historial disponible.',
    '',
    'QUÉ CONTIENE',
    input.xlsxPath
      ? `- ${input.xlsxPath}: un libro de Excel con una hoja por tipo de información y una hoja "Diccionario" que explica cada columna.`
      : input.xlsxOmitted
        ? '- El libro de Excel no se generó porque supera el tamaño que Excel maneja con comodidad. Use los archivos CSV.'
        : '- No se pidió el libro de Excel.',
    input.formats.includes('csv')
      ? '- datos/: un archivo CSV por tipo de información (UTF-8, separado por comas), para llevar los datos a otros sistemas.'
      : '- No se pidieron archivos CSV.',
    input.includeFiles
      ? '- archivos/: los comprobantes, soportes y documentos originales, en una carpeta por tipo y por registro.'
      : '- No se pidieron los archivos originales.',
    '- manifest.json: el índice técnico del paquete (alcance, versión del formato, cantidad de registros, relaciones y comprobaciones).',
    '- SHA256SUMS.txt: la huella de cada archivo, para comprobar que nada cambió después de la descarga.',
    '',
    'CÓMO LEERLO',
    '- Cada registro tiene un "ID". Las columnas que empiezan por "ID" (por ejemplo "ID unidad") señalan el registro relacionado en otra hoja.',
    '- Los importes conservan todos sus decimales y van acompañados de su moneda. Nunca se suman monedas distintas.',
    '- Las fechas están en formato año-mes-día; las fechas con hora están en UTC.',
    '- En los CSV, un texto que empieza por "=", "+", "-" o "@" lleva un apóstrofo delante para que la hoja de cálculo no lo ejecute como fórmula. En el Excel esos textos se guardan como texto.',
    '',
    'IMPORTANTE',
    '- Esta copia es para consulta y respaldo propio del condominio. No es un respaldo técnico de Habitta ni puede importarse de vuelta sobre la información financiera.',
    '- Contiene datos personales de propietarios y residentes. Guárdela en un lugar seguro y compártala solo con quien deba verla.',
    '- No incluye contraseñas, claves, información interna de Habitta ni datos de otros condominios.',
    '',
    'RESUMEN',
    ...input.datasets.map(
      (dataset) =>
        `- ${dataset.label}: ${dataset.records} registro(s)${
          dataset.files.listed
            ? `, ${dataset.files.included} archivo(s) incluido(s)${
                dataset.files.missing ? `, ${dataset.files.missing} no disponible(s)` : ''
              }${dataset.files.mismatched ? `, ${dataset.files.mismatched} con huella distinta` : ''}${
                dataset.files.removed
                  ? `, ${dataset.files.removed} eliminado(s) por la política de conservación`
                  : ''
              }`
            : ''
        }`,
    ),
    '',
  ].join('\r\n');
