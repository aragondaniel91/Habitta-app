import { useCallback, useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Button, Surface } from '../../components/ui';
import { InlineNotice } from '../../components/WorkspaceUi';
import { apiRequest } from '../../lib/api';
import { formatDashboardAmount } from '../../lib/dashboard';
import type { UnitCreditBalance } from '../../lib/dashboard';
import type { CreditRequestRow } from '../../lib/receivables-portfolio';
import '../../receivables-portfolio.css';

/*
 * Epic #515 point 13: a resident sees the credit their units hold and can ask the administration
 * to apply it. The request moves no money; administration prepares the application and another
 * authorized person approves it. The server decides who may ask (an active owner of the unit).
 */
type Props = {
  condominiumId: string;
  session: Session;
  unitLabels: Map<string, string>;
};

export function ResidentCreditCard({ condominiumId, session, unitLabels }: Props) {
  const [balances, setBalances] = useState<UnitCreditBalance[]>([]);
  const [requests, setRequests] = useState<CreditRequestRow[]>([]);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const base = `/v1/condominiums/${condominiumId}/receivables`;

  const load = useCallback(async () => {
    try {
      const [credit, open] = await Promise.all([
        apiRequest<UnitCreditBalance[]>(`${base}/credit-balances`, session),
        apiRequest<CreditRequestRow[]>(`${base}/credit-requests?status=open`, session),
      ]);
      setBalances(credit);
      setRequests(open);
    } catch {
      setBalances([]);
    }
  }, [base, session]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!balances.length) return null;

  const request = async (row: UnitCreditBalance) => {
    setBusy(`${row.unit_id}:${row.currency_code}`);
    setError('');
    setMessage('');
    try {
      await apiRequest(`${base}/credit-requests`, session, {
        method: 'POST',
        body: JSON.stringify({ unitId: row.unit_id, currencyCode: row.currency_code }),
      });
      setMessage('Solicitud enviada. La administración aplicará tu saldo a tus cuotas pendientes.');
      await load();
    } catch (requestError) {
      setError(
        requestError instanceof Error ? requestError.message : 'No se pudo enviar la solicitud.',
      );
    } finally {
      setBusy('');
    }
  };

  return (
    <Surface aria-label="Saldo a favor" className="resident-credit-card">
      <div>
        <strong>Saldo a favor</strong>
        <p>Dinero ya recibido que todavía no se aplicó a ninguna cuota.</p>
      </div>
      {message ? (
        <InlineNotice announce tone="success">
          {message}
        </InlineNotice>
      ) : null}
      {error ? <InlineNotice tone="error">{error}</InlineNotice> : null}
      <ul>
        {balances.map((row) => {
          const pending = requests.some(
            (item) => item.unit_id === row.unit_id && item.currency_code === row.currency_code,
          );
          return (
            <li key={`${row.unit_id}-${row.currency_code}`}>
              <span>{unitLabels.get(row.unit_id) ?? 'Unidad'}</span>
              <b>{formatDashboardAmount(row.credit_balance, row.currency_code)}</b>
              {pending ? (
                <small>Solicitud enviada</small>
              ) : (
                <Button
                  disabled={busy === `${row.unit_id}:${row.currency_code}`}
                  onClick={() => void request(row)}
                  size="sm"
                  variant="secondary"
                >
                  Solicitar aplicación
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </Surface>
  );
}
