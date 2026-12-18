import { useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Button } from './ui';
import {
  DocumentDownloadError,
  documentFormatLabels,
  fetchDocument,
  saveBlob,
  type DocumentFormat,
} from '../lib/document-download';
import './document-export.css';

type Status =
  | { kind: 'idle' }
  | { kind: 'working'; format: DocumentFormat; percent: number | null }
  | { kind: 'done'; format: DocumentFormat; fileName: string }
  | { kind: 'error'; format: DocumentFormat; message: string };

type Props = {
  session: Session;
  /** Formats offered, in order. */
  formats: DocumentFormat[];
  /** API path that generates the document in each format. */
  path: (format: DocumentFormat) => string;
  /** Name used if the server does not send one (without extension). */
  fallbackName: string;
  /** Visible label of the group, e.g. "Descargar estado de cuenta". */
  label?: string;
  /**
   * Text of the button when a single format is offered (e.g. "Guardar PDF"); the group then shows
   * no separate label. Without it, nothing changes: one button per format named by its format.
   */
  buttonLabel?: string;
  disabled?: boolean;
  size?: 'sm' | 'md';
};

/**
 * The single export control of the web app: one button per format, progress while the document is
 * generated and downloaded, a clear message and a retry when it fails, and confirmation when the
 * file is saved. Documents are always produced by the API from authoritative data.
 */
export function DocumentExport({
  session,
  formats,
  path,
  fallbackName,
  label = 'Descargar',
  buttonLabel,
  disabled,
  size = 'sm',
}: Props) {
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  const download = async (format: DocumentFormat) => {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setStatus({ kind: 'working', format, percent: null });
    try {
      const { blob, fileName } = await fetchDocument(path(format), session, {
        fallbackName: `${fallbackName}.${format}`,
        signal: current.signal,
        onProgress: ({ received, total }) =>
          setStatus({
            kind: 'working',
            format,
            percent: total ? Math.min(100, Math.round((received / total) * 100)) : null,
          }),
      });
      saveBlob(blob, fileName);
      setStatus({ kind: 'done', format, fileName });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setStatus({
        kind: 'error',
        format,
        message:
          error instanceof DocumentDownloadError
            ? error.message
            : 'No se pudo generar el documento. Intenta nuevamente.',
      });
    } finally {
      if (controller.current === current) controller.current = null;
    }
  };

  const working = status.kind === 'working';
  const singleLabel = formats.length === 1 ? buttonLabel : undefined;
  return (
    <div className="document-export" role="group" aria-label={label} aria-busy={working}>
      {singleLabel ? null : <span className="document-export__label">{label}</span>}
      <div className="document-export__buttons">
        {formats.map((format) => (
          <Button
            key={format}
            size={size}
            variant="secondary"
            disabled={disabled || working}
            aria-label={singleLabel ?? `${label} en ${documentFormatLabels[format]}`}
            onClick={() => void download(format)}
          >
            {working && status.format === format
              ? 'Generando…'
              : (singleLabel ?? documentFormatLabels[format])}
          </Button>
        ))}
      </div>
      <div className="document-export__status" aria-live="polite">
        {working ? (
          <span className="document-export__progress">
            <progress
              max={100}
              {...(status.percent === null ? {} : { value: status.percent })}
              aria-label={`Preparando ${documentFormatLabels[status.format]}`}
            />
            {status.percent === null
              ? 'Preparando el documento…'
              : `Descargando ${status.percent} %`}
          </span>
        ) : null}
        {status.kind === 'done' ? (
          <span className="document-export__done">Descargado: {status.fileName}</span>
        ) : null}
        {status.kind === 'error' ? (
          <span className="document-export__error" role="alert">
            {status.message}{' '}
            <button
              className="document-export__retry"
              type="button"
              onClick={() => void download(status.format)}
            >
              Reintentar
            </button>
          </span>
        ) : null}
      </div>
    </div>
  );
}
