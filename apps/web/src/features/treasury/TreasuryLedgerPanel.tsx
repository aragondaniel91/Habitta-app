import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Badge, Button, Field, Select, Skeleton } from '../../components/ui';
import {
  DataTable,
  DataToolbar,
  DataWorkspace,
  InlineNotice,
  KpiCard,
  KpiGrid,
} from '../../components/WorkspaceUi';
import { apiBaseUrl, apiRequest } from '../../lib/api';
import '../../receivables-portfolio.css';
import { formatTreasuryAmount, formatTreasuryDate } from './types';
import type { TreasuryAccount, TreasuryReconciliation } from './types';

/*
 * Epic #515 point 25 (T2): the auxiliary book of one account in bank-statement format -- opening
 * balance, every movement with its running balance and source, whether it is reconciled -- plus the
 * closed reconciliations by period (T1). Each account keeps its own currency (T4). Exports are
 * produced by the Worker so the file matches what the server holds.
 */
type LedgerRow = {
  id: string;
  occurred_on: string;
  description: string;
  reference: string | null;
  movement_kind: string;
  source_type: string;
  debit: string | null;
  credit: string | null;
  running_balance: string;
  reconciliation_status: 'draft' | 'closed' | null;
  late_entry: boolean;
};
type Ledger = {
  account: { id: string; name: string; currency_code: string };
  opening_balance: string;
  closing_balance: string;
  total_credits: string;
  total_debits: string;
  last_closed_period_end: string | null;
  rows: LedgerRow[];
};

const sourceLabels: Record<string, string> = {
  manual: 'Manual',
  opening_balance: 'Saldo inicial',
  payment: 'Pago',
  expense: 'Gasto',
  transfer: 'Transferencia',
  reversal: 'Reverso',
};

const isoDate = (date: Date) => date.toISOString().slice(0, 10);

type Props = {
  condominiumId: string;
  session: Session;
  accounts: TreasuryAccount[];
  reconciliations: TreasuryReconciliation[];
};

export function TreasuryLedgerPanel({ condominiumId, session, accounts, reconciliations }: Props) {
  const today = new Date();
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? '');
  const [from, setFrom] = useState(
    isoDate(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1))),
  );
  const [to, setTo] = useState(isoDate(today));
  const [ledger, setLedger] = useState<Ledger | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState('');

  const query = `from=${from}&to=${to}`;
  const path = `/v1/condominiums/${condominiumId}/treasury/accounts/${accountId}/ledger`;

  const load = useCallback(async () => {
    if (!accountId || !from || !to || from > to) return;
    setLoading(true);
    setError('');
    try {
      setLedger(await apiRequest<Ledger>(`${path}?${query}`, session));
    } catch (requestError) {
      setLedger(null);
      setError(
        requestError instanceof Error
          ? requestError.message
          : 'No se pudo cargar el libro auxiliar.',
      );
    } finally {
      setLoading(false);
    }
  }, [accountId, from, path, query, session, to]);

  useEffect(() => {
    void load();
  }, [load]);

  const closed = useMemo(
    () =>
      reconciliations
        .filter((item) => item.account_id === accountId && item.status === 'closed')
        .sort((left, right) => right.period_end.localeCompare(left.period_end)),
    [accountId, reconciliations],
  );

  const download = async (format: 'csv' | 'xlsx') => {
    setDownloading(format);
    setError('');
    try {
      const response = await fetch(`${apiBaseUrl}${path}.${format}?${query}`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (!response.ok) throw new Error('No se pudo generar el archivo.');
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = `libro-auxiliar-${from}-${to}.${format}`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (requestError) {
      setError(
        requestError instanceof Error ? requestError.message : 'No se pudo generar el archivo.',
      );
    } finally {
      setDownloading('');
    }
  };

  if (!accounts.length) {
    return (
      <p className="ux-data-empty">Crea una cuenta de tesorería para ver su libro auxiliar.</p>
    );
  }

  const currency =
    ledger?.account.currency_code ??
    accounts.find((item) => item.id === accountId)?.currency_code ??
    '';

  return (
    <div className="treasury-ledger">
      <DataWorkspace aria-label="Libro auxiliar">
        <DataToolbar>
          <Field label="Cuenta">
            <Select onChange={(event) => setAccountId(event.target.value)} value={accountId}>
              {accounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.name} · {account.currency_code}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Desde">
            <input
              className="input"
              onChange={(event) => setFrom(event.target.value)}
              type="date"
              value={from}
            />
          </Field>
          <Field label="Hasta">
            <input
              className="input"
              min={from}
              onChange={(event) => setTo(event.target.value)}
              type="date"
              value={to}
            />
          </Field>
          <span className="ux-data-table__actions">
            <Button
              disabled={!ledger || Boolean(downloading)}
              onClick={() => void download('csv')}
              size="sm"
              variant="secondary"
            >
              {downloading === 'csv' ? 'Generando…' : 'Exportar CSV'}
            </Button>
            <Button
              disabled={!ledger || Boolean(downloading)}
              onClick={() => void download('xlsx')}
              size="sm"
              variant="secondary"
            >
              {downloading === 'xlsx' ? 'Generando…' : 'Exportar XLSX'}
            </Button>
          </span>
        </DataToolbar>
        {error ? (
          <InlineNotice tone="error" title="Libro auxiliar no disponible">
            {error}
          </InlineNotice>
        ) : null}
        {loading && !ledger ? (
          <Skeleton className="treasury-table-skeleton" />
        ) : ledger ? (
          <>
            <KpiGrid aria-label="Totales del período">
              <KpiCard
                label="Saldo inicial"
                tone="navy"
                value={formatTreasuryAmount(ledger.opening_balance, currency)}
              />
              <KpiCard
                label="Créditos"
                tone="green"
                value={formatTreasuryAmount(ledger.total_credits, currency)}
              />
              <KpiCard
                label="Débitos"
                tone="red"
                value={formatTreasuryAmount(ledger.total_debits, currency)}
              />
              <KpiCard
                label="Saldo final"
                tone="blue"
                value={formatTreasuryAmount(ledger.closing_balance, currency)}
              />
            </KpiGrid>
            {ledger.rows.length ? (
              <DataTable caption={`Libro auxiliar de ${ledger.account.name}`}>
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th>Descripción</th>
                    <th>Origen</th>
                    <th>Débito</th>
                    <th>Crédito</th>
                    <th>Saldo</th>
                    <th>Conciliación</th>
                  </tr>
                </thead>
                <tbody>
                  {ledger.rows.map((row) => (
                    <tr key={row.id}>
                      <td>{formatTreasuryDate(row.occurred_on)}</td>
                      <td>
                        <strong>{row.description}</strong>
                        {row.reference ? <span>Ref. {row.reference}</span> : null}
                        {row.late_entry ? (
                          <span>Registrado después del cierre del período</span>
                        ) : null}
                      </td>
                      <td>{sourceLabels[row.source_type] ?? row.source_type}</td>
                      <td className="ux-data-table__amount">
                        {row.debit ? formatTreasuryAmount(row.debit, currency) : ''}
                      </td>
                      <td className="ux-data-table__amount">
                        {row.credit ? formatTreasuryAmount(row.credit, currency) : ''}
                      </td>
                      <td className="ux-data-table__amount">
                        {formatTreasuryAmount(row.running_balance, currency)}
                      </td>
                      <td>
                        {row.reconciliation_status === 'closed' ? (
                          <Badge tone="success">Conciliado</Badge>
                        ) : row.reconciliation_status === 'draft' ? (
                          <Badge tone="info">En conciliación</Badge>
                        ) : (
                          <Badge>Pendiente</Badge>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            ) : (
              <p className="ux-data-empty">Sin movimientos en el período.</p>
            )}
          </>
        ) : null}
      </DataWorkspace>

      <DataWorkspace aria-label="Conciliaciones cerradas">
        <div className="treasury-ledger__title">
          <h3>Conciliaciones cerradas</h3>
          <p>
            Un período cerrado no se modifica: las correcciones se registran en un período
            posterior.
          </p>
        </div>
        {closed.length ? (
          <DataTable caption="Conciliaciones cerradas por período">
            <thead>
              <tr>
                <th>Período</th>
                <th>Saldo del extracto</th>
                <th>Saldo en libros</th>
                <th>Diferencia</th>
                <th>Cerrada</th>
              </tr>
            </thead>
            <tbody>
              {closed.map((item) => (
                <tr key={item.id}>
                  <td>
                    {formatTreasuryDate(item.period_start)} — {formatTreasuryDate(item.period_end)}
                  </td>
                  <td className="ux-data-table__amount">
                    {formatTreasuryAmount(item.statement_closing_balance, currency)}
                  </td>
                  <td className="ux-data-table__amount">
                    {formatTreasuryAmount(item.book_closing_balance ?? '0', currency)}
                  </td>
                  <td className="ux-data-table__amount">
                    {formatTreasuryAmount(item.difference ?? '0', currency)}
                  </td>
                  <td>{item.closed_at ? formatTreasuryDate(item.closed_at.slice(0, 10)) : ''}</td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        ) : (
          <p className="ux-data-empty">Esta cuenta no tiene períodos cerrados.</p>
        )}
      </DataWorkspace>
    </div>
  );
}
