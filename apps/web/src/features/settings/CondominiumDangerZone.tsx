import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { ConfirmDialog } from '../../components/Dialog';
import { SettingsIcon } from '../../components/icons';
import { Badge, Button, Field, Surface } from '../../components/ui';
import {
  deleteCondominium,
  getCondominiumDeletionCapability,
  retryCondominiumStorageCleanup,
} from './condominium-deletion';
import type { CondominiumDeletionCapability } from './condominium-deletion';
import { usePanelI18n } from './panels-i18n';
import './danger-zone.css';

type Props = {
  condominiumId: string;
  condominiumName: string;
  session: Session;
};

export function CondominiumDangerZone({ condominiumId, condominiumName, session }: Props) {
  const [capability, setCapability] = useState<CondominiumDeletionCapability | null>(null);
  const [armed, setArmed] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const [showFinalConfirmation, setShowFinalConfirmation] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const [databaseDeleted, setDatabaseDeleted] = useState(false);
  const [cleanupPending, setCleanupPending] = useState(false);
  const { t, requestError } = usePanelI18n();

  useEffect(() => {
    let cancelled = false;
    setCapability(null);
    setArmed(false);
    setConfirmation('');
    setShowFinalConfirmation(false);
    setError('');
    setDatabaseDeleted(false);
    setCleanupPending(false);
    void getCondominiumDeletionCapability(condominiumId, condominiumName, session)
      .then((value) => {
        if (!cancelled) setCapability(value);
      })
      .catch(() => {
        if (!cancelled) {
          setCapability({
            canDelete: false,
            organizationId: null,
            expectedConfirmation: `ELIMINAR ${condominiumName}`,
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [condominiumId, condominiumName, session]);

  const expected = capability?.expectedConfirmation ?? `ELIMINAR ${condominiumName}`;
  const confirmationMatches = confirmation === expected;

  const removeResidence = async () => {
    if (!capability?.canDelete || !confirmationMatches || deleting) return;

    setDeleting(true);
    setError('');
    try {
      const result = await deleteCondominium(condominiumId, confirmation, session);
      setDatabaseDeleted(true);
      if (result.storageCleanup === 'pending' && result.cleanupJobId) {
        try {
          await retryCondominiumStorageCleanup(result.cleanupJobId, session);
          window.location.assign('/app');
          return;
        } catch {
          setShowFinalConfirmation(false);
          setCleanupPending(true);
          return;
        }
      }
      window.location.assign('/app');
    } catch (failure) {
      setShowFinalConfirmation(false);
      setError(requestError(failure, 'danger.error'));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      <Surface className="settings-panel danger-zone">
        <div className="settings-section-heading danger-zone__heading">
          <div>
            <span className="settings-kicker">{t('danger.kicker')}</span>
            <h2>{t('danger.title')}</h2>
            <p>{t('danger.description')}</p>
          </div>
          <Badge tone="warning">{t('danger.irreversible')}</Badge>
        </div>

        <div className="danger-zone__warning">
          <span aria-hidden="true">
            <SettingsIcon size={20} />
          </span>
          <div>
            <strong>{t('danger.scopeTitle', { name: condominiumName })}</strong>
            <p>{t('danger.scope')}</p>
          </div>
          {capability?.canDelete && !armed ? (
            <div className="danger-zone__warning-action">
              <Button onClick={() => setArmed(true)} size="sm" variant="danger">
                {t('danger.arm')}
              </Button>
            </div>
          ) : null}
        </div>

        {!capability ? <p className="danger-zone__muted">{t('danger.checking')}</p> : null}

        {capability && !capability.canDelete ? (
          <p className="danger-zone__muted">{t('danger.ownerOnly')}</p>
        ) : null}

        {capability?.canDelete && armed && !databaseDeleted ? (
          <div className="danger-zone__confirm">
            <Field
              hint={t('danger.phraseHint')}
              label={t('danger.phraseLabel', { phrase: expected })}
            >
              <input
                autoComplete="off"
                className="input"
                onChange={(event) => setConfirmation(event.target.value)}
                spellCheck={false}
                value={confirmation}
              />
            </Field>
            <div className="danger-zone__actions">
              <Button
                disabled={deleting}
                onClick={() => {
                  setArmed(false);
                  setConfirmation('');
                  setError('');
                }}
                size="sm"
                variant="secondary"
              >
                {t('shared.cancel')}
              </Button>
              <Button
                disabled={!confirmationMatches || deleting}
                onClick={() => setShowFinalConfirmation(true)}
                size="sm"
                variant="danger"
              >
                {t('danger.review')}
              </Button>
            </div>
          </div>
        ) : null}

        {error ? (
          <div className="danger-zone__error" role="alert">
            {error}
          </div>
        ) : null}

        {databaseDeleted && cleanupPending ? (
          <div className="danger-zone__cleanup" role="status">
            <strong>{t('danger.deletedTitle')}</strong>
            <p>{t('danger.deletedCleanup')}</p>
            <Button onClick={() => window.location.assign('/app')} size="sm">
              {t('danger.continue')}
            </Button>
          </div>
        ) : null}
      </Surface>

      {showFinalConfirmation ? (
        <ConfirmDialog
          busy={deleting}
          busyLabel={t('danger.deleting')}
          cancelLabel={t('shared.cancel')}
          confirmLabel={t('danger.confirm')}
          description={t('danger.confirmDescription', { name: condominiumName })}
          destructive
          onCancel={() => setShowFinalConfirmation(false)}
          onConfirm={() => void removeResidence()}
          title={t('danger.confirmTitle')}
        >
          <p>{t('danger.confirmBody')}</p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}
