// Generates condominium data exports from the scheduled handler. Postgres decides everything that
// matters (who may export, which condominium, which rows and columns, leases, retries, expiry);
// this file only streams the package to private R2 and reports back.
import { buildXlsx, type XlsxSheet } from '../financial-xlsx';
import { serviceRpc } from '../notifications/worker';
import type { NotificationBindings } from '../notifications/types';
import {
  FORMAT_VERSION,
  cellText,
  columnLabel,
  csvHeader,
  csvLine,
  isDateColumn,
  isNumericColumn,
  readme,
  safeDownloadName,
  uniqueSheetName,
  type DatasetResult,
  type ExportColumn,
  type ExportRow,
} from './format';
import { Sha256, ZipStreamWriter, safeZipComponent } from './zip-stream';

const PAGE_SIZE = 500;
const MAX_ROWS_PER_DATASET = 100_000;
const MAX_XLSX_ROWS = 60_000;
const MAX_XLSX_TEXT = 32_000;
// R2 multipart: every part but the last must have the same size, of at least 5 MiB.
const PART_SIZE = 8 * 1024 * 1024;

type ClaimedDataset = {
  dataset: string;
  module: string;
  label_es: string;
  description_es: string;
  has_files: boolean;
  period_filtered: boolean;
};
export type ClaimedJob = {
  id: string;
  lease_id: string;
  attempt: number;
  condominium_id: string;
  condominium_name: string | null;
  scope: 'full' | 'custom';
  modules: string[];
  formats: Array<'xlsx' | 'csv'>;
  include_files: boolean;
  period_from: string | null;
  period_to: string | null;
  origin: 'manual' | 'scheduled';
  created_at: string;
  datasets: ClaimedDataset[];
};
type Cleanup = { object_key: string; upload_id: string | null };
type PageItem = {
  k: string;
  d: ExportRow;
  f: { key: string | null; name: string | null; sha256: string | null } | null;
};

export class ExportFailure extends Error {
  constructor(
    readonly code: string,
    readonly retryable: boolean,
  ) {
    super(code);
  }
}

const RELATIONS: Record<string, string> = {
  condominium_id: 'condominio',
  building_id: 'edificios',
  unit_id: 'unidades',
  scope_id: 'ambitos_financieros',
  financial_scope_id: 'ambitos_financieros',
  person_id: 'personas',
  legal_obligor_person_id: 'personas',
  requester_person_id: 'personas',
  submitted_for_person_id: 'personas',
  concept_id: 'conceptos_cobro',
  charge_batch_id: 'lotes_cobro',
  receivable_item_id: 'cuotas_obligaciones',
  source_item_id: 'cuotas_obligaciones',
  late_fee_item_id: 'cuotas_obligaciones',
  payment_id: 'pagos',
  payment_allocation_id: 'aplicaciones_pago',
  agreement_id: 'convenios_pago',
  vendor_id: 'proveedores',
  expense_id: 'gastos',
  account_id: 'cuentas_tesoreria',
  treasury_account_id: 'cuentas_tesoreria',
  from_account_id: 'cuentas_tesoreria',
  to_account_id: 'cuentas_tesoreria',
  transfer_id: 'transferencias_tesoreria',
  movement_id: 'movimientos_tesoreria',
  reconciliation_id: 'conciliaciones',
  budget_period_id: 'presupuestos',
  budget_version_id: 'presupuestos_versiones',
  folder_id: 'documentos_carpetas',
  parent_folder_id: 'documentos_carpetas',
  document_id: 'documentos',
  proposal_id: 'gobernanza_propuestas',
  option_id: 'gobernanza_opciones',
};

const hex = (buffer: ArrayBuffer) =>
  Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('');
const digest = async (bytes: Uint8Array) =>
  hex(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
const encoder = new TextEncoder();

class MultipartSink {
  private chunks: Uint8Array[] = [];
  private buffered = 0;
  private readonly parts: R2UploadedPart[] = [];
  private nextPart = 1;
  readonly hash = new Sha256();
  total = 0;

  constructor(private readonly upload: R2MultipartUpload) {}

  readonly write = async (chunk: Uint8Array) => {
    this.hash.update(chunk);
    this.total += chunk.length;
    this.chunks.push(chunk);
    this.buffered += chunk.length;
    while (this.buffered >= PART_SIZE) await this.flush(PART_SIZE);
  };

  private async flush(size: number) {
    const part = new Uint8Array(size);
    let filled = 0;
    while (filled < size) {
      const head = this.chunks[0]!;
      const take = Math.min(head.length, size - filled);
      part.set(head.subarray(0, take), filled);
      filled += take;
      if (take === head.length) this.chunks.shift();
      else this.chunks[0] = head.subarray(take);
    }
    this.buffered -= size;
    this.parts.push(await this.upload.uploadPart(this.nextPart++, part));
  }

  async complete() {
    if (this.buffered > 0 || this.parts.length === 0) await this.flush(this.buffered);
    await this.upload.complete(this.parts);
  }
}

const xlsxCell = (column: ExportColumn, value: unknown) => {
  const text = cellText(value);
  if (isNumericColumn(column) && /^-?\d{1,15}(\.\d{1,12})?$/.test(text))
    return { type: 'number' as const, value: text };
  if (isDateColumn(column) && /^\d{4}-\d{2}-\d{2}$/.test(text))
    return { type: 'date' as const, value: text };
  if (typeof value === 'boolean') return { type: 'text' as const, value: value ? 'Sí' : 'No' };
  return {
    type: 'text' as const,
    value: text.length > MAX_XLSX_TEXT ? `${text.slice(0, MAX_XLSX_TEXT)}…` : text,
  };
};
const textCell = (value: string) => ({ type: 'text' as const, value });
// Excel table headers must be unique within a sheet; two technical names can share a label.
const uniqueHeaders = (columns: ExportColumn[]) => {
  const seen = new Map<string, number>();
  for (const column of columns) {
    const label = columnLabel(column.name).toLowerCase();
    seen.set(label, (seen.get(label) ?? 0) + 1);
  }
  return columns.map((column) => {
    const label = columnLabel(column.name);
    return (seen.get(label.toLowerCase()) ?? 0) > 1 ? `${label} (${column.name})` : label;
  });
};

async function cleanupObject(env: NotificationBindings, item: Cleanup) {
  try {
    if (item.upload_id)
      await env.PAYMENT_PROOFS.resumeMultipartUpload(item.object_key, item.upload_id)
        .abort()
        .catch(() => undefined);
    await env.PAYMENT_PROOFS.delete(item.object_key);
  } catch (error) {
    console.error('data_export_cleanup_failed', {
      error: error instanceof Error ? error.name : 'unknown_error',
    });
  }
}

export async function buildExportPackage(
  env: NotificationBindings,
  job: ClaimedJob,
  zip: ZipStreamWriter,
  generatedAt: Date,
) {
  const rpc = <T>(name: string, payload: Record<string, unknown>) =>
    serviceRpc<T>(env, name, { p_job: job.id, p_lease: job.lease_id, ...payload });
  const wantsCsv = job.formats.includes('csv');
  let wantsXlsx = job.formats.includes('xlsx');
  let xlsxOmitted = false;
  let xlsxRows = 0;
  const sheetNames = new Set<string>();
  const sheets: XlsxSheet[] = [];
  const dictionary: string[][] = [];
  const results: DatasetResult[] = [];
  const checksums: string[] = [];
  const fileEntries: Array<Record<string, unknown>> = [];
  const warnings: string[] = [];
  const fileRefs: Array<{
    dataset: string;
    record: string;
    key: string | null;
    name: string | null;
    sha256: string | null;
  }> = [];

  const add = async (path: string, contents: Uint8Array | string) => {
    const bytes = typeof contents === 'string' ? encoder.encode(contents) : contents;
    await zip.add(path, bytes);
    checksums.push(`${await digest(bytes)}  ${path}`);
    return bytes.length;
  };

  for (const dataset of job.datasets) {
    const info = await rpc<{ columns: ExportColumn[]; count: number }>(
      'service_data_export_dataset_v1',
      {
        p_dataset: dataset.dataset,
      },
    );
    if (info.count > MAX_ROWS_PER_DATASET) throw new ExportFailure('dataset_too_large', false);
    const columns = info.columns;
    const csv: string[] = wantsCsv ? [csvHeader(columns)] : [];
    const rows: XlsxSheet['rows'] = [];
    let records = 0;
    let after: string | null = null;
    for (;;) {
      const page: PageItem[] = await rpc<PageItem[]>('service_data_export_page_v1', {
        p_dataset: dataset.dataset,
        p_after: after,
        p_limit: PAGE_SIZE,
      });
      for (const item of page) {
        records += 1;
        if (wantsCsv) csv.push(csvLine(columns, item.d));
        if (wantsXlsx) rows.push(columns.map((column) => xlsxCell(column, item.d[column.name])));
        if (item.f) fileRefs.push({ dataset: dataset.dataset, record: item.k, ...item.f });
      }
      if (records > MAX_ROWS_PER_DATASET) throw new ExportFailure('dataset_too_large', false);
      if (page.length < PAGE_SIZE) break;
      after = page[page.length - 1]!.k;
    }
    if (records !== info.count) warnings.push(`changed_during_export:${dataset.dataset}`);

    const csvPath = wantsCsv ? `datos/${dataset.dataset}.csv` : null;
    if (csvPath) await add(csvPath, csv.join(''));

    let sheet: string | null = null;
    if (wantsXlsx) {
      xlsxRows += records;
      if (xlsxRows > MAX_XLSX_ROWS) {
        wantsXlsx = false;
        xlsxOmitted = true;
        sheets.length = 0;
        warnings.push('xlsx_omitted_too_large');
      } else {
        sheet = uniqueSheetName(dataset.label_es, sheetNames);
        sheets.push({
          name: sheet,
          rows: [uniqueHeaders(columns).map(textCell), ...rows],
          tableName: `T_${dataset.dataset}`,
        });
      }
    }
    for (const column of columns)
      dictionary.push([dataset.label_es, columnLabel(column.name), column.name, column.type]);

    results.push({
      dataset: dataset.dataset,
      module: dataset.module,
      label: dataset.label_es,
      description: dataset.description_es,
      columns,
      records,
      expected: info.count,
      csv_path: csvPath,
      sheet,
      files: { listed: 0, included: 0, missing: 0, mismatched: 0, removed: 0 },
    });
  }

  // Original files: verified against the checksum recorded at upload. A missing or altered
  // object is reported in the manifest, never silently skipped.
  if (job.include_files) {
    for (const ref of fileRefs) {
      const result = results.find((item) => item.dataset === ref.dataset)!;
      result.files.listed += 1;
      if (!ref.key) {
        result.files.removed += 1;
        fileEntries.push({
          dataset: ref.dataset,
          record_id: ref.record,
          path: null,
          status: 'removed_by_retention',
        });
        continue;
      }
      const path = `archivos/${ref.dataset}/${safeZipComponent(ref.record)}/${safeZipComponent(ref.name ?? '', 'archivo')}`;
      const object = await env.PAYMENT_PROOFS.get(ref.key);
      if (!object) {
        result.files.missing += 1;
        fileEntries.push({
          dataset: ref.dataset,
          record_id: ref.record,
          path: null,
          status: 'missing',
        });
        continue;
      }
      const bytes = new Uint8Array(await object.arrayBuffer());
      const actual = await digest(bytes);
      const matches = !ref.sha256 || ref.sha256.toLowerCase() === actual;
      if (!matches) result.files.mismatched += 1;
      result.files.included += 1;
      await zip.add(path, bytes);
      checksums.push(`${actual}  ${path}`);
      fileEntries.push({
        dataset: ref.dataset,
        record_id: ref.record,
        path,
        size: bytes.length,
        sha256: actual,
        recorded_sha256: ref.sha256,
        status: matches ? 'verified' : 'checksum_mismatch',
      });
    }
  }

  const baseName = safeDownloadName(job.condominium_name ?? 'condominio');
  const xlsxPath = wantsXlsx && sheets.length ? `${baseName}-datos.xlsx` : null;
  if (xlsxPath) {
    const summarySheet: XlsxSheet = {
      name: uniqueSheetName('Resumen', sheetNames),
      rows: [
        [textCell('Información'), textCell('Registros')],
        ...results.map((item) => [
          textCell(item.label),
          { type: 'number' as const, value: item.records },
        ]),
      ],
      tableName: 'T_resumen',
    };
    const dictionarySheet: XlsxSheet = {
      name: uniqueSheetName('Diccionario', sheetNames),
      rows: [
        ['Hoja', 'Columna', 'Nombre técnico (CSV)', 'Tipo de dato'].map(textCell),
        ...dictionary.map((row) => row.map(textCell)),
      ],
      tableName: 'T_diccionario',
    };
    await add(xlsxPath, buildXlsx([summarySheet, dictionarySheet, ...sheets]));
  }

  const files = results.reduce(
    (total, item) => ({
      listed: total.listed + item.files.listed,
      included: total.included + item.files.included,
      missing: total.missing + item.files.missing,
      mismatched: total.mismatched + item.files.mismatched,
      removed: total.removed + item.files.removed,
    }),
    { listed: 0, included: 0, missing: 0, mismatched: 0, removed: 0 },
  );
  const generated = generatedAt.toISOString();
  const manifest = {
    format_version: FORMAT_VERSION,
    generated_at: generated,
    generator: 'Habitta',
    condominium: { id: job.condominium_id, name: job.condominium_name },
    scope: {
      kind: job.scope,
      origin: job.origin,
      modules: job.modules,
      period_from: job.period_from,
      period_to: job.period_to,
      period_applies_to: results
        .filter((item) => job.datasets.find((d) => d.dataset === item.dataset)?.period_filtered)
        .map((item) => item.dataset),
      formats: job.formats,
      include_files: job.include_files,
    },
    export_id: job.id,
    attempt: job.attempt,
    datasets: results.map((item) => ({
      dataset: item.dataset,
      module: item.module,
      label: item.label,
      description: item.description,
      records: item.records,
      expected_records: item.expected,
      consistent: item.records === item.expected,
      csv: item.csv_path,
      sheet: item.sheet,
      primary_key: item.columns.some((column) => column.name === 'id')
        ? ['id']
        : item.columns.filter((column) => column.name.endsWith('_id')).map((column) => column.name),
      columns: item.columns.map((column) => ({
        name: column.name,
        label: columnLabel(column.name),
        type: column.type,
        references:
          RELATIONS[column.name] ??
          (/_by$|^user_id$|_user_id$/.test(column.name) ? 'habitta_user' : undefined),
      })),
      files: item.files,
    })),
    files: { ...files, entries: fileEntries },
    integrity: {
      checksums_file: 'SHA256SUMS.txt',
      monetary_values:
        'exact decimal text from the database, never converted to binary floating point',
      timestamps: 'ISO 8601 in UTC',
      warnings,
    },
    excluded: [
      'passwords, tokens, keys and credentials',
      'storage locations and idempotency keys',
      'Habitta internal configuration',
      'information of any other condominium',
    ],
  };
  await add(
    'LEEME.txt',
    readme({
      condominiumName: job.condominium_name ?? 'Condominio',
      generatedAt: generated,
      periodFrom: job.period_from,
      periodTo: job.period_to,
      formats: job.formats,
      includeFiles: job.include_files,
      xlsxOmitted,
      xlsxPath,
      datasets: results,
    }),
  );
  await add('manifest.json', `${JSON.stringify(manifest, null, 2)}\n`);
  await zip.add('SHA256SUMS.txt', encoder.encode(`${checksums.join('\n')}\n`));
  await zip.finish();

  return {
    fileName: `${baseName}-datos-${generated.slice(0, 10).replace(/-/g, '')}.zip`,
    summary: {
      format_version: FORMAT_VERSION,
      records: results.reduce((total, item) => total + item.records, 0),
      datasets: results.length,
      files: {
        listed: files.listed,
        included: files.included,
        missing: files.missing,
        mismatched: files.mismatched,
        removed: files.removed,
      },
      xlsx: xlsxPath !== null,
      xlsx_omitted: xlsxOmitted,
      warnings,
    },
  };
}

async function processJob(env: NotificationBindings, job: ClaimedJob) {
  const generatedAt = new Date();
  const objectKey = `exports/${job.condominium_id}/${job.id}/${safeDownloadName(job.condominium_name ?? 'condominio')}-${job.attempt}.zip`;
  let upload: R2MultipartUpload | null = null;
  try {
    upload = await env.PAYMENT_PROOFS.createMultipartUpload(objectKey, {
      httpMetadata: { contentType: 'application/zip' },
    });
    await serviceRpc(env, 'service_record_data_export_upload_v1', {
      p_job: job.id,
      p_lease: job.lease_id,
      p_object_key: objectKey,
      p_upload_id: upload.uploadId,
    });
    const sink = new MultipartSink(upload);
    const zip = new ZipStreamWriter(sink.write, generatedAt);
    const built = await buildExportPackage(env, job, zip, generatedAt);
    await sink.complete();
    await serviceRpc(env, 'service_complete_data_export_job_v1', {
      p_job: job.id,
      p_lease: job.lease_id,
      p_object_key: objectKey,
      p_file_name: built.fileName,
      p_byte_size: sink.total,
      p_sha256: sink.hash.digestHex(),
      p_summary: built.summary,
    });
  } catch (error) {
    const failure =
      error instanceof ExportFailure
        ? error
        : error instanceof Error && /^zip_/.test(error.message)
          ? new ExportFailure(error.message, false)
          : new ExportFailure('export_generation_failed', true);
    console.error('data_export_failed', { job: job.id, code: failure.code });
    if (upload) await upload.abort().catch(() => undefined);
    try {
      await serviceRpc(env, 'service_fail_data_export_job_v1', {
        p_job: job.id,
        p_lease: job.lease_id,
        p_error_code: failure.code,
        p_retryable: failure.retryable,
      });
    } catch {
      // The lease is gone or the database is unreachable: the lease expires and the next claim
      // retries the job (or gives up after three attempts) and aborts the recorded upload.
    }
  }
}

async function expireDataExports(env: NotificationBindings) {
  const expired = await serviceRpc<Array<{ job_id: string; object_key: string }>>(
    env,
    'service_list_expired_data_exports_v1',
    { p_limit: 25 },
  );
  for (const item of expired) {
    try {
      await env.PAYMENT_PROOFS.delete(item.object_key);
      await serviceRpc(env, 'service_mark_data_export_expired_v1', { p_job: item.job_id });
    } catch (error) {
      console.error('data_export_expiry_failed', {
        job: item.job_id,
        error: error instanceof Error ? error.name : 'unknown_error',
      });
    }
  }
}

export async function runDataExports(env: NotificationBindings, now = new Date()) {
  const step = async (name: string, action: () => Promise<unknown>) => {
    try {
      await action();
    } catch (error) {
      console.error('data_export_step_failed', {
        step: name,
        error: error instanceof Error ? error.message.slice(0, 80) : 'unknown_error',
      });
    }
  };
  await step('schedules', () =>
    serviceRpc(env, 'service_enqueue_due_data_export_schedules_v1', { p_now: now.toISOString() }),
  );
  await step('expiry', () => expireDataExports(env));
  await step('generate', async () => {
    const claim = await serviceRpc<{ job: ClaimedJob | null; cleanup: Cleanup[] }>(
      env,
      'service_claim_data_export_job_v1',
      {},
    );
    for (const item of claim?.cleanup ?? []) await cleanupObject(env, item);
    if (claim?.job) await processJob(env, claim.job);
  });
}
