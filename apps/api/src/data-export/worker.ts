// Generates condominium data exports from the scheduled handler. Postgres decides everything that
// matters (who may export, which condominium, which rows and columns, leases, retries, expiry);
// this file only streams the package to private R2 and reports back.
import { Deflater } from '../documents/deflate';
import { XlsxWorkbook, type XlsxSheetWriter } from '../documents/xlsx';
import { ServiceRpcError, serviceRpc } from '../notifications/worker';
import type { NotificationBindings } from '../notifications/types';
import {
  FORMAT_VERSION,
  csvHeader,
  csvLine,
  readme,
  safeDownloadName,
  type DatasetResult,
  type ExportColumn,
  type ExportRow,
} from './format';
import {
  DATASET_DESCRIPTIONS_EN,
  WORDING,
  columnHeading,
  datasetView,
  localWallClock,
  say,
  type ExportLanguage,
  type ViewColumn,
} from './presentation';
import { Sha256, ZipStreamWriter, safeZipComponent } from './zip-stream';

const PAGE_SIZE = 500;
const MAX_ROWS_PER_DATASET = 100_000;
const MAX_XLSX_ROWS = 60_000;
// R2 multipart: every part but the last must have the same size, of at least 5 MiB.
const PART_SIZE = 8 * 1024 * 1024;

type ClaimedDataset = {
  dataset: string;
  module: string;
  label_es: string;
  label_en?: string;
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
  condominium_timezone?: string | null;
  language?: ExportLanguage;
  /** Accepted when the export was requested: CSV instead of a workbook that would not fit. */
  csv_fallback?: boolean;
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
  /** Display labels of the row's references, resolved by the database in this condominium. */
  l?: Record<string, string> | null;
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

/** A time zone Intl accepts, or null (times are then shown in UTC). */
const validTimeZone = (value: string | null | undefined) => {
  if (!value) return null;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return value;
  } catch {
    return null;
  }
};

// Two technical columns can read the same in words; the second one names its source.
const uniqueHeadings = (columns: ViewColumn[]) => {
  const seen = new Map<string, number>();
  for (const column of columns) seen.set(column.header, (seen.get(column.header) ?? 0) + 1);
  const used = new Set<string>();
  return columns.map((column) => {
    let header = column.header;
    if ((seen.get(header) ?? 0) > 1 && used.has(header)) header = `${header} (${column.source})`;
    used.add(header);
    return header;
  });
};

// R2 appends its numeric error code to the binding's message ("... (10024)"). NoSuchUpload
// (10024) means the multipart upload no longer exists: it was completed, aborted or expired, so
// nothing can complete it any more. Any other failure leaves its state unknown.
const NO_SUCH_UPLOAD = /\(10024\)\s*$/;
const uploadIsGone = (error: unknown) =>
  error instanceof Error && NO_SUCH_UPLOAD.test(error.message);

/**
 * Deletes an orphan object and settles its reference. The reference (and its upload id) is
 * forgotten only when R2 confirms both that the multipart upload can no longer be completed and
 * that the key is gone:
 *  - abort() resolved (the upload is aborted) or failed with NoSuchUpload (already completed,
 *    aborted or expired): an expired run of the export can no longer complete it, so a delete
 *    followed by a head() that finds nothing is final;
 *  - abort() failed in any other way (transient or unknown): the upload may still be live and a
 *    run whose lease expired could complete it after our delete. The key is deleted anyway (an
 *    object that was already completed goes), but the reference stays queued, with its upload
 *    id, as abort_unconfirmed, and the whole sequence is retried later.
 * Keys of valid exports are never leased (data_export_take_orphans) and the settle RPC refuses
 * to forget them. Every step is idempotent, so a retry or a concurrent cleanup is harmless.
 */
export async function cleanupObject(env: NotificationBindings, item: Cleanup) {
  const unsettled = async (
    code: 'abort_unconfirmed' | 'delete_failed' | 'object_still_present',
  ) => {
    await serviceRpc(env, 'service_settle_data_export_orphan_v1', {
      p_object_key: item.object_key,
      p_deleted: false,
      p_error: code,
    }).catch(() => undefined);
    return false;
  };

  let uploadClosed = true;
  if (item.upload_id) {
    try {
      await env.PAYMENT_PROOFS.resumeMultipartUpload(item.object_key, item.upload_id).abort();
    } catch (error) {
      if (!uploadIsGone(error)) {
        uploadClosed = false;
        console.error('data_export_cleanup_abort_unconfirmed', { cause: describeError(error) });
      }
    }
  }
  try {
    await env.PAYMENT_PROOFS.delete(item.object_key);
  } catch (error) {
    console.error('data_export_cleanup_failed', { cause: describeError(error) });
    return unsettled(uploadClosed ? 'delete_failed' : 'abort_unconfirmed');
  }
  if (!uploadClosed) return unsettled('abort_unconfirmed');
  try {
    if ((await env.PAYMENT_PROOFS.head(item.object_key)) !== null)
      return unsettled('object_still_present');
  } catch (error) {
    console.error('data_export_cleanup_failed', { cause: describeError(error) });
    return unsettled('delete_failed');
  }
  await serviceRpc(env, 'service_settle_data_export_orphan_v1', {
    p_object_key: item.object_key,
    p_deleted: true,
  });
  return true;
}

export type DatasetInfo = { columns: ExportColumn[]; count: number };
/** What the package will contain, decided before anything is written to R2. */
export type ExportPlan = {
  infos: DatasetInfo[];
  total: number;
  xlsx: boolean;
  csv: boolean;
  /** CSV delivered instead of a workbook that would not fit, as accepted by the requester. */
  csvFallback: boolean;
  xlsxOmitted: boolean;
};

/**
 * Counts every dataset first. A workbook only fits up to MAX_XLSX_ROWS rows in all; beyond that
 * the data goes as CSV when CSV was requested too, or when the requester accepted it in advance.
 * Otherwise the export fails with a clear reason instead of finishing without its data.
 */
export async function planExport(env: NotificationBindings, job: ClaimedJob): Promise<ExportPlan> {
  const infos: DatasetInfo[] = [];
  for (const dataset of job.datasets) {
    const info = await serviceRpc<DatasetInfo>(env, 'service_data_export_dataset_v1', {
      p_job: job.id,
      p_lease: job.lease_id,
      p_dataset: dataset.dataset,
    });
    if (info.count > MAX_ROWS_PER_DATASET) throw new ExportFailure('dataset_too_large', false);
    infos.push(info);
  }
  const total = infos.reduce((sum, info) => sum + info.count, 0);
  const wantsXlsx = job.formats.includes('xlsx');
  const wantsCsv = job.formats.includes('csv');
  const fits = total <= MAX_XLSX_ROWS;
  if (wantsXlsx && !fits && !wantsCsv && !job.csv_fallback)
    throw new ExportFailure('xlsx_too_large', false);
  return {
    infos,
    total,
    xlsx: wantsXlsx && fits,
    csv: wantsCsv || (wantsXlsx && !fits),
    csvFallback: wantsXlsx && !fits && !wantsCsv,
    xlsxOmitted: wantsXlsx && !fits,
  };
}

export async function buildExportPackage(
  env: NotificationBindings,
  job: ClaimedJob,
  zip: ZipStreamWriter,
  generatedAt: Date,
  givenPlan?: ExportPlan,
) {
  const rpc = <T>(name: string, payload: Record<string, unknown>) =>
    serviceRpc<T>(env, name, { p_job: job.id, p_lease: job.lease_id, ...payload });
  const plan = givenPlan ?? (await planExport(env, job));
  const wantsCsv = plan.csv;
  const language: ExportLanguage = job.language === 'en' ? 'en' : 'es';
  const timeZone = validTimeZone(job.condominium_timezone);
  const condominiumName = job.condominium_name ?? say(WORDING.condominium, language);
  // The workbook is written sheet by sheet as pages arrive, compressed in memory; it is dropped
  // (with a warning) if the data outgrows what Excel can open comfortably.
  let workbook: XlsxWorkbook | null = plan.xlsx
    ? new XlsxWorkbook({
        title: `${say(WORDING.workbookTitle, language)} ${condominiumName}`,
        subject: language === 'en' ? 'Habitta data export' : 'Exportación de datos de Habitta',
        created: generatedAt,
      })
    : null;
  const warnings0: string[] = [];
  let xlsxOmitted = plan.xlsxOmitted;
  if (plan.xlsxOmitted)
    warnings0.push(plan.csvFallback ? 'csv_fallback_used' : 'xlsx_omitted_too_large');
  let xlsxRows = 0;
  const dictionary: string[][] = [];
  const results: DatasetResult[] = [];
  const checksums: string[] = [];
  const fileEntries: Array<Record<string, unknown>> = [];
  const warnings: string[] = warnings0;
  const fileRefs: Array<{
    dataset: string;
    record: string;
    key: string | null;
    name: string | null;
    sha256: string | null;
  }> = [];
  // Every sheet names the condominium, when and how it was generated, the period and the clock.
  const generatedLocal = localWallClock(generatedAt.toISOString(), timeZone);
  const stamp =
    language === 'en'
      ? `${generatedLocal.slice(0, 10)} ${generatedLocal.slice(11, 16)}`
      : `${generatedLocal.slice(8, 10)}/${generatedLocal.slice(5, 7)}/${generatedLocal.slice(0, 4)} ${generatedLocal.slice(11, 16)}`;
  const subtitle = [
    condominiumName,
    `${say(WORDING.generated, language)} ${stamp}${timeZone ? ` (${timeZone})` : ' UTC'} ${say(WORDING.byHabitta, language)} · ${
      job.period_from
        ? `${say(WORDING.period, language)}: ${job.period_from} – ${job.period_to}`
        : say(WORDING.fullHistory, language)
    } · ${timeZone ? `${say(WORDING.timeZone, language)} (${timeZone})` : say(WORDING.utc, language)}`,
  ];
  // Rows added while the export runs can still push the workbook over the limit: without CSV in
  // the package that attempt fails (and the retry plans again), it never succeeds without data.
  const omitXlsx = () => {
    if (!wantsCsv) throw new ExportFailure('xlsx_too_large', true);
    workbook = null;
    xlsxOmitted = true;
    warnings.push('xlsx_omitted_too_large');
  };

  const add = async (path: string, contents: Uint8Array | string) => {
    const bytes = typeof contents === 'string' ? encoder.encode(contents) : contents;
    await zip.add(path, bytes);
    checksums.push(`${await digest(bytes)}  ${path}`);
    return bytes.length;
  };

  for (const [position, dataset] of job.datasets.entries()) {
    const info = plan.infos[position]!;
    const columns = info.columns;
    // CSV goes straight into a deflate stream, hashed as it is written: never held as text.
    const csvHash = new Sha256();
    const csv = wantsCsv ? new Deflater('deflate-raw', (bytes) => csvHash.update(bytes)) : null;
    if (csv) await csv.write(csvHeader(columns));
    if (workbook && xlsxRows + info.count > MAX_XLSX_ROWS) omitXlsx();
    // The workbook's view: readable headings, names for references, codes in words.
    const view = datasetView(dataset.dataset, columns, language, timeZone);
    const headers = uniqueHeadings(view.columns);
    const title = language === 'en' ? (dataset.label_en ?? dataset.label_es) : dataset.label_es;
    const description =
      language === 'en'
        ? (DATASET_DESCRIPTIONS_EN[dataset.dataset] ?? dataset.description_es)
        : dataset.description_es;
    let sheet: XlsxSheetWriter | null = workbook
      ? (workbook as XlsxWorkbook).sheet(
          title,
          view.columns.map((column, index) => ({ header: headers[index]!, kind: column.kind })),
          {
            title,
            subtitle: [description, ...subtitle],
            order: position + 2,
            landscape: view.columns.length > 6,
          },
        )
      : null;
    // Labels are only worth resolving when a workbook is written.
    const references =
      sheet && Object.keys(view.references).length ? { p_refs: view.references } : {};
    let records = 0;
    let after: string | null = null;
    for (;;) {
      const page: PageItem[] = await rpc<PageItem[]>('service_data_export_page_v1', {
        p_dataset: dataset.dataset,
        p_after: after,
        p_limit: PAGE_SIZE,
        ...references,
      });
      for (const item of page) {
        records += 1;
        if (csv) await csv.write(csvLine(columns, item.d));
        if (sheet) {
          xlsxRows += 1;
          if (xlsxRows > MAX_XLSX_ROWS) {
            sheet = null;
            omitXlsx();
          } else {
            const labels = item.l ?? {};
            await sheet.addRow(
              view.columns.map((column) => column.value(item.d, labels)),
              undefined,
              view.columns.map((column) => ({ currency: column.currency?.(item.d) ?? null })),
            );
          }
        }
        if (item.f) fileRefs.push({ dataset: dataset.dataset, record: item.k, ...item.f });
      }
      if (records > MAX_ROWS_PER_DATASET) throw new ExportFailure('dataset_too_large', false);
      if (page.length < PAGE_SIZE) break;
      after = page[page.length - 1]!.k;
    }
    if (records !== info.count) warnings.push(`changed_during_export:${dataset.dataset}`);

    const csvPath = csv ? `datos/${dataset.dataset}.csv` : null;
    if (csv && csvPath) {
      await zip.addPrepared(csvPath, await csv.close());
      checksums.push(`${csvHash.digestHex()}  ${csvPath}`);
    }
    if (sheet) await sheet.close();

    // Every technical column is listed; the ones the workbook leaves out say where to find them.
    const shown = new Map(view.columns.map((column, index) => [column.source, index]));
    for (const column of columns) {
      const index = shown.get(column.name);
      dictionary.push([
        title,
        index === undefined ? '—' : headers[index]!,
        column.name,
        column.type,
        index === undefined
          ? language === 'en'
            ? 'Only in the CSV (technical identifier).'
            : 'Solo en el CSV (identificador técnico).'
          : view.columns[index]!.shows,
      ]);
    }

    results.push({
      dataset: dataset.dataset,
      module: dataset.module,
      label: title,
      description,
      columns,
      records,
      expected: info.count,
      csv_path: csvPath,
      sheet: sheet ? sheet.name : null,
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

  // A workbook dropped part way names no sheets in the manifest or the guide.
  if (xlsxOmitted) for (const item of results) item.sheet = null;
  const baseName = safeDownloadName(job.condominium_name ?? 'condominio');
  const finalWorkbook = workbook as XlsxWorkbook | null;
  const xlsxPath = finalWorkbook && finalWorkbook.sheetCount ? `${baseName}-datos.xlsx` : null;
  if (finalWorkbook && xlsxPath) {
    const w = (text: readonly [string, string]) => say(text, language);
    const summary = finalWorkbook.sheet(
      w(WORDING.summarySheet),
      [
        { header: w(WORDING.information) },
        { header: w(WORDING.description) },
        { header: w(WORDING.records), kind: 'integer' },
        { header: w(WORDING.sheet) },
      ],
      { title: w(WORDING.summaryTitle), subtitle, order: 0 },
    );
    for (const item of results)
      await summary.addRow([item.label, item.description, item.records, item.sheet ?? '']);
    await summary.addRow(
      [w(WORDING.total), '', results.reduce((total, item) => total + item.records, 0), ''],
      'total',
    );
    await summary.close();
    const glossary = finalWorkbook.sheet(
      w(WORDING.dictionarySheet),
      [
        { header: w(WORDING.sheet) },
        { header: w(WORDING.column) },
        { header: w(WORDING.technical) },
        { header: w(WORDING.type) },
        { header: w(WORDING.shows) },
      ],
      { title: w(WORDING.dictionaryTitle), subtitle, order: 1, landscape: true },
    );
    for (const entry of dictionary) await glossary.addRow(entry);
    await glossary.close();
    await add(xlsxPath, await finalWorkbook.finish());
  }

  // What the package really carries. A finished export always has its tabular data.
  const deliveredFormats = [...(xlsxPath ? ['xlsx'] : []), ...(wantsCsv ? ['csv'] : [])];
  if (!deliveredFormats.length) throw new ExportFailure('xlsx_too_large', false);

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
      delivered_formats: deliveredFormats,
      csv_fallback_accepted: job.csv_fallback === true,
      csv_fallback_used: plan.csvFallback,
      include_files: job.include_files,
      language,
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
        label: columnHeading(item.dataset, column.name, language),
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
      timestamps:
        'ISO 8601 in UTC in the CSV; the workbook shows them in the condominium time zone',
      workbook:
        'readable view: names instead of identifiers, codes in words; the CSV keeps identifiers and codes',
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
    language === 'en' ? 'README.txt' : 'LEEME.txt',
    readme({
      condominiumName,
      language,
      timeZone,
      generatedAt: generated,
      periodFrom: job.period_from,
      periodTo: job.period_to,
      formats: deliveredFormats,
      csvFallback: plan.csvFallback,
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
      formats: deliveredFormats,
      csv_fallback: plan.csvFallback,
      warnings,
    },
  };
}

export const describeError = (error: unknown) => {
  if (error instanceof ServiceRpcError)
    return { type: error.name, rpc: error.rpc, status: error.status, code: error.code };
  if (error instanceof Error)
    return { type: error.name, message: error.message.replace(/\s+/g, ' ').slice(0, 160) };
  return { type: typeof error };
};

async function processJob(env: NotificationBindings, job: ClaimedJob) {
  const generatedAt = new Date();
  const objectKey = `exports/${job.condominium_id}/${job.id}/${safeDownloadName(job.condominium_name ?? 'condominio')}-${job.attempt}.zip`;
  let upload: R2MultipartUpload | null = null;
  let completed = false;
  const record = (uploadId: string | null) =>
    serviceRpc(env, 'service_record_data_export_upload_v1', {
      p_job: job.id,
      p_lease: job.lease_id,
      p_object_key: objectKey,
      p_upload_id: uploadId,
    });
  try {
    // Decided before anything exists in R2: an export that cannot deliver its data fails here.
    const plan = await planExport(env, job);
    // The key is recorded before the upload exists, and again with the upload's id, so every
    // object this attempt may create is traceable whatever happens next.
    await record(null);
    upload = await env.PAYMENT_PROOFS.createMultipartUpload(objectKey, {
      httpMetadata: { contentType: 'application/zip' },
    });
    await record(upload.uploadId);
    const sink = new MultipartSink(upload);
    const zip = new ZipStreamWriter(sink.write, generatedAt);
    const built = await buildExportPackage(env, job, zip, generatedAt, plan);
    await sink.complete();
    completed = true;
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
    // The original exception is logged (its class, our own message or the RPC status and code),
    // never row data: a bare "export_generation_failed" hid the cause of every failed attempt.
    console.error('data_export_failed', {
      job: job.id,
      attempt: job.attempt,
      code: failure.code,
      cause: describeError(error),
    });
    // A completed object is never deleted here: if its completion was in fact recorded the
    // export is valid; if not, the failure below hands it to the orphan queue for deletion.
    if (upload && !completed) await upload.abort().catch(() => undefined);
    try {
      await serviceRpc(env, 'service_fail_data_export_job_v1', {
        p_job: job.id,
        p_lease: job.lease_id,
        p_error_code: failure.code,
        p_retryable: failure.retryable,
      });
    } catch {
      // The lease is gone (the export may have completed after all) or the database is
      // unreachable: the next claim moves the recorded key to the orphan queue and retries.
    }
  }
}

async function expireDataExports(env: NotificationBindings) {
  const expired = await serviceRpc<Array<{ job_id: string; object_key: string }>>(
    env,
    'service_list_expired_data_exports_v1',
    { p_limit: 25 },
  );
  for (const item of expired ?? []) {
    try {
      await env.PAYMENT_PROOFS.delete(item.object_key);
      await serviceRpc(env, 'service_mark_data_export_expired_v1', { p_job: item.job_id });
    } catch (error) {
      console.error('data_export_expiry_failed', { job: item.job_id, cause: describeError(error) });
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
        cause: describeError(error),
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
    for (const item of claim?.cleanup ?? [])
      // A deletion that could not be confirmed stays leased in the queue and is retried.
      await cleanupObject(env, item).catch((error: unknown) =>
        console.error('data_export_cleanup_unconfirmed', { cause: describeError(error) }),
      );
    if (claim?.job) await processJob(env, claim.job);
  });
}
