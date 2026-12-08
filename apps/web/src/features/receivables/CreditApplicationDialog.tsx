import { useEffect, useMemo, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Dialog, DialogBody, DialogFooter } from '../../components/Dialog';
import { Badge, Button, Skeleton } from '../../components/ui';
import { DataTable, InlineNotice } from '../../components/WorkspaceUi';
import { apiRequest } from '../../lib/api';
import { formatDashboardAmount, formatDashboardDate } from '../../lib/dashboard';
import {
  fromCents,
  toCents,
  validateApplication,
  type CreditSuggestion,
} from '../../lib/receivables-portfolio';

/*
 * Epic #515 point 13 (C1): a manual, authorized application of a unit's credit. The form starts
 * from the server's suggestion -- oldest debt first, never above the available credit -- and the
 * operator may change each amount. Submitting creates a proposal; another authorized person
 * approves it. Nothing is applied from this dialog.
 */
type Props = {
  condominiumId: string;
  session: Session;
  unitId: string;
  unitLabel: string;
  currencyCode: string;
  requestId?: string | undefined;
  onClose: () => void;
  onProposed: () => void | Promise<void>;
};

export function CreditApplicationDialog({
  condominiumId,
  session,
  unitId,
  unitLabel,
  currencyCode,
  requestId,
  onClose,
  onProposed,
}: Props) {
  const [suggestion, setSuggestion] = useState<CreditSuggestion | null>(null);
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  // One key per dialog: a double submit or a retry never creates a second proposal.
  const [idempotencyKey] = useState(() => `credit-${crypto.randomUUID()}`);

  useEffect(() => {
    let active = true;
    apiRequest<CreditSuggestion>(
      `/v1/condominiums/${condominiumId}/receivables/units/${unitId}/credit-suggestion?currency=${encodeURIComponent(currencyCode)}`,
      session,
    )
      .then((value) => {
        if (!active) return;
        setSuggestion(value);
        setAmounts(
          Object.fromEntries(
            value.items
              .filter((item) => toCents(item.suggested_amount) > 0)
              .map((item) => [item.receivable_item_id, item.suggested_amount]),
          ),
        );
      })
      .catch((requestError: unknown) => {
        if (active)
          setError(
            requestError instanceof Error
              ? requestError.message
              : 'No se pudo preparar la sugerencia.',
          );
      });
    return () => {
      active = false;
    };
  }, [condominiumId, currencyCode, session, unitId]);

  const validation = useMemo(
    () => (suggestion ? validateApplication(suggestion, amounts) : null),
    [amounts, suggestion],
  );
  const availableCents = suggestion
    ? toCents(suggestion.available_credit) - toCents(suggestion.pending_credit)
    : 0;

  const submit = async () => {
    if (!suggestion || !validation?.valid) return;
    setSaving(true);
    setError('');
    try {
      await apiRequest(
        `/v1/condominiums/${condominiumId}/receivables/credit-applications`,
        session,
        {
          method: 'POST',
          body: JSON.stringify({
            unitId,
            currencyCode,
            idempotencyKey,
            ...(requestId ? { requestId } : {}),
            allocations: suggestion.items
              .filter((item) => toCents(amounts[item.receivable_item_id] ?? '') > 0)
              .map((item) => ({
                receivableItemId: item.receivable_item_id,
                receivableAmount: fromCents(toCents(amounts[item.receivable_item_id] ?? '')),
              })),
          }),
        },
      );
      await onProposed();
    } catch (requestError) {
      setError(
        requestError instanceof Error ? requestError.message : 'No se pudo registrar la propuesta.',
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      closeDisabled={saving}
      description={`Saldo a favor en ${currencyCode}. La aplicación quedará pendiente de una aprobación independiente.`}
      eyebrow="Aplicar saldo a favor"
      onClose={onClose}
      size="lg"
      title={unitLabel}
    >
      <DialogBody>
        {error ? (
          <InlineNotice tone="error" title="No se pudo continuar">
            {error}
          </InlineNotice>
        ) : null}
        {!suggestion ? (
          error ? null : (
            <Skeleton className="receivables-panel-skeleton" />
          )
        ) : (
          <>
            <dl className="receivables-portfolio__detail">
              <div>
                <dt>Saldo a favor</dt>
                <dd>{formatDashboardAmount(suggestion.available_credit, currencyCode)}</dd>
              </div>
              <div>
                <dt>Comprometido en propuestas</dt>
                <dd>{formatDashboardAmount(suggestion.pending_credit, currencyCode)}</dd>
              </div>
              <div>
                <dt>Disponible para aplicar</dt>
                <dd>
                  {formatDashboardAmount(fromCents(Math.max(availableCents, 0)), currencyCode)}
                </dd>
              </div>
              <div>
                <dt>Total a aplicar</dt>
                <dd>
                  {formatDashboardAmount(fromCents(validation?.totalCents ?? 0), currencyCode)}
                </dd>
              </div>
            </dl>
            {suggestion.items.length ? (
              <DataTable caption="Cargos pendientes, del más antiguo al más reciente">
                <thead>
                  <tr>
                    <th>Cargo</th>
                    <th>Vence</th>
                    <th>Pendiente</th>
                    <th>Aplicar</th>
                  </tr>
                </thead>
                <tbody>
                  {suggestion.items.map((item) => (
                    <tr key={item.receivable_item_id}>
                      <td>
                        <strong>{item.description}</strong>
                        {item.overdue ? <Badge tone="warning">Vencido</Badge> : null}
                      </td>
                      <td>{item.due_date ? formatDashboardDate(item.due_date) : 'Sin fecha'}</td>
                      <td className="ux-data-table__amount">
                        {formatDashboardAmount(item.outstanding_amount, currencyCode)}
                      </td>
                      <td>
                        <input
                          aria-invalid={
                            Boolean(validation?.errors[item.receivable_item_id]) || undefined
                          }
                          aria-label={`Importe a aplicar a ${item.description}`}
                          className="input receivables-portfolio__amount"
                          inputMode="decimal"
                          onChange={(event) =>
                            setAmounts((current) => ({
                              ...current,
                              [item.receivable_item_id]: event.target.value,
                            }))
                          }
                          placeholder="0.00"
                          value={amounts[item.receivable_item_id] ?? ''}
                        />
                        {validation?.errors[item.receivable_item_id] ? (
                          <small className="receivables-portfolio__error" role="alert">
                            {validation.errors[item.receivable_item_id]}
                          </small>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            ) : (
              <p className="ux-data-empty">
                La unidad no tiene cargos pendientes en {currencyCode}.
              </p>
            )}
            {validation?.errors.total ? (
              <p className="receivables-portfolio__error" role="alert">
                {validation.errors.total}
              </p>
            ) : null}
          </>
        )}
      </DialogBody>
      <DialogFooter>
        <Button disabled={saving} onClick={onClose} variant="secondary">
          Cancelar
        </Button>
        <Button disabled={saving || !validation?.valid} onClick={() => void submit()}>
          {saving ? 'Registrando…' : 'Proponer aplicación'}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
