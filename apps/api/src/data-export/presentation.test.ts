import { describe, expect, it } from 'vitest';
import {
  codeText,
  columnHeading,
  datasetView,
  hasHeading,
  localWallClock,
  readableJson,
} from './presentation';
import { EXPORT_CATALOGUE } from './presentation.fixture';

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const columnsOf = (dataset: string) =>
  EXPORT_CATALOGUE[dataset]!.map(([name, type]) => ({ name, type }));

// A row with a plausible value for every column of a dataset.
const sampleRow = (dataset: string) =>
  Object.fromEntries(
    EXPORT_CATALOGUE[dataset]!.map(([name, type]) => {
      if (type === 'uuid') return [name, '0b8f6a2e-3c1d-4e5f-8a9b-0c1d2e3f4a5b'];
      if (type.startsWith('numeric')) return [name, '1234.5600'];
      if (/^(integer|bigint|smallint)/.test(type)) return [name, '7'];
      if (type === 'date') return [name, '2026-07-15'];
      if (type.startsWith('timestamp')) return [name, '2026-07-15T03:30:00.123456+00:00'];
      if (type === 'boolean') return [name, true];
      if (type === 'jsonb') return [name, { total: '10.00', unit_id: 'A-1', paid: false }];
      if (type.startsWith('public.')) return [name, 'active'];
      if (name.endsWith('currency_code')) return [name, 'USD'];
      return [name, 'texto'];
    }),
  );

describe('workbook standard for every dataset of the export', () => {
  it('covers the 57 datasets of the 12 modules', () => {
    expect(Object.keys(EXPORT_CATALOGUE)).toHaveLength(57);
  });

  it('gives every column of every dataset a written heading in Spanish and in English', () => {
    const missing: string[] = [];
    for (const [dataset, columns] of Object.entries(EXPORT_CATALOGUE))
      for (const [name] of columns)
        if (!hasHeading(dataset, name)) missing.push(`${dataset}.${name}`);
    expect(missing).toEqual([]);
    expect(columnHeading('pagos', 'submitted_for_person_id', 'es')).toBe('Pagado en nombre de');
    expect(columnHeading('pagos', 'submitted_for_person_id', 'en')).toBe('Paid on behalf of');
  });

  it('never shows an identifier in the workbook: references become names', () => {
    const leaks: string[] = [];
    for (const dataset of Object.keys(EXPORT_CATALOGUE)) {
      const view = datasetView(dataset, columnsOf(dataset), 'es', 'America/Caracas');
      const row = sampleRow(dataset);
      const labels = Object.fromEntries(Object.keys(view.references).map((key) => [key, 'Nombre']));
      for (const column of view.columns) {
        const value = column.value(row, labels);
        if (typeof value === 'string' && UUID.test(value))
          leaks.push(`${dataset}.${column.source}`);
      }
      // Without labels (another condominium's record, a former account) it says so in words.
      for (const column of view.columns) {
        const value = column.value(row, {});
        if (typeof value === 'string' && UUID.test(value))
          leaks.push(`${dataset}.${column.source}*`);
      }
    }
    expect(leaks).toEqual([]);
  });

  it('asks the database for the name of each reference, with the right kind', () => {
    const view = (dataset: string) =>
      datasetView(dataset, columnsOf(dataset), 'es', null).references;
    expect(view('pagos')).toMatchObject({
      unit_id: 'unit',
      submitted_by_user_id: 'user',
      submitted_for_person_id: 'person',
      payment_method_id: 'payment_method',
      treasury_account_id: 'account',
      approved_by: 'user',
    });
    expect(view('gastos')).toMatchObject({ category_id: 'expense_category', vendor_id: 'vendor' });
    expect(view('solicitudes')).toMatchObject({ category_id: 'request_category' });
    // A request's comments and attachments name the request (number and subject) in the workbook.
    expect(view('solicitudes_comentarios')).toMatchObject({ request_id: 'request' });
    expect(view('solicitudes_adjuntos')).toMatchObject({
      request_id: 'request',
      comment_id: 'request_comment',
    });
    expect(view('documentos')).toMatchObject({
      category_id: 'document_category',
      folder_id: 'folder',
    });
    expect(view('equipo_accesos')).toMatchObject({ user_id: 'user' });
    expect(view('movimientos_tesoreria').source_id).toEqual({
      by: 'source_type',
      map: { payment: 'payment', expense: 'expense', transfer: 'transfer', reversal: 'movement' },
    });
    // A credit application's proposal is an internal grouping, not a governance proposal.
    expect(view('aplicaciones_credito')).not.toHaveProperty('proposal_id');
    // The record's own id and the condominium are never resolved or shown.
    for (const dataset of Object.keys(EXPORT_CATALOGUE)) {
      expect(view(dataset)).not.toHaveProperty('id');
      expect(view(dataset)).not.toHaveProperty('condominium_id');
    }
  });

  it('shows roles, statuses and categories in words, in the chosen language', () => {
    expect(codeText('role', 'condominium_admin', 'es')).toBe('Administración del condominio');
    expect(codeText('role', 'payment_reviewer', 'en')).toBe('Payment reviewer');
    expect(codeText('status', 'correction_requested', 'es')).toBe('Corrección solicitada');
    expect(codeText('status', 'pending_approval', 'en')).toBe('Pending approval');
    expect(codeText('category', 'extraordinary_dues', 'es')).toBe('Cuota extraordinaria');
    expect(codeText('entry_type', 'payment_credit', 'es')).toBe('Abono por pago');
    expect(codeText('movement_kind', 'transfer_out', 'en')).toBe('Transfer out');
    expect(codeText('audience', 'everyone', 'es')).toBe('Toda la comunidad');
    expect(codeText('type', 'parking', 'es')).toBe('Estacionamiento');
    // A free-text value in a code column (a bank's own rate source) is shown as entered.
    expect(codeText('source', 'BCV', 'es', false)).toBe('BCV');
    const team = datasetView('equipo_accesos', columnsOf('equipo_accesos'), 'es', null);
    const role = team.columns.find((column) => column.source === 'role')!;
    expect(role.header).toBe('Rol');
    expect(role.value({ role: 'accountant' }, {})).toBe('Contabilidad');
    expect(
      team.columns
        .find((column) => column.source === 'user_id')!
        .value({ user_id: '0b8f6a2e-3c1d-4e5f-8a9b-0c1d2e3f4a5b' }, { user_id: 'Ana Pérez' }),
    ).toBe('Ana Pérez');
  });

  it('formats amounts with their currency, percentages, dates and local times', () => {
    const units = datasetView('unidades', columnsOf('unidades'), 'es', 'America/Caracas');
    expect(units.columns.find((column) => column.source === 'ownership_percentage')).toMatchObject({
      kind: 'percent',
      header: 'Alícuota',
    });
    const payments = datasetView('pagos', columnsOf('pagos'), 'en', 'America/Caracas');
    const amount = payments.columns.find((column) => column.source === 'original_amount')!;
    expect(amount.kind).toBe('money');
    expect(amount.currency!({ original_currency_code: 'VES' })).toBe('VES');
    expect(amount.value({ original_amount: '1234.56' }, {})).toBe('1234.56');
    expect(payments.columns.find((column) => column.source === 'payment_date')!.kind).toBe('date');
    const approved = payments.columns.find((column) => column.source === 'approved_at')!;
    expect(approved.kind).toBe('datetime');
    // 03:30 UTC is 23:30 of the day before in Caracas (UTC-4).
    expect(approved.value({ approved_at: '2026-07-15T03:30:00+00:00' }, {})).toBe(
      '2026-07-14T23:30:00Z',
    );
    const utc = datasetView('pagos', columnsOf('pagos'), 'es', null);
    expect(utc.columns.find((column) => column.source === 'approved_at')!.header).toBe(
      'Aprobado el (UTC)',
    );
    expect(localWallClock('2026-07-15T03:30:00Z', 'Not/AZone')).toBe('2026-07-15T03:30:00Z');
  });

  it('reads booleans and JSON as words', () => {
    const owners = datasetView(
      'propietarios_unidades',
      columnsOf('propietarios_unidades'),
      'en',
      null,
    );
    expect(
      owners.columns
        .find((column) => column.source === 'is_primary_contact')!
        .value({ is_primary_contact: true }, {}),
    ).toBe('Yes');
    expect(readableJson({ total: '10.00', paid: false, lines: [1, 2] }, 'es')).toBe(
      'Total: 10.00; Paid: No; Lines: (1; 2)',
    );
  });

  it('keeps headings unchanged for the technical CSV (the view only affects the workbook)', () => {
    expect(columnHeading('pagos', 'unit_id', 'es')).toBe('Unidad');
    expect(columnHeading('pagos', 'unit_id', 'en')).toBe('Unit');
    expect(columnHeading('unidades', 'type', 'es')).toBe('Tipo de unidad');
  });
});
