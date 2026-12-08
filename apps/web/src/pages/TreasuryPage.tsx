import { useCallback, useEffect, useMemo, useState } from 'react';
import { ModuleTabPanel, ModuleTabs } from '../components/WorkspaceUi';
import { TreasuryLedgerPanel } from '../features/treasury/TreasuryLedgerPanel';
import { useUrlTab } from '../lib/url-view-state';
import type { Session } from '@supabase/supabase-js';
import { CheckCircleIcon, ExpensesIcon, PaymentsIcon, ReportsIcon } from '../components/icons';
import { PageHeader } from '../components/PageHeader';
import { ConfirmDialog } from '../components/Dialog';
import { Badge, Button, EmptyState, InfoHint, Skeleton, Surface } from '../components/ui';
import {
  createTreasuryAccount,
  updateTreasuryAccount,
  createTreasuryReconciliation,
  createTreasuryTransfer,
  reverseTreasuryTransfer,
  loadTreasuryWorkspace,
  recordTreasuryMovement,
} from '../features/treasury/api';
import { ReconciliationWorkspace } from '../features/treasury/ReconciliationWorkspace';
import {
  AccountDrawer,
  MovementDrawer,
  ReconciliationDrawer,
  TransferDrawer,
  type TreasuryDrawer,
} from '../features/treasury/TreasuryDrawers';
import {
  accountTypeLabels,
  balancesByCurrency,
  formatTreasuryAmount,
  formatTreasuryDate,
  movementKindLabels,
  type TreasuryAccount,
  type TreasuryMovement,
  type TreasuryReconciliation,
  type TreasuryTransfer,
} from '../features/treasury/types';
import { canManage, useCondominiumRoles } from '../lib/roles';
import '../treasury.css';

type Props = {
  condominiumId: string;
  condominiumName: string;
  session: Session;
};

type WorkspaceData = {
  accounts: TreasuryAccount[];
  movements: TreasuryMovement[];
  transfers: TreasuryTransfer[];
  reconciliations: TreasuryReconciliation[];
};

const TREASURY_TABS = ['operacion', 'libro'] as const;

const emptyData: WorkspaceData = {
  accounts: [],
  movements: [],
  transfers: [],
  reconciliations: [],
};

function TreasuryLoading() {
  return (
    <div aria-label="Cargando tesorería" className="treasury-page">
      <PageHeader eyebrow="Bancos y caja" title="Tesorería" />
      <div className="treasury-metrics-grid">
        {Array.from({ length: 3 }, (_, index) => (
          <Skeleton className="skeleton--card" key={index} />
        ))}
      </div>
      <Skeleton className="treasury-table-skeleton" />
    </div>
  );
}

export function TreasuryPage({ condominiumId, condominiumName, session }: Props) {
  const roles = useCondominiumRoles();
  const manage = canManage(roles);
  const [data, setData] = useState<WorkspaceData>(emptyData);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [drawer, setDrawer] = useState<TreasuryDrawer>(null);
  const [openingBalanceAccountId, setOpeningBalanceAccountId] = useState('');
  const [editingAccountId, setEditingAccountId] = useState('');
  const [transferToReverse, setTransferToReverse] = useState<string>('');
  const [reversalReason, setReversalReason] = useState('');
  const [reversalError, setReversalError] = useState('');
  const [reversing, setReversing] = useState(false);
  const [selectedReconciliationId, setSelectedReconciliationId] = useState('');
  // Epic #515 point 25: the auxiliary book lives in its own section, kept in the URL.
  const [tab, selectTab] = useUrlTab<'operacion' | 'libro'>('tab', TREASURY_TABS, 'operacion');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await loadTreasuryWorkspace(condominiumId, session));
    } catch (requestError) {
      setError(
        requestError instanceof Error ? requestError.message : 'No se pudo cargar la tesorería.',
      );
    } finally {
      setLoading(false);
    }
  }, [condominiumId, session]);

  useEffect(() => {
    void load();
  }, [load]);

  const totals = useMemo(() => balancesByCurrency(data.accounts), [data.accounts]);
  const accountsById = useMemo(
    () => new Map(data.accounts.map((account) => [account.id, account])),
    [data.accounts],
  );
  const activeAccounts = useMemo(
    () => data.accounts.filter((account) => account.is_active),
    [data.accounts],
  );
  const openReconciliations = data.reconciliations.filter((item) => item.status === 'draft');

  const afterWrite = async (text: string, nextOpeningBalanceAccountId = '') => {
    setDrawer(null);
    setOpeningBalanceAccountId(nextOpeningBalanceAccountId);
    setMessage(text);
    await load();
  };

  const editingAccount = data.accounts.find((account) => account.id === editingAccountId);
  const selectedReconciliation = data.reconciliations.find(
    (item) => item.id === selectedReconciliationId,
  );

  if (loading && !data.accounts.length && !error) return <TreasuryLoading />;

  return (
    <div className="treasury-page">
      <PageHeader
        actions={
          manage ? (
            <>
              <Button
                onClick={() => {
                  setOpeningBalanceAccountId('');
                  setDrawer('account');
                }}
                size="sm"
                variant="secondary"
              >
                Nueva cuenta
              </Button>
              <Button
                disabled={activeAccounts.length < 2}
                onClick={() => {
                  setOpeningBalanceAccountId('');
                  setDrawer('transfer');
                }}
                size="sm"
                variant="secondary"
              >
                Transferencia
              </Button>
              <Button
                disabled={!activeAccounts.length}
                onClick={() => {
                  setOpeningBalanceAccountId('');
                  setDrawer('movement');
                }}
                size="sm"
              >
                Registrar movimiento
              </Button>
            </>
          ) : null
        }
        description={`${condominiumName} · bancos, caja y conciliación, con saldos derivados de movimientos inmutables.`}
        eyebrow="Bancos y caja"
        title="Tesorería"
      />

      {error ? (
        <div className="treasury-inline-alert" role="status">
          {error}
        </div>
      ) : null}
      {message ? (
        <div className="treasury-success-alert" role="status">
          <CheckCircleIcon size={17} /> {message}
          {openingBalanceAccountId ? (
            <Button onClick={() => setDrawer('movement')} size="sm" variant="secondary">
              Registrar saldo inicial
            </Button>
          ) : null}
        </div>
      ) : null}

      <ModuleTabs
        active={tab}
        idPrefix="treasury"
        label="Secciones de tesorería"
        onChange={selectTab}
        tabs={[
          { id: 'operacion', label: 'Operación' },
          { id: 'libro', label: 'Libro auxiliar y cierres' },
        ]}
      />

      {tab === 'libro' ? (
        <ModuleTabPanel id="libro" idPrefix="treasury">
          <TreasuryLedgerPanel
            accounts={data.accounts}
            condominiumId={condominiumId}
            reconciliations={data.reconciliations}
            session={session}
          />
        </ModuleTabPanel>
      ) : (
        <ModuleTabPanel id="operacion" idPrefix="treasury">
          <section aria-label="Saldos por moneda" className="treasury-metrics-grid">
            {totals.length ? (
              totals.map((total) => (
                <Surface className="treasury-metric" key={total.currencyCode}>
                  <div className="treasury-metric__top">
                    <span>
                      <PaymentsIcon size={20} />
                    </span>
                    <small>Disponible en {total.currencyCode}</small>
                  </div>
                  <strong>{formatTreasuryAmount(total.total, total.currencyCode)}</strong>
                  <p>Suma de las cuentas activas. Las monedas nunca se mezclan.</p>
                </Surface>
              ))
            ) : (
              <Surface className="treasury-metric">
                <div className="treasury-metric__top">
                  <span>
                    <PaymentsIcon size={20} />
                  </span>
                  <small>Sin cuentas activas</small>
                </div>
                <strong>—</strong>
                <p>Crea una cuenta para empezar a registrar movimientos.</p>
              </Surface>
            )}
            <Surface className="treasury-metric">
              <div className="treasury-metric__top">
                <span>
                  <ReportsIcon size={20} />
                </span>
                <small>Conciliaciones abiertas</small>
              </div>
              <strong>{openReconciliations.length}</strong>
              <p>Períodos en borrador pendientes de cierre.</p>
            </Surface>
          </section>

          <section className="treasury-grid">
            <Surface className="treasury-panel">
              <div className="treasury-section-heading">
                <div>
                  <span className="treasury-kicker">Cuentas</span>
                  <h2>Bancos y caja</h2>
                </div>
              </div>
              {data.accounts.length ? (
                <div className="treasury-table-scroll">
                  <table className="treasury-table">
                    <thead>
                      <tr>
                        <th>Cuenta</th>
                        <th>Tipo</th>
                        <th>Último movimiento</th>
                        <th className="treasury-table__amount">Saldo</th>
                        <th aria-label="Acciones" />
                      </tr>
                    </thead>
                    <tbody>
                      {data.accounts.map((account) => (
                        <tr key={account.id}>
                          <td>
                            <strong>{account.name}</strong>
                            {account.bank_name ? <small>{account.bank_name}</small> : null}
                          </td>
                          <td>
                            <Badge tone={account.account_type === 'bank' ? 'info' : 'neutral'}>
                              {accountTypeLabels[account.account_type]}
                            </Badge>
                          </td>
                          <td>{formatTreasuryDate(account.latest_movement_at)}</td>
                          <td className="treasury-table__amount">
                            {formatTreasuryAmount(account.balance, account.currency_code)}
                          </td>
                          <td>
                            {manage ? (
                              <Button
                                onClick={() => {
                                  setOpeningBalanceAccountId('');
                                  setEditingAccountId(account.id);
                                }}
                                size="sm"
                                variant="secondary"
                              >
                                Editar
                              </Button>
                            ) : null}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <EmptyState
                  description="Registra la primera cuenta bancaria o de caja del condominio."
                  icon={<PaymentsIcon size={28} />}
                  title="Todavía no hay cuentas"
                  {...(manage
                    ? {
                        actionLabel: 'Nueva cuenta',
                        onAction: () => {
                          setOpeningBalanceAccountId('');
                          setDrawer('account');
                        },
                      }
                    : {})}
                />
              )}
            </Surface>

            <Surface className="treasury-panel">
              <div className="treasury-section-heading">
                <div>
                  <span className="treasury-kicker">Traslados</span>
                  <h2>
                    Transferencias entre cuentas
                    <InfoHint label="Más información sobre transferencias entre cuentas">
                      Un reverso compensa las dos cuentas a la vez. La transferencia original se
                      conserva siempre: nunca se reescribe ni se borra.
                    </InfoHint>
                  </h2>
                </div>
              </div>
              {data.transfers.length ? (
                <div className="treasury-table-scroll">
                  <table className="treasury-table">
                    <thead>
                      <tr>
                        <th>Fecha</th>
                        <th>Origen</th>
                        <th>Destino</th>
                        <th>Concepto</th>
                        <th className="treasury-table__amount">Monto</th>
                        <th aria-label="Acciones" />
                      </tr>
                    </thead>
                    <tbody>
                      {data.transfers.map((transfer) => (
                        <tr key={transfer.id}>
                          <td>{formatTreasuryDate(transfer.occurred_on)}</td>
                          <td>
                            {accountsById.get(transfer.from_account_id)?.name ?? 'Cuenta retirada'}
                          </td>
                          <td>
                            {accountsById.get(transfer.to_account_id)?.name ?? 'Cuenta retirada'}
                          </td>
                          <td>{transfer.description}</td>
                          <td className="treasury-table__amount">
                            {formatTreasuryAmount(transfer.amount, transfer.currency_code)}
                          </td>
                          <td>
                            {manage ? (
                              <Button
                                onClick={() => {
                                  setReversalReason('');
                                  setReversalError('');
                                  setTransferToReverse(transfer.id);
                                }}
                                size="sm"
                                variant="secondary"
                              >
                                Reversar
                              </Button>
                            ) : null}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <EmptyState
                  description="Cuando traslades fondos entre cuentas, aparecerán aquí con su reverso disponible."
                  icon={<ReportsIcon size={28} />}
                  title="Todavía no hay transferencias"
                />
              )}
            </Surface>

            <Surface className="treasury-panel">
              <div className="treasury-section-heading">
                <div>
                  <span className="treasury-kicker">Conciliación</span>
                  <h2>Períodos</h2>
                </div>
                {manage ? (
                  <Button
                    disabled={!activeAccounts.length}
                    onClick={() => {
                      setOpeningBalanceAccountId('');
                      setDrawer('reconciliation');
                    }}
                    size="sm"
                    variant="secondary"
                  >
                    Nueva conciliación
                  </Button>
                ) : null}
              </div>
              {data.reconciliations.length ? (
                <ul className="treasury-reconciliation-list">
                  {data.reconciliations.map((item) => (
                    <li key={item.id}>
                      <div>
                        <strong>{accountsById.get(item.account_id)?.name ?? 'Cuenta'}</strong>
                        <small>
                          {formatTreasuryDate(item.period_start)} —{' '}
                          {formatTreasuryDate(item.period_end)}
                          {item.difference !== null
                            ? ` · diferencia ${formatTreasuryAmount(
                                item.difference,
                                accountsById.get(item.account_id)?.currency_code ?? '',
                              )}`
                            : ''}
                          {item.status === 'closed' && item.book_closing_balance !== null
                            ? ` · libro ${formatTreasuryAmount(item.book_closing_balance, accountsById.get(item.account_id)?.currency_code ?? '')}`
                            : ''}
                        </small>
                      </div>
                      <div className="treasury-reconciliation-list__actions">
                        <Badge tone={item.status === 'closed' ? 'success' : 'warning'}>
                          {item.status === 'closed' ? 'Cerrada' : 'Borrador'}
                        </Badge>
                        <Button
                          onClick={() => setSelectedReconciliationId(item.id)}
                          size="sm"
                          variant="secondary"
                        >
                          {item.status === 'draft' ? 'Conciliar' : 'Ver resultado'}
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState
                  description="Compara el estado de cuenta del banco con los movimientos registrados."
                  icon={<ReportsIcon size={28} />}
                  title="Sin conciliaciones"
                />
              )}
            </Surface>
          </section>

          {selectedReconciliation ? (
            <ReconciliationWorkspace
              account={accountsById.get(selectedReconciliation.account_id)}
              canManage={manage}
              condominiumId={condominiumId}
              onClosed={async (closed) => {
                await afterWrite(
                  `Conciliación cerrada: ${accountsById.get(closed.account_id)?.name ?? 'cuenta'} · ${formatTreasuryDate(closed.period_start)} — ${formatTreasuryDate(closed.period_end)} · libro ${formatTreasuryAmount(closed.book_closing_balance ?? '0', accountsById.get(closed.account_id)?.currency_code ?? '')} · diferencia ${formatTreasuryAmount(closed.difference ?? '0', accountsById.get(closed.account_id)?.currency_code ?? '')}.`,
                );
              }}
              reconciliation={selectedReconciliation}
              session={session}
            />
          ) : null}

          <Surface className="treasury-panel">
            <div className="treasury-section-heading">
              <div>
                <span className="treasury-kicker">Libro</span>
                <h2>
                  Movimientos recientes
                  <InfoHint label="Más información sobre movimientos recientes">
                    Los saldos se derivan de estas filas; ninguna se modifica ni se elimina.
                  </InfoHint>
                </h2>
              </div>
            </div>
            {data.movements.length ? (
              <div className="treasury-table-scroll">
                <table className="treasury-table">
                  <thead>
                    <tr>
                      <th>Fecha</th>
                      <th>Cuenta</th>
                      <th>Concepto</th>
                      <th>Descripción</th>
                      <th className="treasury-table__amount">Monto</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.movements.map((movement) => (
                      <tr key={movement.id}>
                        <td>{formatTreasuryDate(movement.occurred_on)}</td>
                        <td>{accountsById.get(movement.account_id)?.name ?? '—'}</td>
                        <td>
                          <Badge tone={movement.direction === 'credit' ? 'success' : 'warning'}>
                            {movementKindLabels[movement.movement_kind]}
                          </Badge>
                        </td>
                        <td>{movement.description}</td>
                        <td className="treasury-table__amount" data-direction={movement.direction}>
                          {movement.direction === 'debit' ? '−' : '+'}
                          {formatTreasuryAmount(movement.amount, movement.currency_code)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState
                description="Los depósitos, retiros y transferencias aparecerán aquí."
                icon={<ExpensesIcon size={28} />}
                title="Sin movimientos"
              />
            )}
          </Surface>

          {transferToReverse ? (
            <ConfirmDialog
              busy={reversing}
              busyLabel="Reversando…"
              confirmLabel="Reversar transferencia"
              description="Habitta creará un movimiento compensatorio en cada cuenta. La transferencia original se conserva en el historial."
              onCancel={() => {
                setTransferToReverse('');
                setReversalError('');
              }}
              onConfirm={async () => {
                if (reversalReason.trim().length < 2) {
                  setReversalError('Explica el motivo del reverso (mínimo 2 caracteres).');
                  return;
                }
                setReversalError('');
                setReversing(true);
                try {
                  await reverseTreasuryTransfer(
                    condominiumId,
                    session,
                    transferToReverse,
                    reversalReason.trim(),
                  );
                  setTransferToReverse('');
                  await afterWrite('Transferencia reversada.');
                } catch (requestError) {
                  setReversalError(
                    requestError instanceof Error
                      ? requestError.message
                      : 'No se pudo reversar la transferencia.',
                  );
                } finally {
                  setReversing(false);
                }
              }}
              title="Reversar transferencia"
            >
              <label className="treasury-reversal-reason">
                <span>Motivo del reverso</span>
                <textarea
                  className="input"
                  minLength={2}
                  onChange={(event) => {
                    setReversalReason(event.target.value);
                    if (reversalError) setReversalError('');
                  }}
                  placeholder="Explica por qué se reversa esta transferencia"
                  required
                  value={reversalReason}
                />
              </label>
              {reversalError ? (
                <p className="treasury-inline-alert" role="alert">
                  {reversalError}
                </p>
              ) : null}
            </ConfirmDialog>
          ) : null}

          {drawer === 'account' ? (
            <AccountDrawer
              onClose={() => setDrawer(null)}
              onSubmit={async (input) => {
                const account = await createTreasuryAccount(condominiumId, session, input);
                await afterWrite(
                  'Cuenta creada. Si corresponde, registra el saldo inicial como un movimiento auditado.',
                  account.id,
                );
              }}
            />
          ) : null}
          {editingAccount ? (
            <AccountDrawer
              account={editingAccount}
              onClose={() => setEditingAccountId('')}
              onSubmit={async (input) => {
                await updateTreasuryAccount(condominiumId, session, editingAccount.id, input);
                setEditingAccountId('');
                await afterWrite('Cuenta actualizada.');
              }}
            />
          ) : null}
          {drawer === 'movement' ? (
            <MovementDrawer
              accounts={activeAccounts}
              {...(openingBalanceAccountId
                ? {
                    initialAccountId: openingBalanceAccountId,
                    initialMovementKind: 'opening_balance' as const,
                  }
                : {})}
              onClose={() => {
                setOpeningBalanceAccountId('');
                setDrawer(null);
              }}
              onSubmit={async (input) => {
                await recordTreasuryMovement(condominiumId, session, input);
                const account = activeAccounts.find((item) => item.id === input.accountId);
                await afterWrite(
                  `${movementKindLabels[input.movementKind]} registrado en ${account?.name ?? 'la cuenta seleccionada'}: ${formatTreasuryAmount(input.amount, account?.currency_code ?? '')} · ${formatTreasuryDate(input.occurredOn)}.`,
                );
              }}
            />
          ) : null}
          {drawer === 'transfer' ? (
            <TransferDrawer
              accounts={activeAccounts}
              onClose={() => setDrawer(null)}
              onSubmit={async (input) => {
                await createTreasuryTransfer(condominiumId, session, input);
                const origin = activeAccounts.find((account) => account.id === input.fromAccountId);
                const destination = activeAccounts.find(
                  (account) => account.id === input.toAccountId,
                );
                await afterWrite(
                  `Transferencia registrada: ${formatTreasuryAmount(input.amount, origin?.currency_code ?? '')} de ${origin?.name ?? 'la cuenta origen'} a ${destination?.name ?? 'la cuenta destino'} · ${formatTreasuryDate(input.occurredOn)}.`,
                );
              }}
            />
          ) : null}
          {drawer === 'reconciliation' ? (
            <ReconciliationDrawer
              accounts={activeAccounts}
              onClose={() => setDrawer(null)}
              onSubmit={async (input) => {
                const reconciliation = await createTreasuryReconciliation(
                  condominiumId,
                  session,
                  input,
                );
                setSelectedReconciliationId(reconciliation.id);
                const account = activeAccounts.find((item) => item.id === input.accountId);
                await afterWrite(
                  `Conciliación creada para ${account?.name ?? 'la cuenta'} · ${formatTreasuryDate(input.startsOn)} — ${formatTreasuryDate(input.endsOn)} · estado final ${formatTreasuryAmount(input.statementClosingBalance, account?.currency_code ?? '')}.`,
                );
              }}
            />
          ) : null}
        </ModuleTabPanel>
      )}
    </div>
  );
}
