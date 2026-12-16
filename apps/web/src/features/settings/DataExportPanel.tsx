import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Badge, Button, Field, Surface } from '../../components/ui';
import { DocumentDownloadError, fetchDocument, saveBlob } from '../../lib/document-download';
import { supabase } from '../../supabase';
import './data-export-panel.css';

/*
 * BDR: the condominium's own copy of its information, for every plan including the free pilot.
 * The database decides who may export (condominium administration or the organization owner),
 * which rows leave and for how long the download stays available; this panel only asks.
 */
type Dataset = {
  dataset: string;
  label: string;
  description: string;
  has_files: boolean;
  period_filtered: boolean;
};
type ModuleOption = { module: string; datasets: Dataset[] };
type ExportLanguage = 'es' | 'en';
const LANGUAGE_LABELS: Record<ExportLanguage, string> = { es: 'Español', en: 'Inglés' };

type ExportJob = {
  id: string;
  origin: 'manual' | 'scheduled';
  scope: 'full' | 'custom';
  modules: string[];
  formats: string[];
  include_files: boolean;
  language?: ExportLanguage;
  csv_fallback?: boolean;
  period_from: string | null;
  period_to: string | null;
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'expired';
  attempts: number;
  file_name: string | null;
  byte_size: number | null;
  sha256: string | null;
  summary: {
    records?: number;
    files?: { included?: number; missing?: number; mismatched?: number };
    xlsx_omitted?: boolean;
    /** Formats the package really carries. */
    formats?: string[];
    /** CSV delivered instead of a workbook over the limit, as accepted when requested. */
    csv_fallback?: boolean;
  };
  error_code: string | null;
  created_at: string;
  finished_at: string | null;
  expires_at: string | null;
  requested_by_name: string | null;
  downloadable: boolean;
};
type Schedule = {
  active: boolean;
  frequency: 'weekly' | 'monthly';
  day_of_week: number | null;
  day_of_month: number | null;
  modules: string[];
  formats: string[];
  include_files: boolean;
  language?: ExportLanguage;
  csv_fallback?: boolean;
  next_run_at: string | null;
  suspended_reason: string | null;
};
type Overview = {
  modules: ModuleOption[];
  link_days: number;
  schedule: Schedule | null;
  jobs: ExportJob[];
};

export const MODULE_LABELS: Record<string, string> = {
  estructura: 'Condominio, edificios y unidades',
  personas: 'Propietarios, residentes e inquilinos',
  cuentas_por_cobrar: 'Cuotas y estados de cuenta',
  pagos: 'Pagos, recibos y comprobantes',
  convenios: 'Convenios de pago',
  gastos: 'Gastos, proveedores y soportes',
  tesoreria: 'Tesorería y conciliaciones',
  presupuestos: 'Presupuestos',
  comunicaciones: 'Anuncios y solicitudes',
  documentos: 'Documentos',
  gobernanza: 'Votaciones y asambleas',
  auditoria: 'Historial de auditoría',
};

const STATUS: Record<
  ExportJob['status'],
  { label: string; tone: 'neutral' | 'success' | 'info' | 'warning' }
> = {
  queued: { label: 'En cola', tone: 'info' },
  running: { label: 'Preparando', tone: 'info' },
  succeeded: { label: 'Lista', tone: 'success' },
  failed: { label: 'No se pudo preparar', tone: 'warning' },
  cancelled: { label: 'Cancelada', tone: 'neutral' },
  expired: { label: 'Vencida', tone: 'neutral' },
};

const ERRORS: Record<string, string> = {
  dataset_too_large:
    'Hay demasiados registros para una sola exportación. Elige menos módulos o un periodo más corto.',
  permission_revoked: 'Quien la pidió ya no tiene permiso para exportar este condominio.',
  attempts_exhausted: 'Falló tres veces seguidas. Escríbenos desde Soporte si vuelve a ocurrir.',
  export_generation_failed: 'Ocurrió un error al prepararla. Vuelve a intentarlo.',
  xlsx_too_large:
    'El Excel superaría las 60.000 filas y no se aceptó recibir los datos en CSV. Pídela de nuevo con CSV, o marca la opción de recibirla en CSV si el Excel no cabe.',
};

const WEEKDAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];

const formatDate = (value: string | null, withTime = false) =>
  value
    ? new Date(value).toLocaleString('es-VE', {
        dateStyle: 'medium',
        ...(withTime ? { timeStyle: 'short' as const } : {}),
      })
    : '—';
const formatSize = (bytes: number | null) => {
  if (bytes === null) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

export function friendlyExportError(error: { message?: string; hint?: string; code?: string }) {
  // 23505: two requests at the same instant; the database keeps only one in progress.
  if (error.hint === 'export_in_progress' || error.code === '23505')
    return 'Ya hay una exportación en preparación para este condominio. Podrás pedir otra cuando termine; la verás en el historial.';
  if (error.hint === 'export_daily_limit')
    return 'Alcanzaste el límite de 5 exportaciones en 24 horas para este condominio. Vuelve a intentarlo más tarde o descarga una de las exportaciones disponibles en el historial.';
  if (error.hint === 'export_not_queued')
    return 'Esa exportación ya empezó a prepararse y no se puede cancelar.';
  if (error.code === '42501')
    return 'Solo la administración del condominio puede exportar sus datos.';
  if (error.code === '22023')
    return 'Revisa las opciones elegidas: falta un módulo, un formato o el periodo no es válido.';
  return 'No se pudo completar la solicitud. Vuelve a intentarlo.';
}

const STUCK_MINUTES = 10;

/** Where a pending export is, in words: queued since when, or which attempt is running. */
export function jobProgress(
  job: Pick<ExportJob, 'status' | 'attempts' | 'created_at'>,
  now = Date.now(),
) {
  const minutes = Math.floor((now - new Date(job.created_at).getTime()) / 60_000);
  if (job.status === 'running')
    return `Preparando el archivo${job.attempts > 1 ? ` · intento ${job.attempts} de 3` : ''}. Esta página se actualiza sola.`;
  if (minutes >= STUCK_MINUTES)
    return `Lleva ${minutes} minutos en cola. Si no avanza pronto, escríbenos desde Soporte de Habitta.`;
  return 'En cola: empezará a prepararse en los próximos minutos. Esta página se actualiza sola.';
}

export function describeJob(job: ExportJob) {
  const scope =
    job.scope === 'full'
      ? 'Completa'
      : job.modules.map((module) => MODULE_LABELS[module] ?? module).join(', ');
  const formats = job.formats.map((format) => (format === 'xlsx' ? 'Excel' : 'CSV')).join(' + ');
  const period = job.period_from ? ` · del ${job.period_from} al ${job.period_to}` : '';
  const language = job.language === 'en' ? ' · en inglés' : '';
  return `${scope} · ${formats}${job.include_files ? ' + archivos' : ''}${period}${language}`;
}

export function DataExportPanel({
  condominiumId,
  session,
}: {
  condominiumId: string;
  session: Session;
}) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [loadError, setLoadError] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [scope, setScope] = useState<'full' | 'custom'>('full');
  const [modules, setModules] = useState<string[]>([]);
  const [formats, setFormats] = useState<string[]>(['xlsx', 'csv']);
  const [includeFiles, setIncludeFiles] = useState(true);
  const [language, setLanguage] = useState<ExportLanguage>('es');
  const [csvFallback, setCsvFallback] = useState(false);
  const [periodFrom, setPeriodFrom] = useState('');
  const [periodTo, setPeriodTo] = useState('');
  const [downloading, setDownloading] = useState<{ id: string; percent: number | null } | null>(
    null,
  );
  const [schedule, setSchedule] = useState({
    active: false,
    frequency: 'monthly' as 'weekly' | 'monthly',
    day: 1,
    modules: [] as string[],
    formats: ['xlsx', 'csv'],
    includeFiles: true,
    language: 'es' as ExportLanguage,
    csvFallback: false,
  });
  const scopeRef = useRef(condominiumId);
  scopeRef.current = condominiumId;

  const load = useCallback(async () => {
    if (typeof supabase?.rpc !== 'function') return;
    const requested = condominiumId;
    const { data, error: rpcError } = await supabase.rpc(
      'get_condominium_data_export_overview_v1',
      {
        p_condominium: requested,
      },
    );
    if (scopeRef.current !== requested) return;
    if (rpcError || !data) {
      setLoadError(
        rpcError?.code === '42501'
          ? 'Solo la administración del condominio puede exportar sus datos.'
          : 'No se pudo cargar el historial de exportaciones.',
      );
      return;
    }
    const next = data as Overview;
    setLoadError('');
    setOverview(next);
    if (next.schedule)
      setSchedule({
        active: next.schedule.active,
        frequency: next.schedule.frequency,
        day:
          (next.schedule.frequency === 'weekly'
            ? next.schedule.day_of_week
            : next.schedule.day_of_month) ?? 1,
        modules: next.schedule.modules,
        formats: next.schedule.formats,
        includeFiles: next.schedule.include_files,
        language: next.schedule.language ?? 'es',
        csvFallback: next.schedule.csv_fallback ?? false,
      });
  }, [condominiumId]);

  useEffect(() => {
    setOverview(null);
    void load();
  }, [load]);

  // While something is being prepared, the history refreshes itself.
  const pending = overview?.jobs.some((job) => job.status === 'queued' || job.status === 'running');
  useEffect(() => {
    if (!pending) return undefined;
    const timer = window.setInterval(() => void load(), 15_000);
    return () => window.clearInterval(timer);
  }, [pending, load]);

  const allModules = useMemo(() => overview?.modules.map((item) => item.module) ?? [], [overview]);
  const toggle = (list: string[], value: string) =>
    list.includes(value) ? list.filter((item) => item !== value) : [...list, value];

  const request = async (event: FormEvent) => {
    event.preventDefault();
    setMessage('');
    setError('');
    if (!formats.length) return setError('Elige al menos un formato.');
    if (scope === 'custom' && !modules.length) return setError('Elige al menos un módulo.');
    if ((periodFrom && !periodTo) || (!periodFrom && periodTo))
      return setError('Indica las dos fechas del periodo o deja ambas vacías.');
    setBusy(true);
    const { error: rpcError } = await supabase!.rpc('request_condominium_data_export_v1', {
      p_condominium: condominiumId,
      p_scope: scope,
      p_modules: scope === 'full' ? null : modules,
      p_formats: formats,
      p_include_files: includeFiles,
      p_period_from: scope === 'custom' && periodFrom ? periodFrom : null,
      p_period_to: scope === 'custom' && periodTo ? periodTo : null,
      p_language: language,
      p_csv_fallback: !formats.includes('csv') && formats.includes('xlsx') && csvFallback,
    });
    setBusy(false);
    if (rpcError) {
      setError(friendlyExportError(rpcError));
      // The history shows the export in progress (or the ones that count for the limit).
      return void load();
    }
    setMessage(
      'Exportación en cola. Se prepara en segundo plano y aparecerá abajo cuando esté lista para descargar.',
    );
    await load();
  };

  const cancel = async (job: ExportJob) => {
    const { error: rpcError } = await supabase!.rpc('cancel_condominium_data_export_v1', {
      p_job: job.id,
    });
    if (rpcError)
      setError(
        rpcError.hint === 'export_not_queued'
          ? friendlyExportError(rpcError)
          : 'Solo se puede cancelar una exportación que todavía está en cola.',
      );
    await load();
  };

  const download = async (job: ExportJob) => {
    setError('');
    setDownloading({ id: job.id, percent: null });
    try {
      const { blob, fileName } = await fetchDocument(
        `/v1/condominiums/${condominiumId}/data-exports/${job.id}/download`,
        session,
        {
          fallbackName: job.file_name ?? 'habitta-datos.zip',
          onProgress: ({ received, total }) =>
            setDownloading({
              id: job.id,
              percent: total ? Math.round((received / total) * 100) : null,
            }),
        },
      );
      saveBlob(blob, job.file_name ?? fileName);
    } catch (downloadError) {
      setError(
        downloadError instanceof DocumentDownloadError && downloadError.status === 410
          ? 'Esta descarga venció. Prepara una nueva exportación.'
          : downloadError instanceof Error
            ? downloadError.message
            : 'No se pudo descargar la exportación.',
      );
    } finally {
      setDownloading(null);
      await load();
    }
  };

  // A failed export is asked for again with exactly the same options.
  const retry = async (job: ExportJob) => {
    setMessage('');
    setError('');
    setBusy(true);
    const { error: rpcError } = await supabase!.rpc('request_condominium_data_export_v1', {
      p_condominium: condominiumId,
      p_scope: job.scope,
      p_modules: job.scope === 'full' ? null : job.modules,
      p_formats: job.formats,
      p_include_files: job.include_files,
      p_period_from: job.period_from,
      p_period_to: job.period_to,
      p_language: job.language ?? 'es',
      p_csv_fallback: job.csv_fallback ?? false,
    });
    setBusy(false);
    if (rpcError) {
      setError(friendlyExportError(rpcError));
      return void load();
    }
    setMessage('Exportación en cola de nuevo, con las mismas opciones.');
    await load();
  };

  const saveSchedule = async (event: FormEvent) => {
    event.preventDefault();
    setMessage('');
    setError('');
    const chosen = allModules;
    if (!schedule.formats.length)
      return setError('Elige al menos un formato para la programación.');
    const { error: rpcError } = await supabase!.rpc('save_condominium_data_export_schedule_v1', {
      p_condominium: condominiumId,
      p_active: schedule.active,
      p_frequency: schedule.frequency,
      p_day: schedule.day,
      p_modules: chosen,
      p_formats: schedule.formats,
      p_include_files: schedule.includeFiles,
      p_language: schedule.language,
      p_csv_fallback:
        !schedule.formats.includes('csv') &&
        schedule.formats.includes('xlsx') &&
        schedule.csvFallback,
    });
    if (rpcError) return setError(friendlyExportError(rpcError));
    setMessage(schedule.active ? 'Programación guardada.' : 'Programación guardada y desactivada.');
    await load();
  };

  if (loadError)
    return (
      <Surface className="settings-panel data-export-panel" id="respaldo">
        <header>
          <h2>Respaldo y exportación de datos</h2>
        </header>
        <p role="alert">{loadError}</p>
      </Surface>
    );

  return (
    <Surface className="settings-panel data-export-panel" id="respaldo">
      <header>
        <h2>Respaldo y exportación de datos</h2>
        <p>
          Descarga una copia de la información del condominio para guardarla en tu propio archivo:
          un libro de Excel, archivos CSV y los comprobantes y documentos originales.
        </p>
        <p className="data-export-note">
          Esta copia es para el condominio. No reemplaza los respaldos técnicos que Habitta hace de
          la plataforma, ni puede importarse de vuelta sobre la información financiera.
        </p>
      </header>

      {message ? (
        <p className="settings-success-alert" role="status">
          {message}
        </p>
      ) : null}
      {error ? (
        <p className="settings-inline-alert" role="alert">
          {error}
        </p>
      ) : null}

      {!overview ? (
        <p aria-busy="true">Cargando…</p>
      ) : (
        <>
          <form className="ux-form data-export-form" onSubmit={(event) => void request(event)}>
            <fieldset>
              <legend>Qué exportar</legend>
              <label className="data-export-choice">
                <input
                  checked={scope === 'full'}
                  name="data-export-scope"
                  onChange={() => setScope('full')}
                  type="radio"
                />
                <span>
                  <strong>Exportación completa</strong>
                  <small>Toda la información del condominio y todo su historial.</small>
                </span>
              </label>
              <label className="data-export-choice">
                <input
                  checked={scope === 'custom'}
                  name="data-export-scope"
                  onChange={() => setScope('custom')}
                  type="radio"
                />
                <span>
                  <strong>Exportación personalizada</strong>
                  <small>Elige los módulos y, si quieres, un periodo.</small>
                </span>
              </label>
            </fieldset>

            {scope === 'custom' ? (
              <>
                <fieldset className="data-export-modules">
                  <legend>Módulos</legend>
                  {overview.modules.map((item) => (
                    <label className="data-export-module" key={item.module}>
                      <input
                        checked={modules.includes(item.module)}
                        onChange={() => setModules(toggle(modules, item.module))}
                        type="checkbox"
                      />
                      <span>
                        <strong>{MODULE_LABELS[item.module] ?? item.module}</strong>
                        <small>{item.datasets.map((dataset) => dataset.label).join(' · ')}</small>
                      </span>
                    </label>
                  ))}
                </fieldset>
                <div className="data-export-period">
                  <Field
                    hint="Opcional. Se aplica a pagos, cuotas, gastos y movimientos; unidades y personas van completas."
                    label="Desde"
                  >
                    <input
                      max={periodTo || undefined}
                      onChange={(event) => setPeriodFrom(event.target.value)}
                      type="date"
                      value={periodFrom}
                    />
                  </Field>
                  <Field label="Hasta">
                    <input
                      min={periodFrom || undefined}
                      onChange={(event) => setPeriodTo(event.target.value)}
                      type="date"
                      value={periodTo}
                    />
                  </Field>
                </div>
              </>
            ) : null}

            <fieldset className="data-export-formats">
              <legend>Formato</legend>
              <label>
                <input
                  checked={formats.includes('xlsx')}
                  onChange={() => setFormats(toggle(formats, 'xlsx'))}
                  type="checkbox"
                />{' '}
                Excel (una hoja por tipo de información)
              </label>
              <label>
                <input
                  checked={formats.includes('csv')}
                  onChange={() => setFormats(toggle(formats, 'csv'))}
                  type="checkbox"
                />{' '}
                CSV (para llevar los datos a otro sistema)
              </label>
              {formats.includes('xlsx') && !formats.includes('csv') ? (
                <label>
                  <input
                    checked={csvFallback}
                    onChange={() => setCsvFallback(!csvFallback)}
                    type="checkbox"
                  />{' '}
                  Si el Excel superara las 60.000 filas, entregar los datos en CSV
                  <small>
                    {' '}
                    Sin esta opción, una exportación demasiado grande para Excel no se genera y te
                    avisamos.
                  </small>
                </label>
              ) : null}
              <label>
                <input
                  checked={includeFiles}
                  onChange={() => setIncludeFiles(!includeFiles)}
                  type="checkbox"
                />{' '}
                Incluir comprobantes, soportes y documentos originales
              </label>
            </fieldset>

            <fieldset className="data-export-formats">
              <legend>Idioma del Excel y de la guía</legend>
              {(['es', 'en'] as const).map((value) => (
                <label key={value}>
                  <input
                    checked={language === value}
                    name="data-export-language"
                    onChange={() => setLanguage(value)}
                    type="radio"
                  />{' '}
                  {LANGUAGE_LABELS[value]}
                </label>
              ))}
              <small>
                El Excel muestra nombres, estados y fechas en este idioma. Los CSV conservan los
                identificadores y códigos originales.
              </small>
            </fieldset>

            <p className="data-export-note">
              Todo llega en un archivo ZIP con una guía de lectura (LEEME.txt) y un índice con la
              cantidad de registros y huellas de verificación. El enlace de descarga vence a los{' '}
              {overview.link_days} días y solo funciona con una sesión de la administración.
            </p>
            {pending ? (
              <p className="data-export-note" role="status">
                Hay una exportación en preparación. Podrás pedir otra cuando termine.
              </p>
            ) : null}
            <Button disabled={busy || Boolean(pending)} type="submit">
              {busy ? 'Procesando…' : 'Preparar exportación'}
            </Button>
          </form>

          <section aria-labelledby="data-export-history" className="data-export-history">
            <div className="data-export-history__head">
              <h3 id="data-export-history">Historial</h3>
              <Button onClick={() => void load()} size="sm" type="button" variant="ghost">
                Actualizar
              </Button>
            </div>
            {overview.jobs.length ? (
              <ul>
                {overview.jobs.map((job) => (
                  <li className="data-export-job" key={job.id}>
                    <div>
                      <strong>{formatDate(job.created_at, true)}</strong>{' '}
                      <Badge tone={STATUS[job.status].tone}>{STATUS[job.status].label}</Badge>
                      {job.origin === 'scheduled' ? <Badge>Programada</Badge> : null}
                      <p>{describeJob(job)}</p>
                      {job.status === 'succeeded' ? (
                        <p className="data-export-meta">
                          {job.summary.records ?? 0} registros
                          {job.summary.files?.included
                            ? ` · ${job.summary.files.included} archivos`
                            : ''}
                          {job.summary.files?.missing
                            ? ` · ${job.summary.files.missing} archivos no disponibles (detalle en el índice)`
                            : ''}
                          {job.summary.csv_fallback
                            ? ' · Entregada en CSV: el Excel superaba 60.000 filas (aceptado al pedirla)'
                            : job.summary.xlsx_omitted
                              ? ' · Excel omitido por tamaño: los datos van en los CSV'
                              : ''}
                          {' · '}
                          {formatSize(job.byte_size)} · vence el {formatDate(job.expires_at, true)}
                        </p>
                      ) : null}
                      {job.status === 'queued' || job.status === 'running' ? (
                        <p className="data-export-meta" aria-live="polite">
                          {jobProgress(job)}
                        </p>
                      ) : null}
                      {job.status === 'failed' && job.error_code ? (
                        <p className="data-export-meta">
                          {ERRORS[job.error_code] ?? ERRORS.export_generation_failed}
                        </p>
                      ) : null}
                      {job.requested_by_name ? (
                        <p className="data-export-meta">Pedida por {job.requested_by_name}</p>
                      ) : null}
                    </div>
                    <div className="data-export-job__actions">
                      {job.downloadable ? (
                        <Button
                          disabled={downloading?.id === job.id}
                          onClick={() => void download(job)}
                          size="sm"
                          type="button"
                        >
                          {downloading?.id === job.id
                            ? downloading.percent === null
                              ? 'Descargando…'
                              : `Descargando ${downloading.percent} %`
                            : 'Descargar'}
                        </Button>
                      ) : null}
                      {job.status === 'failed' && job.error_code !== 'permission_revoked' ? (
                        <Button
                          disabled={busy || Boolean(pending)}
                          onClick={() => void retry(job)}
                          size="sm"
                          type="button"
                          variant="secondary"
                        >
                          Volver a intentar
                        </Button>
                      ) : null}
                      {job.status === 'queued' ? (
                        <Button
                          onClick={() => void cancel(job)}
                          size="sm"
                          type="button"
                          variant="secondary"
                        >
                          Cancelar
                        </Button>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="data-export-note">Todavía no se ha preparado ninguna exportación.</p>
            )}
          </section>

          <form
            className="ux-form data-export-schedule"
            onSubmit={(event) => void saveSchedule(event)}
          >
            <h3>Exportación programada</h3>
            <p className="data-export-note">
              Habitta prepara una copia automáticamente y la deja en el historial. Se ejecuta en
              nombre de quien guarda la programación y se suspende si esa persona pierde el permiso.
            </p>
            {overview.schedule?.suspended_reason ? (
              <p className="settings-inline-alert" role="alert">
                La programación está suspendida porque quien la guardó ya no administra el
                condominio. Guárdala de nuevo para reactivarla.
              </p>
            ) : null}
            <label>
              <input
                checked={schedule.active}
                onChange={() => setSchedule({ ...schedule, active: !schedule.active })}
                type="checkbox"
              />{' '}
              Activar la exportación programada
            </label>
            <div className="data-export-period">
              <Field label="Frecuencia">
                <select
                  onChange={(event) =>
                    setSchedule({
                      ...schedule,
                      frequency: event.target.value as 'weekly' | 'monthly',
                      day: 1,
                    })
                  }
                  value={schedule.frequency}
                >
                  <option value="weekly">Semanal</option>
                  <option value="monthly">Mensual</option>
                </select>
              </Field>
              <Field label={schedule.frequency === 'weekly' ? 'Día de la semana' : 'Día del mes'}>
                <select
                  onChange={(event) =>
                    setSchedule({ ...schedule, day: Number(event.target.value) })
                  }
                  value={schedule.day}
                >
                  {schedule.frequency === 'weekly'
                    ? WEEKDAYS.map((label, index) => (
                        <option key={label} value={index + 1}>
                          {label}
                        </option>
                      ))
                    : Array.from({ length: 28 }, (_, index) => (
                        <option key={index + 1} value={index + 1}>
                          {index + 1}
                        </option>
                      ))}
                </select>
              </Field>
            </div>
            <fieldset className="data-export-formats">
              <legend>Contenido</legend>
              <label>
                <input
                  checked={schedule.formats.includes('xlsx')}
                  onChange={() =>
                    setSchedule({ ...schedule, formats: toggle(schedule.formats, 'xlsx') })
                  }
                  type="checkbox"
                />{' '}
                Excel
              </label>
              <label>
                <input
                  checked={schedule.formats.includes('csv')}
                  onChange={() =>
                    setSchedule({ ...schedule, formats: toggle(schedule.formats, 'csv') })
                  }
                  type="checkbox"
                />{' '}
                CSV
              </label>
              {schedule.formats.includes('xlsx') && !schedule.formats.includes('csv') ? (
                <label>
                  <input
                    checked={schedule.csvFallback}
                    onChange={() =>
                      setSchedule({ ...schedule, csvFallback: !schedule.csvFallback })
                    }
                    type="checkbox"
                  />{' '}
                  CSV si el Excel supera 60.000 filas
                </label>
              ) : null}
              <label>
                <input
                  checked={schedule.includeFiles}
                  onChange={() =>
                    setSchedule({ ...schedule, includeFiles: !schedule.includeFiles })
                  }
                  type="checkbox"
                />{' '}
                Archivos originales
              </label>
              <label>
                Idioma{' '}
                <select
                  onChange={(event) =>
                    setSchedule({ ...schedule, language: event.target.value as ExportLanguage })
                  }
                  value={schedule.language}
                >
                  <option value="es">{LANGUAGE_LABELS.es}</option>
                  <option value="en">{LANGUAGE_LABELS.en}</option>
                </select>
              </label>
              <small>Incluye todos los módulos.</small>
            </fieldset>
            {overview.schedule?.active && overview.schedule.next_run_at ? (
              <p className="data-export-meta">
                Próxima exportación: {formatDate(overview.schedule.next_run_at, true)}
              </p>
            ) : null}
            <Button type="submit" variant="secondary">
              Guardar programación
            </Button>
          </form>
        </>
      )}
    </Surface>
  );
}
