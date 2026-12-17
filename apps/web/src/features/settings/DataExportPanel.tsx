import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Badge, Button, Field, Surface } from '../../components/ui';
import { DocumentDownloadError, fetchDocument, saveBlob } from '../../lib/document-download';
import type { SettingsLanguage } from '../../lib/account';
import { supabase } from '../../supabase';
import { DATASET_LABELS_EN } from './export-dataset-labels';
import { panelTranslate, usePanelI18n, type PanelMessageKey } from './panels-i18n';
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

const EXPORT_MODULES = [
  'estructura',
  'personas',
  'cuentas_por_cobrar',
  'pagos',
  'convenios',
  'gastos',
  'tesoreria',
  'presupuestos',
  'comunicaciones',
  'documentos',
  'gobernanza',
  'auditoria',
] as const;

/** The module names in Spanish (the reference); `moduleLabel` gives them in either language. */
export const MODULE_LABELS: Record<string, string> = Object.fromEntries(
  EXPORT_MODULES.map((module) => [
    module,
    panelTranslate('es', `export.module.${module}` as PanelMessageKey),
  ]),
);

export function moduleLabel(module: string, language: SettingsLanguage = 'es') {
  return (EXPORT_MODULES as readonly string[]).includes(module)
    ? panelTranslate(language, `export.module.${module}` as PanelMessageKey)
    : module;
}

/** A dataset's name: the server sends it in Spanish; English comes from the export catalog. */
export function datasetLabel(dataset: Dataset, language: SettingsLanguage = 'es') {
  return language === 'en' ? (DATASET_LABELS_EN[dataset.dataset] ?? dataset.label) : dataset.label;
}

const STATUS_TONE: Record<ExportJob['status'], 'neutral' | 'success' | 'info' | 'warning'> = {
  queued: 'info',
  running: 'info',
  succeeded: 'success',
  failed: 'warning',
  cancelled: 'neutral',
  expired: 'neutral',
};

const FAILURES = [
  'dataset_too_large',
  'permission_revoked',
  'attempts_exhausted',
  'export_generation_failed',
  'xlsx_too_large',
];

function failureMessage(code: string, language: SettingsLanguage) {
  const known = FAILURES.includes(code) ? code : 'export_generation_failed';
  return panelTranslate(language, `export.failure.${known}` as PanelMessageKey);
}

const dateLocale = (language: SettingsLanguage) => (language === 'en' ? 'en-US' : 'es-VE');

const formatDate = (value: string | null, withTime = false, language: SettingsLanguage = 'es') =>
  value
    ? new Date(value).toLocaleString(dateLocale(language), {
        dateStyle: 'medium',
        ...(withTime ? { timeStyle: 'short' as const } : {}),
      })
    : '—';
const formatSize = (bytes: number | null) => {
  if (bytes === null) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

export function friendlyExportError(
  error: { message?: string; hint?: string; code?: string },
  language: SettingsLanguage = 'es',
) {
  const say = (key: PanelMessageKey) => panelTranslate(language, key);
  // 23505: two requests at the same instant; the database keeps only one in progress.
  if (error.hint === 'export_in_progress' || error.code === '23505')
    return say('export.error.inProgress');
  if (error.hint === 'export_daily_limit') return say('export.error.dailyLimit');
  if (error.hint === 'export_not_queued') return say('export.error.notQueued');
  if (error.code === '42501') return say('export.error.forbidden');
  if (error.code === '22023') return say('export.error.invalid');
  return say('export.error.generic');
}

const STUCK_MINUTES = 10;

/** Where a pending export is, in words: queued since when, or which attempt is running. */
export function jobProgress(
  job: Pick<ExportJob, 'status' | 'attempts' | 'created_at'>,
  now = Date.now(),
  language: SettingsLanguage = 'es',
) {
  const minutes = Math.floor((now - new Date(job.created_at).getTime()) / 60_000);
  if (job.status === 'running')
    return panelTranslate(language, 'export.progress.running', {
      attempt:
        job.attempts > 1
          ? panelTranslate(language, 'export.progress.attempt', { attempt: job.attempts })
          : '',
    });
  if (minutes >= STUCK_MINUTES)
    return panelTranslate(language, 'export.progress.stuck', { minutes });
  return panelTranslate(language, 'export.progress.queued');
}

export function describeJob(job: ExportJob, language: SettingsLanguage = 'es') {
  const say = (key: PanelMessageKey, values?: Record<string, string>) =>
    panelTranslate(language, key, values);
  const scope =
    job.scope === 'full'
      ? say('export.describe.full')
      : job.modules.map((module) => moduleLabel(module, language)).join(', ');
  const formats = job.formats.map((format) => (format === 'xlsx' ? 'Excel' : 'CSV')).join(' + ');
  const period = job.period_from
    ? say('export.describe.period', { from: job.period_from, to: job.period_to ?? '' })
    : '';
  const exportLanguage =
    job.language === 'en' ? say('export.describe.english') : say('export.describe.spanish');
  return `${scope} · ${formats}${job.include_files ? say('export.describe.files') : ''}${period}${exportLanguage}`;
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
  // `language` above is the language of the exported workbook; `ui` is the screen's own.
  const { t, language: ui } = usePanelI18n();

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
      setLoadError(rpcError?.code === '42501' ? t('export.loadForbidden') : t('export.loadError'));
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
  }, [condominiumId, t]);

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
    if (!formats.length) return setError(t('export.validation.format'));
    if (scope === 'custom' && !modules.length) return setError(t('export.validation.module'));
    if ((periodFrom && !periodTo) || (!periodFrom && periodTo))
      return setError(t('export.validation.period'));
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
      setError(friendlyExportError(rpcError, ui));
      // The history shows the export in progress (or the ones that count for the limit).
      return void load();
    }
    setMessage(t('export.queued'));
    await load();
  };

  const cancel = async (job: ExportJob) => {
    const { error: rpcError } = await supabase!.rpc('cancel_condominium_data_export_v1', {
      p_job: job.id,
    });
    if (rpcError)
      setError(
        rpcError.hint === 'export_not_queued'
          ? friendlyExportError(rpcError, ui)
          : t('export.cancelOnlyQueued'),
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
          ? t('export.downloadExpired')
          : ui === 'es' && downloadError instanceof Error
            ? downloadError.message
            : t('export.downloadError'),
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
      setError(friendlyExportError(rpcError, ui));
      return void load();
    }
    setMessage(t('export.requeued'));
    await load();
  };

  const saveSchedule = async (event: FormEvent) => {
    event.preventDefault();
    setMessage('');
    setError('');
    const chosen = allModules;
    if (!schedule.formats.length) return setError(t('export.validation.scheduleFormat'));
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
    if (rpcError) return setError(friendlyExportError(rpcError, ui));
    setMessage(schedule.active ? t('export.schedule.saved') : t('export.schedule.savedInactive'));
    await load();
  };

  if (loadError)
    return (
      <Surface className="settings-panel data-export-panel" id="respaldo">
        <header>
          <h2>{t('export.title')}</h2>
        </header>
        <p role="alert">{loadError}</p>
      </Surface>
    );

  return (
    <Surface className="settings-panel data-export-panel" id="respaldo">
      <header>
        <h2>{t('export.title')}</h2>
        <p>{t('export.intro')}</p>
        <p className="data-export-note">{t('export.introNote')}</p>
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
        <p aria-busy="true">{t('export.loading')}</p>
      ) : (
        <>
          <form className="ux-form data-export-form" onSubmit={(event) => void request(event)}>
            <fieldset>
              <legend>{t('export.what')}</legend>
              <label className="data-export-choice">
                <input
                  checked={scope === 'full'}
                  name="data-export-scope"
                  onChange={() => setScope('full')}
                  type="radio"
                />
                <span>
                  <strong>{t('export.full')}</strong>
                  <small>{t('export.full.hint')}</small>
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
                  <strong>{t('export.custom')}</strong>
                  <small>{t('export.custom.hint')}</small>
                </span>
              </label>
            </fieldset>

            {scope === 'custom' ? (
              <>
                <fieldset className="data-export-modules">
                  <legend>{t('export.modules')}</legend>
                  {overview.modules.map((item) => (
                    <label className="data-export-module" key={item.module}>
                      <input
                        checked={modules.includes(item.module)}
                        onChange={() => setModules(toggle(modules, item.module))}
                        type="checkbox"
                      />
                      <span>
                        <strong>{moduleLabel(item.module, ui)}</strong>
                        <small>
                          {item.datasets.map((dataset) => datasetLabel(dataset, ui)).join(' · ')}
                        </small>
                      </span>
                    </label>
                  ))}
                </fieldset>
                <div className="data-export-period">
                  <Field hint={t('export.from.hint')} label={t('export.from')}>
                    <input
                      max={periodTo || undefined}
                      onChange={(event) => setPeriodFrom(event.target.value)}
                      type="date"
                      value={periodFrom}
                    />
                  </Field>
                  <Field label={t('export.to')}>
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
              <legend>{t('export.format')}</legend>
              <label>
                <input
                  checked={formats.includes('xlsx')}
                  onChange={() => setFormats(toggle(formats, 'xlsx'))}
                  type="checkbox"
                />{' '}
                {t('export.format.xlsx')}
              </label>
              <label>
                <input
                  checked={formats.includes('csv')}
                  onChange={() => setFormats(toggle(formats, 'csv'))}
                  type="checkbox"
                />{' '}
                {t('export.format.csv')}
              </label>
              {formats.includes('xlsx') && !formats.includes('csv') ? (
                <label>
                  <input
                    checked={csvFallback}
                    onChange={() => setCsvFallback(!csvFallback)}
                    type="checkbox"
                  />{' '}
                  {t('export.csvFallback')}
                  <small> {t('export.csvFallback.hint')}</small>
                </label>
              ) : null}
              <label>
                <input
                  checked={includeFiles}
                  onChange={() => setIncludeFiles(!includeFiles)}
                  type="checkbox"
                />{' '}
                {t('export.includeFiles')}
              </label>
            </fieldset>

            <fieldset className="data-export-formats">
              <legend>{t('export.language')}</legend>
              {(['es', 'en'] as const).map((value) => (
                <label key={value}>
                  <input
                    checked={language === value}
                    name="data-export-language"
                    onChange={() => setLanguage(value)}
                    type="radio"
                  />{' '}
                  {t(`export.language.${value}`)}
                </label>
              ))}
              <small>{t('export.language.hint')}</small>
            </fieldset>

            <p className="data-export-note">{t('export.zipNote', { days: overview.link_days })}</p>
            {pending ? (
              <p className="data-export-note" role="status">
                {t('export.pendingNote')}
              </p>
            ) : null}
            <Button disabled={busy || Boolean(pending)} type="submit">
              {busy ? t('export.processing') : t('export.submit')}
            </Button>
          </form>

          <section aria-labelledby="data-export-history" className="data-export-history">
            <div className="data-export-history__head">
              <h3 id="data-export-history">{t('export.history')}</h3>
              <Button onClick={() => void load()} size="sm" type="button" variant="ghost">
                {t('export.refresh')}
              </Button>
            </div>
            {overview.jobs.length ? (
              <ul>
                {overview.jobs.map((job) => (
                  <li className="data-export-job" key={job.id}>
                    <div>
                      <strong>{formatDate(job.created_at, true, ui)}</strong>{' '}
                      <Badge tone={STATUS_TONE[job.status]}>
                        {t(`export.status.${job.status}`)}
                      </Badge>
                      {job.origin === 'scheduled' ? (
                        <Badge>{t('export.scheduledBadge')}</Badge>
                      ) : null}
                      <p>{describeJob(job, ui)}</p>
                      {job.status === 'succeeded' ? (
                        <p className="data-export-meta">
                          {t('export.records', { count: job.summary.records ?? 0 })}
                          {job.summary.files?.included
                            ? t('export.files', { count: job.summary.files.included })
                            : ''}
                          {job.summary.files?.missing
                            ? t('export.filesMissing', { count: job.summary.files.missing })
                            : ''}
                          {job.summary.csv_fallback
                            ? t('export.deliveredCsv')
                            : job.summary.xlsx_omitted
                              ? t('export.xlsxOmitted')
                              : ''}
                          {' · '}
                          {formatSize(job.byte_size)} ·{' '}
                          {t('export.expiresOn', { date: formatDate(job.expires_at, true, ui) })}
                        </p>
                      ) : null}
                      {job.status === 'queued' || job.status === 'running' ? (
                        <p className="data-export-meta" aria-live="polite">
                          {jobProgress(job, Date.now(), ui)}
                        </p>
                      ) : null}
                      {job.status === 'failed' && job.error_code ? (
                        <p className="data-export-meta">{failureMessage(job.error_code, ui)}</p>
                      ) : null}
                      {job.requested_by_name ? (
                        <p className="data-export-meta">
                          {t('export.requestedBy', { name: job.requested_by_name })}
                        </p>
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
                              ? t('export.downloading')
                              : t('export.downloadingPercent', { percent: downloading.percent })
                            : t('export.download')}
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
                          {t('export.retry')}
                        </Button>
                      ) : null}
                      {job.status === 'queued' ? (
                        <Button
                          onClick={() => void cancel(job)}
                          size="sm"
                          type="button"
                          variant="secondary"
                        >
                          {t('export.cancel')}
                        </Button>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="data-export-note">{t('export.empty')}</p>
            )}
          </section>

          <form
            className="ux-form data-export-schedule"
            onSubmit={(event) => void saveSchedule(event)}
          >
            <h3>{t('export.schedule.title')}</h3>
            <p className="data-export-note">{t('export.schedule.intro')}</p>
            {overview.schedule?.suspended_reason ? (
              <p className="settings-inline-alert" role="alert">
                {t('export.schedule.suspended')}
              </p>
            ) : null}
            <label>
              <input
                checked={schedule.active}
                onChange={() => setSchedule({ ...schedule, active: !schedule.active })}
                type="checkbox"
              />{' '}
              {t('export.schedule.activate')}
            </label>
            <div className="data-export-period">
              <Field label={t('export.schedule.frequency')}>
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
                  <option value="weekly">{t('export.schedule.weekly')}</option>
                  <option value="monthly">{t('export.schedule.monthly')}</option>
                </select>
              </Field>
              <Field
                label={
                  schedule.frequency === 'weekly'
                    ? t('export.schedule.weekday')
                    : t('export.schedule.monthDay')
                }
              >
                <select
                  onChange={(event) =>
                    setSchedule({ ...schedule, day: Number(event.target.value) })
                  }
                  value={schedule.day}
                >
                  {schedule.frequency === 'weekly'
                    ? Array.from({ length: 7 }, (_, index) => (
                        <option key={index + 1} value={index + 1}>
                          {t(`export.weekday.${index + 1}` as PanelMessageKey)}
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
              <legend>{t('export.schedule.content')}</legend>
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
                  {t('export.schedule.csvFallback')}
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
                {t('export.schedule.files')}
              </label>
              <label>
                {t('export.schedule.language')}{' '}
                <select
                  onChange={(event) =>
                    setSchedule({ ...schedule, language: event.target.value as ExportLanguage })
                  }
                  value={schedule.language}
                >
                  <option value="es">{t('export.language.es')}</option>
                  <option value="en">{t('export.language.en')}</option>
                </select>
              </label>
              <small>{t('export.schedule.allModules')}</small>
            </fieldset>
            {overview.schedule?.active && overview.schedule.next_run_at ? (
              <p className="data-export-meta">
                {t('export.schedule.next', {
                  date: formatDate(overview.schedule.next_run_at, true, ui),
                })}
              </p>
            ) : null}
            <Button type="submit" variant="secondary">
              {t('export.schedule.save')}
            </Button>
          </form>
        </>
      )}
    </Surface>
  );
}
