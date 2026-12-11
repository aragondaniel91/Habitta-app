import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Dialog, DialogBody, DialogFooter } from './Dialog';
import { Button } from './ui';
import {
  acceptLegalDocuments,
  fetchLegalStatus,
  flushRememberedAcceptance,
  LEGAL_PAGE_URLS,
  type LegalStatus,
} from '../lib/legal';

/*
 * CR-B after sign-in: records an acceptance remembered at signup and, when enforcement is on and
 * a newer version needs acceptance, asks for it. With enforcement off it renders nothing.
 */
export function LegalAcceptanceGate({
  session,
  onSignOut,
}: {
  session: Session;
  onSignOut: () => void;
}) {
  const [pending, setPending] = useState<LegalStatus['documents']>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await flushRememberedAcceptance(session);
      const status = await fetchLegalStatus(session).catch(() => null);
      if (!cancelled && status?.mode === 'enforced')
        setPending(status.documents.filter((d) => d.needs_acceptance));
    })();
    return () => {
      cancelled = true;
    };
  }, [session]);

  if (!pending.length) return null;

  const accept = async () => {
    setBusy(true);
    setError('');
    try {
      await acceptLegalDocuments(
        session,
        pending.map((d) => d.document_id),
      );
      setPending([]);
    } catch {
      setError('No pudimos registrar tu aceptación. Inténtalo de nuevo.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      closeDisabled
      description="Para seguir usando Habitta necesitamos que leas y aceptes la versión vigente."
      onClose={() => undefined}
      size="sm"
      title="Actualizamos nuestros documentos"
    >
      <DialogBody>
        <ul>
          {pending.map((doc) => (
            <li key={doc.document_id}>
              <a href={LEGAL_PAGE_URLS[doc.kind]} rel="noopener noreferrer" target="_blank">
                {doc.title}
              </a>{' '}
              · versión {doc.version}
            </li>
          ))}
        </ul>
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
      </DialogBody>
      <DialogFooter>
        <Button disabled={busy} onClick={onSignOut} type="button" variant="secondary">
          Salir
        </Button>
        <Button disabled={busy} onClick={() => void accept()} type="button">
          {busy ? 'Guardando…' : 'He leído y acepto'}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
