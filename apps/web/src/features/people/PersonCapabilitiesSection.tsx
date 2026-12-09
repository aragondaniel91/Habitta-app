import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import type { Session } from '@supabase/supabase-js';
import { ConfirmDialog } from '../../components/Dialog';
import { InlineNotice, WorkspaceSection } from '../../components/WorkspaceUi';
import { Badge, Button, Field, Select } from '../../components/ui';
import { peopleApi } from './api';
import { grantState } from './roles-model';
import type { CapabilityCatalogEntry, CapabilityCode, CapabilityGrant } from './roles-model';
import { unitContextLabel } from './relationship-model';
import type { UnitContext } from './types';

/*
 * Epic #515 Release C3, D4: additional capabilities from the closed catalog, per person, period and
 * scope. Granting and revoking are decided by the server; this section only offers the choices
 * that can succeed (units the person is linked to) and shows the history, never edits it.
 */
type Props = {
  condominiumId: string;
  session: Session;
  personId: string;
  personName: string;
  /** Units the person is currently linked to (ownership, occupancy or, in a single home, the house). */
  linkedUnits: UnitContext[];
  canManage: boolean;
};

const stateCopy = {
  active: { label: 'Vigente', tone: 'success' },
  scheduled: { label: 'Programada', tone: 'info' },
  ended: { label: 'Finalizada', tone: 'neutral' },
} as const;

function formatInstant(value: string) {
  return new Date(value).toLocaleString('es-VE', { dateStyle: 'medium', timeStyle: 'short' });
}

export function PersonCapabilitiesSection({
  condominiumId,
  session,
  personId,
  personName,
  linkedUnits,
  canManage,
}: Props) {
  const [catalog, setCatalog] = useState<CapabilityCatalogEntry[]>([]);
  const [grants, setGrants] = useState<CapabilityGrant[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingRevoke, setPendingRevoke] = useState<CapabilityGrant | null>(null);
  const [draft, setDraft] = useState<{
    capability: CapabilityCode | '';
    unitId: string;
    endsOn: string;
    note: string;
  }>({
    capability: '',
    unitId: '',
    endsOn: '',
    note: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [catalogResult, grantsResult] = await Promise.all([
        peopleApi<{ capabilities: CapabilityCatalogEntry[] }>(
          `/v1/condominiums/${condominiumId}/capabilities/catalog`,
          session,
        ),
        peopleApi<{ grants: CapabilityGrant[] }>(
          `/v1/condominiums/${condominiumId}/people/${personId}/capabilities`,
          session,
        ),
      ]);
      setCatalog(Array.isArray(catalogResult?.capabilities) ? catalogResult.capabilities : []);
      setGrants(Array.isArray(grantsResult?.grants) ? grantsResult.grants : []);
      setError('');
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : 'No se pudieron cargar las capacidades.',
      );
    } finally {
      setLoading(false);
    }
  }, [condominiumId, personId, session]);

  useEffect(() => {
    setDraft({ capability: '', unitId: '', endsOn: '', note: '' });
    setMessage('');
    void load();
  }, [load]);

  const selected = catalog.find((entry) => entry.code === draft.capability);
  const labelFor = useMemo(
    () => new Map(catalog.map((entry) => [entry.code, entry.label])),
    [catalog],
  );

  const grant = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selected) return;
    if (selected.scope_kind === 'unit' && !draft.unitId) {
      setError('Selecciona la unidad de la capacidad.');
      return;
    }
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await peopleApi(
        `/v1/condominiums/${condominiumId}/people/${personId}/capabilities`,
        session,
        {
          method: 'POST',
          body: JSON.stringify({
            capability: selected.code,
            ...(selected.scope_kind === 'unit' ? { unitId: draft.unitId } : {}),
            ...(draft.endsOn ? { endsAt: new Date(`${draft.endsOn}T23:59:59`).toISOString() } : {}),
            ...(draft.note.trim() ? { note: draft.note.trim() } : {}),
          }),
        },
      );
      setDraft({ capability: '', unitId: '', endsOn: '', note: '' });
      setMessage('Capacidad otorgada.');
      await load();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'No se pudo otorgar.');
    } finally {
      setBusy(false);
    }
  };

  const revoke = async () => {
    if (!pendingRevoke) return;
    setBusy(true);
    setError('');
    try {
      await peopleApi(
        `/v1/condominiums/${condominiumId}/capability-grants/${pendingRevoke.id}/revoke`,
        session,
        { method: 'POST', body: JSON.stringify({}) },
      );
      setPendingRevoke(null);
      setMessage('Capacidad revocada. El acceso terminó en este momento.');
      await load();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'No se pudo revocar.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <WorkspaceSection
      description="Permisos adicionales de un catálogo cerrado, por persona, periodo y alcance. Ninguno aprueba pagos ni gestiona personas o accesos."
      title="Capacidades adicionales"
    >
      {error ? (
        <InlineNotice tone="error" title="No se pudo completar">
          {error}
        </InlineNotice>
      ) : null}
      {message ? (
        <InlineNotice announce tone="success" title="Listo">
          {message}
        </InlineNotice>
      ) : null}

      {canManage ? (
        <form
          className="people-v3-inline-form ux-form"
          noValidate
          onSubmit={(event) => void grant(event)}
        >
          <Field label="Capacidad">
            <Select
              aria-label="Capacidad"
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  capability: event.target.value as CapabilityCode | '',
                  unitId: '',
                }))
              }
              value={draft.capability}
            >
              <option value="">Selecciona una capacidad</option>
              {catalog.map((entry) => (
                <option key={entry.code} value={entry.code}>
                  {entry.label}
                </option>
              ))}
            </Select>
          </Field>
          {selected?.scope_kind === 'unit' ? (
            <Field
              hint={
                linkedUnits.length
                  ? undefined
                  : `${personName} no tiene una relación vigente con unidades.`
              }
              label="Unidad"
            >
              <Select
                aria-label="Unidad"
                disabled={!linkedUnits.length}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, unitId: event.target.value }))
                }
                value={draft.unitId}
              >
                <option value="">Selecciona la unidad</option>
                {linkedUnits.map((unit) => (
                  <option key={unit.id} value={unit.id}>
                    {unitContextLabel(unit)}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
          <Field
            hint="Opcional. Sin fecha, queda vigente hasta que se revoque."
            label="Vigente hasta"
          >
            <input
              className="input"
              min={new Date().toISOString().slice(0, 10)}
              onChange={(event) =>
                setDraft((current) => ({ ...current, endsOn: event.target.value }))
              }
              type="date"
              value={draft.endsOn}
            />
          </Field>
          <Field label="Motivo o detalle">
            <input
              className="input"
              maxLength={300}
              onChange={(event) =>
                setDraft((current) => ({ ...current, note: event.target.value }))
              }
              placeholder="Ej. Consulta la cuenta en nombre del propietario"
              value={draft.note}
            />
          </Field>
          {selected ? <p className="people-v3-muted">{selected.description}</p> : null}
          <Button disabled={busy || !selected} type="submit">
            {busy ? 'Otorgando…' : 'Otorgar capacidad'}
          </Button>
        </form>
      ) : null}

      {loading ? (
        <p className="people-v3-muted">Cargando capacidades…</p>
      ) : grants.length ? (
        <div className="people-v3-history__list">
          {grants.map((item) => {
            const state = grantState(item);
            return (
              <article key={item.id}>
                <div>
                  <strong>{labelFor.get(item.capability_code) ?? item.capability_code}</strong>
                  <span>
                    {item.units
                      ? unitContextLabel({
                          code: item.units.code,
                          buildings: item.units.buildings ?? null,
                        })
                      : 'Todo el condominio'}
                    {item.note ? ` · ${item.note}` : ''}
                  </span>
                  <small>
                    Desde {formatInstant(item.starts_at)}
                    {item.ends_at ? ` · hasta ${formatInstant(item.ends_at)}` : ''}
                    {item.revoked_at ? ` · revocada el ${formatInstant(item.revoked_at)}` : ''}
                  </small>
                </div>
                <Badge tone={stateCopy[state].tone}>{stateCopy[state].label}</Badge>
                {canManage && state !== 'ended' ? (
                  <div className="people-v3-action-row">
                    <Button
                      onClick={() => setPendingRevoke(item)}
                      size="sm"
                      type="button"
                      variant="ghost"
                    >
                      Revocar
                    </Button>
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      ) : (
        <p className="people-v3-muted">Sin capacidades adicionales.</p>
      )}

      {pendingRevoke ? (
        <ConfirmDialog
          busy={busy}
          busyLabel="Revocando…"
          confirmLabel="Revocar capacidad"
          description={`${labelFor.get(pendingRevoke.capability_code) ?? 'La capacidad'} dejará de funcionar en este momento. El registro se conserva en el historial.`}
          onCancel={() => !busy && setPendingRevoke(null)}
          onConfirm={() => void revoke()}
          title="Revocar capacidad"
        />
      ) : null}
    </WorkspaceSection>
  );
}
